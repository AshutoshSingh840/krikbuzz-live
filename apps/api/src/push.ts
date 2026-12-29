import { createECDH, createHash } from 'node:crypto';
import webpush from 'web-push';
import { fail } from './http.js';
import { wicketText } from './cricket.js';
import type { Store } from './db/store.js';

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };
export type PushTarget = { endpoint: string; keys: { p256dh: string; auth: string } };
export type PushOptions = { TTL: number; urgency: 'high'; timeout: number; vapidDetails: VapidConfig };
export type SendPush = (target: PushTarget, payload: string, options: PushOptions) => Promise<unknown>;
export type WicketPush = Awaited<ReturnType<typeof createWicketPush>>;
export const PUSH_LIMITS = { perUser: 5, total: 10_000, concurrency: 8, queuedDeliveries: 20_000, maxFailures: 5, timeoutMs: 10_000, ttlSeconds: 600 };
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/, /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/];
const base64url = /^[A-Za-z0-9_-]+={0,2}$/;
export function pushEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1024) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
  return PUSH_HOSTS.some(host => host.test(url.hostname)) ? url.href : null;
}
const decoded = (value: unknown, bytes: number) => typeof value === 'string' && value.length <= 128 && base64url.test(value) && Buffer.from(value, 'base64url').length === bytes ? Buffer.from(value, 'base64url') : null;
function checkVapid(vapid: VapidConfig) {
  let https = false;
  try { const url = new URL(vapid.subject); https = url.protocol === 'https:' && url.hostname !== 'localhost'; } catch {}
  if (!/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vapid.subject) && !https) throw new Error('VAPID_SUBJECT must be a mailto: address or a public https: URL');
  const pub = decoded(vapid.publicKey, 65), priv = decoded(vapid.privateKey, 32);
  if (!pub || pub[0] !== 4 || !priv) throw new Error('VAPID keys must be base64url P-256 keys (use npm exec -- web-push generate-vapid-keys)');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(priv);
  if (!ecdh.getPublicKey().equals(pub)) throw new Error('VAPID_PUBLIC_KEY does not match VAPID_PRIVATE_KEY');
}
const digest = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');
const clip = (value: unknown, max: number) => String(value ?? '').slice(0, max);

