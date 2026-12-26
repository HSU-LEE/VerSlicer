// The drop-down list and the combo box that opens it.
import { el, props, px, newId, narrow, focus } from './el.js';
import { icon as makeIcon, iconNode } from './icons.js';
import { popup, tooltip } from './popup.js';
import { tr } from '../i18n.js';

/* An item of a list:
   { value, label, icon, title, disabled }   a row. icon: name, element or () => element; label '' when the icon says it all (then add name)
   { split: true, label }                    a heading with a line, or only the line
   { label, items: [...], disabled }         a row that opens a second list beside it
   { label, run }                            a command: it runs, the value stays as it was */
const pickable = (i) => i && !i.split && !i.disabled;
/** Every row with a value, also those inside a second list. */
export const flatItems = (items) => items.flatMap((i) => (i.items ? flatItems(i.items) : i.split || i.run ? [] : [i]));

/** Widgets/DropDown.cpp. { items, value, anchor, at, label, iconSize = 16, minWidth, maxWidth, onPick(item), onClose({ picked }) } → handle of popup()
 *  Opens 6 px under the anchor, at least as wide as it, 15 rows and a half at most, and takes the focus.
 *  right, holder, typed are for the second list and the combo box, which keeps the focus and passes its keys to handle.key(event). */
export function dropDown({ items, value, anchor, right, at, label = '', iconSize = 16, maxWidth, minWidth, onPick, onClose, holder, typed = false } = {}) {
  const id = newId('list'), rows = [], iconWidth = Math.max(0, ...items.map((i) => (i.icon ? 1 : 0)));
  let active = -1, sub = null, subRow = -1, inSub = false, picked = false, search = '', searchAt = 0;
  const body = el('div', { class: 'vs-list-rows', role: 'listbox', id, 'aria-label': label, tabindex: '-1' });
  const box = el('div', { class: 'vs-list', style: { minWidth: px(minWidth ?? (anchor ? anchor.offsetWidth : undefined)), maxWidth: px(maxWidth) } }, body);

  for (const [n, item] of items.entries()) {
    if (item.split) { rows.push(null); body.append(el('div', { class: 'vs-list-split', role: 'presentation' }, item.label ? el('span', {}, item.label) : null)); continue; }
    const chosen = !item.items && !item.run && item.value === value, text = el('span', { class: 'vs-list-text' }, item.label ?? String(item.value));
    const row = el('div', { class: `vs-list-row ${item.label === '' ? 'vs-list-iconic' : ''}`.trim(), role: 'option', id: `${id}-${n}`, 'aria-selected': String(chosen), 'aria-disabled': item.disabled ? 'true' : undefined, 'aria-haspopup': item.items ? 'listbox' : undefined, 'aria-label': item.name },
      el('span', { class: 'vs-list-check' }, chosen ? makeIcon('checked', 16) : null),
      iconWidth ? el('span', { class: 'vs-list-icon', style: { minWidth: px(iconSize) } }, iconNode(item.icon, iconSize)) : null, text,
      item.items ? makeIcon('hms_arrow', 16, { className: 'vs-list-arrow' }) : null);
    tooltip(row, item.title ?? (() => (text.scrollWidth > text.clientWidth ? text.textContent : '')));
    row.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch' && active !== n) go(n, { open: true }); });
    row.addEventListener('click', () => choose(n));
    rows.push(row);
    body.append(row);
  }

  function go(n, { open = false, reveal = false } = {}) {
    rows[active]?.classList.remove('vs-active');
    active = n;
    const row = rows[n];
    if (sub && subRow !== n) { sub.close(); sub = null; }
    if (!row) return;
    row.classList.add('vs-active');
    if (reveal) row.scrollIntoView({ block: 'nearest' });
    (holder?.() ?? body).setAttribute('aria-activedescendant', row.id);
    if (open && items[n].items && !items[n].disabled && !narrow()) openSub(n);
  }
  function openSub(n) {
    if (sub && subRow === n) return sub;
    subRow = n;
    sub = dropDown({ items: items[n].items, value, right: rows[n], minWidth: 0, label: items[n].label, iconSize, maxWidth, holder: holder ?? (() => body), typed, onPick: finish, onClose: () => { sub = null; inSub = false; } });
    return sub;
  }
  function choose(n) {
    const item = items[n];
    if (!pickable(item)) return;
    if (item.items) { go(n); openSub(n).start(); inSub = true; return; }
    finish(item);
  }
  function finish(item) {
    picked = true;
    handle.close({ focus: true });
    onPick?.(item);
  }
  const step = (from, by) => { for (let i = from + by; i >= 0 && i < items.length; i += by) if (pickable(items[i]) && !rows[i].hidden) return i; return from < 0 || from >= items.length ? -1 : from; };
  /** The keys of the list, wherever the focus is. true: it was one of them. */
  function key(e) {
    if (inSub && sub) return sub.key(e);
    const page = 14, moves = { ArrowDown: () => step(active, 1), ArrowUp: () => step(active < 0 ? items.length : active, -1), Home: () => step(-1, 1), End: () => step(items.length, -1), PageDown: () => step(Math.min(active + page, items.length), -1), PageUp: () => step(Math.max(active - page, -1), 1) };
    if (moves[e.key]) { const n = moves[e.key](); if (n >= 0) go(n, { reveal: true }); return true; }
    if (e.key === 'ArrowRight' && items[active]?.items) { choose(active); return true; }
    if (e.key === 'ArrowLeft' && right) { handle.close(); return true; }
    if (e.key === 'Enter' || (e.key === ' ' && !typed && !(search && Date.now() - searchAt < 800))) { choose(active); return true; }
    if (e.key === 'Tab') { handle.close(); return false; }
    if (!typed && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      search = Date.now() - searchAt < 800 ? search + e.key : e.key; searchAt = Date.now();
      const from = search.length > 1 ? active : active + 1, order = items.map((_, i) => (i + Math.max(from, 0)) % items.length);
      const n = order.find((i) => pickable(items[i]) && (items[i].label ?? '').toLowerCase().startsWith(search.toLowerCase()));
      if (n !== undefined) go(n, { reveal: true });
      return true;
    }
    return false;
  }

  if (narrow() && items.length > 12) { // PLAN 7: a long list on a phone gets a search field
    const field = el('input', { class: 'vs-list-search', type: 'search', placeholder: tr('Search'), 'aria-label': tr('Search'), oninput: () => {
      const q = field.value.trim().toLowerCase();
      items.forEach((i, n) => { const row = rows[n]; if (row) row.hidden = Boolean(q) && !(i.label ?? '').toLowerCase().includes(q) && !i.items?.some((s) => s.label?.toLowerCase().includes(q)); });
    }, onkeydown: (e) => {
      if (!/^(Enter|ArrowDown|ArrowUp)$/.test(e.key) || e.isComposing) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Enter' && !(rows[active] && !rows[active].hidden)) go(step(-1, 1)); // the first one found
      key(e);
    } });
    box.prepend(field);
  }
  const handle = popup(box, { below: right ? undefined : anchor, right, at, gap: right ? -5 : 6, onClose: (how) => onClose?.({ ...how, picked }) });
  // Not enough room for all rows on either side: fewer rows, as at the edge of the screen.
  const a = (anchor ?? right)?.getBoundingClientRect(), room = right || !a ? innerHeight - 8 : Math.max(innerHeight - a.bottom, a.top) - 10;
  if (!box.classList.contains('vs-sheet') && box.offsetHeight > room) { box.style.maxHeight = px(room); handle.place(); }
  const chosen = items.findIndex((i) => !i.split && !i.items && !i.run && i.value === value);
  if (chosen >= 0) { rows[chosen].scrollIntoView({ block: 'nearest' }); active = right ? -1 : chosen; }
  if (!holder) { body.addEventListener('keydown', (e) => { if (key(e)) { e.preventDefault(); e.stopPropagation(); } }); focus(body); }
  return Object.assign(handle, { id, key, start: () => go(active >= 0 ? active : step(-1, 1), { reveal: true }) });
}

