// Context menus and the menus of the top bar.
import { el, narrow, focus } from './el.js';
import { iconNode } from './icons.js';
import { byKeyboard, longPress, popup } from './popup.js';
import * as actions from '../core/actions-registry.js';

/* An entry of a menu:
   'edit.clone'                      an action of the registry: label, icon, keys, enabled, checked, shown come from there
   { id, ctx, label, icon, keys }    the same with a context for run(), another label, picture or key text
   '-'                               a line; lines at the ends and double ones disappear
   { label, items, icon, enabled }   a submenu; items may be a function
   { label, run, icon, keys, enabled, checked, radio, title }   without the registry; enabled and checked: value or function */
const value = (v, ...args) => (typeof v === 'function' ? v(...args) : v);
function read(entry, base) {
  if (entry === '-') return entry;
  const e = typeof entry === 'string' ? { id: entry } : entry;
  if (!e || value(e.shown) === false) return null;
  if (e.items) { const items = tidy(value(e.items), base); return { ...e, label: value(e.label), items, on: value(e.enabled) !== false && items.length > 0 }; }
  if (!e.id || e.run) return { ...e, label: value(e.label), on: value(e.enabled) !== false, tick: e.checked === undefined ? undefined : Boolean(value(e.checked)) };
  const a = actions.get(e.id), ctx = { ...base, ...e.ctx };
  if (!a) { console.error(`No such action: ${e.id}`); return { label: e.id, on: false }; }
  if (!actions.isShown(e.id)) return null;
  return { id: e.id, label: value(e.label) ?? actions.labelOf(e.id), icon: e.icon ?? a.icon, keys: value(e.keys) ?? actions.keyText(a), on: actions.isEnabled(e.id, ctx), tick: a.checked ? actions.isChecked(e.id) : undefined, title: e.title ?? a.title, run: () => actions.run(e.id, ctx) };
}
function tidy(entries, base) {
  const list = entries.map((e) => read(e, base)).filter(Boolean);
  return list.filter((e, i) => e !== '-' || (i && list[i - 1] !== '-' && list.slice(i + 1).some((x) => x !== '-')));
}

/** openMenu(items, { x, y } | element, { ctx, label, align, gap, onSide }) → Promise of the chosen id or label, null when it was only closed.
 *  Arrow keys, Home, End, letters, Enter, Space, Esc. The focus goes back before the entry runs, so a dialog it opens returns there too.
 *  onSide(-1 | 1): ← and → at the first level, for a menu bar. */
export function openMenu(entries, where, { ctx = {}, label = '', align, gap = 0, onSide } = {}) {
  return new Promise((resolve) => {
    const items = tidy(entries, ctx), at = where instanceof Element ? { below: where, align, gap } : { at: where };
    if (!items.length) { resolve(null); return; }
    let done = false;
    const root = show(items, at, { label, onSide, finish(item) {
      done = true;
      root.close({ focus: true });
      resolve(item.id ?? item.label);
      item.run?.();
    }, closed() { if (!done) resolve(null); } });
  });
}

