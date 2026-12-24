import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertDisposableDatabase } from './db.js';

const ok = 'postgres://kb:pw@127.0.0.1:5433/krikbuzz_test';

test('accepts a loopback test database', () => {
  assert.equal(assertDisposableDatabase({ DATABASE_TEST_URL: ok }).hostname, '127.0.0.1');
  assert.ok(assertDisposableDatabase({ DATABASE_TEST_URL: 'postgresql://kb@localhost/kb_test' }));
});

test('refuses missing, remote, socket, non-test, live-equal or parameterised URLs', () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{}, /required/],
    [{ DATABASE_URL: ok }, /required/],
    [{ DATABASE_TEST_URL: 'not a url' }, /valid URL/],
    [{ DATABASE_TEST_URL: 'mysql://127.0.0.1/krikbuzz_test' }, /postgres/],
    [{ DATABASE_TEST_URL: 'postgres://kb@db.prod.example.com/krikbuzz_test' }, /not loopback/],
    [{ DATABASE_TEST_URL: 'postgres://kb@10.0.0.5/krikbuzz_test' }, /not loopback/],
    [{ DATABASE_TEST_URL: 'postgres://kb@127.0.0.1/krikbuzz' }, /must contain "test"/],
    [{ DATABASE_TEST_URL: ok, DATABASE_URL: 'postgres://other@127.0.0.1:5433/krikbuzz_test' }, /same database/],
    [{ DATABASE_TEST_URL: `${ok}?options=-c%20search_path%3Dpublic` }, /query parameters/],
    [{ DATABASE_TEST_URL: `${ok}?host=db.prod.example.com` }, /query parameters/],
    [{ DATABASE_TEST_URL: `${ok}?sslmode=disable` }, /query parameters/],
    [{ DATABASE_TEST_URL: 'postgres:///krikbuzz_test' }, /not loopback TCP/],
    [{ DATABASE_TEST_URL: 'postgres://kb@%2Ftmp/krikbuzz_test' }, /not loopback TCP/],
  ];
  for (const [env, err] of cases) assert.throws(() => assertDisposableDatabase(env), err, JSON.stringify(env));
});
