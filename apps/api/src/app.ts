import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { openStore, type Store } from './db/store.js';
import { clientKeys, CLIENT_IP_HEADER } from './auth-limits.js';
import { createAuth } from './auth.js';
import { ApiError, clean, fail, integer, limiter, text } from './http.js';
import { buckets, DEFAULT_MAX_OVERS, type Outcome } from './cricket.js';
import { chooseHighlights, commentary, intentFor, localIntent, locallyBlocked, moderate, type Model } from './ai.js';
import { createWicketPush, type SendPush } from './push.js';
import { realtime } from './realtime.js';

export type AppOptions = {
  databaseUrl: string;
  hostname?: string; port?: number; interval?: number; maxOvers?: number; seed?: boolean;
  admin?: { email: string; password: string };
  origin?: string; trustedProxies?: string[];
  model?: Model; moderationRequired?: boolean; limitModelCallers?: boolean;
  vapid?: { publicKey: string; privateKey: string; subject: string };
  sendPush?: SendPush;
};
const webDist = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

function body(req: Request): Record<string, unknown> {
  if (!req.is('application/json')) fail(415, 'Use application/json.');
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) fail(400, 'Expected a JSON object.');
  return req.body;
}

async function streamReplay(res: Response, store: Store, since: number, through: number) {
  const abort = new AbortController();
  const disconnect = () => abort.abort();
  res.once('close', disconnect);
  res.type('json');
  let cursor = since;
  try {
    // The committed watermark is fixed for this response. Read and write one batch at a time.
    while (cursor < through) {
      if (res.destroyed) return;
      const count = Math.min(200, through - cursor);
      const balls = await store.replay(cursor, count);
      if (res.destroyed) return;
      if (balls.length !== count || balls.some((ball, i) => ball.seq !== cursor + i + 1)) {
        throw new Error('Replay is not contiguous.');
      }
      const prefix = cursor === since ? '{"balls":[' : ',';
      cursor += count;
      if (!res.write(prefix + JSON.stringify(balls).slice(1, -1))) {
        await once(res, 'drain', { signal: abort.signal });
      }
    }
    if (!res.destroyed) {
      res.end(`],"lastSeq":${cursor}}`);
    }
  } catch (error) {
    if (!res.destroyed) throw error;
  } finally {
    res.off('close', disconnect);
  }
}

