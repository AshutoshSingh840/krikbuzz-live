import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const runner = fileURLToPath(new URL('../run-postgres.ts', import.meta.url));

function run(file: string) {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };
  const child = spawn(process.execPath, ['--import', 'tsx', runner, file], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', c => { output += String(c); });
  child.stderr.on('data', c => { output += String(c); });
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`runner timed out: ${output}`)); }, 90_000);
    child.once('error', reject);
    child.once('close', code => { clearTimeout(timer); resolve({ code, output }); });
  });
}

test('run-postgres exits 0 for a passing suite and 1 for a failing one', { timeout: 200_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'krikbuzz-runner-'));
  try {
    const pass = join(dir, 'pass.test.ts'), fail = join(dir, 'fail.test.ts');
    const body = (ok: boolean) => `import assert from 'node:assert/strict';
import { test } from 'node:test';
test('${ok ? 'pass' : 'fail'}', () => {
  const url = new URL(process.env.DATABASE_TEST_URL ?? 'missing:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/krikbuzz_test');
  assert.equal(process.env.DATABASE_URL, undefined);
  assert.equal(process.env.LLM_API_KEY, undefined);
  ${ok ? '' : "assert.fail('deliberate failure');"}
});
`;
    await writeFile(pass, body(true));
    await writeFile(fail, body(false));
    const ok = await run(pass);
    assert.equal(ok.code, 0, ok.output);
    assert.match(ok.output, /ℹ pass 1/);
    const bad = await run(fail);
    assert.equal(bad.code, 1, bad.output);
    assert.match(bad.output, /deliberate failure/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
