import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp, upgradeStatus } from './helpers.js';

test('split-origin frontend has explicit REST CORS and matching WebSocket origin checks', async () => {
  const origin = 'https://frontend.example.test';
  const { api, wsUrl, base } = await startApp({ origin });
  const preflight = await api('/api/auth/login', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /Authorization/);
  const matches = await api('/api/matches', { headers: { origin } });
  assert.equal(matches.status, 200);
  assert.equal(matches.headers.get('access-control-allow-origin'), origin);
  assert.match(matches.headers.get('vary') ?? '', /Origin/);
  const foreign = await api('/api/matches', { headers: { origin: 'https://other.example.test' } });
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  assert.equal(await upgradeStatus(wsUrl(), { Origin: origin }), 101);
  assert.equal(await upgradeStatus(wsUrl(), { Origin: base }), 403);
});
