import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GRANITE } from '../../apps/api/src/ai-budget.js';
import { createTestSchema } from './db.js';
import { client, connect } from './helpers.js';

const entry = fileURLToPath(new URL('../../apps/api/dist/server.js', import.meta.url));
const index = fileURLToPath(new URL('../../apps/web/dist/index.html', import.meta.url));
const built = existsSync(entry) && existsSync(index);

for (const mode of ['off', 'capped'] as const) {
  test(`built Node server (${mode}) starts, serves React, streams a rules delivery, and shuts down`, {
    timeout: 20_000, skip: !built && !process.env.CI ? 'Run npm run build first' : false,
  }, async () => {
    assert.ok(built, 'CI must compile the API and build React before testing');
    const db = await createTestSchema();
    const cwd = await mkdtemp(join(tmpdir(), 'krikbuzz-built-'));
    const child = spawn(process.execPath, [entry], {
      cwd, env: {
        DATABASE_URL: db.databaseUrl, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '0',
        BALL_INTERVAL_MS: '500', LLM_MODE: mode, LLM_MODEL: GRANITE,
        LLM_BASE_URL: `https://api.cloudflare.com/client/v4/accounts/${'0'.repeat(32)}/ai/v1`,
        LLM_API_KEY: ['synthetic', 'unused'].join('-'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    let output = '';
    let socket: ReturnType<typeof connect> | undefined;
    try {
      const base = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Built API did not start: ${output}`)), 6000);
        child.stderr.on('data', chunk => { output += String(chunk); });
        child.stdout.on('data', chunk => {
          output += String(chunk);
          const match = output.match(/listening on (127\.0\.0\.1:\d+)\./);
          if (match) { clearTimeout(timeout); resolve(`http://${match[1]}`); }
        });
        void exited.then(({ code }) => { clearTimeout(timeout); reject(new Error(`Built API exited (${code}): ${output}`)); }, error => { clearTimeout(timeout); reject(error); });
      });
      assert.equal(output.includes('Capped AI is disarmed. Boot ID:'), mode === 'capped');
      const { api, wsUrl, signup } = client(base);
      const fan = await signup('Synthetic fan');
      assert.equal((await api('/api/matches/demo/chat', { token: fan.token, body: { text: 'Nice cover drive!' } })).status, mode === 'capped' ? 503 : 201);
      const { rows: [quota] } = await db.pool.query('SELECT count(*)::int AS n FROM ai_reservations');
      assert.equal(quota.n, 0);
      const health = await api('/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.headers.get('cache-control'), 'no-store');
      const html = await api('/');
      assert.equal(html.status, 200);
      assert.match(html.text, /Krikbuzz Live/i);
      assert.equal(html.headers.get('cache-control'), 'no-cache');
      const bundle = html.text.match(/src="(\/assets\/[^"\s]+\.js)"/)?.[1];
      assert.ok(bundle, 'React asset referenced from production HTML');
      assert.equal((await api(bundle)).status, 200);
      const worker = await api('/sw.js');
      assert.equal(worker.status, 200);
      assert.equal(worker.headers.get('cache-control'), 'no-cache');
      assert.ok(worker.text.includes(bundle), 'service worker precaches the current bundle');

      const { matches: [match] } = (await api('/api/matches')).json;
      assert.ok(match.seq >= 9, 'production demo seeded at startup');
      assert.equal(match.maxOvers, 5, 'compiled server defaults to five overs when MAX_OVERS is unset');
      socket = connect(wsUrl(match.seq), { Origin: base });
      const update = await socket.waitFor(m => m.type === 'ball', 5000);
      assert.equal(update.seq, match.seq + 1);
      assert.equal(update.commentarySource, 'rules');
      assert.ok((await socket.ready) >= match.seq);
      const stored = (await api(`/api/matches/demo/balls?since=${match.seq}`)).json.balls;
      assert.equal(stored[0].seq, update.seq);
    } finally {
      socket?.ws.terminate();
      child.kill('SIGTERM');
      const fallback = setTimeout(() => child.kill('SIGKILL'), 4000);
      try {
        const result = await exited;
        assert.deepEqual(result, { code: 0, signal: null }, output);
      } finally {
        clearTimeout(fallback);
        await db.drop();
        await rm(cwd, { recursive: true, force: true });
      }
    }
  });
}
