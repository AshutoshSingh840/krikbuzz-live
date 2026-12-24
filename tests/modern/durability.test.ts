import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ADMIN, O, allow, boot, schema, startApp, steps } from './helpers.js';

describe('concurrency', () => {
  test('parallel step() calls commit a gap-free sequence with a consistent score', async () => {
    const { app, api, db } = await startApp({ maxOvers: 5 });
    const balls = await Promise.all(Array.from({ length: 20 }, () => app.step(O.one)));
    assert.deepEqual(balls.map(b => b.seq).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
    const stored = (await api('/api/matches/demo/balls?since=0')).json.balls;
    assert.deepEqual(stored.map((b: any) => b.seq), Array.from({ length: 20 }, (_, i) => i + 1));
    assert.deepEqual(stored.map((b: any) => b.score.runs), Array.from({ length: 20 }, (_, i) => i + 1));
    const { rows } = await db.pool.query('SELECT COUNT(*)::int AS n FROM deliveries');
    assert.equal(rows[0].n, 20);
    assert.partialDeepStrictEqual((await api('/api/matches')).json.matches[0].score, { runs: 20, overs: '3.2' });
  });

  test('parallel signups for one email create exactly one account', async () => {
    const { api, db } = await startApp();
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      api('/api/auth/signup', { body: { name: `Racer${i}`, email: 'race@fan.test', password: 'fan-password' }, headers: { 'x-forwarded-for': `10.0.0.${i}` } })));
    const codes = rs.map(r => r.status);
    assert.equal(codes.filter(c => c === 201).length, 1, codes.join(','));
    assert.ok(codes.every(c => [201, 409, 503].includes(c)), codes.join(','));
    const { rows } = await db.pool.query("SELECT COUNT(*)::int AS n FROM users WHERE email='race@fan.test'");
    assert.equal(rows[0].n, 1);
  });

  test('parallel predictions for one over keep a single entry', async () => {
    const { api, signup, db } = await startApp();
    const f = await signup('Twice');
    const rs = await Promise.all(['0–5', '6–10', '11+', '0–5', '6–10'].map(bucket =>
      api('/api/matches/demo/predictions', { token: f.token, body: { innings: 1, over: 0, bucket } })));
    assert.deepEqual(rs.map(r => r.status).sort(), [201, 409, 409, 409, 409]);
    const { rows } = await db.pool.query('SELECT COUNT(*)::int AS n FROM predictions');
    assert.equal(rows[0].n, 1);
  });

  test('predictions racing the first ball of an over are either accepted before it or rejected', async () => {
    const { app, api, signup, db } = await startApp({ maxOvers: 3 });
    const fans = [];
    for (let i = 0; i < 6; i++) fans.push(await signup(`Racer${i}`));
    const [ball, ...rs] = await Promise.all([app.step(O.four), ...fans.map(f =>
      api('/api/matches/demo/predictions', { token: f.token, body: { innings: 1, over: 0, bucket: '0–5' } }))]);
    assert.equal(ball.seq, 1);
    assert.ok(rs.every(r => [201, 409].includes(r.status)));
    await steps(app, Array(5).fill(O.dot));
    const { rows } = await db.pool.query('SELECT COUNT(*)::int AS n FROM predictions');
    const board = (await api('/api/matches/demo/leaderboard')).json.leaderboard;
    assert.equal(board.length, rows[0].n);
    assert.ok(board.every((r: any) => r.points === 10));
  });

  test('chat and balls interleave without lost writes', async () => {
    const { app, api, signup } = await startApp({ model: allow(), maxOvers: 5 });
    const fans = [];
    for (let i = 0; i < 5; i++) fans.push(await signup(`Chat${i}`));
    const work = [
      ...Array.from({ length: 10 }, () => app.step(O.dot)),
      ...fans.flatMap((f, i) => [0, 1].map(k => api('/api/matches/demo/chat', { token: f.token, body: { text: `hi ${i}.${k}` } }))),
    ];
    const results = await Promise.all(work);
    assert.ok(results.slice(10).every((r: any) => r.status === 201));
    assert.equal((await api('/api/matches/demo/chat')).json.messages.length, 10);
    assert.equal((await api('/api/matches/demo/balls?since=0')).json.balls.length, 10);
  });
});

