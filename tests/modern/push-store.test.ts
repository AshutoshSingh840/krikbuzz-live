import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import webpush from 'web-push';
import { openStore } from '../../apps/api/src/db/store.js';
import { createWicketPush, type SendPush } from '../../apps/api/src/push.js';
import { createTestSchema } from './db.js';

const vapid = { ...webpush.generateVAPIDKeys(), subject: 'mailto:qa@example.test' };
const sub = () => {
  const pair = createECDH('prime256v1'); pair.generateKeys();
  return { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString('hex')}`, keys: { p256dh: pair.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } } };
};

async function setup(send: SendPush, limits: Parameters<typeof createWicketPush>[0]['limits'] = {}) {
  const schema = await createTestSchema();
  const store = await openStore(schema.databaseUrl, 5);
  await store.run("INSERT INTO users(id,email,name,password,role) VALUES('fan','fan@example.test','Fan','unused','fan')");
  const push = await createWicketPush({ store, vapid, send, limits });
  return { store, push, async close() { push.close(); await push.idle(); await store.close(); await schema.drop(); } };
}

test('concurrent subscriptions obey capacity and evict oldest devices per account', async () => {
  const s = await setup(async () => {}, { perUser: 2, total: 10 });
  try {
    await Promise.all(Array.from({ length: 8 }, () => s.push.subscribe('fan', sub())));
    assert.equal((await s.store.one('SELECT COUNT(*)::int AS n FROM push_subscriptions')).n, 2);
  } finally { await s.close(); }
});

test('push only notifies committed wickets, deduplicates repeats and remembers the watermark after restart', async () => {
  const sent: string[] = [];
  const send: SendPush = async (_target, payload) => { sent.push(payload); };
  const s = await setup(send);
  try {
    await s.push.subscribe('fan', sub());
    s.push.notify({ seq: 999 }); await s.push.idle(); assert.equal(sent.length, 0);
    const { ball } = await s.store.step({ bat: 0, extra: 0, kind: 'wicket' });
    for (let i = 0; i < 8; i++) s.push.notify(ball);
    await s.push.idle(); assert.equal(sent.length, 1);
    s.push.close();
    const restarted = await createWicketPush({ store: s.store, vapid, send });
    try { restarted.notify(ball); await restarted.idle(); assert.equal(sent.length, 1); }
    finally { restarted.close(); await restarted.idle(); }
  } finally { await s.close(); }
});

test('gone endpoints are removed and persistent sender failures expire subscriptions', async () => {
  let statusCode = 410;
  const s = await setup(async () => { throw Object.assign(new Error('local mock'), { statusCode }); }, { maxFailures: 2 });
  try {
    await s.push.subscribe('fan', sub());
    s.push.notify((await s.store.step({ bat: 0, extra: 0, kind: 'wicket' })).ball); await s.push.idle();
    assert.equal((await s.store.one('SELECT COUNT(*)::int AS n FROM push_subscriptions')).n, 0);
    statusCode = 500;
    await s.push.subscribe('fan', sub());
    for (let i = 0; i < 2; i++) { s.push.notify((await s.store.step({ bat: 0, extra: 0, kind: 'wicket' })).ball); await s.push.idle(); }
    assert.equal((await s.store.one('SELECT COUNT(*)::int AS n FROM push_subscriptions')).n, 0);
  } finally { await s.close(); }
});

test('an unresolved sender is time-bounded so shutdown finishes', { timeout: 3000 }, async () => {
  const started = Promise.withResolvers<void>();
  const s = await setup(async () => { started.resolve(); return new Promise(() => {}); }, { timeoutMs: 50 });
  try {
    await s.push.subscribe('fan', sub());
    s.push.notify((await s.store.step({ bat: 0, extra: 0, kind: 'wicket' })).ball);
    await started.promise;
    s.push.close(); await s.push.idle();
  } finally { await s.close(); }
});
