import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { O, connect, startApp, tick, until, type Client } from './helpers.js';
import type { Outcome } from '../../apps/api/src/cricket.js';

const cycle: Outcome[] = [O.one, O.dot, O.four, O.wide, O.two, O.six, O.wicket, O.noBall, O.one];
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };

function gaps(seqs: number[], from: number, to: number) {
  const want = Array.from({ length: to - from }, (_, k) => from + k + 1);
  return seqs.length === want.length && seqs.every((s, k) => s === want[k]) ? null : `expected ${from + 1}..${to}, got ${seqs.length} [${seqs.slice(0, 3)}..${seqs.slice(-3)}]`;
}

describe('WebSocket fan-out', () => {
  test('gap checker detects missing, duplicated and reordered balls', () => {
    assert.equal(gaps([1, 2, 3], 0, 3), null);
    assert.ok(gaps([1, 3], 0, 3));
    assert.ok(gaps([1, 2, 2, 3], 0, 3));
    assert.ok(gaps([1, 3, 2], 0, 3));
  });

  test('50 clients receive every ball in order; 10 reconnect gap-free', { timeout: 60_000 }, async () => {
    const { app, wsUrl } = await startApp({ maxOvers: 50 });
    const fans = Array.from({ length: 50 }, () => ({ seqs: [] as number[], conns: [] as Client[] }));
    const attach = (f: typeof fans[number], since?: number) => {
      const c = connect(wsUrl(since));
      c.ws.on('message', d => { const m = JSON.parse(String(d)); if (m.type === 'ball') f.seqs.push(m.seq); });
      f.conns.push(c);
      return c;
    };
    const ready = await Promise.all(fans.map(f => attach(f).ready));
    assert.ok(ready.every(s => s === 0));
    const sentAt = new Map<number, number>();
    const total = 40;
    let reconnected = 0;
    for (let i = 0; i < total; i++) {
      if (i === 15) void Promise.all(fans.slice(0, 10).map(async (f, k) => {
        const old = f.conns.at(-1)!;
        old.ws.close();
        await old.closed;
        if (k % 3 === 0) await tick(60);
        await attach(f, f.seqs.at(-1) ?? 0).ready;
        reconnected++;
      }));
      const t = performance.now();
      const ball = await app.step(cycle[i % cycle.length]);
      sentAt.set(ball.seq, t);
      await tick(20);
    }
    await until(() => reconnected === 10 && fans.every(f => f.seqs.length >= total), 10_000);
    await tick(100);
    const problems = fans.map((f, i) => { const g = gaps(f.seqs, 0, total); return g && `client ${i}: ${g}`; }).filter(Boolean);
    assert.deepEqual(problems, []);
    const latency = fans.slice(10).flatMap(f => f.conns[0].balls.map(b => b.__receivedAt - sentAt.get(b.seq)!));
    console.log(`fanout p50=${pct(latency, 0.5).toFixed(1)}ms p95=${pct(latency, 0.95).toFixed(1)}ms max=${Math.max(...latency).toFixed(1)}ms`);
    assert.ok(pct(latency, 0.95) < 250, `p95 ${pct(latency, 0.95)}ms`);
    assert.ok(Math.max(...latency) < 1000, 'every delivery under one second locally');
    for (const f of fans) f.conns.at(-1)!.ws.close();
  });

  test('reconnect after >64 missed balls replays all of them in order, then goes live', { timeout: 60_000 }, async () => {
    const { app, wsUrl, api } = await startApp({ maxOvers: 50 });
    for (let i = 0; i < 5; i++) await app.step(O.one);
    const missed = 150;
    for (let i = 0; i < missed; i++) await app.step(cycle[i % cycle.length]);
    const t0 = performance.now();
    const c = connect(wsUrl(5));
    const readySeq = await c.ready;
    const ms = performance.now() - t0;
    assert.equal(readySeq, 5 + missed);
    assert.equal(gaps(c.balls.map(b => b.seq), 5, 5 + missed), null);
    const readyIndex = c.messages.findIndex(m => m.type === 'ready');
    assert.equal(c.messages.slice(0, readyIndex).filter(m => m.type === 'ball').length, missed, 'replay precedes ready');
    const stored = (await api('/api/matches/demo/balls?since=5&limit=1000')).json.balls;
    assert.deepEqual(c.balls.map(({ __receivedAt, ...b }) => b), stored);
    const live = await app.step(O.one);
    assert.equal((await c.waitFor(m => m.type === 'ball' && m.seq === live.seq)).seq, 5 + missed + 1);
    assert.equal(new Set(c.balls.map(b => b.seq)).size, c.balls.length, 'no duplicates across replay/live boundary');
    console.log(`replay ${missed} balls in ${ms.toFixed(0)}ms`);
    c.ws.close();
  });

  test('balls committed during a long replay are delivered once, in order', { timeout: 60_000 }, async () => {
    const { app, wsUrl } = await startApp({ maxOvers: 50 });
    for (let i = 0; i < 130; i++) await app.step(cycle[i % cycle.length]);
    const c = connect(wsUrl(0));
    const extra = Promise.all(Array.from({ length: 10 }, () => app.step(O.dot)));
    await c.ready;
    await extra;
    await until(() => c.balls.length >= 140, 5000);
    await tick(50);
    assert.equal(gaps(c.balls.map(b => b.seq), 0, 140), null);
    c.ws.close();
  });

  test('client-sent messages close the socket (receive-only)', async () => {
    const { wsUrl } = await startApp();
    const c = connect(wsUrl());
    await c.ready;
    c.ws.send('hello');
    assert.equal((await c.closed).code, 1008);
  });
});