export async function createWicketPush(opts: { store: Store; vapid?: VapidConfig; send?: SendPush; clock?: () => number; limits?: Partial<typeof PUSH_LIMITS> }) {
  const { store, vapid } = opts;
  const clock = opts.clock ?? Date.now;
  const limits = { ...PUSH_LIMITS, ...opts.limits };
  const send: SendPush = opts.send ?? ((target, payload, options) => webpush.sendNotification(target, payload, options));
  if (vapid) checkVapid(vapid);
  const queue: { payload: string; ids: string[] }[] = [];
  let queued = 0, active = 0, closed = false, preparations = 0;
  let notifyQueue = Promise.resolve();
  let idleWaiters: (() => void)[] = [];
  const settle = () => {
    if (active || queued || preparations) return;
    for (const resolve of idleWaiters) resolve();
    idleWaiters = [];
  };

  async function subscribe(userId: string, body: Record<string, unknown>) {
    if (!vapid || closed) fail(503, 'Wicket alerts are not configured.');
    const sub = body.subscription as Record<string, any> | undefined;
    if (!sub || typeof sub !== 'object' || Array.isArray(sub)) fail(400, 'Provide a push subscription.');
    const endpoint = pushEndpoint(sub.endpoint);
    if (!endpoint) fail(400, 'This browser push service is not supported.');
    const p256dh = decoded(sub.keys?.p256dh, 65), auth = decoded(sub.keys?.auth, 16);
    if (!p256dh || p256dh[0] !== 4 || !auth) fail(400, 'Push subscription keys are invalid.');
    const expires = sub.expirationTime ?? null;
    if (expires !== null && (typeof expires !== 'number' || !Number.isSafeInteger(expires) || expires <= clock())) fail(400, 'Push subscription has expired.');
    const id = digest(endpoint), now = clock();
    await store.tx(async q => {
      // Serialize capacity and per-user eviction with other subscriptions and wicket preparation.
      await q.one("SELECT 1 FROM push_state WHERE key='lastWicketSeq' FOR UPDATE");
      await q.run('DELETE FROM push_subscriptions WHERE expires IS NOT NULL AND expires<=$1', now);
      const existing = await q.one('SELECT user_id FROM push_subscriptions WHERE id=$1', id);
      if (!existing && (await q.one('SELECT COUNT(*)::int AS n FROM push_subscriptions')).n >= limits.total) fail(503, 'Wicket alerts are full right now. Try again later.');
      await q.run(`INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,expires,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,expires=excluded.expires,created_at=excluded.created_at,failures=0`, id, userId, endpoint, sub.keys.p256dh, sub.keys.auth, expires, now);
      await q.run(`DELETE FROM push_subscriptions WHERE user_id=$1 AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id=$1 ORDER BY created_at DESC,insert_order DESC LIMIT $2)`, userId, limits.perUser);
    });
    return { subscribed: true as const };
  }
  async function unsubscribe(userId: string, body: Record<string, unknown>) {
    const endpoint = typeof body.endpoint === 'string' && body.endpoint.length <= 1024 ? body.endpoint : null;
    if (!endpoint) fail(400, 'Provide the push endpoint to remove.');
    if (!closed) await store.run('DELETE FROM push_subscriptions WHERE id=$1 AND user_id=$2', digest(pushEndpoint(endpoint) ?? endpoint), userId);
    return { subscribed: false as const };
  }

  async function deliver(id: string, payload: string) {
    const row = await store.one('SELECT endpoint,p256dh,auth,expires FROM push_subscriptions WHERE id=$1', id);
    if (!row || closed) return;
    if ((row.expires !== null && row.expires <= clock()) || !pushEndpoint(row.endpoint)) { await store.run('DELETE FROM push_subscriptions WHERE id=$1', id); return; }
    let status = 0, timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        send({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, { TTL: limits.ttlSeconds, urgency: 'high', timeout: limits.timeoutMs, vapidDetails: vapid! }),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Push timeout')), limits.timeoutMs); }),
      ]);
    } catch (error) { status = typeof (error as any)?.statusCode === 'number' ? (error as any).statusCode : -1; }
    finally { clearTimeout(timeout); }
    if (closed) return;
    if (status === 0) await store.run('UPDATE push_subscriptions SET failures=0 WHERE id=$1', id);
    else if (status === 404 || status === 410) await store.run('DELETE FROM push_subscriptions WHERE id=$1', id);
    else {
      await store.run('UPDATE push_subscriptions SET failures=failures+1 WHERE id=$1', id);
      await store.run('DELETE FROM push_subscriptions WHERE id=$1 AND failures>=$2', id, limits.maxFailures);
    }
  }
  function pump() {
    while (!closed && active < limits.concurrency && queue.length) {
      const job = queue[0], id = job.ids.pop()!;
      if (!job.ids.length) queue.shift();
      queued--; active++;
      void deliver(id, job.payload).catch(() => console.error('Wicket alert delivery failed.')).finally(() => { active--; pump(); settle(); });
    }
  }
  function notify(ball: { seq?: unknown } | null | undefined) {
    if (!vapid || closed) return;
    const seq = Number(ball?.seq);
    if (!Number.isSafeInteger(seq) || seq < 1) return;
    preparations++;
    notifyQueue = notifyQueue.then(async () => {
      if (closed) return;
      const job = await store.tx(async q => {
        const row = await q.one("SELECT payload FROM deliveries WHERE seq=$1 AND payload->>'kind'='wicket'", seq);
        if (!row) return;
        if (!(await q.run("UPDATE push_state SET value=$1 WHERE key='lastWicketSeq' AND value<$1", seq)).changes) return;
        await q.run('DELETE FROM push_subscriptions WHERE expires IS NOT NULL AND expires<=$1', clock());
        const ids = (await q.all('SELECT id FROM push_subscriptions ORDER BY created_at DESC LIMIT $1', limits.total)).map(r => r.id as string);
        const b = row.payload;
        return { ids, payload: JSON.stringify({ title: clip(`Wicket! ${b.score?.team ?? ''} ${b.score?.runs ?? 0}/${b.score?.wickets ?? 0}`, 80), body: clip(`${wicketText(b.batter, b.bowler, b.dismissal)} (${b.delivery})`, 160), tag: `wicket-${seq}`, url: '/', seq }) };
      });
      if (closed || !job?.ids.length) return;
      queue.push(job); queued += job.ids.length;
      while (queued > limits.queuedDeliveries && queue.length > 1) queued -= queue.shift()!.ids.length;
      pump();
    }).catch(() => console.error('Wicket alert could not be queued.')).finally(() => { preparations--; settle(); });
  }
  return {
    enabled: !!vapid, publicKey: vapid?.publicKey ?? null, subscribe, unsubscribe, notify,
    idle: () => new Promise<void>(resolve => { idleWaiters.push(resolve); settle(); }),
    close() { closed = true; queue.length = 0; queued = 0; settle(); },
  };
}
