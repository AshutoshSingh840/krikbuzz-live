import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientKeys, normalizeIp, parseTrustedProxies } from '../../apps/api/src/auth-limits.js';

test('client rate keys normalize mapped IPv4 and group IPv6 by subscriber /64', () => {
  assert.equal(normalizeIp('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(normalizeIp('::FFFF:7f00:1'), '127.0.0.1');
  const direct = clientKeys();
  assert.equal(direct('203.0.113.8', '127.0.0.1'), '127.0.0.1');
  assert.equal(direct(undefined, '2001:db8:1:2::1'), direct(undefined, '2001:db8:1:2::ffff'));
  assert.notEqual(direct(undefined, '2001:db8:1:2::1'), direct(undefined, '2001:db8:1:3::1'));
});

test('forwarded client addresses require an exact trusted peer and a single valid IP', () => {
  const key = clientKeys(parseTrustedProxies('127.0.0.1, ::1'));
  assert.equal(key('203.0.113.8', '::ffff:127.0.0.1'), '203.0.113.8');
  assert.equal(key('203.0.113.8', '192.0.2.1'), '192.0.2.1');
  for (const header of ['203.0.113.8, 203.0.113.9', 'nonsense', '']) assert.equal(key(header, '127.0.0.1'), '127.0.0.1');
  assert.throws(() => clientKeys(['127.0.0.0/8']), /exact IP/);
});
