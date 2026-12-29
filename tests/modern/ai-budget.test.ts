import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import pg from 'pg';
import { createBudget, createCappedModel, FEATURES } from '../../apps/api/src/ai-budget.js';
import { openStore } from '../../apps/api/src/db/store.js';
import { O, schema, startApp, tick } from './helpers.js';

const PIN = { endpoint: 'https://quota-fixture.invalid/v1', model: 'fixture-model' };
// Midday UTC keeps every <=3 minute window, and each per-day window, clear of a date rollover.
const DAY_ONE = '2026-06-15T12:00:00Z', DAY_TWO = '2026-06-16T12:00:00Z';
const DEFAULTS = {
  total_limit: 10, minute_limit: 8, unit_limit: 600, units_per_call: 10,
  commentary_total: 3, ask_total: 2, moderation_total: 2, highlights_total: 1,
  commentary_minute: 3, ask_minute: 2, moderation_minute: 2, highlights_minute: 1,
};
type Limits = Partial<typeof DEFAULTS>;
type Budget = ReturnType<typeof createBudget>;
type Gate = Parameters<typeof createCappedModel>[1];
type Clocked = { url: string; pool: pg.Pool };

// The schema-local clock_timestamp() shadows pg_catalog's for connections on this URL only; it still advances in real time.
async function clockedSchema(t: TestContext): Promise<Clocked> {
  const db = await schema();
  await (await openStore(db.databaseUrl, 5)).close();
  await db.pool.query(`CREATE TABLE "${db.name}".test_clock(skew interval NOT NULL);
    INSERT INTO "${db.name}".test_clock VALUES (interval '0');
    CREATE FUNCTION "${db.name}".clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
      AS $$ SELECT pg_catalog.clock_timestamp() + skew FROM "${db.name}".test_clock $$;`);
  const url = new URL(db.databaseUrl);
  url.searchParams.set('options', `-c search_path=${db.name},pg_catalog`);
  const pool = new pg.Pool({ connectionString: url.href, max: 2 });
  t.after(() => pool.end());
  return { url: url.href, pool };
}
const setClock = (db: Clocked, iso: string) => db.pool.query('UPDATE test_clock SET skew = $1::timestamptz - pg_catalog.clock_timestamp()', [iso]);
const advance = (db: Clocked, secs: number) => db.pool.query('UPDATE test_clock SET skew = skew + make_interval(secs => $1)', [secs]);

async function insertWindow(db: Clocked, limits: Limits = {}, startSec = -5, endSec = 170, pin = PIN) {
  const row = { ...DEFAULTS, ...limits };
  const id = randomUUID();
  const columns = Object.keys(row);
  await db.pool.query(
    `INSERT INTO ai_windows(id, starts_at, ends_at, endpoint, model, ${columns.join(', ')})
     VALUES ($1, clock_timestamp() + make_interval(secs => $2), clock_timestamp() + make_interval(secs => $3), $4, $5, ${columns.map((_, i) => `$${i + 6}`).join(', ')})`,
    [id, startSec, endSec, pin.endpoint, pin.model, ...Object.values(row)]);
  return id;
}
const grant = (db: Clocked, windowId: string, instance: string) =>
  db.pool.query('INSERT INTO ai_window_controls(window_id, instance_id) VALUES ($1, $2)', [windowId, instance]);
const backdate = (db: Clocked) => db.pool.query("UPDATE ai_reservations SET admitted_at = admitted_at - interval '63 seconds'");
const counts = async (db: Clocked, windowId: string): Promise<Record<string, { n: number; units: number }>> => Object.fromEntries((await db.pool.query(
  'SELECT feature, count(*)::int AS n, sum(units)::int AS units FROM ai_reservations WHERE window_id=$1 GROUP BY feature', [windowId])).rows.map(r => [r.feature, { n: r.n, units: r.units }]));

function budgetFor(t: TestContext, db: Clocked, instance = randomUUID(), pin = PIN) {
  const budget = createBudget(db.url, instance, pin);
  t.after(() => budget.close().catch(() => {}));
  return budget;
}

