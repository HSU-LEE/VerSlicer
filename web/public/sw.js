// Keeps the app usable offline after the first visit. VERSION is replaced at build time (scripts/finish.mjs),
// so a new release gets a new cache.
const VERSION = 'dev';
const CACHE = `verslicer-${VERSION}`;
const scope = new URL(self.registration.scope), START = scope.href, NEXT = `${START}?next`; // the start page, and one whose files are not all here yet

// A new release waits until every open tab of the old one is closed: those still need files from the old cache.
// The new page works meanwhile, because everything it loads has a new address.
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

/** The caches of other releases. They stay until this one has all its files: it can take over without a connection. */
const others = async () => (await caches.keys()).filter((name) => name.startsWith('verslicer-') && name !== CACHE);
async function older(key) {
  for (const name of (await others()).reverse()) { const found = await (await caches.open(name)).match(key); if (found) return found; }
  return null;
}
const put = (cache, key, res) => cache.put(key, res).catch(() => {}); // full storage: still works online

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || e.request.cache === 'no-store' || url.origin !== location.origin || !url.pathname.startsWith(scope.pathname)) return;
  // A frame navigates too, and so does a licence opened in a tab, but neither is the start page.
  const page = e.request.mode === 'navigate' && e.request.destination === 'document' && /^(index\.html)?$/.test(url.pathname.slice(scope.pathname.length));
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (page) { // the page itself: newest when online, stored copy when not
      try {
        const fresh = await fetch(e.request.url, { cache: 'no-cache' }); // asks the site even within its 10 minutes of caching
        if (fresh.ok) e.waitUntil(put(cache, NEXT, fresh.clone()));
        return fresh;
      } catch { return (await cache.match(START)) ?? (await older(START)) ?? (await cache.match(NEXT)) ?? Response.error(); }
    }
    const stored = await cache.match(e.request);
    if (stored) return stored;
    const old = await older(e.request);
    if (old) { e.waitUntil(put(cache, e.request, old.clone())); return old; }
    const res = await fetch(e.request);
    if (res.ok && res.type === 'basic') e.waitUntil(put(cache, e.request, res.clone()));
    return res;
  })());
});

// The page has started and names all files it loaded. Then it can be the one for offline, and older releases can go.
self.addEventListener('message', (e) => {
  if (!Array.isArray(e.data?.keep)) return;
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const got = await Promise.all(e.data.keep.map(async (url) => {
      if (await cache.match(url)) return true;
      const res = (await older(url)) ?? await fetch(url, { cache: 'force-cache' }).catch(() => null); // the browser still has it from loading the page
      if (!res) return false;
      return !res.ok || cache.put(url, res).then(() => true, () => false); // one the site does not have is not missed
    }));
    const next = (await cache.match(NEXT)) ?? await fetch(START, { cache: 'force-cache' }).catch(() => null), ok = got.every(Boolean) && Boolean(next?.ok);
    if (ok) {
      await cache.put(START, next);
      await cache.delete(NEXT);
      for (const name of await others()) await caches.delete(name);
    }
    e.ports[0]?.postMessage(ok);
  })());
});
