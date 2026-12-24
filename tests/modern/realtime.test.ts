import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import WebSocket from 'ws';
import { realtime } from '../../apps/api/src/realtime.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

async function setup() {
  const rows = Array.from({ length: 150 }, (_, i) => ({ type: 'ball', seq: i + 1 }));
  const entered = deferred<void>(), release = deferred<void>();
  let first = true;
  const server = createServer();
  const live = realtime(server, {
    high: async () => rows.length,
    replay: async (since, limit) => {
      if (first) { first = false; entered.resolve(); await release.promise; }
      return rows.filter(row => row.seq > since).slice(0, limit);
    },
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
  const messages: any[] = [];
  const afterChat = deferred<void>();
  ws.on('message', data => { const event = JSON.parse(String(data)); messages.push(event); if (event.type === 'chat') afterChat.resolve(); });
  const closed = new Promise<number>(resolve => ws.once('close', resolve));
  ws.on('error', () => {});
  return {
    rows, entered, release, live, ws, messages, afterChat, closed,
    async close() {
      release.resolve();
      live.close();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}

test('auxiliary events queue during replay and do not duplicate balls at the live boundary', { timeout: 5000 }, async () => {
  const s = await setup();
  try {
    await s.entered.promise;
    s.live.publish({ type: 'chat', message: { id: 1, text: 'during replay' } });
    // Commit and publish while the socket is replaying, before switching it to live.
    s.rows.push({ type: 'ball', seq: 151 });
    s.live.publish(s.rows.at(-1)!);
    s.release.resolve();
    await s.afterChat.promise;
    assert.deepEqual(s.messages.filter(m => m.type === 'ball').map(m => m.seq), Array.from({ length: 151 }, (_, i) => i + 1));
    assert.deepEqual(s.messages.slice(-2), [
      { type: 'ready', seq: 151 }, { type: 'chat', message: { id: 1, text: 'during replay' } },
    ]);
  } finally { await s.close(); }
});

test('a replaying socket exceeding its bounded auxiliary queue reconnects instead of losing events silently', { timeout: 5000 }, async () => {
  const s = await setup();
  try {
    await s.entered.promise;
    for (let i = 0; i < 129; i++) s.live.publish({ type: 'chat', message: { id: i } });
    assert.equal(await s.closed, 1013);
  } finally { await s.close(); }
});
