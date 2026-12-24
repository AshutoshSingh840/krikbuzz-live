import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const apiTarget = 'http://127.0.0.1:3000';
const publicFiles = ['/manifest.webmanifest', '/icon.svg', '/theme.js', '/theme-ink.svg'];

function serviceWorker(): Plugin {
  const source = () => readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8');
  const render = (shell: string[], version: string) =>
    source().replaceAll('__KB_SHELL__', JSON.stringify(shell)).replaceAll('__KB_VERSION__', JSON.stringify(version));
  // Public files keep their URLs, so hash their contents as well as the worker and shell paths.
  const versionOf = (shell: string[]) => {
    const hash = createHash('sha256').update(source()).update(shell.join('\n'));
    for (const file of publicFiles) hash.update(readFileSync(new URL(`./public${file}`, import.meta.url)));
    return hash.digest('hex').slice(0, 12);
  };
  return {
    name: 'krikbuzz-service-worker',
    configureServer(server) {
      server.middlewares.use('/sw.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(render([], 'dev'));
      });
    },
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((name) => !name.endsWith('.map') && name !== 'index.html').map((name) => `/${name}`);
      const shell = ['/', '/index.html', ...publicFiles, ...built.sort()];
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: render(shell, versionOf(shell)) });
    },
  };
}

// The API derives its expected WebSocket Origin from Host, so the proxy presents both as the API's.
const proxy: Record<string, ProxyOptions> = {
  '/api': { target: apiTarget, changeOrigin: true },
  '^/ws(\\?|$)': {
    target: apiTarget,
    ws: true,
    changeOrigin: true,
    configure: (server) => server.on('proxyReqWs', (proxyReq) => proxyReq.setHeader('origin', apiTarget)),
  },
};

export default defineConfig({
  root,
  plugins: [react(), serviceWorker()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
});
