import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const liveBalls = 5;
const missedBalls = 3;
const limitMs = 1000;
const loopback = new Set(['127.0.0.1', '[::1]']);

function origin(raw: string, allowLocal: boolean) {
  const url = new URL(raw);
  assert.ok(raw === url.origin, 'Use an exact origin without credentials, path, or trailing slash');
  assert.ok(allowLocal ? url.protocol === 'http:' && loopback.has(url.hostname) : url.protocol === 'https:',
    'Use HTTPS, or explicit local mode with a loopback HTTP origin');
  return url;
}

type Session = {
  socket: WebSocket;
  cursor: number;
  ready?: number;
  readyMs?: number;
  live: Map<number, number>;
  stopping?: boolean;
};
type Options = {
  api: string;
  frontend?: string;
  clients: 1 | 50;
  local?: boolean;
  clockUncertaintyMs?: number;
};

export async function probeRealtime(opts: Options) {
  const api = origin(opts.api, !!opts.local);
  const front = origin(opts.frontend ?? opts.api, !!opts.local);
  const clock = opts.clockUncertaintyMs;
  assert.ok(clock === undefined || (Number.isFinite(clock) && clock >= 0 && clock < limitMs),
    'Clock uncertainty must be a measured bound from 0 to less than 1000 ms');
  const deadline = AbortSignal.timeout(opts.clients === 50 ? 65_000 : 15_000);
  const changed = new EventEmitter();
  const sockets: Session[] = [];
  let failure: Error | undefined;
  function fail(message: string) {
    failure ??= new Error(message);
    changed.emit('change');
  }
  async function waitFor(label: string, done: () => boolean) {
    for (;;) {
      if (failure) throw failure;
      if (done()) return;
      try { await once(changed, 'change', { signal: deadline }); }
      catch { throw new Error(`Timed out waiting for ${label}`); }
    }
  }
  function open(since: number) {
    const url = new URL('/ws?matchId=demo', api);
    url.protocol = api.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('since', String(since));
    const start = performance.now();
    const socket = new WebSocket(url, { origin: front.origin, handshakeTimeout: 6000, maxPayload: 512 * 1024 });
    const c: Session = { socket, cursor: since, live: new Map() };
    const id = sockets.push(c);
    socket.on('error', () => { if (!c.stopping) fail(`Socket ${id}: failed to connect or receive data`); });
    socket.on('close', code => { if (!c.stopping) fail(`Socket ${id}: closed early (${code})`); });
    socket.on('message', raw => {
      const arrival = Date.now();
      if (c.stopping || failure) return;
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type !== 'ball' && msg.type !== 'ready') return;
        assert.ok(Number.isSafeInteger(msg.seq) && msg.seq >= 0, 'invalid sequence');
        if (msg.type === 'ready') {
          assert.equal(c.ready, undefined, 'duplicate ready');
          assert.equal(msg.seq, c.cursor, 'ready skipped replay or had the wrong cursor');
          c.cursor = c.ready = msg.seq;
          c.readyMs = performance.now() - start;
        } else {
          assert.equal(msg.seq, c.cursor + 1, `expected sequence ${c.cursor + 1}, got ${msg.seq}`);
          assert.ok(Number.isSafeInteger(msg.createdAt) && msg.createdAt > 0, 'missing delivery timestamp');
          c.cursor = msg.seq;
          if (c.ready !== undefined) c.live.set(msg.seq, arrival - msg.createdAt);
        }
        changed.emit('change');
      } catch (err) { fail(`Socket ${id}: ${err instanceof Error ? err.message : 'invalid frame'}`); }
    });
    return c;
  }
  function stop(c: Session) {
    c.stopping = true;
    c.socket.terminate();
  }
  async function get(url: URL) {
    const res = await fetch(url, { redirect: 'error', signal: deadline });
    assert.equal(res.status, 200, `GET ${url.pathname}`);
    return res;
  }
  const samples: number[] = [];
  async function sample(group: Session[], count: number) {
    const first = Math.max(...group.map(c => c.ready!)) + 1;
    const last = first + count - 1;
    await waitFor(`live sequence ${first}–${last} on ${group.length} sockets`, () => group.every(c => c.live.has(last)));
    for (const c of group) for (let seq = first; seq <= last; seq++) {
      const age = c.live.get(seq)!;
      assert.ok(Number.isFinite(age), `missing live sample for sequence ${seq}`);
      if (clock !== undefined) {
        assert.ok(age >= -clock, `Clock difference exceeded the supplied bound at sequence ${seq}`);
        assert.ok(age + clock < limitMs, `Sequence ${seq}: ${age} ms observed + ${clock} ms clock uncertainty is not under 1000 ms`);
      }
      samples.push(age);
    }
  }

  try {
    const health = await get(new URL('/api/health', api));
    assert.equal((await health.json()).status, 'ok', 'database health response');
    const html = await (await get(new URL('/', front))).text();
    assert.match(html, /<title>KrikBuzz Live/i);
    const asset = html.match(/src="(\/assets\/[^"\s]+\.js)"/)?.[1];
    assert.ok(asset, 'The React shell must reference a built bundle');
    const bundle = await get(new URL(asset, front));
    assert.match(bundle.headers.get('content-type') ?? '', /javascript/i);
    await bundle.body?.cancel();

    const snapshot = await (await get(new URL('/api/matches', api))).json();
    const cursor = snapshot.matches?.[0]?.seq;
    assert.ok(Number.isSafeInteger(cursor) && cursor >= 9, 'Production demo snapshot must be seeded');
    const group = Array.from({ length: opts.clients }, () => open(cursor));
    await waitFor('initial ready', () => group.every(c => c.ready !== undefined));
    await sample(group, opts.clients === 50 ? liveBalls : 1);
    let replayMaxMs: number | undefined;
    if (opts.clients === 50) {
      const resuming = group.slice(0, 10);
      const observers = group.slice(10);
      const cursors = resuming.map(c => c.cursor!);
      // Wait for the old sockets to close before replacing them, even on a slow host.
      await Promise.all(resuming.map(c => {
        const closed = new Promise<void>(resolve => c.socket.once('close', () => resolve()));
        stop(c);
        return closed;
      }));
      const through = Math.max(...cursors) + missedBalls;
      await waitFor(`the ${missedBalls} intentionally missed balls`, () => observers.every(c => c.cursor! >= through));
      const returned = cursors.map(open);
      await waitFor('ordered replay and ready on 10 returning clients', () => returned.every(c => c.ready !== undefined));
      assert.ok(returned.every(c => c.ready! >= through), 'each client must replay all deliberately missed balls before ready');
      replayMaxMs = Math.max(...returned.map(c => c.readyMs!));
      assert.ok(replayMaxMs < limitMs, `Slow reconnect including handshake and replay: ${replayMaxMs.toFixed(1)} ms`);
      await sample([...observers, ...returned], liveBalls);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    return {
      clients: opts.clients, reconnected: opts.clients === 50 ? 10 : 0, samples: samples.length, replayMaxMs,
      deliveryAgeMs: { p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1], max: sorted.at(-1) },
      clockUncertaintyMs: clock, latencyGateMeasured: clock !== undefined,
    };
  } finally {
    for (const c of sockets) stop(c);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, api, frontend = api, clock, ...extra] = process.argv.slice(2);
  if (!api || extra.length || !['--local-smoke', '--authorized-50'].includes(mode) || (clock !== undefined && !clock.trim()) || (mode === '--local-smoke' && process.argv.length !== 4)) {
    console.error('Usage: node test-run/realtime-probe.ts --local-smoke <loopback-origin>\n       node test-run/realtime-probe.ts --authorized-50 <https-api-origin> [https-frontend-origin] [clock-uncertainty-ms]');
    process.exitCode = 1;
  } else {
    const local = mode === '--local-smoke';
    try {
      const report = await probeRealtime({ api, frontend, local, clients: local ? 1 : 50,
        clockUncertaintyMs: clock === undefined ? undefined : Number(clock) });
      console.log(JSON.stringify(report, null, 2));
      if (!local && !report.latencyGateMeasured) {
        console.warn('Delivery age is unverified without a measured host/client clock bound; the end-to-end release gate remains open.');
        process.exitCode = 2;
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'Release probe failed');
      process.exitCode = 1;
    }
  }
}