export async function createApp(opts: AppOptions) {
  const maxOvers = opts.maxOvers ?? DEFAULT_MAX_OVERS;
  if (!Number.isInteger(maxOvers) || maxOvers < 1 || maxOvers > 50) throw new Error('MAX_OVERS must be 1–50');
  const key = clientKeys(opts.trustedProxies);
  const store = await openStore(opts.databaseUrl, maxOvers, opts.limitModelCallers ? { pool: { max: 8 } } : {});
  const expressApp = express();
  expressApp.disable('x-powered-by');
  const server = createServer(expressApp);
  const live = realtime(server, store, opts.origin);
  const auth = createAuth(store);
  const attempts = limiter();
  const callers = limiter();
  const model = opts.model ?? (async () => null);
  let push: Awaited<ReturnType<typeof createWicketPush>>;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let closing: Promise<void> | undefined;
  let queue = Promise.resolve();
  let tickPending = false;
  const enrichmentWrites = new Set<Promise<unknown>>();
  async function enrich(sql: string, ...args: unknown[]) {
    const write = store.run(sql, ...args);
    enrichmentWrites.add(write);
    try { await write; } finally { enrichmentWrites.delete(write); }
  }

  function step(outcome?: Outcome, enrichBall = true) {
    // Serialize commit and publish in this process, including admin-triggered deliveries.
    const next = queue.then(async () => {
      if (stopped) fail(503, 'Match centre is shutting down.');
      const { ball, inningsBefore, summary } = await store.step(outcome);
      live.publish(ball);
      push?.notify(ball);
      if (ball.overRuns !== null || (ball.innings !== inningsBefore && ball.innings % 2 === 1)) live.publish({ type: 'leaderboard' });
      if (summary) live.publish({ type: 'summary', innings: summary.innings, highlights: summary.candidates.slice(0, 3), source: 'rules' });
      if (!enrichBall) return ball;
      const { batter, bowler, kind, batRuns, extraRuns, dismissal } = ball;
      void commentary(model, { batter, bowler, kind, batRuns, extraRuns, dismissal }).then(async line => {
        if (!line || stopped) return;
        await enrich("UPDATE deliveries SET commentary=$1,source='ai' WHERE seq=$2", line, ball.seq);
        live.publish({ type: 'commentary', seq: ball.seq, commentary: line, commentarySource: 'ai' });
      }).catch(() => console.error('Commentary update failed.'));
      if (summary) void chooseHighlights(model, summary.candidates).then(async highlights => {
        if (!highlights || stopped) return;
        await enrich('UPDATE innings SET summary=$1 WHERE id=$2', JSON.stringify({ highlights, source: 'ai' }), summary.innings);
        live.publish({ type: 'summary', innings: summary.innings, highlights, source: 'ai' });
      }).catch(() => console.error('Summary update failed.'));
      return ball;
    });
    queue = next.then(() => {}, () => {});
    return next;
  }

  const ip = (req: Request) => key(req.get(CLIENT_IP_HEADER), req.socket.remoteAddress);
  expressApp.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': csp });
    if (req.path.startsWith('/api/')) {
      res.set('Cache-Control', 'no-store');
      res.vary('Origin');
      if (opts.origin && req.get('origin') === opts.origin) {
        res.set({ 'Access-Control-Allow-Origin': opts.origin, 'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' });
        if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
      }
    }
    next();
  });
  expressApp.use('/api', express.json({ limit: 8192 }));
  expressApp.get('/api/health', async (_req, res) => {
    try { await store.one('SELECT 1'); }
    catch { fail(503, 'Database unavailable.'); }
    res.json({ status: 'ok' });
  });
  expressApp.get('/api/push/key', (_req, res) => { res.json({ publicKey: push?.publicKey ?? null }); });
  expressApp.post(['/api/push/subscribe', '/api/push/unsubscribe'], async (req, res) => {
    if (!push) fail(404, 'Not found.');
    const user = await auth.authenticate(req.get('authorization'));
    attempts(`push:${user.id}`, 20, 60000);
    const data = body(req);
    if (req.path.endsWith('/unsubscribe')) res.json(await push.unsubscribe(user.id, data));
    else res.status(201).json(await push.subscribe(user.id, data));
  });
  expressApp.get('/api/matches', async (_req, res) => { res.json({ matches: [await store.snapshot()] }); });
  expressApp.post(['/api/auth/signup', '/api/auth/login'], async (req, res) => {
    attempts(`auth:${ip(req)}`, 30, 60000);
    const signup = req.path.endsWith('/signup');
    res.status(signup ? 201 : 200).json(await auth.signIn(body(req), signup));
  });
  expressApp.post('/api/auth/logout', async (req, res) => { res.json(await auth.logout(req.get('authorization'))); });
  expressApp.all('/api/matches/:id/:endpoint', async (req, res) => {
    const { id, endpoint } = req.params;
    if (id !== 'demo') fail(404, 'Match not found.');
    if (!['balls', 'scorecard', 'chat', 'leaderboard', 'ask', 'predictions', 'simulate'].includes(endpoint)) fail(404, 'Not found.');
    const method = req.method;
    if (method === 'GET' && endpoint === 'balls') {
      const since = req.query.since === undefined ? null : integer(req.query.since);
      const limit = req.query.limit === undefined ? undefined : integer(req.query.limit);
      if (since === -1 || (limit !== undefined && (limit < 1 || limit > 1000))) fail(400, 'Invalid ball cursor or limit.');
      if (since !== null) {
        const through = await store.high();
        if (since > through) fail(400, 'Invalid ball cursor or limit.');
        if (limit === undefined) {
          if (since === through) res.json({ balls: [], lastSeq: since });
          else await streamReplay(res, store, since, through);
          return;
        }
      }
      const balls = since === null ? await store.tail(limit) : await store.replay(since, limit);
      res.json({ balls, lastSeq: balls.at(-1)?.seq ?? since ?? 0 }); return;
    }
    if (method === 'GET' && endpoint === 'scorecard') { res.json(await store.scorecard()); return; }
    if (method === 'GET' && endpoint === 'leaderboard') { res.json({ leaderboard: await store.leaderboard() }); return; }
    if (method === 'GET' && endpoint === 'chat') { res.json({ messages: await store.getChat() }); return; }
    if (method === 'POST' && endpoint === 'ask') {
      attempts(`ask:${ip(req)}`, 40, 60000);
      const question = text(body(req).question, 300);
      if (!question || !clean(question)) fail(400, 'Ask a question up to 300 characters.');
      if (opts.limitModelCallers && localIntent(question) === 'unsupported') callers(`ai-ask:${ip(req)}`, 3, 60_000);
      res.json({ answer: await store.answer(await intentFor(model, question)) }); return;
    }
    if (method === 'POST' && endpoint === 'predictions') {
      const user = await auth.authenticate(req.get('authorization')), data = body(req);
      const innings = integer(data.innings), over = integer(data.over);
      const bucket = buckets.indexOf(text(data.bucket, 8).replace(/\s/g, '').replace(/[-—]/g, '–'));
      if (innings < 1 || over < 0 || bucket < 0) fail(400, 'Use an innings ID, a zero-based over, and a bucket of 0–5, 6–10 or 11+.');
      res.status(201).json({ prediction: await store.predict(user.id, innings, over, bucket) }); return;
    }
    if (method === 'POST' && endpoint === 'chat') {
      const user = await auth.authenticate(req.get('authorization')), content = text(body(req).text, 280);
      if (!content || !clean(content)) fail(400, 'Enter a message up to 280 characters.');
      await store.reserveChat(user.id, Date.now());
      if (locallyBlocked(user.name)) fail(422, 'That display name was blocked by moderation.');
      const chatModel: Model = (...args) => {
        if (opts.limitModelCallers) {
          callers(`ai-chat-user:${user.id}`, 4, 60_000);
          callers(`ai-chat-ip:${ip(req)}`, 10, 60_000);
        }
        return model(...args);
      };
      const verdict = await moderate(chatModel, content, opts.moderationRequired ?? false);
      if (verdict === 'block') fail(422, 'That message was blocked by moderation.');
      if (verdict === 'unavailable') fail(503, 'Moderation is temporarily unavailable. Please try again.');
      const message = await store.addChat(user, content);
      live.publish({ type: 'chat', message });
      res.status(201).json({ message }); return;
    }
    if (method === 'POST' && endpoint === 'simulate') {
      if ((await auth.authenticate(req.get('authorization'))).role !== 'admin') fail(403, 'Admin access required.');
      attempts(`simulate:${ip(req)}`, 60, 60000);
      res.json({ ball: await step() }); return;
    }
    fail(405, 'Method not allowed.');
  });
  expressApp.get('/ws', (_req, _res) => fail(426, 'WebSocket upgrade required.'));
  expressApp.use(express.static(webDist, { dotfiles: 'deny', setHeaders(res) { res.setHeader('Cache-Control', 'no-cache'); } }));
  expressApp.use((_req, res) => { res.status(404).json({ error: 'Not found.' }); });
  expressApp.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) { next(error); return; }
    if (error instanceof ApiError) {
      if (error.status === 429) res.set('Retry-After', '10');
      res.status(error.status).json({ error: error.message }); return;
    }
    const type = (error as { type?: string } | null)?.type;
    if (type === 'entity.parse.failed') { res.status(400).json({ error: 'Invalid JSON.' }); return; }
    if (type === 'entity.too.large') { res.status(413).json({ error: 'Request body too large.' }); return; }
    if (type === 'charset.unsupported' || type === 'encoding.unsupported') { res.status(415).json({ error: 'Unsupported request encoding.' }); return; }
    console.error('Unexpected request failure.');
    res.status(500).json({ error: 'Unexpected server error.' });
  });

  function close() {
    return closing ??= (async () => {
      stopped = true;
      clearInterval(timer);
      live.close();
      if (server.listening) {
        const done = new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
        server.closeAllConnections();
        await done;
      }
      await queue;
      await push?.close();
      await push?.idle();
      await Promise.allSettled(enrichmentWrites);
      await store.close();
    })();
  }
  try {
    push = await createWicketPush({ store, vapid: opts.vapid, send: opts.sendPush });
    await auth.initAdmin(opts.admin);
    if (opts.seed && !await store.high()) for (let i = 0; i < 9; i++) await step(undefined, false);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(opts.port ?? 0, opts.hostname ?? '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    if (opts.interval) timer = setInterval(() => {
      if (tickPending) return;
      tickPending = true;
      void step().catch(() => { if (!stopped) console.error('Simulator could not commit a delivery.'); }).finally(() => { tickPending = false; });
    }, opts.interval);
    return { server, store, step, close };
  } catch (error) {
    await close();
    throw error;
  }
}
