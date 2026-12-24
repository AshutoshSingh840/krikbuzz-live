import { randomBytes } from 'node:crypto';
import pg from 'pg';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function assertDisposableDatabase(env: NodeJS.ProcessEnv = process.env): URL {
  const raw = env.DATABASE_TEST_URL;
  if (!raw) throw new Error('DATABASE_TEST_URL is required; modern tests never fall back to DATABASE_URL.');
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('DATABASE_TEST_URL is not a valid URL.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('DATABASE_TEST_URL must be a postgres:// URL.');
  if (url.search || url.hash) throw new Error('DATABASE_TEST_URL must not carry query parameters; they could override the host or schema.');
  if (!LOOPBACK.has(url.hostname)) throw new Error(`DATABASE_TEST_URL host ${url.hostname || '(socket)'} is not loopback TCP; refusing to run.`);
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!/test/i.test(name)) throw new Error(`DATABASE_TEST_URL database "${name}" must contain "test" to mark it disposable.`);
  if (env.DATABASE_URL && sameDatabase(env.DATABASE_URL, url)) throw new Error('DATABASE_TEST_URL points at the same database as DATABASE_URL.');
  return url;
}

function sameDatabase(other: string, url: URL) {
  try {
    const o = new URL(other);
    return o.hostname === url.hostname && (o.port || '5432') === (url.port || '5432') && o.pathname === url.pathname;
  } catch { return false; }
}

export type TestSchema = { name: string; databaseUrl: string; pool: pg.Pool; drop(): Promise<void> };

export async function createTestSchema(): Promise<TestSchema> {
  const base = assertDisposableDatabase();
  const name = `kb_test_${process.pid}_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base.href });
  await admin.connect();
  try {
    const { rows: [db] } = await admin.query('SELECT current_database() AS name, host(inet_server_addr()) AS addr');
    if (!/test/i.test(db.name)) throw new Error(`Connected database ${db.name} is not a test database.`);
    if (!['127.0.0.1', '::1'].includes(db.addr)) throw new Error(`Connected server address ${db.addr} is not loopback.`);
    await admin.query(`CREATE SCHEMA "${name}"`);
  } finally { await admin.end(); }
  const url = new URL(base.href);
  url.searchParams.set('options', `-c search_path=${name}`);
  const pool = new pg.Pool({ connectionString: url.href, max: 4 });
  return {
    name, databaseUrl: url.href, pool,
    async drop() {
      await pool.end();
      const c = new pg.Client({ connectionString: base.href });
      await c.connect();
      try { await c.query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`); } finally { await c.end(); }
    },
  };
}

export async function tablesIn(pool: pg.Pool, schema: string) {
  const { rows } = await pool.query('SELECT table_name FROM information_schema.tables WHERE table_schema=$1 ORDER BY 1', [schema]);
  return rows.map(r => r.table_name as string);
}