async function setup(t: TestContext, limits: Limits = {}, startSec?: number, endSec?: number) {
  const db = await clockedSchema(t);
  await setClock(db, DAY_ONE);
  const { rows: [clock] } = await db.pool.query('SELECT clock_timestamp() AS now');
  assert.equal((clock.now as Date).toISOString().slice(0, 13), DAY_ONE.slice(0, 13), 'schema clock override is not in effect');
  const instance = randomUUID();
  const budget = budgetFor(t, db, instance);
  await budget.register();
  const windowId = await insertWindow(db, limits, startSec, endSec);
  await grant(db, windowId, instance);
  return { db, instance, budget, windowId };
}

const admitted = async (budget: Budget, feature: string, n = 1) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await budget.reserve(feature as any));
  return out;
};
const assertPermit = (permit: { remainingMs: number } | null, maxMs = 180_000) => {
  assert.ok(permit, 'expected a permit');
  assert.ok(Number.isFinite(permit.remainingMs) && permit.remainingMs > 0 && permit.remainingMs <= maxMs, `remainingMs ${permit.remainingMs}`);
};

test('budget features are the four separately capped pools', () => {
  assert.deepEqual([...FEATURES], ['commentary', 'ask', 'moderation', 'highlights']);
});

test('each feature pool admits exactly its last slot under contention and never borrows from idle pools', async t => {
  const { db, budget, windowId } = await setup(t, { moderation_total: 0, moderation_minute: 0 });
  for (const permit of await admitted(budget, 'commentary', 2)) assertPermit(permit);
  const lastSlot = await Promise.all(Array.from({ length: 4 }, () => budget.reserve('commentary')));
  assert.equal(lastSlot.filter(Boolean).length, 1);
  assert.equal(await budget.reserve('commentary'), null);

  for (const permit of await admitted(budget, 'ask', 2)) assertPermit(permit);
  assert.equal(await budget.reserve('ask'), null);
  assert.equal(await budget.reserve('moderation'), null);
  assertPermit(await budget.reserve('highlights'));
  assert.equal(await budget.reserve('highlights'), null);
  assert.equal(await budget.reserve('chat' as any), null);

  assert.deepEqual(await counts(db, windowId), {
    commentary: { n: 3, units: 30 }, ask: { n: 2, units: 20 }, highlights: { n: 1, units: 10 },
  });
});

test('per-feature minute rate and window totals are enforced independently', async t => {
  const { db, budget, windowId } = await setup(t, {
    total_limit: 6, minute_limit: 3,
    commentary_total: 4, commentary_minute: 2, ask_total: 2, ask_minute: 1,
    moderation_total: 0, moderation_minute: 0, highlights_total: 0, highlights_minute: 0,
  });
  for (const permit of await admitted(budget, 'commentary', 2)) assertPermit(permit);
  assert.equal(await budget.reserve('commentary'), null, 'commentary minute is full while ask and global minute have room');
  assertPermit(await budget.reserve('ask'));
  assert.equal(await budget.reserve('ask'), null);

  await backdate(db);
  for (const permit of await admitted(budget, 'commentary', 2)) assertPermit(permit);
  await backdate(db);
  assert.equal(await budget.reserve('commentary'), null, 'commentary window total is spent although its minute is empty');
  assertPermit(await budget.reserve('ask'));
  await backdate(db);
  assert.equal(await budget.reserve('ask'), null);
  assert.deepEqual(await counts(db, windowId), { commentary: { n: 4, units: 40 }, ask: { n: 2, units: 20 } });
});

test('the unit ceiling counts every stored reservation in the window', async t => {
  const { db, budget, windowId } = await setup(t);
  const { rows: [debt] } = await db.pool.query(
    "INSERT INTO ai_reservations(window_id, feature, admitted_at, units) VALUES ($1, 'highlights', clock_timestamp() - interval '63 seconds', 595) RETURNING id", [windowId]);
  assert.equal(await budget.reserve('commentary'), null);
  await db.pool.query('DELETE FROM ai_reservations WHERE id=$1', [debt.id]);
  assertPermit(await budget.reserve('commentary'));
});

