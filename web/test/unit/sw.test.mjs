// The service worker without a browser: what it answers when there is no connection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), SITE = 'https://x.org/VerSlicer/';
const urlOf = (r) => (typeof r === 'string' ? r : r.url);
/** A browser with its caches. install(version) → { open(url), get(url), keep([urls]) }; site: url → text, or null without a connection */
function browser() {
  const stores = new Map(), me = { site: {}, online: true };
  const cache = (name) => { if (!stores.has(name)) stores.set(name, new Map()); const m = stores.get(name); return { match: async (r) => m.get(urlOf(r))?.clone(), put: async (r, res) => { m.set(urlOf(r), res); }, delete: async (r) => m.delete(urlOf(r)) }; };
  const fetch = async (r) => { if (!me.online) throw new TypeError('offline'); const text = me.site[urlOf(r)]; const res = new Response(text ?? '', { status: text === undefined ? 404 : 200 }); Object.defineProperty(res, 'type', { value: 'basic' }); return res; };
  me.stores = stores;
  me.install = async (version) => {
    const heard = {}, self = { registration: { scope: SITE }, clients: { claim: async () => {} }, addEventListener: (name, fn) => { heard[name] = fn; } };
    vm.runInNewContext(code.replace("VERSION = 'dev'", `VERSION = '${version}'`), { self, caches: { keys: async () => [...stores.keys()], open: async (n) => cache(n), delete: async (n) => stores.delete(n) }, fetch, location: { origin: 'https://x.org' }, URL, Response, Promise, Array, Boolean });
    const send = async (name, event) => { const waits = []; let answer; heard[name]({ ...event, waitUntil: (p) => waits.push(p), respondWith: (p) => { answer = p; } }); const res = await answer; for (const w of waits) await w; return res; };
    await send('activate', {});
    const ask = async (url, mode, destination) => { const res = await send('fetch', { request: { url, method: 'GET', mode, destination } }); return res.type === 'error' ? null : res.text(); };
    return { open: (url = SITE) => ask(url, 'navigate', 'document'), get: (url) => ask(url, 'no-cors', 'script'), keep: (keep) => send('message', { data: { keep }, ports: [] }) };
  };
  return me;
}

test('a release that takes over without a connection has the files of the one before', async () => {
  const b = browser(), app = `${SITE}app-1.js`;
  b.site = { [SITE]: 'page 1', [app]: 'code 1' };
  const one = await b.install('one');
  await one.open(); await one.get(app); await one.keep([app]);
  b.online = false;
  const two = await b.install('two');
  assert.deepEqual([await two.open(), await two.get(app)], ['page 1', 'code 1']);
  b.online = true;
  b.site = { [SITE]: 'page 2', [`${SITE}app-2.js`]: 'code 2' };
  assert.equal(await two.open(), 'page 2');
  await two.get(`${SITE}app-2.js`); await two.keep([`${SITE}app-2.js`]);
  assert.deepEqual([...b.stores.keys()], ['verslicer-two'], 'now the old files can go');
});
test('the stored start page is one whose files are all here', async () => {
  const b = browser(), app = `${SITE}app-1.js`;
  b.site = { [SITE]: 'page 1', [app]: 'code 1' };
  const one = await b.install('one');
  await one.open(); await one.get(app); await one.keep([app]);
  b.site[SITE] = 'page 2';
  assert.equal(await one.open(), 'page 2'); // the connection is lost before its files come
  b.online = false;
  assert.equal(await one.open(), 'page 1');
});
test('another text of the site opened in a tab does not take the place of the start page', async () => {
  const b = browser();
  b.site = { [SITE]: 'page 1', [`${SITE}data/fonts/OFL.txt`]: 'licence' };
  const one = await b.install('one');
  await one.open(); await one.keep([]);
  assert.equal(await one.open(`${SITE}data/fonts/OFL.txt`), 'licence');
  b.online = false;
  assert.deepEqual([await one.open(), await one.open(`${SITE}?lang=en`), await one.open(`${SITE}index.html`)], ['page 1', 'page 1', 'page 1']);
});
