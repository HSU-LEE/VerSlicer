// What the panels of the tools share: the table with X, Y, Z, the question mark with the keys, sizes measured from the program.
import { isMac } from '../state.js';
import { tr } from '../i18n.js';
import { pref } from '../core/prefs.js';
import { el, icon, im, tooltip } from '../ui/index.js';

const INCH = 25.4;
/** Lengths are shown in the unit of Preferences > Units. */
export const unit = () => (pref('use_inches') === '1' ? { name: tr('in'), factor: 1 / INCH } : { name: tr('mm'), factor: 1 });

let pen = null;
/** Width of a text in a panel, px. */
export function wide(text) {
  pen ??= document.createElement('canvas').getContext('2d');
  pen.font = `13px ${getComputedStyle(document.body).fontFamily}`;
  return Math.ceil(pen.measureText(text).width);
}

const text = globalThis.HTMLInputElement && Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; // not in the unit tests
/** Shows a value also in a field that has the focus: im.number leaves its text alone then. */
export function rewrite(field, value) {
  field.value = value;
  if (document.activeElement === field) { text.call(field, Number(value ?? 0).toFixed(2)); field.select(); }
}
/** Three numbers with a common name. { name, digits, min, max, onChange(axis, value), onFocus(axis | -1) } → { cells, set([x, y, z]) } */
export function triple({ name, onChange, onFocus, ...options }) {
  const cells = [0, 1, 2].map((k) => el('span', { class: 'vs-giz-typed' }, im.number({ width: 60, ...options, name: `${name} ${'XYZ'[k]}`, onChange: (v) => onChange(k, v), onFocus: () => onFocus?.(k), onBlur: () => onFocus?.(-1) })));
  for (const c of cells) {
    c.addEventListener('pointerdown', (e) => e.stopPropagation(), true); // typed, not dragged (BBLInputDouble): im.number must not see the press
    c.firstChild.addEventListener('input', () => { c.typing = true; });
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') c.typing = false; }, true);
    c.firstChild.addEventListener('blur', () => { c.typing = false; });
    c.firstChild.addEventListener('focus', () => requestAnimationFrame(() => { if (document.activeElement === c.firstChild) c.firstChild.select(); }));
  }
  return { cells, set(values) {
    cells.forEach((c, k) => {
      // After Enter the text would count a second time when the field is left ("Rotate (relative)").
      if (c.typing) c.firstChild.value = values[k]; else rewrite(c.firstChild, values[k]);
    });
  } };
}

/** The rows of Move, Rotate and Scale. head: element or text in front of X Y Z; rows: [[text, triple, unit, reset button]]; first: where the numbers start, px from the panel's edge; end: room behind the unit. */
export function coordinates({ head, rows, first, end }) {
  const line = (a, cells, u = null, reset = null) => [el('div', { class: 'vs-giz-name' }, a), ...cells.map((c) => el('div', { class: 'vs-giz-cell' }, c)), el('div', { class: 'vs-giz-unit' }, u), el('div', { class: 'vs-giz-reset' }, reset)];
  return el('div', { class: 'vs-giz-table', style: { gridTemplateColumns: `${first - 28}px repeat(3, 60px) 20px 16px`, width: `${first + 184 + end}px` } }, line(head, ['X', 'Y', 'Z'].map(im.axis)), rows.map(([a, t, u, reset]) => line(a, t.cells, u, reset)));
}
/** The choice of axes in front of X Y Z; its width follows the longest text as in the program. */
export function axesChoice({ items, value, onChange }) {
  const width = Math.round(wide(tr('Object coordinates')) * 1.2 + 22);
  return { width, node: im.combo({ items, value, width, name: tr('World coordinates'), onChange }) };
}
/** A reset arrow, hidden while there is nothing to reset. pictures: [usual, with the pointer on it] */
export const arrow = (pictures, title, onClick) => { const node = im.iconButton({ icon: () => el('span', { class: 'vs-giz-arrow' }, pictures.map((p) => icon(p, 16))), title, onClick }); node.hidden = true; return node; };

const PREFIX = isMac ? { alt: '⌥+', shift: 'Shift+', ctrl: '⌘+' } : { alt: 'Alt+', shift: 'Shift+', ctrl: 'Ctrl+' };
/** The question mark of a tool. rows() → [[what is held: '' | 'alt' | 'shift' | 'ctrl' | 'alt+shift', what is done, what happens]]; loose: more room between the lines, as in the painting tools */
export function help(rows, loose = false) {
  let box = null;
  const text = () => rows().map(([held, key, what]) => [`${held ? held.split('+').map((h) => PREFIX[h]).join('') : ''}${key}`, what]);
  const hide = () => { box?.remove(); box = null; };
  const show = () => {
    hide();
    const panel = node.closest('.vs-im') ?? node, r = panel.getBoundingClientRect();
    box = el('div', { class: `vs-giz-help${loose ? ' vs-giz-loose' : ''}`, role: 'tooltip' }, text().flatMap(([key, what]) => [el('span', {}, `${key}: `), el('span', {}, what)]));
    document.getElementById('layers')?.append(box);
    box.style.left = `${Math.max(2, Math.min(r.left + 1, innerWidth - box.offsetWidth - 2))}px`;
    box.style.top = `${r.bottom + 12 + box.offsetHeight > innerHeight ? Math.max(2, r.top - box.offsetHeight - 4) : r.bottom + 12}px`;
  };
  const node = el('button', { type: 'button', class: 'vs-im-help', 'aria-label': text().map((t) => t.join(': ')).join(', '), onpointerenter: (e) => { if (e.pointerType !== 'touch') show(); }, onpointerleave: hide, onfocus: (e) => { if (e.target.matches(':focus-visible')) show(); }, onblur: hide, onclick: () => (box ? hide() : show()) }, icon('toolbar_tooltip', 25), icon('toolbar_tooltip_hover', 25));
  node.close = hide;
  return node;
}

/** Something the page cannot do yet: greyed, and it says why under the pointer. */
export function later(node, why) { node.disabled = true; return tooltip(el('span', { class: 'vs-giz-later', tabindex: '0' }, node), why, { look: 'canvas' }); }
