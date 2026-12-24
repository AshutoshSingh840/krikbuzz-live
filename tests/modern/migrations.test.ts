import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openStore } from '../../apps/api/src/db/store.js';
import { createTestSchema } from './db.js';

const initial = await readFile(new URL('../../db/migrations/001_initial.sql', import.meta.url), 'utf8');

test('PostgreSQL migrations serialize concurrent opens and roll back a failed migration', async () => {
  const db = await createTestSchema();
  const dir = await mkdtemp(join(tmpdir(), 'krikbuzz-migrations-'));
  try {
    await writeFile(join(dir, '001_initial.sql'), initial);
    const open = () => openStore(db.databaseUrl, 5, { migrationsDir: dir });
    const openings = await Promise.allSettled([open(), open()]);
    await Promise.all(openings.flatMap(r => r.status === 'fulfilled' ? [r.value.close()] : []));
    for (const r of openings) if (r.status === 'rejected') throw r.reason;
    const versions = async () => (await db.pool.query('SELECT version FROM schema_migrations ORDER BY version')).rows.map(r => r.version);
    assert.deepEqual(await versions(), ['001_initial']);

    const next = join(dir, '002_probe.sql');
    await writeFile(next, 'CREATE TABLE test_migration_probe(id INTEGER); SELECT 1 / 0;');
    await assert.rejects(open, { code: '22012' });
    assert.equal((await db.pool.query("SELECT to_regclass('test_migration_probe') AS name")).rows[0].name, null);
    assert.deepEqual(await versions(), ['001_initial']);
    await writeFile(next, 'CREATE TABLE test_migration_probe(id INTEGER);');
    await (await open()).close();
    assert.deepEqual(await versions(), ['001_initial', '002_probe']);

    await writeFile(next, 'CREATE TABLE test_migration_probe(id BIGINT);');
    await assert.rejects(open, /edited after it was applied/);
    await rm(next);
    await assert.rejects(open, /migrations this build does not know/);
  } finally {
    await db.drop();
    await rm(dir, { recursive: true, force: true });
  }
});
