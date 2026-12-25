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

/** Puts new HTML into a box without touching the field somebody is typing in. */
export function patch(box, html) {
  const now = document.activeElement;
  if (!box.contains(now) || now === box) { box.innerHTML = html; return; }
  const next = document.createElement('div');
  next.innerHTML = html;
  const same = (a, b) => a.length === b.length && [...a].every((x, i) => x.nodeName === b[i].nodeName);
  const sync = (old, fresh) => {
    if (old.nodeType !== 1 || !old.contains(now)) { if (!old.isEqualNode(fresh)) old.replaceWith(fresh); return; }
    for (const { name, value } of [...fresh.attributes]) if (name !== 'value' && old.getAttribute(name) !== value) old.setAttribute(name, value);
    if (old === now) {
      if (old.type === 'checkbox') old.checked = fresh.checked;
      if (old.nodeName === 'BUTTON') old.innerHTML = fresh.innerHTML;
      else if ('value' in old && old.dataset.sent === old.value) { old.value = fresh.value; old.dataset.sent = old.value; } // done typing: show what was really set
      return;
    }
    if (!same(old.childNodes, fresh.childNodes)) { old.replaceWith(fresh); return; }
    const pairs = [...old.childNodes].map((o, i) => [o, fresh.childNodes[i]]);
    for (const [o, f] of pairs) sync(o, f);
  };
  if (!same(box.childNodes, next.childNodes)) { box.innerHTML = html; return; }
  const pairs = [...box.childNodes].map((o, i) => [o, next.childNodes[i]]);
  for (const [o, f] of pairs) sync(o, f);
}

export const hasModel = () => S.objects.some((o) => o.instances.some((i) => i.plate === S.plate));
export const first = (v) => (Array.isArray(v) ? v[0] : v);
export const nozzle = () => S.es?.printer.nozzles?.[0] ?? 0.4;
