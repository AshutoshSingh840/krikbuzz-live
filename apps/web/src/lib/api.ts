const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function configuredOrigin(): string {
  const raw = import.meta.env.VITE_API_ORIGIN?.trim();
  if (!raw) return '';
  const invalid = (why: string) => new Error(`VITE_API_ORIGIN ${why} (got "${raw}"); use an origin such as https://api.example.com`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid('must be an absolute URL');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) throw invalid('must use https (http is allowed only for loopback hosts)');
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || raw.replace(/\/$/, '').toLowerCase() !== url.origin) throw invalid('must be an origin only, without credentials, path, query or fragment');
  return url.origin;
}

export const API_ORIGIN = configuredOrigin();

const match = (id: string, endpoint: string) => `/api/matches/${encodeURIComponent(id)}/${endpoint}`;

export const ROUTES = {
  matches: '/api/matches',
  balls: (id: string, since?: number, limit?: number) => {
    const q = new URLSearchParams();
    if (since != null) q.set('since', String(since));
    if (limit != null) q.set('limit', String(limit));
    const qs = q.toString();
    return `${match(id, 'balls')}${qs ? `?${qs}` : ''}`;
  },
  scorecard: (id: string) => match(id, 'scorecard'),
  chat: (id: string) => match(id, 'chat'),
  leaderboard: (id: string) => match(id, 'leaderboard'),
  predictions: (id: string) => match(id, 'predictions'),
  ask: (id: string) => match(id, 'ask'),
  simulate: (id: string) => match(id, 'simulate'),
  signup: '/api/auth/signup',
  login: '/api/auth/login',
  logout: '/api/auth/logout',
  pushKey: '/api/push/key',
  pushSubscribe: '/api/push/subscribe',
  pushUnsubscribe: '/api/push/unsubscribe',
};

export function liveSocketUrl(since: number) {
  const base = new URL(API_ORIGIN || location.origin);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = '/ws';
  base.search = new URLSearchParams({ matchId: 'demo', since: String(since) }).toString();
  return base.href;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export type RequestOptions = { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal };

export type Api = <T = Record<string, unknown>>(path: string, options?: RequestOptions) => Promise<T>;

export function createApi(getToken: () => string | null, onUnauthorized: (token: string) => void): Api {
  return async function api<T>(path: string, { method = 'GET', body, signal }: RequestOptions = {}) {
    const token = getToken();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token && method !== 'GET') headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await fetch(API_ORIGIN + path, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError('You appear to be offline.', 0);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && token && path !== ROUTES.login) onUnauthorized(token);
      const fallback = res.status === 429 ? 'Slow down — too many messages. Try again in a moment.' : `Request failed (${res.status}).`;
      throw new ApiError(data.error ?? data.message ?? fallback, res.status);
    }
    return data as T;
  };
}
