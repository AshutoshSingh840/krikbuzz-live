type Env = { RENDER_ORIGIN?: string };

export async function checkRenderHealth(env: Env, request: typeof fetch = fetch) {
  const origin = env.RENDER_ORIGIN;
  if (!origin || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com\/?$/.test(origin)) {
    throw new Error('Set RENDER_ORIGIN to the HTTPS onrender.com service origin.');
  }
  const response = await request(new URL('/api/health', origin), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(75_000),
  });
  if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new Error(`Unexpected Render health response (HTTP ${response.status}).`);
  }
  const health = await response.json() as { status?: unknown } | null;
  if (health?.status !== 'ok') throw new Error('Render did not report a healthy database.');
}

export default {
  async scheduled(_event: unknown, env: Env) {
    await checkRenderHealth(env);
  },
};
