import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));

// Walks up from this module, so src/db, dist/db and an image that copies only dist plus db/migrations all resolve.
export async function findMigrationsDir(env = process.env): Promise<string> {
  if (env.DB_MIGRATIONS_DIR) return env.DB_MIGRATIONS_DIR;
  for (let dir = here; ; dir = dirname(dir)) {
    const candidate = join(dir, 'db', 'migrations');
    if (await stat(candidate).then(s => s.isDirectory(), () => false)) return candidate;
    if (dirname(dir) === dir) throw new Error(`No db/migrations directory found above ${here}; set DB_MIGRATIONS_DIR`);
  }
}
const LOCK_KEY = 7_204_311_552_001n;
const FILE = /^(\d+)_[A-Za-z0-9_-]+\.sql$/;

export type Migration = { version: string; sql: string; checksum: string };

export async function loadMigrations(dir: string): Promise<Migration[]> {
  const names = (await readdir(dir)).filter(name => FILE.test(name)).sort();
  const numbers = new Set<number>();
  return Promise.all(names.map(async name => {
    const number = Number(FILE.exec(name)![1]);
    if (numbers.has(number)) throw new Error(`Duplicate migration number in ${name}`);
    numbers.add(number);
    const sql = await readFile(join(dir, name), 'utf8');
    return { version: name.slice(0, -4), sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

export async function migrate(pool: pg.Pool, dir: string): Promise<string[]> {
  const migrations = await loadMigrations(dir);
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY.toString()]);
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations(
        version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at BIGINT NOT NULL)`);
      const applied = new Map<string, string>(
        (await client.query('SELECT version, checksum FROM schema_migrations')).rows.map(r => [r.version, r.checksum]));
      const known = new Set(migrations.map(m => m.version));
      const unknown = [...applied.keys()].filter(v => !known.has(v));
      if (unknown.length) throw new Error(`Database has migrations this build does not know: ${unknown.join(', ')}`);
      const ran: string[] = [];
      for (const m of migrations) {
        const checksum = applied.get(m.version);
        if (checksum !== undefined) {
          if (checksum !== m.checksum) throw new Error(`Migration ${m.version} was edited after it was applied`);
          continue;
        }
        await client.query('BEGIN');
        try {
          await client.query(m.sql);
          await client.query('INSERT INTO schema_migrations(version, checksum, applied_at) VALUES($1, $2, $3)', [m.version, m.checksum, Date.now()]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch((e: Error) => { broken = e; });
          throw error;
        }
        ran.push(m.version);
      }
      return ran;
    } finally {
      if (!broken) await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY.toString()]).catch((e: Error) => { broken = e; });
    }
  } finally {
    client.release(broken);
  }
}
