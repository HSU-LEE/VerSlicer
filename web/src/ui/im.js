// The controls of the panels on the 3D view: gizmos, arrange, layer height. The program draws them with ImGui, so they look different
// from the rest (teal marks, small boxes). Measured from the running program at 100 %.
import { el, props, px, focus } from './el.js';
import { icon as makeIcon, iconNode } from './icons.js';
import { showTooltip, tooltip } from './popup.js';
import { dropDown } from './list.js';
import { tr } from '../i18n.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

/** The white box under the toolbar. Its columns are shared by all slider() rows: label | slider | number.
 *  tight: 6 px between the rows instead of 10, as in Move, Rotate and Scale. */
export const panel = ({ label, tight = false, className = '', ...attrs } = {}, ...rows) => el('div', { class: `vs-im ${tight ? 'vs-im-tight ' : ''}${className}`.trim(), role: 'group', 'aria-label': label, ...attrs }, ...rows);
/** Things side by side. gap: 10 px, the last row of painting and cut panels 6 to 12. */
export const row = (...items) => el('div', { class: 'vs-im-row' }, ...items);
export const separator = () => el('div', { class: 'vs-im-line', role: 'separator' });
export const text = (words, { color, bold = false } = {}) => el('div', { class: `vs-im-text ${bold ? 'vs-bold' : ''}`.trim(), style: { color } }, words);
/** Rows of cells with common columns: table([[combo, axis('X'), axis('Y'), axis('Z')], [text('Position'), number…, 'mm']]) */
export const table = (rows) => { const n = Math.max(...rows.map((r) => r.length)); return el('div', { class: 'vs-im-table', style: { gridTemplateColumns: `repeat(${n}, max-content)` } }, rows.flatMap((r) => Array.from({ length: n }, (_, i) => el('div', { class: `vs-im-cell ${i && r[i] instanceof Element ? '' : 'vs-im-left'}`.trim() }, r[i] ?? null)))); };
/** The coloured letter above a column of numbers. */
export const axis = (letter) => el('span', { class: `vs-im-axis vs-im-${letter.toLowerCase()}` }, letter);

/** BBLDragFloat: drag sideways to change, click to type. { value, min, max, digits = 2, speed = 0.05 per pixel, width = 41, name, title, disabled, onInput(v), onChange(v), onFocus, onBlur }
 *  onInput while dragging, onChange once at the end, on Enter and on leaving. node.value, node.disabled */
export function number({ value = 0, min = -Infinity, max = Infinity, digits = 2, speed = 0.05, width = 41, name, title, disabled = false, onInput, onChange, onFocus, onBlur, className = '' } = {}) {
  let now = value, from = null, typing = false; // typing: the text is a person's and not taken yet
  const node = el('input', { class: `vs-im-number ${className}`.trim(), type: 'text', inputmode: 'decimal', role: 'spinbutton', autocomplete: 'off', 'aria-label': name, 'aria-valuemin': Number.isFinite(min) ? min : undefined, 'aria-valuemax': Number.isFinite(max) ? max : undefined, disabled, style: { width: px(width) } });
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'), field = { get: () => own.get.call(node), set: (v) => own.set.call(node, v) };
  const write = () => { typing = false; field.set(now === null || now === undefined ? '' : Number(now).toFixed(digits)); node.setAttribute('aria-valuenow', now ?? ''); };
  const round = (v) => Number(clamp(v, min, max).toFixed(digits));
  const commit = () => { if (!typing) { write(); return; } const v = Number(field.get().replace(',', '.')); if (field.get().trim() === '' || !Number.isFinite(v) || v.toFixed(digits) === Number(now ?? NaN).toFixed(digits)) { write(); return; } now = round(v); write(); onChange?.(now); };
  node.addEventListener('pointerdown', (e) => { if (e.button || document.activeElement === node || node.disabled) return; e.preventDefault(); from = { x: e.clientX, value: Number(now) || 0, moved: false }; node.setPointerCapture(e.pointerId); });
  node.addEventListener('mousedown', (e) => { if (from) e.preventDefault(); });
  node.addEventListener('pointermove', (e) => { if (!from) return; const by = e.clientX - from.x; if (!from.moved && Math.abs(by) < 3) return; from.moved = true; const next = round(from.value + by * speed); if (next !== now) { now = next; write(); onInput?.(now); } });
  node.addEventListener('pointerup', () => { const drag = from; from = null; if (!drag) return; if (drag.moved) { if (now !== drag.value) onChange?.(now); } else { node.focus(); node.select(); } });
  node.addEventListener('pointercancel', () => { from = null; });
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { commit(); node.select(); } else if (e.key === 'Escape') { write(); node.blur(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const next = round((Number(field.get()) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 10 ** -Math.min(digits, 1))); if (next !== now) { now = next; write(); onChange?.(now); } } else if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); // letters are text here, not tools
  });
  node.addEventListener('input', () => { typing = true; });
  node.addEventListener('focus', () => onFocus?.());
  node.addEventListener('blur', () => { commit(); onBlur?.(); });
  Object.defineProperty(node, 'value', { get: () => now, set: (v) => { now = v; if (document.activeElement !== node) write(); }, configurable: true });
  write();
  return title ? tooltip(node, title) : node;
}

