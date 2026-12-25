// Shared state and small DOM helpers.
import { prefs } from './store.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const icon = (n) => `<svg class="icon" aria-hidden="true"><use href="#i-${n}"/></svg>`;
export const phone = () => innerWidth <= 720;
export const touch = () => matchMedia('(pointer: coarse)').matches;
export const isMac = /Mac|iP(hone|ad)/.test(navigator.platform ?? '');

export const S = {
  engineReady: false, engineError: '', download: null, compiling: false,
  printers: [], layout: null, defs: {}, purposes: {},
  printer: prefs.get('printer', null),     // { vendor, model, preset }
  printerReady: false, busy: '',
  es: null,                                 // the engine's state()
  cfg: { print: {}, filament: {}, printer: {}, project: {} }, base: { print: {}, filament: {}, printer: {} },
  presets: { print: [], filament: [], printer: [] },
  objects: [], plate: 0, plates: [''], fileName: '',
  purpose: 'plain', purposeKeys: [], keepLayer: false,
  spots: null, dismissed: new Set(),
  phase: 'idle',                            // idle | slicing | error
  progress: { percent: 0, text: '' }, error: null, wantSlice: false,
  result: null, previous: null, stale: false, view: 'prepare', layer: 0, move: 1000, colorBy: 'role', hidden: new Set(), travel: false,
  panel: '', cat: '', query: '', onlyChanged: false, scope: 'all', slot: 0,
  aiMode: 'change', chat: [], proposal: null, aiBusy: false,
  tool: 'none', paint: { kind: 'support', state: 1, radius: 2, shape: 'circle' }, cut: 50, cutBoth: true, keepRatio: true,
  feedback: null, theme: document.documentElement.dataset.theme,
};

export const hasModel = () => S.objects.some((o) => o.instances.some((i) => i.plate === S.plate));
export const first = (v) => (Array.isArray(v) ? v[0] : v);
export const nozzle = () => S.es?.printer.nozzles?.[0] ?? 0.4;
