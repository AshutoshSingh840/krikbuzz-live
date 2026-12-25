import pg from 'pg';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Model } from './ai.js';

export const FEATURES = ['commentary', 'ask', 'moderation', 'highlights'] as const;
export type Feature = typeof FEATURES[number];
export const GRANITE = '@cf/ibm-granite/granite-4.0-h-micro';
export const BODY_BYTES = 2048;
const REPLY_BYTES = 64 * 1024;
const PERMIT_MS = 100;
const CALL_DEADLINE_MS = 2400;
export const completionPath = '/chat/completions';
export function graniteEndpoint(base: string, model: string) {
  if (model !== GRANITE || !/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1\/?$/.test(base)) {
    throw new Error('Capped AI requires the pinned Workers AI Granite endpoint.');
  }
  return new URL(base.replace(/\/$/, '') + completionPath);
}

type Pin = { endpoint: string; model: string };
type Permit = { remainingMs: number };
type Gate = { reserve(feature: Feature): Promise<Permit | null>; pause(): Promise<void> };

export function createBudget(databaseUrl: string, instance: string, pin: Pin) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 250,
    statement_timeout: 150, lock_timeout: 60, idle_in_transaction_session_timeout: 500, query_timeout: 275 });
  pool.on('error', () => console.error('AI quota storage disconnected.'));
  let paused = false;
  let closed = false;
  // A process can only use the active window explicitly granted to its unique boot ID.
  return {
    async register() { await pool.query('INSERT INTO ai_instances(id) VALUES ($1)', [instance]); },
    async reserve(feature: Feature): Promise<Permit | null> {
      if (paused || closed || !FEATURES.includes(feature)) return null;
      let db: pg.PoolClient | undefined;
      let discard = false;
      try {
        db = await pool.connect();
        await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        await db.query('SET LOCAL synchronous_commit = on');
        // The control-row lock serializes admission and pause across pool clients.
        const locked = await db.query(`SELECT w.id FROM ai_windows w JOIN ai_window_controls c ON c.window_id=w.id
          WHERE c.instance_id=$1 AND NOT c.paused AND w.endpoint=$2 AND w.model=$3
            AND w.starts_at<=clock_timestamp() AND w.ends_at>clock_timestamp() FOR UPDATE OF c`, [instance, pin.endpoint, pin.model]);
        if (!locked.rowCount || paused || closed) { await db.query('ROLLBACK'); return null; }
        const began = performance.now();
        // Take DB time after obtaining the lock. Include time both to invoke the request and for DNS/TLS before bytes go out.
        const result = await db.query(`WITH t AS MATERIALIZED (SELECT clock_timestamp() AS now),
          totals AS (SELECT count(*) n, count(*) FILTER (WHERE feature=$2) f, coalesce(sum(units),0) u
                     FROM ai_reservations WHERE window_id=$1),
          recent AS (SELECT count(*) n, count(*) FILTER (WHERE feature=$2) f
                     FROM ai_reservations,t WHERE admitted_at>t.now-interval '62.500 seconds')
          INSERT INTO ai_reservations(window_id,feature,admitted_at,units)
          SELECT w.id,$2,t.now,w.units_per_call FROM ai_windows w, t, totals, recent
          WHERE w.id=$1 AND t.now>=w.starts_at AND t.now+interval '2.4 seconds'<w.ends_at
            AND totals.n<w.total_limit AND recent.n<w.minute_limit AND totals.u+w.units_per_call<=w.unit_limit
            AND totals.f<w.${feature}_total AND recent.f<w.${feature}_minute
          RETURNING extract(epoch from ((SELECT ends_at FROM ai_windows WHERE id=$1)-admitted_at))*1000 AS remaining`, [locked.rows[0].id, feature]);
        await db.query('COMMIT');
        if (!result.rowCount || closed || paused) return null;
        const remainingMs = Math.min(PERMIT_MS, Number(result.rows[0].remaining) - CALL_DEADLINE_MS) - (performance.now() - began);
        return Number.isFinite(remainingMs) && remainingMs > 0 ? { remainingMs } : null;
      } catch {
        // A timeout can leave COMMIT's result unknown. Discard the connection and never send.
        discard = true;
        return null;
      } finally { db?.release(discard); }
    },
    async pause() {
      paused = true;
      await pool.query('UPDATE ai_window_controls SET paused=true WHERE instance_id=$1 AND NOT paused', [instance]);
    },
    async close() { closed = true; await pool.end(); },
  };
}

type Config = { endpoint: URL; model: string; token: string };
export async function postOnce(endpoint: URL, token: string, body: Buffer, signal: AbortSignal): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const request = endpoint.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(endpoint, { method: 'POST', agent: false, rejectUnauthorized: true, signal,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': body.length } }, res => {
      res.on('error', reject);
      const status = res.statusCode ?? 0;
      if (status !== 200) { resolve({ status, text: '' }); res.destroy(); return; }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes <= REPLY_BYTES) chunks.push(chunk);
        else { reject(new Error('Oversized AI reply.')); res.destroy(); }
      });
      res.on('aborted', () => reject(new Error('Incomplete AI reply.')));
      res.on('end', () => resolve({ status, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

export function payload(model: string, system: string, data: unknown) {
  return Buffer.from(JSON.stringify({ model, temperature: 0, max_tokens: 60,
    messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(data) }] }));
}
export function completion(raw: string) {
  const text: unknown = JSON.parse(raw).choices?.[0]?.message?.content;
  return typeof text === 'string' ? text.trim() : null;
}

export function createCappedModel(config: Config, gate: Gate) {
  const endpoint = new URL(config.endpoint.href);
  const shutdown = new AbortController();
  const active = new Set<Feature>();
  let stopped = false;
  const model: Model = async (system, data, timeout = CALL_DEADLINE_MS, feature) => {
    if (!feature || !FEATURES.includes(feature) || stopped || active.has(feature) || !Number.isSafeInteger(timeout) || timeout < 1) return null;
    active.add(feature);
    const start = performance.now();
    const deadline = Math.min(timeout, CALL_DEADLINE_MS);
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(deadline)]);
    try {
      const body = payload(config.model, system, data);
      if (body.length > BODY_BYTES) return null;
      const permit = await gate.reserve(feature);
      const received = performance.now();
      if (!permit || !Number.isFinite(permit.remainingMs) || stopped || signal.aborted || received - start >= deadline) return null;
      // No asynchronous step between the last monotonic deadline check and the single dispatch.
      if (performance.now() - received >= permit.remainingMs) return null;
      const reply = await postOnce(endpoint, config.token, body, signal);
      if ([401, 403, 429].includes(reply.status)) {
        stop();
        void gate.pause().catch(() => console.error('AI paused locally; quota pause could not be persisted.'));
        return null;
      }
      if (reply.status !== 200 || signal.aborted || performance.now() - start >= deadline) return null;
      return completion(reply.text);
    } catch { return null; }
    finally { active.delete(feature); }
  };
  function stop() { stopped = true; shutdown.abort(); }
  return { model, stop };
}