/** BBLSlider: a 2 px line with a triangle under it. { value, min, max, step, width = 105, name, digits, disabled, onInput(v), onChange(v) }; node.value */
export function track({ value = 0, min = 0, max = 1, step = 0.01, width = 105, name, disabled = false, onInput, onChange } = {}) {
  const input = el('input', { type: 'range', min, max, step, 'aria-label': name, disabled }), node = el('span', { class: 'vs-im-slider', style: { width: px(width) } }, el('span', { class: 'vs-im-fill' }), el('span', { class: 'vs-im-thumb' }), input);
  const show = () => node.style.setProperty('--at', max > min ? (input.value - min) / (max - min) : 0);
  input.addEventListener('input', () => { show(); onInput?.(Number(input.value)); });
  input.addEventListener('change', () => onChange?.(Number(input.value)));
  props(node, { value: [() => Number(input.value), (v) => { input.value = v; show(); }], disabled: [() => input.disabled, (v) => { input.disabled = v; }] });
  node.value = value;
  return node;
}
/** The usual row: label | slider | number. { label, value, min, max, step = 0.01, digits = 2, unit, width, title, disabled, onInput, onChange }
 *  label may be an element (the "Reset direction" button). node.value, node.disabled, node.label */
export function slider({ label, value = 0, min = 0, max = 1, step, digits = 2, unit = '', width = 105, name = typeof label === 'string' ? label : undefined, title, disabled = false, onInput, onChange } = {}) {
  const words = el('span', { class: 'vs-im-label' }, label);
  const line = track({ value, min, max, step: step ?? 10 ** -digits, width, name, disabled, onInput: (v) => { box.value = v; onInput?.(v); }, onChange });
  const box = number({ value, min, max, digits, name, disabled, onInput: (v) => { line.value = v; onInput?.(v); }, onChange: (v) => { line.value = v; onInput?.(v); onChange?.(v); } });
  const node = el('div', { class: 'vs-im-slide' }, words, line, el('span', { class: 'vs-im-box' }, box, unit ? el('span', { class: 'vs-im-unit' }, unit) : null));
  if (title) tooltip(words, title);
  return props(node, { value: [() => box.value, (v) => { box.value = v; line.value = v; }], disabled: [() => box.disabled, (v) => { box.disabled = v; line.disabled = v; }], label: [() => words.textContent, (v) => { words.replaceChildren(v); }] });
}
/** Section view of the painting tools: 0 to 1; other than 0 the label becomes the button "Reset direction". { value, onInput, onReset }; node.value */
export function sectionView({ value = 0, onInput, onChange, onReset } = {}) {
  const reset = button({ label: tr('Reset direction'), onClick: onReset });
  const label = (v) => { const next = v > 0 ? reset : tr('Section view'); if (node.firstChild.firstChild !== next) node.label = next; };
  const node = slider({ label: tr('Section view'), name: tr('Section view'), value: 0, min: 0, max: 1, onInput: (v) => { label(v); onInput?.(v); }, onChange });
  const inner = Object.getOwnPropertyDescriptor(node, 'value');
  props(node, { value: [inner.get, (v) => { inner.set(v); label(v); }] });
  node.value = value;
  return node;
}

