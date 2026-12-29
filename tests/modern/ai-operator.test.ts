import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { GRANITE, graniteEndpoint } from '../../apps/api/src/ai-budget.js';
import { findMigrationsDir, migrate } from '../../apps/api/src/db/migrate.js';
import { createTestSchema } from './db.js';

const exec = promisify(execFile);
const entry = fileURLToPath(new URL('../../apps/api/dist/manage-ai.js', import.meta.url));
const base = `https://api.cloudflare.com/client/v4/accounts/${'0'.repeat(32)}/ai/v1`;

test('compiled operator CLI provisions one disarmed window per UTC day and cannot transfer or resume it', {
  timeout: 15_000, skip: !existsSync(entry) && !process.env.CI ? 'Run npm run build first' : false,
}, async () => {
  assert.ok(existsSync(entry), 'build must include the operator tool');
  const db = await createTestSchema();
  const invoke = (...args: string[]) => exec(process.execPath, [entry, ...args], {
    env: { DATABASE_URL: db.databaseUrl, LLM_BASE_URL: base }, timeout: 5_000,
  });
  try {
    await migrate(db.pool, await findMigrationsDir());
    const { rows: [clock] } = await db.pool.query(`SELECT (extract(epoch FROM clock_timestamp())*1000)::bigint AS ms`);
    const start = Number(clock.ms) + 60_000;
    const onSameDay = (a: number, b: number) => Math.floor(a / 86_400_000) === Math.floor(b / 86_400_000);
    const begins = new Date(onSameDay(start, start + 360_000) ? start : Math.ceil(start / 86_400_000) * 86_400_000 + 60_000);
    const args = ['provision', begins.toISOString(), '180', '1000', '5', '--confirmed-free-exclusive'];
    await assert.rejects(invoke(...args.slice(0, -1)), /operator command denied/);
    await assert.rejects(invoke(...args.map(v => v === '1000' ? '999' : v)), /operator command denied/);
    const { stdout } = await invoke(...args);
    const id = stdout.match(/Provisioned disarmed window ([0-9a-f-]+)\./)?.[1];
    assert.ok(id);
    await assert.rejects(invoke(...args.map(v => v === begins.toISOString() ? new Date(+begins + 180_000).toISOString() : v)), /23505/);
    const status = async () => JSON.parse((await invoke('status', id)).stdout);
    const disarmed = await status();
    assert.deepEqual([disarmed.total_limit, disarmed.minute_limit, disarmed.unit_limit, disarmed.reserved, disarmed.reserved_units,
      disarmed.instance_id, disarmed.paused], [120, 46, 600, 0, 0, null, false]);
    const { rows: [window] } = await db.pool.query(`SELECT endpoint, model, commentary_total, ask_total, moderation_total, highlights_total,
      commentary_minute, ask_minute, moderation_minute, highlights_minute FROM ai_windows WHERE id=$1`, [id]);
    assert.deepEqual(Object.values(window), [graniteEndpoint(base, GRANITE).href, GRANITE, 72, 16, 30, 2, 26, 6, 12, 2]);
    const boot = randomUUID(), replacement = randomUUID();
    await assert.rejects(invoke('arm', id, boot), /operator command denied/);
    await db.pool.query('INSERT INTO ai_instances(id) VALUES ($1), ($2)', [boot, replacement]);
    await invoke('arm', id, boot);
    assert.equal((await status()).instance_id, boot);
    await assert.rejects(invoke('arm', id, replacement), /operator command denied/);
    await invoke('pause', id);
    assert.equal((await status()).paused, true);
    await assert.rejects(invoke('arm', id, boot), /operator command denied/);
  } finally { await db.drop(); }
});