test('a restarted boot gets no grant, and the pin and a persisted pause are enforced', async t => {
  const { db, instance, budget, windowId } = await setup(t);
  assertPermit(await budget.reserve('ask'));

  await assert.rejects(budgetFor(t, db, instance).register(), 'a boot ID registers once');
  const restarted = budgetFor(t, db);
  await restarted.register();
  assert.equal(await restarted.reserve('ask'), null, 'the grant still names the previous boot');

  assert.equal(await budgetFor(t, db, instance, { ...PIN, model: 'other-model' }).reserve('ask'), null);
  assert.equal(await budgetFor(t, db, instance, { ...PIN, endpoint: `${PIN.endpoint}/` }).reserve('ask'), null);

  await budget.pause();
  assert.equal(await budget.reserve('commentary'), null);
  assert.equal((await db.pool.query('SELECT paused FROM ai_window_controls WHERE window_id=$1', [windowId])).rows[0].paused, true);
  assert.equal(await budgetFor(t, db, instance).reserve('commentary'), null, 'pause survives a reconnect');
  assert.equal(await restarted.reserve('commentary'), null);
  assert.deepEqual(await counts(db, windowId), { ask: { n: 1, units: 10 } });
});
test('a window stops admitting before its end, and the next UTC day gets one fresh window', async t => {
  const { db, instance, budget, windowId } = await setup(t, { commentary_total: 1, commentary_minute: 1 }, -170, 5);
  assertPermit(await budget.reserve('ask'));
  await advance(db, 3);
  assert.equal(await budget.reserve('ask'), null, 'under 2.4s left cannot cover a call');
  await advance(db, 3);
  assert.equal(await budget.reserve('commentary'), null);

  await assert.rejects(insertWindow(db, {}, 30, 60), 'a second window on the same UTC day');
  await setClock(db, DAY_TWO);
  const next = await insertWindow(db, { commentary_total: 1, commentary_minute: 1 });
  await grant(db, next, instance);
  await assert.rejects(insertWindow(db, {}, 175, 178), 'a second window on the next UTC day');
  assertPermit(await budget.reserve('commentary'));
  assert.equal(await budget.reserve('commentary'), null);
  assert.deepEqual(await counts(db, windowId), { ask: { n: 1, units: 10 } });
  assert.deepEqual(await counts(db, next), { commentary: { n: 1, units: 10 } });
});

test('lock contention and storage failures fail closed without writing', async t => {
  const { db, budget, windowId } = await setup(t);
  const holder = await db.pool.connect();
  try {
    for (const lock of ['SELECT * FROM ai_window_controls FOR UPDATE', 'LOCK TABLE ai_reservations IN ACCESS EXCLUSIVE MODE']) {
      await holder.query('BEGIN');
      await holder.query(lock);
      const started = performance.now();
      assert.equal(await budget.reserve('commentary'), null, lock);
      assert.ok(performance.now() - started < 2000, `${lock} blocked reserve`);
      await holder.query('ROLLBACK');
    }
  } finally { holder.release(); }
  assert.deepEqual(await counts(db, windowId), {});
  assertPermit(await budget.reserve('commentary'));

  await db.pool.query('ALTER TABLE ai_reservations RENAME TO ai_reservations_moved');
  assert.equal(await budget.reserve('commentary'), null);
  await db.pool.query('ALTER TABLE ai_reservations_moved RENAME TO ai_reservations');
  assertPermit(await budget.reserve('commentary'));

  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const closedPort = (probe.address() as AddressInfo).port;
  await new Promise(resolve => probe.close(resolve));
  const unreachable = new URL(db.url);
  unreachable.port = String(closedPort);
  assert.equal(await budgetFor(t, db).reserve('commentary'), null, 'an unregistered boot has no grant');
  const offline = createBudget(unreachable.href, randomUUID(), PIN);
  try { assert.equal(await offline.reserve('commentary'), null); } finally { await offline.close(); }

  await budget.close();
  assert.equal(await budget.reserve('commentary'), null);
  assert.deepEqual(await counts(db, windowId), { commentary: { n: 2, units: 20 } });
});