describe('durable restart', () => {
  test('balls, innings, sessions, predictions, points and chat survive; seq continues', async () => {
    const db = await schema();
    const a = await boot(db, { model: allow(), maxOvers: 2 });
    const fan = await a.signup('Durable');
    await a.api('/api/matches/demo/predictions', { token: fan.token, body: { innings: 1, over: 0, bucket: '6–10' } });
    await steps(a.app, [O.four, O.two, O.dot, O.dot, O.dot, O.one, O.six]);
    assert.equal((await a.api('/api/matches/demo/chat', { token: fan.token, body: { text: 'still here?' } })).status, 201);
    const before = (await a.api('/api/matches')).json;
    const ballsBefore = (await a.api('/api/matches/demo/balls?since=0')).json.balls;
    await a.app.close();

    const b = await boot(db, { model: allow(), maxOvers: 2 });
    assert.deepEqual((await b.api('/api/matches')).json, before);
    assert.deepEqual((await b.api('/api/matches/demo/balls?since=0')).json.balls, ballsBefore);
    assert.partialDeepStrictEqual((await b.api('/api/matches/demo/leaderboard')).json.leaderboard, [{ name: 'Durable', points: 10 }]);
    assert.deepEqual((await b.api('/api/matches/demo/chat')).json.messages.map((m: any) => m.text), ['still here?']);
    assert.equal((await b.api('/api/matches/demo/predictions', { token: fan.token, body: { innings: 1, over: 2, bucket: '0–5' } })).status, 409);
    assert.equal((await b.api('/api/auth/logout', { method: 'POST', token: fan.token })).status, 200, 'session survived restart');
    const next = await b.app.step(O.one);
    assert.partialDeepStrictEqual(next, { seq: 8, delivery: '1.2', score: { runs: 14, legal: 8 } });
    assert.equal(next.batter, ballsBefore.at(-1).batter);
    await b.app.close();
  });

  test('seeding is idempotent across restarts', async () => {
    const db = await schema();
    const a = await boot(db, { seed: true, maxOvers: 5 });
    const seeded = (await a.api('/api/matches')).json.matches[0].seq;
    assert.ok(seeded > 0);
    await a.app.close();
    const b = await boot(db, { seed: true, maxOvers: 5 });
    assert.equal((await b.api('/api/matches')).json.matches[0].seq, seeded);
    await b.app.close();
  });

  test('no automatic deliveries when interval is omitted', async () => {
    const { api } = await startApp();
    await new Promise(r => setTimeout(r, 300));
    assert.equal((await api('/api/matches')).json.matches[0].seq, 0);
  });

  test('refuses to reopen a database with a different maxOvers', async () => {
    const db = await schema();
    const a = await boot(db, { maxOvers: 3 });
    await a.app.close();
    await assert.rejects(boot(db, { maxOvers: 4 }), /MAX_OVERS/);
    const again = await boot(db, { maxOvers: 3 });
    await again.app.close();
  });

  test('admin password rotation revokes admin sessions; fans cannot be promoted', async () => {
    const db = await schema();
    const a = await boot(db);
    const token = await a.loginAdmin();
    await a.signup('Fan', 'fan@x.test');
    await a.app.close();

    const rotated = { email: ADMIN.email, password: 'a-brand-new-password' };
    const b = await boot(db, { admin: rotated });
    assert.equal((await b.api('/api/matches/demo/simulate', { method: 'POST', token })).status, 401);
    assert.equal((await b.api('/api/auth/login', { body: ADMIN })).status, 401);
    assert.equal((await b.api('/api/auth/login', { body: rotated })).status, 200);
    await b.app.close();

    await assert.rejects(boot(db, { admin: { email: 'fan@x.test', password: 'long-enough-password' } }), /Refusing to promote/);
  });

  test('unchanged admin password keeps sessions across restart', async () => {
    const db = await schema();
    const a = await boot(db);
    const token = await a.loginAdmin();
    await a.app.close();
    const b = await boot(db);
    assert.equal((await b.api('/api/matches/demo/simulate', { method: 'POST', token })).status, 200);
    await b.app.close();
  });
});
