// Check boxes, radio buttons, switches. The real input lies invisibly over its picture, so keys, labels and screen readers work by themselves.
import { el, props, newId } from './el.js';
import { tooltip } from './popup.js';
import { tr } from '../i18n.js';

const svg = (width, height, body) => { const box = el('span', { class: 'vs-picture', 'aria-hidden': 'true' }); box.innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`; return box; };
// check_on.svg, check_off.svg, check_half.svg and radio_*.svg in one: the stylesheet shows the right parts.
const CHECK = '<rect class="full" x="0" y="1" width="15" height="15" rx="1.5"/><rect class="line" x=".5" y="1.5" width="14" height="14" rx="1"/><polyline class="tick" points="12.5 6.5 5.5 11.5 2.5 7.5"/><line class="dash" x1="2.5" y1="8.5" x2="12.5" y2="8.5"/>';
const RADIO = '<circle class="ring" cx="8.5" cy="8.5" r="7"/><circle class="dot" cx="8.5" cy="8.5" r="5.5"/>';
const TOGGLE = '<rect class="track" x="2" width="20" height="14" rx="4"/><rect class="thumb" y="2" width="10" height="10" rx="3"/>';

/** Widgets/CheckBox.cpp, 18 x 18. { checked, half, label, gap, name, title, disabled, onChange(checked) }
 *  label: the text at its right (13 px as in dialogs, big: 14 px); without one, name tells a screen reader what it is.
 *  node.checked, node.half, node.disabled */
export function checkBox({ checked = false, half = false, label, name, title, disabled = false, big = false, onChange, className = '', ...attrs } = {}) {
  const input = el('input', { type: 'checkbox', 'aria-label': name, ...attrs });
  const node = el('label', { class: `vs-check ${big ? 'vs-check-big' : ''} ${className}`.replace(/\s+/g, ' ').trim() }, el('span', { class: 'vs-check-box' }, input, svg(18, 18, CHECK)), label ? el('span', { class: 'vs-check-text' }, label) : null);
  node.input = input;
  input.addEventListener('change', () => onChange?.(input.checked));
  props(node, {
    checked: [() => input.checked, (v) => { input.checked = v; }],
    half: [() => input.indeterminate, (v) => { input.indeterminate = v; }],
    disabled: [() => input.disabled, (v) => { input.disabled = v; }],
  });
  Object.assign(node, { checked, half, disabled });
  return title ? tooltip(node, title) : node;
}

/** Widgets/RadioGroup.cpp. { items: [{ value, label, title, disabled }], value, columns = 1, label, disabled, onChange(value) }
 *  Arrow keys go round. node.value, node.disabled */
export function radioGroup({ items, value, columns = 1, label, disabled = false, onChange, className = '' } = {}) {
  const name = newId('radio'), inputs = [];
  const node = el('div', { class: `vs-radios ${className}`.trim(), role: 'radiogroup', 'aria-label': label, style: { gridTemplateColumns: `repeat(${columns}, max-content)` } }, items.map((i) => {
    const input = el('input', { type: 'radio', name, value: String(i.value), onchange: () => onChange?.(i.value) });
    inputs.push(input);
    const row = el('label', { class: 'vs-radio' }, input, svg(18, 18, RADIO), el('span', { class: 'vs-radio-text' }, i.label));
    return i.title ? tooltip(row, i.title) : row;
  }));
  props(node, {
    value: [() => items[inputs.findIndex((i) => i.checked)]?.value, (v) => { inputs.forEach((n, i) => { n.checked = items[i].value === v; }); }],
    disabled: [() => inputs.every((i) => i.disabled), (v) => { inputs.forEach((n, i) => { n.disabled = v || Boolean(items[i].disabled); }); }],
  });
  node.value = value; node.disabled = disabled;
  return node;
}

/** Widgets/SwitchButton.cpp. Without labels: toggle_on / toggle_off, 27 x 16. With labels: ['Global', 'Objects'], a pill; the whole of it switches.
 *  { on, labels, name, title, disabled, warn, onChange(on) }   warn: 0 or 1, that label in the colour of changed values
 *  node.on, node.disabled, node.warn */
export function switchButton({ on = false, labels, name, title, disabled = false, warn, maxWidth, onChange, className = '', ...attrs } = {}) {
  const node = el('button', { type: 'button', role: 'switch', class: `${labels ? 'vs-pill' : 'vs-toggle'} ${className}`.trim(), 'aria-label': name ?? labels?.join(' / '), style: { maxWidth: maxWidth && `${maxWidth}px` }, ...attrs },
    labels ? labels.map((text) => el('span', { 'aria-hidden': 'true' }, text)) : svg(24, 14, TOGGLE));
  const set = (v) => { node.setAttribute('aria-checked', String(Boolean(v))); if (labels) node.setAttribute('aria-valuetext', labels[v ? 1 : 0]); };
  node.addEventListener('click', () => { set(!node.on); onChange?.(node.on); });
  props(node, { on: [() => node.getAttribute('aria-checked') === 'true', set], warn: [() => warn, (v) => { warn = v; if (labels) [...node.children].forEach((c, i) => c.classList.toggle('vs-changed', i === v)); }] });
  node.on = on; node.warn = warn; node.disabled = disabled;
  return title ? tooltip(node, title) : node;
}

/** ModeSwitchButton: three stops, a click takes the third of the width it hits. { value: 'simple' | 'advanced' | 'expert', disabled, onChange(value) } */
const MODES = ['simple', 'advanced', 'expert'], MODE_TIPS = ['Simple settings', 'Advanced settings', 'Expert settings'];
export function modeSwitch({ value = 'advanced', disabled = false, onChange, className = '' } = {}) {
  const input = el('input', { type: 'range', min: '0', max: '2', step: '1' });
  const node = el('span', { class: `vs-mode ${className}`.trim() }, el('span', { class: 'vs-mode-fill' }), [0, 1, 2].map(() => el('span', { class: 'vs-mode-dot' })), el('span', { class: 'vs-mode-thumb' }), input);
  const show = () => { node.dataset.stop = input.value; input.setAttribute('aria-valuetext', tr(MODE_TIPS[input.value])); };
  let last = '';
  const go = (i) => { if (String(i) === input.value) return; input.value = last = String(i); show(); onChange?.(MODES[i]); };
  // The browser's own slider jumps while pressed; the program changes on release and by thirds.
  node.addEventListener('mousedown', (e) => e.preventDefault()); // the focus stays in the slider
  node.addEventListener('pointerdown', (e) => { if (input.disabled || e.button) return; input.focus({ preventScroll: true, focusVisible: false }); node.classList.add('vs-pressed'); node.setPointerCapture(e.pointerId); });
  node.addEventListener('pointerup', (e) => {
    if (!node.classList.contains('vs-pressed')) return;
    node.classList.remove('vs-pressed');
    const r = node.getBoundingClientRect(), x = e.clientX - r.left;
    if (x >= 0 && x < r.width && e.clientY >= r.top && e.clientY < r.bottom) go(Math.min(2, Math.floor((x * 3) / r.width)));
  });
  node.addEventListener('pointercancel', () => node.classList.remove('vs-pressed'));
  input.addEventListener('input', () => { const now = input.value; if (now !== last) { last = now; show(); onChange?.(MODES[now]); } });
  input.setAttribute('aria-label', tr('Cycle settings visibility'));
  props(node, { value: [() => MODES[input.value], (v) => { input.value = last = String(Math.max(0, MODES.indexOf(v))); show(); }], disabled: [() => input.disabled, (v) => { input.disabled = v; node.classList.toggle('vs-off', v); }] });
  node.input = input;
  node.value = value; node.disabled = disabled;
  /** The icon beside it goes on to the next step: Simple, Advanced, Expert, Simple. */
  node.next = () => go((Number(input.value) + 1) % 3);
  return tooltip(node, () => tr(MODE_TIPS[input.value]));
}

/** MultiSwitchButton: segments of equal width. { items: [{ value, label, title, disabled }], value, label, disabled, onChange(value) } */
export function multiSwitch({ items, value, label, disabled = false, onChange, className = '' } = {}) {
  let now;
  const node = el('div', { class: `vs-segments ${className}`.trim(), role: 'radiogroup', 'aria-label': label }), all = items.map((i) => {
    const b = el('button', { type: 'button', role: 'radio', onclick: () => pick(i.value) }, el('span', {}, i.label));
    return i.title ? tooltip(b, i.title) : b;
  });
  node.append(...all);
  const show = (v) => { now = v; const i = items.findIndex((x) => x.value === v); all.forEach((b, n) => { b.setAttribute('aria-checked', String(n === i)); b.tabIndex = n === Math.max(i, 0) ? 0 : -1; }); };
  const pick = (v) => { if (v === now) return; show(v); onChange?.(v); };
  node.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = (items.findIndex((x) => x.value === now) + step + items.length) % items.length;
    if (!all[i].disabled) { pick(items[i].value); all[i].focus(); }
  });
  props(node, { value: [() => now, show], disabled: [() => all.every((b) => b.disabled), (v) => { all.forEach((b, i) => { b.disabled = v || Boolean(items[i].disabled); }); }] });
  node.value = value; node.disabled = disabled;
  return node;
}
