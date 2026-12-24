import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStore } from '../../apps/api/src/db/store.js';
import { createTestSchema } from './db.js';

test('PostgreSQL match row serializes independent stores and transaction rollback leaves no sequence hole', async () => {
  const db = await createTestSchema();
  const stores: Awaited<ReturnType<typeof openStore>>[] = [];
  try {
    stores.push(await openStore(db.databaseUrl, 50), await openStore(db.databaseUrl, 50));
    const balls = await Promise.all(Array.from({ length: 30 }, (_, i) => stores[i % 2].step({ bat: 1, extra: 0, kind: 'runs' })));
    assert.deepEqual(balls.map(r => r.ball.seq).sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i + 1));
    const replay = await stores[0].replay(0);
    assert.deepEqual(replay.map(b => b.score.runs), Array.from({ length: 30 }, (_, i) => i + 1));
    await assert.rejects(stores[0].tx(async q => { await q.run("UPDATE match_state SET seq=seq+1 WHERE id='demo'"); throw new Error('rollback'); }), /rollback/);
    assert.equal((await stores[1].step({ bat: 0, extra: 0, kind: 'runs' })).ball.seq, 31);
    assert.equal(typeof (await stores[0].one('SELECT COUNT(*) AS n FROM deliveries')).n, 'number');
    await assert.rejects(stores[0].one('SELECT 9007199254740992::bigint AS n'), /safe JSON integer/);
  } finally { await Promise.all(stores.map(store => store.close())); await db.drop(); }
});

test('PostgreSQL chat reservation atomically limits parallel attempts and releases the sliding window', async () => {
  const db = await createTestSchema();
  const store = await openStore(db.databaseUrl, 5);
  try {
    await store.run("INSERT INTO users(id,email,name,password,role) VALUES('fan','fan@example.test','Fan','unused','fan')");
    const now = Date.now();
    const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => store.reserveChat('fan', now)));
    assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 5);
    assert.ok(attempts.filter(r => r.status === 'rejected').every(r => r.status === 'rejected' && r.reason.status === 429));
    await store.reserveChat('fan', now + 10_001);
    assert.equal((await store.one('SELECT COUNT(*)::int AS n FROM chat_attempts')).n, 1);
  } finally { await store.close(); await db.drop(); }
});