type Hit = { method?: string; url?: string; auth?: string; body: any };
async function fixture(t: TestContext) {
  const hits: Hit[] = [];
  const replies: { status: number; delay?: number; content?: string }[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    hits.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
    const reply = replies.shift() ?? { status: 200 };
    if (reply.delay) await tick(reply.delay);
    if (reply.status === 307) res.writeHead(307, { location: '/redirected' }).end();
    else res.writeHead(reply.status, { 'content-type': 'application/json' })
      .end(JSON.stringify({ choices: [{ message: { content: reply.content ?? ' A \n' } }] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const endpoint = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/chat/completions`);
  return { hits, replies, endpoint };
}
function fakeGate(permit: { remainingMs: number } | null = { remainingMs: 1000 }) {
  const reserved: string[] = [];
  let pauses = 0;
  const gate: Gate = {
    async reserve(feature) { reserved.push(feature); return permit; },
    async pause() { pauses++; },
  };
  return { gate, reserved, pauses: () => pauses };
}
function capped(t: TestContext, endpoint: URL, gate: Gate) {
  const c = createCappedModel({ endpoint, model: 'fixture-model', token: 'local-fixture-token' }, gate);
  t.after(() => c.stop());
  return c;
}

test('capped model reserves before one loopback POST and returns the completion', async t => {
  const { hits, endpoint } = await fixture(t);
  const { gate, reserved, pauses } = fakeGate();
  const { model } = capped(t, endpoint, gate);
  assert.equal(await model('SYSTEM', { q: 1 }), null, 'feature is required');
  assert.equal(reserved.length, 0);
  assert.equal(await model('SYSTEM', { q: 1 }, 2400, 'commentary'), 'A');
  assert.deepEqual(reserved, ['commentary']);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].method, 'POST');
  assert.equal(hits[0].url, '/v1/chat/completions');
  assert.equal(hits[0].auth, 'Bearer local-fixture-token');
  assert.equal(hits[0].body.model, 'fixture-model');
  assert.deepEqual(hits[0].body.messages, [{ role: 'system', content: 'SYSTEM' }, { role: 'user', content: '{"q":1}' }]);
  assert.equal(pauses(), 0);
});

test('capped model sends nothing without a live permit', async t => {
  const { hits, endpoint } = await fixture(t);
  const denied = fakeGate(null);
  assert.equal(await capped(t, endpoint, denied.gate).model('S', {}, 2400, 'ask'), null);
  assert.deepEqual(denied.reserved, ['ask']);
  const spent = fakeGate({ remainingMs: 0 });
  assert.equal(await capped(t, endpoint, spent.gate).model('S', {}, 2400, 'ask'), null);
  assert.equal(hits.length, 0);
});

test('capped model makes exactly one POST on 421 and 307 and does not follow the redirect', async t => {
  const { hits, replies, endpoint } = await fixture(t);
  const { gate, pauses } = fakeGate();
  const { model } = capped(t, endpoint, gate);
  for (const status of [421, 307]) {
    hits.length = 0;
    replies.push({ status });
    assert.equal(await model('S', {}, 2400, 'moderation'), null, String(status));
    await tick(50);
    assert.deepEqual(hits.map(h => `${h.method} ${h.url}`), ['POST /v1/chat/completions'], String(status));
  }
  assert.equal(pauses(), 0);
  assert.equal(await model('S', {}, 2400, 'moderation'), 'A', 'non-quota failures do not stop the model');
});

test('capped model pauses the budget and stops after 429', async t => {
  const { hits, replies, endpoint } = await fixture(t);
  const { gate, reserved, pauses } = fakeGate();
  const { model } = capped(t, endpoint, gate);
  replies.push({ status: 429 });
  assert.equal(await model('S', {}, 2400, 'highlights'), null);
  assert.equal(hits.length, 1);
  await tick(10);
  assert.equal(pauses(), 1);
  assert.equal(await model('S', {}, 2400, 'ask'), null);
  assert.deepEqual(reserved, ['highlights']);
  assert.equal(hits.length, 1);
});

test('stop aborts an in-flight request and refuses later calls', async t => {
  const { hits, replies, endpoint } = await fixture(t);
  const { gate, reserved } = fakeGate();
  const { model, stop } = capped(t, endpoint, gate);
  replies.push({ status: 200, delay: 1500 });
  const started = performance.now();
  const pending = model('S', {}, 2400, 'commentary');
  while (!hits.length) await tick(5);
  stop();
  assert.equal(await pending, null);
  assert.ok(performance.now() - started < 1400, 'stop did not abort the request');
  assert.equal(await model('S', {}, 2400, 'ask'), null);
  assert.deepEqual(reserved, ['commentary']);
});

test('racing callers through the real DB gate send exactly one loopback POST per stored reservation', async t => {
  const limits = { commentary_total: 2, commentary_minute: 2, ask_total: 1, ask_minute: 1, moderation_total: 1, moderation_minute: 1, highlights_total: 1, highlights_minute: 1 };
  const { db, budget, windowId } = await setup(t, limits);
  const { hits, endpoint } = await fixture(t);
  const callers = Array.from({ length: 4 }, () => capped(t, endpoint, budget).model);
  const results = await Promise.all([1, 2].flatMap(() => callers.flatMap(model => FEATURES.map(feature => model('S', { feature }, 2400, feature)))));
  const stored = await counts(db, windowId);
  const reservations = Object.values(stored).reduce((sum, row) => sum + row.n, 0);
  assert.ok(reservations >= 1, 'no caller was admitted');
  assert.equal(hits.length, reservations);
  assert.equal(results.filter(r => r === 'A').length, reservations);
  for (const feature of FEATURES) {
    assert.ok((stored[feature]?.n ?? 0) <= limits[`${feature}_total`], feature);
    assert.equal(hits.filter(h => JSON.parse(h.body.messages[1].content).feature === feature).length, stored[feature]?.n ?? 0, feature);
  }
});

test('a 429 through the real DB gate persists the pause for every boot sharing the grant', async t => {
  const { db, instance, budget, windowId } = await setup(t);
  const { hits, replies, endpoint } = await fixture(t);
  replies.push({ status: 429 });
  assert.equal(await capped(t, endpoint, budget).model('S', {}, 2400, 'ask'), null);
  const paused = async () => (await db.pool.query('SELECT paused FROM ai_window_controls WHERE window_id=$1', [windowId])).rows[0].paused;
  const end = Date.now() + 2000;
  while (!(await paused()) && Date.now() < end) await tick(10);
  assert.equal(await paused(), true);
  assert.equal(await capped(t, endpoint, budgetFor(t, db, instance)).model('S', {}, 2400, 'ask'), null);
  assert.equal(hits.length, 1);
  assert.deepEqual(await counts(db, windowId), { ask: { n: 1, units: 10 } });
});

test('app keeps rules commentary, local Ask and chat when the capped model is denied', async t => {
  const { hits, endpoint } = await fixture(t);
  const { gate } = fakeGate(null);
  const { model } = capped(t, endpoint, gate);
  const { app, api, signup, db } = await startApp({ model, moderationRequired: false });
  const [ball] = await app.step(O.four).then(b => [b]);
  assert.equal(ball.commentarySource, 'rules');
  await tick(50);
  assert.deepEqual((await db.pool.query('SELECT source FROM deliveries')).rows, [{ source: 'rules' }]);
  const ask = await api('/api/matches/demo/ask', { body: { question: 'What is the score?' } });
  assert.equal(ask.status, 200);
  assert.ok(ask.json.answer && !/^I can only answer/.test(ask.json.answer));
  const routed = await api('/api/matches/demo/ask', { body: { question: 'how quickly are they scoring at the moment' } });
  assert.match(routed.json.answer, /^I can only answer from this demo match/);
  const { token } = await signup('Budget Fan');
  assert.equal((await api('/api/matches/demo/chat', { token, body: { text: 'nice four' } })).status, 201);
  assert.equal(hits.length, 0);
});
