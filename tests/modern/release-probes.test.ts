import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { provider } from '../../apps/api/src/ai.js';
import { probeProvider } from '../../test-run/provider-probe.js';
import { probeRealtime } from '../../test-run/realtime-probe.js';
import { kindOf, startApp } from './helpers.js';

const built = existsSync(new URL('../../apps/web/dist/index.html', import.meta.url));
const run = promisify(execFile);
const realtimeCli = fileURLToPath(new URL('../../test-run/realtime-probe.ts', import.meta.url));
test('Docker smoke CLI runs with plain Node and a loopback app', {
  skip: !built && !process.env.CI ? 'Run npm run build:web first' : false, timeout: 12_000,
}, async () => {
  assert.ok(built, 'CI must build the React shell');
  const { base } = await startApp({ interval: 125, seed: true });
  const { stdout } = await run(process.execPath, [realtimeCli, '--local-smoke', base], { timeout: 10_000 });
  const report = JSON.parse(stdout);
  assert.equal(report.clients, 1);
  assert.equal(report.samples, 1);
  assert.equal(report.latencyGateMeasured, false);
});

test('release probe on disposable PostgreSQL measures 500 live samples and replays on 10 of 50 sockets', {
  skip: !built && !process.env.CI ? 'Run npm run build:web first' : false, timeout: 15_000,
}, async () => {
  assert.ok(built, 'CI must build the React shell');
  const { base } = await startApp({ interval: 125, seed: true });
  const report = await probeRealtime({ api: base, local: true, clients: 50, clockUncertaintyMs: 0 });
  assert.equal(report.samples, 500);
  assert.equal(report.reconnected, 10);
  assert.ok(report.replayMaxMs! < 1000);
  assert.equal(report.latencyGateMeasured, true);
});

test('release probe rejects insecure public targets and refuses non-loopback local mode', async () => {
  await assert.rejects(probeRealtime({ api: 'http://example.invalid', clients: 50 }), /Use HTTPS/);
  await assert.rejects(probeRealtime({ api: 'https://example.invalid', clients: 1, local: true }), /local mode/);
});

test('release probe fails on gaps, duplicate deliveries, and live ages at or above one second', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/api/health') return res.end('{"status":"ok"}');
    if (req.url === '/api/matches') return res.end('{"matches":[{"seq":10}]}');
    if (req.url === '/') return res.end('<title>KrikBuzz Live</title><script src="/assets/check.js"></script>');
    res.setHeader('content-type', 'text/javascript');
    res.end('');
  });
  const wss = new WebSocketServer({ server });
  let script: Array<{ type: string; seq: number; createdAt?: number }> = [];
  wss.on('connection', socket => {
    socket.send(JSON.stringify({ type: 'ready', seq: 10 }));
    for (const msg of script) socket.send(JSON.stringify({ createdAt: Date.now(), ...msg }));
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const opts = { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, local: true, clients: 1 as const, clockUncertaintyMs: 0 };
    script = [{ type: 'ball', seq: 12 }];
    await assert.rejects(probeRealtime(opts), /expected sequence 11, got 12/);
    script = [{ type: 'ball', seq: 10 }];
    await assert.rejects(probeRealtime(opts), /expected sequence 11, got 10/);
    script = [{ type: 'ball', seq: 11, createdAt: Date.now() - 1000 }];
    await assert.rejects(probeRealtime(opts), /not under 1000 ms/);
  } finally {
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('provider release probe uses six fixed requests through the configured HTTP adapter and rejects implicit fallback', async () => {
  let explicitRefusal = true;
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const { messages, model } = JSON.parse(Buffer.concat(chunks).toString());
    if (req.url !== '/v1/chat/completions' || req.headers.authorization !== 'Bearer mock' || model !== 'mock-model') {
      res.writeHead(400).end(); return;
    }
    const kind = kindOf(messages[0].content);
    const data = JSON.parse(messages[1].content);
    calls.push(kind);
    const content = kind === 'commentary' ? 'B' : kind === 'highlights' ? '3,1,2' :
      kind === 'moderation' ? (data.text.includes('idiot') ? 'BLOCK' : 'ALLOW') :
      data.question.includes('1983') ? (explicitRefusal ? 'unsupported' : null) : 'run_rate';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const env = { LLM_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, LLM_MODEL: 'mock-model', LLM_API_KEY: 'mock' };
    await probeProvider(provider(env));
    assert.deepEqual(calls, ['commentary', 'intent', 'intent', 'moderation', 'moderation', 'highlights']);
    explicitRefusal = false;
    await assert.rejects(probeProvider(provider(env)), /explicitly refuse/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
