import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.getuid?.() === 0) throw new Error('Run the disposable database as an unprivileged user.');
const probe = createServer();
const port = await new Promise<number>((resolve, reject) => {
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const port = (probe.address() as { port: number }).port;
    probe.close(err => err ? reject(err) : resolve(port));
  });
});
const base = await mkdtemp(join(tmpdir(), 'krikbuzz-pg-'));
const password = randomBytes(18).toString('hex');
const pg = new EmbeddedPostgres({
  port, password, databaseDir: join(base, 'cluster'), persistent: true, authMethod: 'scram-sha-256',
  postgresFlags: ['-h', '127.0.0.1', '-c', 'unix_socket_directories='], onLog: () => {}, onError: err => console.error(err)
});
const env: NodeJS.ProcessEnv = {};
for (const name of ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'QA_CHROME_PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'CI']) {
  if (process.env[name]) env[name] = process.env[name];
}
const args = process.argv.slice(2);
let child: ReturnType<typeof spawn> | undefined;
let started = false;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { interrupted = true; child?.kill(signal); });
await (async () => {
try {
  await pg.initialise();
  await pg.start();
  started = true;
  if (interrupted) process.exitCode = 130;
  else {
    const client = pg.getPgClient('postgres', '127.0.0.1');
    await client.connect();
    try { await client.query('CREATE DATABASE krikbuzz_test'); } finally { await client.end(); }
    env.DATABASE_TEST_URL = `postgresql://postgres:${password}@127.0.0.1:${port}/krikbuzz_test`;
    child = spawn(process.execPath, ['--import', 'tsx', '--test', ...(args.length ? args : ['tests/modern/*.test.ts'])], { env, stdio: 'inherit' });
    process.exitCode = await new Promise<number>((resolve, reject) => {
      child!.once('error', reject);
      child!.once('exit', code => resolve(code ?? 1));
    });
  }
} finally {
  try { if (started) await pg.stop(); }
  finally { await rm(base, { recursive: true, force: true }); }
}

})().catch(error => {
  console.error('Disposable PostgreSQL test run failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
});
// embedded-postgres installs async-exit-hook, whose beforeExit calls exit(0).
// Exit explicitly after teardown so a failed child suite cannot be reported as success.
process.exit(Number(process.exitCode ?? 0));
