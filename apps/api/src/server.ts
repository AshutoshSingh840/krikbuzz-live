import { createApp, type AppOptions } from './app.js';
import { provider } from './ai.js';
import { parseTrustedProxies } from './auth-limits.js';

function config(env: NodeJS.ProcessEnv): AppOptions {
  const { DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, HOST, PORT, BALL_INTERVAL_MS, MAX_OVERS, PUBLIC_ORIGIN, TRUSTED_PROXY_IPS,
    LLM_BASE_URL, LLM_MODEL, LLM_API_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = env;
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to a PostgreSQL database.');
  let dbUrl: URL;
  try { dbUrl = new URL(DATABASE_URL); } catch { throw new Error('DATABASE_URL must be a PostgreSQL connection URL.'); }
  if (!['postgres:', 'postgresql:'].includes(dbUrl.protocol)) throw new Error('DATABASE_URL must be a PostgreSQL connection URL.');
  if (env.REDIS_URL || (env.APP_ROLE && env.APP_ROLE !== 'primary')) throw new Error('This release supports one API process and does not use Redis.');
  if (!!ADMIN_EMAIL !== !!ADMIN_PASSWORD) throw new Error('Configure both ADMIN_EMAIL and ADMIN_PASSWORD.');
  function complete(values: Array<string | undefined>, group: string) {
    if (values.some(Boolean) && !values.every(Boolean)) throw new Error(`Configure all ${group} settings.`);
  }
  complete([LLM_BASE_URL, LLM_MODEL, LLM_API_KEY], 'LLM');
  complete([VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT], 'VAPID');
  if (LLM_BASE_URL) {
    let url: URL;
    try { url = new URL(LLM_BASE_URL); } catch { throw new Error('LLM_BASE_URL must be a valid HTTPS URL.'); }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) {
      throw new Error('LLM_BASE_URL must use HTTPS (except loopback) and have no credentials, query, or fragment.');
    }
  }
  let origin: string | undefined;
  if (PUBLIC_ORIGIN) {
    try {
      const url = new URL(PUBLIC_ORIGIN);
      if (!['http:', 'https:'].includes(url.protocol) || PUBLIC_ORIGIN !== url.origin) throw new Error();
      origin = url.origin;
    } catch { throw new Error('PUBLIC_ORIGIN must be the exact frontend origin, without a trailing slash.'); }
  }
  const port = Number(PORT ?? 3000), interval = Number(BALL_INTERVAL_MS ?? 2600);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be 0–65535.');
  if (!Number.isInteger(interval) || interval < 500 || interval > 3000) throw new Error('BALL_INTERVAL_MS must be 500–3000.');
  return {
    databaseUrl: DATABASE_URL, hostname: HOST ?? '127.0.0.1', port, interval, maxOvers: MAX_OVERS === undefined ? undefined : Number(MAX_OVERS), seed: true,
    origin, trustedProxies: parseTrustedProxies(TRUSTED_PROXY_IPS),
    admin: ADMIN_EMAIL && ADMIN_PASSWORD ? { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } : undefined,
    model: provider(env), moderationRequired: !!LLM_API_KEY,
    vapid: VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT ? { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT } : undefined
  };
}

try {
  const options = config(process.env);
  const app = await createApp(options);
  const address = app.server.address();
  console.log(`Krikbuzz Live listening on ${options.hostname}:${address && typeof address !== 'string' ? address.port : options.port}.`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    void app.close().catch(() => { process.exitCode = 1; console.error('Shutdown failed.'); });
  });
} catch (err) {
  // Database connection errors can contain deployment details. Never print a connection URL.
  const code = (err as { code?: string } | null)?.code;
  console.error(code ? `Krikbuzz Live could not start (${code}). Check the database connection and migrations.` : err instanceof Error ? err.message : 'Krikbuzz Live could not start.');
  process.exitCode = 1;
}