/** Widgets/ComboBox.cpp: arrow at the left, or the chosen row's icon in its place.
 *  { items, value, width = 120, height = 31, label, title, disabled, editable, placeholder, maxWidth, iconSize, text, onChange(value, item), onOpen }
 *  Arrow keys change the value at once, Enter and Space open the list, the wheel does nothing.
 *  editable: a value can be typed; onChange(text, item or null).  text: (item) → another text for the closed box.
 *  items may be a function: it is asked every time the list opens.
 *  node.value, node.items, node.disabled, node.open(), node.close() */
export function comboBox({ items = [], value, width = 120, height, label, title, disabled = false, editable = false, placeholder = '', maxWidth, iconSize = 16, text: shown = (i) => i.label ?? String(i.value), onChange, onOpen, className = '', ...attrs } = {}) {
  let list = null, now = value, given = items;
  const all = () => (typeof given === 'function' ? given() : given), itemOf = (v) => flatItems(all()).find((i) => i.value === v) ?? null;
  const picture = el('span', { class: 'vs-combo-icon' }), text = el('span', { class: 'vs-combo-text' });
  const input = editable ? el('input', { type: 'text', role: 'combobox', 'aria-label': label, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', autocomplete: 'off', placeholder }) : null;
  const node = editable ? el('span', { class: `vs-input vs-combo ${className}`.trim(), ...attrs }, picture, input)
    : el('button', { type: 'button', class: `vs-input vs-combo ${className}`.trim(), role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label, ...attrs }, picture, text);
  const main = input ?? node;
  Object.assign(node.style, { width: px(width), height: px(height) ?? '' });
  node.input = input;

  function show() {
    const item = itemOf(now), name = item ? shown(item) : editable ? String(now ?? '') : placeholder;
    if (input) input.value = name; else text.textContent = name;
    if (!input && label) node.setAttribute('aria-label', `${label}: ${item?.name ?? name}`);
    picture.replaceChildren(item?.icon ? iconNode(item.icon, iconSize) : makeIcon('drop_down', 16));
    node.classList.toggle('vs-combo-pictured', Boolean(item?.icon)); node.classList.toggle('vs-combo-hint', !item && !editable);
  }
  function pick(item) {
    if (item.run) { item.run(); return; }
    const old = now;
    now = item.value; show();
    if (now !== old) onChange?.(now, item);
  }
  function open() {
    if (list || main.disabled) return;
    onOpen?.();
    node.classList.add('vs-open');
    main.setAttribute('aria-expanded', 'true');
    list = dropDown({ items: all(), value: now, anchor: node, label, iconSize, maxWidth: maxWidth === 'double' ? node.offsetWidth * 2 : maxWidth, typed: editable, holder: () => main, onPick: pick, onClose: () => {
      list = null;
      node.classList.remove('vs-open');
      main.setAttribute('aria-expanded', 'false'); main.removeAttribute('aria-controls'); main.removeAttribute('aria-activedescendant');
    } });
    main.setAttribute('aria-controls', list.id);
  }
  const close = () => list?.close({ focus: true });
  (editable ? picture : node).addEventListener('click', () => { if (list) close(); else { main.focus(); open(); } });
  main.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (list) { if (list.key(e)) { e.preventDefault(); e.stopPropagation(); } return; }
    if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); open(); list?.start(); return; }
    const by = editable ? 0 : { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
    if (by && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); e.stopPropagation();
      const rows = flatItems(all()), from = rows.findIndex((i) => i.value === now);
      for (let i = from + by; i >= 0 && i < rows.length; i += by) if (!rows[i].disabled) { pick(rows[i]); break; }
    } else if (!editable && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); open(); list?.start(); }
    else if (editable && e.key === 'Enter') typed();
  });
  function typed() {
    const s = input.value, item = flatItems(all()).find((i) => shown(i) === s) ?? null, next = item ? item.value : s;
    if (next === now || (!item && s === String(now ?? ''))) return;
    now = next; show(); onChange?.(now, item);
  }
  input?.addEventListener('blur', typed);
  props(node, {
    value: [() => now, (v) => { now = v; show(); }],
    items: [() => given, (v) => { given = v; show(); }],
    disabled: [() => main.matches(':disabled'), (v) => { if (v) main.setAttribute('disabled', ''); else main.removeAttribute('disabled'); node.classList.toggle('vs-off', v); if (v) list?.close(); }],
  });
  node.open = open; node.close = close;
  show();
  node.disabled = disabled;
  tooltip(node, title ?? (() => (text.scrollWidth > text.clientWidth ? text.textContent : '')));
  return node;
}
