import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { GRANITE, graniteEndpoint } from './ai-budget.js';

const usage = `Private operator commands (DATABASE_URL from the environment):
  provision <start UTC ISO timestamp> <duration seconds> <measured remaining neurons> <units per call> --confirmed-free-exclusive
  arm <window UUID> <boot UUID>
  pause <window UUID>
  status <window UUID>
Preserve an untouched 400-neuron reserve. Provision only after confirming the bound and written authorization.`;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const positive = (s: string | undefined) => /^\d{1,5}$/.test(s ?? '') ? Number(s) : NaN;

async function run(db: pg.Client, [command, ...args]: string[]) {
  if (command === 'provision' && args.length === 5 && args[4] === '--confirmed-free-exclusive') {
    const [start, duration, quota, cost] = args;
    const starts = new Date(start);
    const seconds = positive(duration), remaining = positive(quota), units = positive(cost);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(start) || !Number.isFinite(+starts) ||
        starts.toISOString() !== (start.includes('.') ? start : start.replace('Z', '.000Z')) ||
        !(seconds >= 30 && seconds <= 180 && remaining >= 1000 && remaining <= 10000 && units >= 5 && units <= 600)) throw new Error('invalid limits');
    const ends = new Date(+starts + seconds * 1000);
    const endpoint = graniteEndpoint(process.env.LLM_BASE_URL ?? '', GRANITE);
    const total = Math.floor(Math.min(600, remaining - 400) / units);
    // If charge is higher, reduce allocations instead of silently relying on quota.
    const commentary = Math.floor(total * .60), ask = Math.floor(total * (16 / 120)), mod = Math.floor(total * .25);
    const highlights = Math.min(2, total - commentary - ask - mod);
    if (!commentary || !ask || !mod) throw new Error('insufficient budget');
    const rates = [Math.min(commentary, 26), Math.min(ask, 6), Math.min(mod, 12), highlights];
    const id = randomUUID();
    await db.query(`WITH w AS (
      INSERT INTO ai_windows(id, starts_at, ends_at, endpoint, model, total_limit, minute_limit, unit_limit, units_per_call,
        commentary_total,ask_total,moderation_total,highlights_total,commentary_minute,ask_minute,moderation_minute,highlights_minute)
      SELECT $1,$2::timestamptz,$3::timestamptz,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
      WHERE $2::timestamptz>=clock_timestamp() AND $3::timestamptz<=clock_timestamp()+interval '1 hour'
        AND ($2::timestamptz AT TIME ZONE 'UTC')::date=($3::timestamptz AT TIME ZONE 'UTC')::date
      RETURNING id) INSERT INTO ai_window_controls(window_id) SELECT id FROM w RETURNING window_id`,
      [id, starts.toISOString(), ends.toISOString(), endpoint.href, GRANITE, total, rates.reduce((a,b) => a + b, 0), total * units, units,
        commentary, ask, mod, highlights, ...rates]).then(result => { if (result.rowCount !== 1) throw new Error('invalid time'); });
    console.log(`Provisioned disarmed window ${id}.`);
    return;
  }
  const [id, instance] = args;
  if (!uuid.test(id ?? '')) throw new Error('invalid window');
  if (command === 'arm' && args.length === 2 && uuid.test(instance)) {
    const result = await db.query(`UPDATE ai_window_controls c SET instance_id=$2
      FROM ai_windows w, ai_instances i WHERE c.window_id=$1 AND w.id=$1 AND i.id=$2
        AND NOT c.paused AND c.instance_id IS NULL AND w.ends_at>clock_timestamp()`, [id, instance]);
    if (!result.rowCount) throw new Error('window not armable');
    console.log('Armed for the requested boot ID. This grant cannot be transferred.');
  } else if (command === 'pause' && args.length === 1) {
    const result = await db.query('UPDATE ai_window_controls SET paused=true WHERE window_id=$1', [id]);
    if (!result.rowCount) throw new Error('window missing');
    console.log('Paused permanently. Already-dispatched calls may still count.');
  } else if (command === 'status' && args.length === 1) {
    const result = await db.query(`SELECT w.id,w.starts_at,w.ends_at,w.total_limit,w.minute_limit,w.unit_limit,c.paused,
      c.instance_id, count(r.id)::int AS reserved, coalesce(sum(r.units),0)::int AS reserved_units
      FROM ai_windows w JOIN ai_window_controls c ON c.window_id=w.id
      LEFT JOIN ai_reservations r ON r.window_id=w.id WHERE w.id=$1 GROUP BY w.id,c.window_id`, [id]);
    if (!result.rowCount) throw new Error('window missing');
    console.log(JSON.stringify(result.rows[0]));
  } else throw new Error('invalid command');
}

if (process.argv.length === 3 && process.argv[2] === '--help') console.log(usage);
else if (!process.env.DATABASE_URL) { console.error(usage); process.exitCode = 1; }
else {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
  try { await db.connect(); await run(db, process.argv.slice(2)); }
  catch (error) {
    const code = (error as { code?: string } | null)?.code;
    console.error(code && /^[0-9A-Z]{5}$/.test(code) ? `AI operator command failed (${code}).` : 'AI operator command denied. See --help and the runbook.');
    process.exitCode = 1;
  } finally { await db.end(); }
}
