// From an empty page to a running engine.
import { S } from '../state.js';
import { lang, t } from '../i18n.js';
import { indexSettings } from '../settings.js';
import { store } from '../store.js';
import { emit } from './bus.js';
import { BASE, VERSION, createEngine, engine, fetchJson } from './engine.js';
import { readLink } from './links.js';
import { choosePrinter } from './presets.js';
import { openRecent } from './recent.js';
import { progress, slicePlate } from './slicing.js';

/** Loads data and engine, then puts it on the last printer. Can be called again after it failed. */
export async function startEngine() {
  S.engineError = ''; S.download = null; S.compiling = false;
  emit('state');
  try {
    if (!engine) await loadData();
    S.version = await engine.start();
    const files = await store.get('presets');
    if (files) await engine.send('restoreUserFiles', { files });
    S.defs = await engine.call('definitions');
    S.purposes = Object.fromEntries((await engine.call('purposes')).map((p) => [p.id, p]));
    indexSettings();
    S.engineReady = true; S.compiling = false;
  } catch (e) {
    console.error(e);
    S.engineError = typeof WebAssembly !== 'object' || /validat|CompileError|unsupported|Invalid opcode/i.test(String(e.message)) ? t('oldBrowser') : navigator.onLine && engine?.started ? t('pageChanged') : t('engineFail');
    emit('state');
    return false;
  }
  emit('state');
  if (S.printer) await choosePrinter(S.printer.vendor, S.printer.model, S.printer.preset);
  if (S.wantRecent) { S.wantRecent = false; await openRecent(); }
  if (S.wantSlice) slicePlate();
  emit('started');
  return true;
}

async function loadData() {
  const [printers, layout, settings, words, size] = await Promise.all([fetchJson('data/printers.json'), fetchJson('data/layout.json'), fetchJson('data/settings.json'), fetchJson(`data/${lang.index ? 'en' : 'ko'}.json`).catch(() => ({})), fetchJson('engine/size.json').catch(() => ({ wasm: 0 }))]);
  S.printers = printers; S.layout = layout; S.pages = settings.pages; S.options = settings.options; lang.engine = words;
  if (S.printer && !printers.some((p) => p.vendor === S.printer.vendor && p.model === S.printer.model)) S.printer = null;
  createEngine(size.wasm);
  engine.addEventListener('download', ({ detail }) => { S.download = detail; emit('state', { download: true }); });
  engine.addEventListener('compiling', () => { S.compiling = true; emit('state'); });
  engine.addEventListener('progress', ({ detail }) => progress(detail));
  readLink();
  emit('state');
}

/** Lets the page work offline. */
export async function registerWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  try { await navigator.serviceWorker.register(`${BASE}sw.js`); await navigator.serviceWorker.ready; await keepFiles(); } catch { /* works online */ }
}
/** On the first visit everything was loaded before the service worker was there. Pass it the files once more (from the
 *  browser's own cache), so that the page works offline and an open tab survives a new release. */
async function keepFiles() {
  if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); });
  const loaded = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(BASE) && !u.startsWith('blob:'));
  for (const url of new Set([BASE, ...loaded, `${BASE}engine/verslicer.js?v=${VERSION}`, `${BASE}engine/verslicer.wasm?v=${VERSION}`])) await fetch(url, { cache: 'force-cache' }).then((r) => r.arrayBuffer()).catch(() => {});
  S.offline = true;
}
/** Before anything is drawn: the language of the address, of the last visit, or of the browser. */
export function chooseLanguage(saved) {
  const wanted = new URLSearchParams(location.search).get('lang');
  lang.index = wanted === 'en' ? 1 : wanted === 'ko' ? 0 : saved ?? (/^ko\b/i.test(navigator.language) ? 0 : 1);
}
