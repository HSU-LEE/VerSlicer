// Keeps the app usable offline after the first visit. VERSION is replaced at build time (scripts/finish.mjs),
// so a new release gets a new cache and the old one is dropped.
const VERSION = 'dev';
const CACHE = `verslicer-${VERSION}`;

// A new release waits until every open tab of the old one is closed: those still need files from the old cache.
// The new page works meanwhile, because everything it loads has a new address.
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('verslicer-') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  const page = e.request.mode === 'navigate' && e.request.destination === 'document'; // a frame navigates too, but is not the start page
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = page ? new Request(self.registration.scope) : e.request;
    if (page) { // the page itself: newest when online, stored copy when not
      try {
        const fresh = await fetch(e.request.url, { cache: 'no-cache' }); // asks the site even within its 10 minutes of caching
        if (fresh.ok) cache.put(key, fresh.clone());
        return fresh;
      } catch { return (await cache.match(key)) ?? Response.error(); }
    }
    const stored = await cache.match(key);
    if (stored) return stored;
    const res = await fetch(e.request);
    if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => {}); // full storage: still works online
    return res;
  })());
});
