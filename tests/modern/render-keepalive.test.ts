import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import worker, { checkRenderHealth } from '../../deploy/render-keepalive/worker.js';

const env = { RENDER_ORIGIN: 'https://krikbuzz-staging.onrender.com' };

test('keepalive Worker schedules one read-only, uncached request every ten minutes with no public route', async () => {
  const config = await readFile(new URL('../../deploy/render-keepalive/wrangler.toml', import.meta.url), 'utf8');
  assert.match(config, /^crons = \["\*\/10 \* \* \* \*"\]$/m);
  assert.match(config, /^workers_dev = false$/m);
  assert.match(config, /^preview_urls = false$/m);
  assert.equal('fetch' in worker, false);
  let calls = 0;
  await checkRenderHealth({ RENDER_ORIGIN: `${env.RENDER_ORIGIN}/` }, async (input, init) => {
    calls++;
    assert.equal(String(input), `${env.RENDER_ORIGIN}/api/health`);
    assert.equal(init?.method, 'GET');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.redirect, 'manual');
    assert.ok(init?.signal instanceof AbortSignal);
    assert.deepEqual(init?.headers, { Accept: 'application/json' });
    return Response.json({ status: 'ok' });
  });
  assert.equal(calls, 1);
});

test('keepalive Worker fails closed on missing bindings and non-Render origins', async () => {
  const unexpectedFetch: typeof fetch = async () => assert.fail('No network request expected');
  for (const RENDER_ORIGIN of [undefined, 'http://demo.onrender.com', 'https://demo.onrender.com.evil.test',
    'https://demo.onrender.com:8443', 'https://user@demo.onrender.com', 'https://demo.onrender.com/api',
    'https://demo.onrender.com/?q=1', 'https://demo.onrender.com#other']) {
    await assert.rejects(checkRenderHealth({ RENDER_ORIGIN }, unexpectedFetch), /Set RENDER_ORIGIN/);
  }
  await assert.rejects(worker.scheduled({}, {}), /Set RENDER_ORIGIN/);
});

test('keepalive Worker reports failed health checks and does not retry or follow redirects', async () => {
  const responses = [new Response('', { status: 302, headers: { Location: 'https://example.invalid' } }),
    new Response('Starting', { status: 200 }), Response.json({ status: 'unavailable' }, { status: 503 }),
    Response.json({ status: 'unavailable' })];
  for (const response of responses) {
    let calls = 0;
    await assert.rejects(checkRenderHealth(env, async () => { calls++; return response; }), /Render .*health/);
    assert.equal(calls, 1);
  }
  await assert.rejects(checkRenderHealth(env, async () => { throw new Error('connection failed'); }), /connection failed/);
});
