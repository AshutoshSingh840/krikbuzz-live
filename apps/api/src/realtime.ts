import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

export type LiveEvent = { type: string; [key: string]: unknown };
type Client = { cursor: number; live: boolean; alive: boolean; pending: string[] };
const batchSize = 64;
const bufferLimit = 512 * 1024;
const maxAuxiliary = 128;

export function realtime(server: Server, db: { high(): Promise<number>; replay(since: number, limit: number): Promise<Array<LiveEvent & { seq: number }>> }, publicOrigin?: string) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const clients = new Map<WebSocket, Client>();
  let deliveredThrough = 0, closed = false;

  function send(ws: WebSocket, payload: string) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount + Buffer.byteLength(payload) > bufferLimit) {
      ws.close(1013, 'Reconnect from last received sequence');
      return false;
    }
    ws.send(payload, err => { if (err) ws.terminate(); });
    return true;
  }

  async function catchUp(ws: WebSocket, c: Client) {
    try {
      do {
        const rows = await db.replay(c.cursor, batchSize);
        for (const ball of rows) {
          if (ball.seq !== c.cursor + 1) { ws.close(1011, 'Replay is not contiguous'); return; }
          if (!send(ws, JSON.stringify(ball))) return;
          c.cursor = ball.seq;
        }
        if (ws.readyState !== WebSocket.OPEN) return;
        if (rows.length === batchSize) continue;
        // No await between checking the watermark and switching this socket to live delivery.
        if (c.cursor < deliveredThrough) continue;
        if (!send(ws, JSON.stringify({ type: 'ready', seq: c.cursor }))) return;
        c.live = true;
        for (const payload of c.pending) if (!send(ws, payload)) break;
        c.pending.length = 0;
        return;
      } while (!closed);
    } catch { ws.close(1011, 'Replay unavailable; please reconnect'); }
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const reject = (status: number, text: string) => socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    void (async () => {
      if (closed) { reject(503, 'Service Unavailable'); return; }
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== '/ws' || url.searchParams.get('matchId') !== 'demo') { reject(404, 'Not Found'); return; }
      if (req.headers.origin && req.headers.origin !== (publicOrigin ?? url.origin)) { reject(403, 'Forbidden'); return; }
      const raw = url.searchParams.get('since');
      const high = await db.high();
      const cursor = raw === null ? high : /^\d+$/.test(raw) ? Number(raw) : -1;
      if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > high) { reject(400, 'Bad Request'); return; }
      if (closed || socket.destroyed) { socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, ws => {
        const c: Client = { cursor, live: false, alive: true, pending: [] };
        clients.set(ws, c);
        ws.on('close', () => clients.delete(ws));
        ws.on('error', () => ws.terminate());
        ws.on('message', () => ws.close(1008, 'This socket only receives updates'));
        ws.on('pong', () => { c.alive = true; });
        void catchUp(ws, c);
      });
    })().catch(() => reject(503, 'Service Unavailable'));
  });

  const heartbeat = setInterval(() => {
    for (const [ws, c] of clients) {
      if (!c.alive) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) { c.alive = false; ws.ping(); }
    }
  }, 30_000);
  heartbeat.unref();

  return {
    publish(event: LiveEvent) {
      if (closed) return;
      const payload = JSON.stringify(event);
      if (event.type === 'ball' && typeof event.seq === 'number') {
        const seq = event.seq;
        deliveredThrough = Math.max(seq, deliveredThrough);
        for (const [ws, c] of clients) {
          if (!c.live || seq <= c.cursor) continue;
          if (seq !== c.cursor + 1) { c.live = false; void catchUp(ws, c); continue; }
          if (send(ws, payload)) c.cursor = seq;
        }
      } else {
        for (const [ws, c] of clients) {
          if (c.live) send(ws, payload);
          else if (c.pending.length < maxAuxiliary) c.pending.push(payload);
          else ws.close(1013, 'Reconnect from last received sequence');
        }
      }
    },
    close() {
      closed = true;
      clearInterval(heartbeat);
      for (const ws of clients.keys()) ws.terminate();
      wss.close();
    }
  };
}
