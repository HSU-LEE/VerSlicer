// From an empty page to a running engine.
import { S } from '../state.js';
import { lang, t } from '../i18n.js';
import { indexSettings } from '../settings.js';
import { emit } from './bus.js';
import { BASE, VERSION, createEngine, engine, fetchJson } from './engine.js';
import { readLink } from './links.js';
import { choosePrinter, entryOf, ownReady, restoreOwn } from './presets.js';
import { progress, slicePlate } from './slicing.js';

/** Loads data and engine, then puts it on the last printer. Can be called again after it failed. */
export async function startEngine() {
  const again = engine?.started; // it ran before: a release can have replaced its files
  S.engineError = ''; S.download = null; S.compiling = false;
  emit('state');
  try {
    if (!engine) listen(createEngine());
    const started = engine.start(); // the largest file by far: it does not wait for the others
    started.catch(() => {}); // told below
    if (!S.layout) await loadData();
    S.version = await started;
    await restoreOwn();
    S.defs = await engine.call('definitions');
    S.purposes = Object.fromEntries((await engine.call('purposes')).map((p) => [p.id, p]));
    indexSettings();
    S.engineReady = true; S.compiling = false;
  } catch (e) {
    console.error(e);
    engine.stop();
    S.engineError = typeof WebAssembly !== 'object' || /validat|CompileError|unsupported|Invalid opcode/i.test(String(e.message)) ? t('oldBrowser') : navigator.onLine && again ? t('pageChanged') : t('engineFail');
    emit('state');
    return false;
  }
  emit('state');
  if (S.printer) await choosePrinter(S.printer.vendor, S.printer.model, S.printer.preset);
  if (S.wantSlice) slicePlate();
  emit('started');
  return true;
}

let bytes = 0; // of the WebAssembly file, for the progress of its download
function listen(engine) {
  engine.addEventListener('download', ({ detail: { got, total } }) => { S.download = { got, total: Math.max(bytes || total, got) }; emit('state', { download: true }); });
  engine.addEventListener('compiling', () => { S.compiling = true; emit('state'); });
  engine.addEventListener('progress', ({ detail }) => progress(detail));
}
async function loadData() {
  const [printers, layout, settings, words, size] = await Promise.all([fetchJson('data/printers.json'), fetchJson('data/layout.json'), fetchJson('data/settings.json'), fetchJson(`data/${lang.index ? 'en' : 'ko'}.json`).catch(() => ({})), fetchJson('engine/size.json').catch(() => ({ wasm: 0 }))]);
  S.printers = printers; S.layout = layout; S.pages = settings.pages; S.options = settings.options; lang.engine = words;
  await ownReady; // also printers the visitor has made
  if (S.printer && !entryOf(S.printer.vendor, S.printer.model)) S.printer = null;
  bytes = size.wasm;
  readLink();
  emit('state');
  emit('data');
}

/** Lets the page work offline. */
export async function registerWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  try { await navigator.serviceWorker.register(`${BASE}sw.js`); await navigator.serviceWorker.ready; await keepFiles(); } catch { /* works online */ }
}
/** On the first visit everything was loaded before the service worker was there. It is told the files of this page, so
 *  that the page works offline and an open tab survives a new release. */
async function keepFiles() {
  if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); });
  const loaded = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(BASE) && !/\/sw\.js$/.test(u)), { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => { S.offline = data; };
  navigator.serviceWorker.controller.postMessage({ keep: [...new Set([...loaded, `${BASE}engine/verslicer.js?v=${VERSION}`, `${BASE}engine/verslicer.wasm?v=${VERSION}`])] }, [port2]);
}
/** Before anything is drawn: the language of the address, of the last visit, or of the browser. */
export function chooseLanguage(saved) {
  const wanted = new URLSearchParams(location.search).get('lang');
  lang.index = wanted === 'en' ? 1 : wanted === 'ko' ? 0 : saved ?? (/^ko\b/i.test(navigator.language) ? 0 : 1);
}