/** { label, checked, title, disabled, onChange(checked) }; node.checked */
export function check({ label, checked = false, title, disabled = false, onChange } = {}) {
  const input = el('input', { type: 'checkbox', disabled, onchange: () => onChange?.(input.checked) }), node = el('label', { class: 'vs-im-check' }, input, el('span', { class: 'vs-im-tick', 'aria-hidden': 'true' }), el('span', {}, label));
  node.querySelector('.vs-im-tick').innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M3 8.5 6.5 12 13 5"/></svg>';
  input.checked = checked;
  props(node, { checked: [() => input.checked, (v) => { input.checked = v; }], disabled: [() => input.disabled, (v) => { input.disabled = v; }] });
  return title ? tooltip(node, title) : node;
}
/** { items: [{ value, label, disabled }], value, width = 86, name, disabled, onChange(value) }; node.value, node.items */
export function combo({ items, value, width = 86, name, title, disabled = false, onChange } = {}) {
  let list = null, now;
  const words = el('span', { class: 'vs-im-combo-text' }), node = el('button', { type: 'button', class: 'vs-im-combo', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': name, disabled, style: { minWidth: px(width) } }, el('span', { class: 'vs-im-arrow' }), words);
  const show = (v) => { now = v; const label = items.find((i) => i.value === v)?.label ?? ''; words.textContent = label; if (name) node.setAttribute('aria-label', `${name}: ${label}`); };
  const open = () => {
    node.setAttribute('aria-expanded', 'true');
    list = dropDown({ items, value: now, anchor: node, label: name, holder: () => node, onPick: (i) => { if (i.value !== now) { show(i.value); onChange?.(now); } }, onClose: () => { list = null; node.setAttribute('aria-expanded', 'false'); node.removeAttribute('aria-activedescendant'); } });
    list.element.classList.add('vs-im-list');
    list.place();
  };
  node.addEventListener('click', () => (list ? list.close({ focus: true }) : open()));
  node.addEventListener('keydown', (e) => {
    if (list) { if (list.key(e)) { e.preventDefault(); e.stopPropagation(); } return; }
    if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); open(); list?.start(); }
  });
  props(node, { value: [() => now, show], items: [() => items, (v) => { items = v; show(now); }] });
  show(value);
  return title ? tooltip(node, title) : node;
}
/** { label, icon, primary, disabled, title, name, onClick }; primary: the orange one of the text and SVG tools */
export function button({ label = '', icon, primary = false, disabled = false, title, name, onClick } = {}) {
  const node = el('button', { type: 'button', class: `vs-im-button ${primary ? 'vs-im-primary' : ''}`.trim(), disabled, 'aria-label': name, onclick: onClick }, iconNode(icon, 16), label ? el('span', {}, label) : null);
  return title ? tooltip(node, title) : node;
}
/** A small picture that does something: reset arrows, revert. { icon, title, disabled, onClick } */
export function iconButton({ icon, size = 16, title, name = title, disabled = false, onClick } = {}) {
  const node = el('button', { type: 'button', class: 'vs-im-icon', disabled, 'aria-label': name, onclick: onClick }, iconNode(icon, size));
  return title ? tooltip(node, title, { look: 'canvas' }) : node;
}
/** The row of brush shapes: one of them is chosen. { items: [{ value, icon, title, disabled }], value, label, onChange(value) }; node.value */
export function tools({ items, value, label, onChange } = {}) {
  let now;
  const all = items.map((i) => tooltip(el('button', { type: 'button', role: 'radio', class: 'vs-im-tool', 'aria-label': i.title, disabled: i.disabled, onclick: () => pick(i.value) }, iconNode(i.icon, 16)), i.title, { look: 'canvas' }));
  const node = el('div', { class: 'vs-im-tools', role: 'radiogroup', 'aria-label': label }, all);
  const show = (v) => { now = v; const at = items.findIndex((x) => x.value === v); all.forEach((b, n) => { b.setAttribute('aria-checked', String(n === at)); b.tabIndex = n === Math.max(at, 0) ? 0 : -1; }); };
  const pick = (v) => { if (v === now) return; show(v); onChange?.(v); };
  node.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault(); e.stopPropagation();
    let i = Math.max(0, items.findIndex((x) => x.value === now));
    do i = (i + by + items.length) % items.length; while (items[i].disabled && items[i].value !== now);
    pick(items[i].value); focus(all[i]);
  });
  props(node, { value: [() => now, show] });
  show(value);
  return node;
}
/** Text tabs of a panel (assembly, SVG tool). { items: [{ value, label }], value, label, onChange(value) } */
export function tabs({ items, value, label, onChange } = {}) {
  const node = tools({ items: items.map((i) => ({ ...i, title: i.title ?? i.label, icon: () => el('span', {}, i.label) })), value, label, onChange });
  node.classList.add('vs-im-tabs');
  return node;
}
/** The question mark at the lower left: hovering (or a tap, or the focus) shows the keys of the tool. rows: [['Alt+Left mouse button', 'Part selection']] */
export function helpIcon(rows) {
  const pictures = [makeIcon('toolbar_tooltip', 25), makeIcon('toolbar_tooltip_hover', 25)];
  const node = el('button', { type: 'button', class: 'vs-im-help', 'aria-label': rows.map(([keys, what]) => `${keys}: ${what}`).join(', '), onclick: () => showTooltip(node) }, pictures);
  return tooltip(node, () => el('div', { class: 'vs-im-keys' }, rows.flatMap(([keys, what]) => [el('span', {}, `${keys}: `), el('span', {}, what)])), { look: 'canvas', delay: 0 });
}
