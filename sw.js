// Offline support. The page itself and anything whose name stays the same between builds (the
// vendored PDF, OCR and UI libraries, the icon, the manifest) come from the network, with the
// cache as the offline copy; only Vite's hashed bundles are taken from the cache first, since a
// new build gives them new names. Other origins (dictionary APIs, audio) are never cached here;
// lookups have their own cache in IndexedDB.

// Stamped in at build time from the bundle. It makes this file differ whenever the app does,
// which is how the browser notices there is a new version at all, and gives each build its own
// cache so the one before it can be cleared.
const BUILD = '9976d5bdb2b1';
const CACHE = `4em-${BUILD}`;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // `reload` so a new worker precaches what is on the server now, not what the HTTP cache
      // happens to hold from before the deploy.
      .then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })))),
  );
  // Deliberately no skipWaiting: a page that is open keeps the build it started with, whose
  // bundles the deploy has already replaced on the server. It takes over when the page asks
  // (see the message below), which the page now does on its own as soon as it is in the
  // background with nothing playing, or when every tab has gone.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// The page offers the user a reload when a new version is waiting; this is that reload asking
// the new worker to take over first, so the reloaded page is the new version.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'skipWaiting') void self.skipWaiting();
});

/** Keeps a copy for offline use. Only whole, plain responses: a 206 range is not the file. */
function keep(request, response) {
  if (!response.ok || response.status !== 200 || response.type !== 'basic') return;
  const copy = response.clone();
  void caches.open(CACHE).then((cache) => cache.put(request, copy));
}

/**
 * The page, always from the network and past the HTTP cache: GitHub Pages serves the HTML with
 * `max-age`, so without this a reload just after a deploy can be answered with the build before
 * it — which names the bundles that are no longer on the server.
 */
async function freshPage(url) {
  try {
    const response = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
    if (response.ok && response.status === 200) {
      const copy = response.clone();
      void caches.open(CACHE).then((cache) => cache.put('./', copy));
    }
    return response;
  } catch {
    return (await caches.match('./')) ?? Response.error();
  }
}

/** A hashed bundle: its name changes with its contents, so what is cached is never out of date. */
async function cacheFirst(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  keep(request, response);
  return response;
}

/** Everything else: the server decides, and an unchanged file costs only a 304. */
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    keep(request, response);
    return response;
  } catch {
    return (await caches.match(request)) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // A navigation request can't be copied, so the page is asked for again by its address.
  if (request.mode === 'navigate') event.respondWith(freshPage(request.url));
  else if (url.pathname.includes('/assets/')) event.respondWith(cacheFirst(request));
  else event.respondWith(networkFirst(request));
});
