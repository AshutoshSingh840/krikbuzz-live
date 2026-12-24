import type { AddressInfo } from 'node:net';
import { after } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../../apps/api/src/app.js';
import type { Model } from '../../apps/api/src/ai.js';
import type { Outcome } from '../../apps/api/src/cricket.js';
import { createTestSchema, tablesIn, type TestSchema } from './db.js';

for (const key of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'VAPID_PRIVATE_KEY']) delete process.env[key];
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return Promise.reject(new Error(`Tests must not reach ${url.host}`));
  return realFetch(input, init);
};

export const ADMIN = { email: 'admin@krikbuzz.test', password: 'admin-password-123' };

export const O = {
  dot: { bat: 0, extra: 0, kind: 'runs' } as Outcome,
  one: { bat: 1, extra: 0, kind: 'runs' } as Outcome,
  two: { bat: 2, extra: 0, kind: 'runs' } as Outcome,
  four: { bat: 4, extra: 0, kind: 'runs' } as Outcome,
  six: { bat: 6, extra: 0, kind: 'runs' } as Outcome,
  wide: { bat: 0, extra: 1, kind: 'wide' } as Outcome,
  noBall: { bat: 0, extra: 1, kind: 'no-ball' } as Outcome,
  wicket: { bat: 0, extra: 0, kind: 'wicket' } as Outcome,
};

type Kind = 'commentary' | 'moderation' | 'intent' | 'highlights';
type Handler = (data: any) => string | null | Promise<string | null>;

export const kindOf = (system: string): Kind =>
  system.startsWith('You curate') ? 'commentary'
  : system.startsWith('Classify') ? 'moderation'
  : system.startsWith('Route') ? 'intent'
  : system.startsWith('Pick exactly three') ? 'highlights'
  : (() => { throw new Error(`Unknown prompt: ${system.slice(0, 40)}`); })();

export function mockModel(handlers: Partial<Record<Kind, Handler>> = {}) {
  const calls: { kind: Kind; data: any }[] = [];
  const model: Model = async (system, data) => {
    const kind = kindOf(system);
    calls.push({ kind, data });
    return (await handlers[kind]?.(data)) ?? null;
  };
  return { model, calls };
}

export const allow = () => mockModel({ moderation: () => 'ALLOW' }).model;

type AppOptions = Partial<Parameters<typeof createApp>[0]> & Record<string, unknown>;
export type App = Awaited<ReturnType<typeof createApp>>;

const schemas: TestSchema[] = [];
const open = new Set<App>();
after(async () => {
  for (const app of open) await app.close().catch(() => {});
  open.clear();
  while (schemas.length) await schemas.pop()!.drop();
});

export async function schema() {
  const s = await createTestSchema();
  schemas.push(s);
  return s;
}

export async function boot(db: TestSchema, opts: AppOptions = {}) {
  const app = await createApp({ databaseUrl: db.databaseUrl, model: mockModel().model, admin: ADMIN, maxOvers: 2, moderationRequired: true, ...opts } as Parameters<typeof createApp>[0]);
  open.add(app);
  const close = app.close.bind(app);
  app.close = async () => { open.delete(app); await close(); };
  const { port } = app.server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  return { app, base, ...client(base) };
}

export async function startApp(opts: AppOptions = {}) {
  const db = await schema();
  const ctx = await boot(db, opts);
  if (!(await tablesIn(db.pool, db.name)).length) throw new Error(`App did not create tables in isolated schema ${db.name}; check search_path handling.`);
  return { ...ctx, db };
}

export function client(base: string) {
  const api = async (path: string, init: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...init.headers };
    if (init.body !== undefined) headers['content-type'] ??= 'application/json';
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    const res = await fetch(base + path, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'), headers,
      body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, headers: res.headers, text };
  };
  const signup = async (name: string, email = `${name.toLowerCase().replace(/\W/g, '')}@fan.test`, password = 'fan-password') => {
    const r = await api('/api/auth/signup', { body: { name, email, password } });
    if (r.status !== 201) throw new Error(`signup ${r.status} ${JSON.stringify(r.json)}`);
    return r.json as { token: string; user: { id: string; name: string; role: string } };
  };
  const loginAdmin = async () => {
    const r = await api('/api/auth/login', { body: ADMIN });
    if (r.status !== 200) throw new Error(`admin login ${r.status}`);
    return r.json.token as string;
  };
  const wsUrl = (since?: number) => `${base.replace(/^http/, 'ws')}/ws?matchId=demo${since === undefined ? '' : `&since=${since}`}`;
  return { api, signup, loginAdmin, wsUrl };
}

export type Client = {
  ws: WebSocket;
  messages: any[];
  balls: any[];
  ready: Promise<number>;
  closed: Promise<{ code: number; reason: string }>;
  waitFor: (pred: (m: any) => boolean, ms?: number) => Promise<any>;
};

export function connect(url: string, headers?: Record<string, string>): Client {
  const ws = new WebSocket(url, { headers });
  const messages: any[] = [], balls: any[] = [];
  const waiters: { pred: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  let resolveReady!: (seq: number) => void, rejectReady!: (e: Error) => void;
  const ready = new Promise<number>((res, rej) => { resolveReady = res; rejectReady = rej; });
  ready.catch(() => {});
  const closed = new Promise<{ code: number; reason: string }>(r => ws.on('close', (code, reason) => {
    rejectReady(new Error(`closed ${code} before ready`));
    r({ code, reason: reason.toString() });
  }));
  ws.on('error', () => {});
  ws.on('unexpected-response', (_req, res) => { rejectReady(new Error(`upgrade rejected ${res.statusCode}`)); ws.terminate(); });
  ws.on('message', data => {
    const m = JSON.parse(String(data));
    m.__receivedAt = performance.now();
    messages.push(m);
    if (m.type === 'ball') balls.push(m);
    if (m.type === 'ready') resolveReady(m.seq);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const waitFor = (pred: (m: any) => boolean, ms = 3000) => {
    const hit = messages.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('waitFor timed out')), ms);
      waiters.push({ pred, resolve: m => { clearTimeout(t); resolve(m); } });
    });
  };
  return { ws, messages, balls, ready, closed, waitFor };
}

export async function upgradeStatus(url: string, headers?: Record<string, string>) {
  const ws = new WebSocket(url, { headers });
  return new Promise<number>(resolve => {
    ws.on('unexpected-response', (_req, res) => { resolve(res.statusCode ?? 0); ws.terminate(); });
    ws.on('open', () => { resolve(101); ws.close(); });
    ws.on('error', () => resolve(0));
  });
}

export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

export async function until(cond: () => boolean | Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('until timed out');
    await tick(5);
  }
}

export const steps = async (app: App, outcomes: Outcome[]) => {
  const out = [];
  for (const o of outcomes) out.push(await app.step(o));
  return out;
};
