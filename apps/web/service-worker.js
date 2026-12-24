// Built by vite.config.ts: the shell list holds the hashed build files, or is empty in dev.
const SHELL = __KB_SHELL__;
const CACHE = `krikbuzz-shell-${__KB_VERSION__}`;
const CACHING = SHELL.length > 0;

self.addEventListener('install', (event) => {
  event.waitUntil((CACHING ? caches.open(CACHE).then((cache) => cache.addAll(SHELL)) : Promise.resolve()).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('krikbuzz-shell-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  if (!CACHING) return;
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = request.mode === 'navigate' ? '/' : request;
    try {
      const fresh = await fetch(request);
      if (fresh.ok) cache.put(key, fresh.clone());
      return fresh;
    } catch {
      const cached = await cache.match(key, { ignoreSearch: request.mode === 'navigate' });
      if (cached) return cached;
      throw new Error('offline and not cached');
    }
  })());
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json() ?? {}; } catch { /* malformed payloads still show a generic alert */ }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 80) : 'Wicket!';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === 'string' ? data.body.slice(0, 160) : 'A wicket just fell in the live match.',
    tag: typeof data.tag === 'string' ? data.tag.slice(0, 64) : 'wicket',
    icon: '/icon.svg',
    badge: '/icon.svg',
    data: { url: '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url ?? '/', self.location.origin);
  // Notifications only ever open this app, whatever URL the payload carried.
  const url = target.origin === self.location.origin ? target.href : new URL('/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (open) return open.focus();
    return self.clients.openWindow(url);
  })());
});
