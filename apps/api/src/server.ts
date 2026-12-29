import { createApp, type AppOptions } from './app.js';
import { randomUUID } from 'node:crypto';
import { createBudget, createCappedModel, graniteEndpoint } from './ai-budget.js';
import { parseTrustedProxies } from './auth-limits.js';

function config(env: NodeJS.ProcessEnv): AppOptions {
  const { DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, HOST, PORT, BALL_INTERVAL_MS, MAX_OVERS, PUBLIC_ORIGIN, TRUSTED_PROXY_IPS,
    VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = env;
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to a PostgreSQL database.');
  let dbUrl: URL;
  try { dbUrl = new URL(DATABASE_URL); } catch { throw new Error('DATABASE_URL must be a PostgreSQL connection URL.'); }
  if (!['postgres:', 'postgresql:'].includes(dbUrl.protocol)) throw new Error('DATABASE_URL must be a PostgreSQL connection URL.');
  if (env.REDIS_URL || (env.APP_ROLE && env.APP_ROLE !== 'primary')) throw new Error('This release supports one API process and does not use Redis.');
  if (!!ADMIN_EMAIL !== !!ADMIN_PASSWORD) throw new Error('Configure both ADMIN_EMAIL and ADMIN_PASSWORD.');
  function complete(values: Array<string | undefined>, group: string) {
    if (values.some(Boolean) && !values.every(Boolean)) throw new Error(`Configure all ${group} settings.`);
  }
  complete([VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT], 'VAPID');
  if (env.LLM_MODE && !['off', 'capped'].includes(env.LLM_MODE)) throw new Error('LLM_MODE must be off or capped.');
  if (env.LLM_REQUIRE_MODERATION && !['0', '1'].includes(env.LLM_REQUIRE_MODERATION)) throw new Error('LLM_REQUIRE_MODERATION must be 0 or 1.');
  if (env.LLM_MODE === 'capped') {
    complete([env.LLM_BASE_URL, env.LLM_MODEL, env.LLM_API_KEY], 'LLM');
    if (!env.LLM_API_KEY?.trim() || !env.LLM_BASE_URL || !env.LLM_MODEL) throw new Error('Capped mode requires all LLM settings.');
    graniteEndpoint(env.LLM_BASE_URL, env.LLM_MODEL);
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
    moderationRequired: env.LLM_MODE === 'capped' || env.LLM_REQUIRE_MODERATION === '1', limitModelCallers: env.LLM_MODE === 'capped',
    vapid: VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT ? { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT } : undefined
  };
}

let budget: ReturnType<typeof createBudget> | undefined;
let capped: ReturnType<typeof createCappedModel> | undefined;
try {
  const env = process.env;
  const options = config(env);
  const instance = randomUUID();
  if (env.LLM_MODE === 'capped') {
    const endpoint = graniteEndpoint(env.LLM_BASE_URL!, env.LLM_MODEL!);
    budget = createBudget(options.databaseUrl, instance, { endpoint: endpoint.href, model: env.LLM_MODEL! });
    capped = createCappedModel({ endpoint, model: env.LLM_MODEL!, token: env.LLM_API_KEY!.trim() }, budget);
    options.model = capped.model;
  }
  const app = await createApp(options);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    capped?.stop();
    void Promise.allSettled([app.close(), budget?.close()]).then(results => {
      if (results.some(result => result.status === 'rejected')) throw new Error();
    }).catch(() => { process.exitCode = 1; console.error('Shutdown failed.'); });
  });
  if (budget) {
    try { await budget.register(); console.log(`Capped AI is disarmed. Boot ID: ${instance}`); }
    catch { capped?.stop(); console.error('AI quota initialization failed; this process remains disarmed.'); }
  }
  const address = app.server.address();
  console.log(`Krikbuzz Live listening on ${options.hostname}:${address && typeof address !== 'string' ? address.port : options.port}.`);
} catch (err) {
  capped?.stop();
  await budget?.close().catch(() => {});
  const code = (err as { code?: string } | null)?.code;
  console.error(code ? `Krikbuzz Live could not start (${code}). Check the database connection and migrations.` : err instanceof Error ? err.message : 'Krikbuzz Live could not start.');
  process.exitCode = 1;
}
