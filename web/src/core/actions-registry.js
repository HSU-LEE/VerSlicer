// Everything a menu, a button or a key can start has one entry here, found by its id. Menus, toolbars and shortcuts name
// ids only. core/commands.js declares the desktop's commands (label, icon, keys); who builds one calls define() again
// with its run, enabled, checked: later fields replace earlier ones. Without a run an action is there, but greyed.
import { isMac } from '../state.js';
import { tr } from '../i18n.js';
import { emit } from './bus.js';

const actions = new Map();
const yes = () => true, no = () => false;

/** { id, label, icon, keys, when, shown, enabled, checked, run, limit }
 *  label: () => string, or the desktop's English text; '…' at its end becomes the desktop's three dots
 *  keys:  'C+Shift+S' (C is Cmd on a Mac, Ctrl elsewhere), a list of such, or { mac, other }
 *  when:  where the keys work: 'frame' everywhere, 'canvas' in Prepare, 'preview', 'list'; one or a list
 *  limit: 'N2': cannot work in a browser; without a run it opens that explanation (pages/limits.js) */
export function define(action) {
  if (!action.id) throw new Error('An action needs an id');
  const old = actions.get(action.id);
  if (old) Object.assign(old, action); else actions.set(action.id, { shown: yes, checked: null, ...action });
  return actions.get(action.id);
}
export const get = (id) => actions.get(id);
export const all = () => [...actions.values()];

export function labelOf(id) {
  const { label } = actions.get(id) ?? {};
  if (typeof label === 'function') return label();
  const [text, context] = [label ?? id].flat(), dots = text.endsWith('…');
  return tr(dots ? text.slice(0, -1) : text, context).replace(/\(&.\)|&/g, '').trim() + (dots ? '...' : '');
}
export const isShown = (id) => Boolean(actions.get(id)?.shown());
export const isChecked = (id) => Boolean(actions.get(id)?.checked?.());
export function isEnabled(id, ctx) {
  const a = actions.get(id);
  return Boolean(a && (a.run || a.limit) && (a.enabled ?? yes)(ctx));
}
/** Starts an action. The answer is false when it is not possible now. */
export function run(id, ctx = {}) {
  const a = actions.get(id);
  if (!a) { console.error(`No such action: ${id}`); return false; }
  if (!isEnabled(id, ctx)) return false;
  return a.run ? a.run(ctx) : (emit('limit', { limit: a.limit, id }), true);
}

// ---- keys ---------------------------------------------------------------------------------------

const MAC = { C: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }, SIGN = { '⌘': 'C', '⌃': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' };
const CODES = { ',': 'Comma', '-': 'Minus', '/': 'Slash', '.': 'Period', Esc: 'Escape', Del: 'Delete', '⌫': 'Backspace' };
/** The keys of an action on this system: [{ mods: Set of C, Ctrl, Alt, Shift, key }] */
export function keysOf(action, mac = isMac) {
  const own = action?.keys && (action.keys.mac !== undefined || action.keys.other !== undefined) ? action.keys[mac ? 'mac' : 'other'] : action?.keys;
  return [own ?? []].flat().filter(Boolean).map((text) => {
    const signs = [...(/^[⌘⌃⌥⇧]+/.exec(text)?.[0] ?? '')], rest = text.slice(signs.length), parts = rest === '+' ? ['+'] : rest.replace(/\+\+$/, '+Plus').split('+');
    const key = parts.pop().replace('Plus', '+');
    return { mods: new Set([...signs.map((s) => SIGN[s]), ...parts.map((p) => (p === 'Ctrl' && !mac ? 'C' : p))]), key };
  });
}
/** As the menus write it: "⇧⌘S", "Ctrl+Shift+S". */
export function keyText(action, mac = isMac) {
  const [k] = keysOf(action, mac);
  if (!k) return '';
  const names = ['Ctrl', 'Alt', 'Shift', 'C'].filter((m) => k.mods.has(m));
  return mac ? names.map((m) => MAC[m]).join('') + tr(k.key) : [...['C', 'Alt', 'Shift'].filter((m) => k.mods.has(m)).map((m) => (m === 'C' ? 'Ctrl' : m)), tr(k.key)].join('+');
}
function hits(e, { mods, key }, mac) {
  if (mods.has('C') !== (mac ? e.metaKey : e.ctrlKey) || (mac && mods.has('Ctrl') !== e.ctrlKey) || mods.has('Alt') !== e.altKey) return false;
  if (key === '+' || key === '?') return e.key === key || (key === '+' && e.code === 'NumpadAdd'); // signs that need Shift on some keyboards
  if (mods.has('Shift') !== e.shiftKey) return false;
  // By the place of the key: the Korean input source sends ㅡ for M.
  if (/^[A-Z]$/.test(key)) return e.code ? e.code === `Key${key}` : e.key.toUpperCase() === key;
  if (/^\d$/.test(key)) return e.code === `Digit${key}` || e.code === `Numpad${key}`;
  return e.code === (CODES[key] ?? key) || e.key === (CODES[key] ?? key) || (key === '-' && e.code === 'NumpadSubtract');
}
/** The action a key press means in these places (the first one counts most); one that is possible now goes first. */
export function find(e, places, mac = isMac) {
  const found = [];
  for (const place of places) for (const a of actions.values()) if ([a.when].flat().includes(place) && keysOf(a, mac).some((k) => hits(e, k, mac))) found.push(a);
  return found.find((a) => isEnabled(a.id)) ?? found[0] ?? null;
}
/** Runs what a key press means. true: it was one of ours, also when it is not possible now, and the browser must not have it. */
export function pressed(e, places, ctx = {}) {
  const a = find(e, places);
  if (!a) return false;
  e.preventDefault();
  run(a.id, { ...ctx, key: true });
  return true;
}
