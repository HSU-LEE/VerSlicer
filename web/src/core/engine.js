// The engine and the files it needs. Only core/ talks to it.
import { Engine, EngineError } from '../engine/client.js';

export { EngineError };
export const BASE = globalThis.document?.baseURI ? new URL('./', document.baseURI).href : '';
/** The engine and its data keep their names from release to release: the version keeps old copies out of caches. */
export const VERSION = import.meta.env?.VITE_DATA_VERSION ?? 'dev';
export const dataUrl = (path) => `${BASE}${path}?v=${VERSION}`;
export async function fetchJson(path) {
  const r = await fetch(dataUrl(path));
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${path}`);
  return r.json();
}

export let engine = null;
/** size: bytes of the WebAssembly file, for the progress of the download. Tests put their own engine here. */
export const useEngine = (e) => (engine = e);
export const createEngine = (size) => useEngine(new Engine(BASE, size, VERSION));
