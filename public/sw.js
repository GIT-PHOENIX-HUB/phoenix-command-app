// Lets the app open without a signal. The build writes the list of files and
// its fingerprint below, so a new build is picked up as a whole.
const SHELL = { version: 'development', files: ['/'] };
const CACHE = 'phoenix-command';

const keep = (cache, path) => cache.add(new Request(path, { cache: 'reload' }));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // The page is kept last: it must never point at files that are not here yet.
    await Promise.all(SHELL.files.filter((path) => path !== '/').map((path) => keep(cache, path)));
    await keep(cache, '/');
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

const SLOW_PAGE_MS = 4000;

async function openPage(request) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match('/');
  if (!kept) return fetch(request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SLOW_PAGE_MS);
  try {
    const fresh = await fetch(request, { signal: controller.signal });
    return fresh.ok ? fresh : kept;
  } catch {
    return kept;
  } finally {
    clearTimeout(timer);
  }
}

async function openFile(request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(request, { ignoreSearch: true })) || fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // The gateway is never answered from a kept copy.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') event.respondWith(openPage(request));
  else if (SHELL.files.includes(url.pathname)) event.respondWith(openFile(request));
});
