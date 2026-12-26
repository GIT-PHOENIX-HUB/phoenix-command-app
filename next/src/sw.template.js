// Phoenix Command (next) offline worker.
// The file list and version below are filled in at build time (see vite.config.ts).
//
// - Every file the app needs is stored at install, all or nothing: if one file
//   fails, this version is not installed and the previous one keeps working.
// - The app opens from the stored copy first, so it starts fast and with no signal.
// - Requests to the gateway (/v1, /v3, /demo) and to other sites are never touched
//   or stored here: the app's own outbox decides what to send and when.
// - A new version waits until the person taps "Restart", so it never swaps the
//   app out from under a half-finished entry.

const VERSION = '__VERSION__';
const CACHE = `phoenix-next-${VERSION}`;
const FILES = __FILES__;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('phoenix-next-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/(v\d+|demo|__test)\//.test(url.pathname)) return;

  if (req.mode === 'navigate') {
    event.respondWith(caches.match('/index.html', { cacheName: CACHE }).then((hit) => hit || fetch(req)));
    return;
  }
  event.respondWith(caches.match(req, { cacheName: CACHE, ignoreSearch: true }).then((hit) => hit || fetch(req)));
});