const pointer = { x: -1, y: -1 }; // where it was last
for (const type of ['pointermove', 'pointerdown']) globalThis.addEventListener?.(type, (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, true);

function show(items, at, { label, finish, closed, onSide, parent }) {
  let sub = null, subOf = null, timer = 0, search = '', searchAt = 0;
  let entered = null;
  const start = { ...pointer }; // a menu that opens under a pointer that rests is the keyboard's until that moves
  const pictures = items.some((i) => i.icon || i.tick !== undefined);
  const nodes = items.map((item) => {
    if (item === '-') return el('div', { class: 'vs-menu-line', role: 'separator' });
    const node = el('button', { type: 'button', class: 'vs-menu-item', role: item.tick === undefined ? 'menuitem' : item.radio ? 'menuitemradio' : 'menuitemcheckbox', tabindex: '-1', title: value(item.title), 'aria-disabled': item.on ? undefined : 'true',
      'aria-checked': item.tick === undefined ? undefined : String(item.tick), 'aria-haspopup': item.items ? 'menu' : undefined, 'aria-expanded': item.items ? 'false' : undefined, 'aria-keyshortcuts': item.keys || undefined, 'data-action': item.id },
      el('span', { class: `vs-menu-mark ${item.tick === undefined ? '' : item.radio ? 'vs-menu-radio' : 'vs-menu-check'}`.trim() }, item.tick === undefined ? iconNode(item.icon, 16) : null),
      el('span', { class: 'vs-menu-text' }, item.label), item.keys ? el('span', { class: 'vs-menu-keys', 'aria-hidden': 'true' }, item.keys) : null, item.items ? el('span', { class: 'vs-menu-arrow' }) : null);
    const enter = (e) => {
      if (e.pointerType === 'touch' || entered === node || (e.clientX === start.x && e.clientY === start.y)) return;
      entered = node;
      node.focus({ preventScroll: true });
      clearTimeout(timer);
      timer = setTimeout(() => { if (sub && subOf !== node) sub.close(); if (item.items && item.on) openSub(node, item); }, 120);
    };
    for (const type of ['pointerenter', 'pointermove']) node.addEventListener(type, enter);
    node.addEventListener('pointerleave', () => { if (entered === node) entered = null; });
    node.addEventListener('click', (e) => { if (!item.on) return; if (item.items) openSub(node, item, !e.detail); else finish(item); }); // only the keyboard goes into the submenu
    return node;
  });
  const box = el('div', { class: `vs-menu ${pictures ? '' : 'vs-menu-plain'}`.trim(), role: 'menu', 'aria-label': label, tabindex: '-1' }, nodes);
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  const usable = () => nodes.filter((n) => n.matches('.vs-menu-item:not([aria-disabled])'));
  function openSub(node, item, start) {
    if (!sub || subOf !== node) {
      sub?.close();
      subOf = node;
      node.setAttribute('aria-expanded', 'true');
      sub = show(item.items, { right: node, gap: 0, dy: -4 }, { label: item.label, finish, parent: node, closed: () => { node.setAttribute('aria-expanded', 'false'); if (subOf === node) { sub = null; subOf = null; } } });
    }
    if (start) sub.start();
  }
  box.addEventListener('keydown', (e) => {
    const all = usable(), i = all.indexOf(document.activeElement), go = (n) => all.at(n)?.focus();
    const item = items[nodes.indexOf(document.activeElement)];
    e.stopPropagation(); // no shortcut of the page while a menu is open
    if (e.key === 'ArrowDown') go((i + 1) % all.length);
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'ArrowRight') { if (item?.items && item.on) openSub(document.activeElement, item, true); else if (onSide) { handle.close(); onSide(1); } }
    else if (e.key === 'ArrowLeft') { if (parent) { handle.close(); parent.focus(); } else if (onSide) { handle.close(); onSide(-1); } }
    else if (e.key === 'Tab') handle.close({ focus: true });
    else if (e.key === 'Enter' || e.key === ' ') document.activeElement.click();
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      search = Date.now() - searchAt < 800 ? search + e.key : e.key; searchAt = Date.now();
      const from = search.length > 1 ? Math.max(i, 0) : i + 1;
      [...all.slice(from), ...all.slice(0, from)].find((n) => n.querySelector('.vs-menu-text').textContent.toLowerCase().startsWith(search.toLowerCase()))?.focus();
    } else return;
    e.preventDefault();
  });
  const handle = popup(box, { ...at, onClose: () => { clearTimeout(timer); closed?.(); } });
  if (box.offsetHeight > innerHeight - 8 && !narrow()) { box.style.maxHeight = `${innerHeight - 8}px`; handle.place(); }
  if (!parent) focus(box);
  return Object.assign(handle, { start: () => usable()[0]?.focus() });
}

/** Opens a menu on right click, on the menu key and, by finger, on a long press (500 ms).
 *  make(event) → entries or null. Returns a function that takes it away again. */
export function contextMenu(node, make, options) {
  const show = (e, x, y) => { const items = make(e); if (items?.length) openMenu(items, { x, y }, options); return Boolean(items?.length); };
  const hold = longPress(node, show);
  const menu = (e) => {
    if (hold.down()) { e.preventDefault(); return; } // the browser's own long press; ours is under way
    const r = e.target.getBoundingClientRect(), key = byKeyboard(e);
    if (show(e, key ? r.left + 8 : e.clientX, key ? r.bottom : e.clientY)) e.preventDefault();
  };
  node.addEventListener('contextmenu', menu);
  return () => { hold.off(); node.removeEventListener('contextmenu', menu); };
}
