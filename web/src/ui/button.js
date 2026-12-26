import { el, focus } from './el.js';
import { icon as makeIcon, iconNode } from './icons.js';
import { tooltip } from './popup.js';

/** Widgets/Button.cpp: type 'window' | 'choice' | 'compact' | 'parameter' | 'expanded', style 'regular' | 'confirm' | 'alert' | 'disabled'. */
export function button({ label = '', icon, iconSize = 20, type = 'window', style = 'regular', disabled = false, title, name, className = '', onClick, ...attrs } = {}) {
  const text = el('span', { class: 'vs-button-text' }, label);
  const node = el('button', { type: 'button', class: `vs-button vs-button-${type} vs-style-${style} ${className}`.trim(), disabled, 'aria-label': name, onclick: onClick, ...attrs }, iconNode(icon, iconSize), label ? text : null);
  node.setLabel = (value) => { text.textContent = value; if (!text.isConnected) node.append(text); };
  node.setStyle = (value) => { node.className = node.className.replace(/vs-style-\w+/, `vs-style-${value}`); };
  // A label that was cut shows itself in full.
  tooltip(node, title ?? (() => (text.scrollWidth > text.clientWidth ? text.textContent : '')));
  return node;
}

/** ScalableButton: only a picture, 16 px, no border, no hover drawing. name: for screen readers, default the tooltip.
 *  hover: true takes the icon's _hover file; pressed: a two-state button. */
export function iconButton({ icon, size = 16, title, name = typeof title === 'string' ? title : undefined, disabled = false, hover = false, pressed, className = '', onClick, ...attrs } = {}) {
  const image = typeof icon === 'string' ? makeIcon(icon, size) : iconNode(icon), node = el('button', { type: 'button', class: `vs-icon-button ${className}`.trim(), disabled, 'aria-label': name, 'aria-pressed': pressed === undefined ? undefined : String(pressed), onclick: onClick, ...attrs }, image);
  node.setIcon = (other) => { const next = typeof other === 'string' ? makeIcon(other, size) : iconNode(other); node.firstChild.replaceWith(next); if (typeof other === 'string') icon = other; };
  if (hover) for (const [type, state] of [['pointerenter', 'hover'], ['pointerleave', ''], ['focus', 'hover'], ['blur', '']])
    node.addEventListener(type, () => { if (!node.disabled) node.firstChild.replaceWith(makeIcon(icon, size, { state })); });
  if (title) tooltip(node, title);
  return node;
}

/** Widgets/HyperLink.cpp: 14 px bold and underlined; the tooltip is the address. Without href it is a button. */
export function link({ label, href, bold = true, title = href, onClick, className = '' } = {}) {
  const cls = `vs-link ${bold ? '' : 'vs-link-plain'} ${className}`.replace(/\s+/g, ' ').trim();
  const node = href ? el('a', { class: cls, href, target: '_blank', rel: 'noopener', onclick: onClick }, label) : el('button', { type: 'button', class: cls, onclick: onClick }, label);
  return title ? tooltip(node, title) : node;
}

const WORDS = { ok: 'OK', yes: 'Yes', no: 'No', cancel: 'Cancel', apply: 'Apply', confirm: 'Confirm', save: 'Save', close: 'Close', next: 'Next', back: 'Back', remove: 'Remove', delete: 'Delete', abort: 'Abort', stop: 'Stop', reset: 'Reset', clear: 'Clear', exit: 'Exit', quit: 'Quit' };
const PRIMARY = ['ok', 'yes', 'apply', 'confirm', 'save'], ALERT = ['remove', 'delete', 'abort', 'stop', 'reset', 'clear', 'exit', 'quit'];

/** Widgets/DialogButtons.cpp. buttons: 'ok' or { id, label, style, disabled, title, onClick }; the row calls onPick(id, button).
 *  left: that many buttons stand at the left edge. extra: an element in front of the buttons (the "don't ask again" box).
 *  row.buttons = { id: <button> }, row.primary = <button>. tr: how to translate the known words. */
export function dialogButtons({ buttons, left = 0, extra, primary, onPick, tr = (s) => s } = {}) {
  const list = buttons.map((b) => (typeof b === 'string' ? { id: b } : b)), single = list.length === 1;
  const main = single ? list[0].id : primary ?? PRIMARY.find((id) => list.some((b) => b.id === id));
  const alert = single ? null : ALERT.find((id) => list.some((b) => b.id === id));
  const byId = {}, nodes = list.map((b) => (byId[b.id] = button({
    label: b.label ?? tr(WORDS[b.id] ?? b.id), type: 'choice', style: b.style ?? (b.id === main ? 'confirm' : b.id === alert ? 'alert' : 'regular'),
    disabled: b.disabled, title: b.title, 'data-button': b.id, onClick: () => onPick?.(b.id, b),
  })));
  const row = el('div', { class: 'vs-dialog-buttons' }, nodes.slice(0, left), extra, el('span', { class: 'vs-stretch' }), nodes.slice(left));
  row.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key], all = nodes.filter((n) => !n.disabled), i = all.indexOf(document.activeElement);
    if (!step || i < 0) return;
    e.preventDefault();
    focus(all.at((i + step) % all.length));
  });
  return Object.assign(row, { buttons: byId, primary: byId[main] ?? null });
}
