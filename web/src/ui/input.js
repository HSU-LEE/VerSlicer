import { el, props, px, focus } from './el.js';
import { icon as makeIcon, iconNode } from './icons.js';
import { tooltip } from './popup.js';

/** The frame every box shares: border, hover, disabled; a click anywhere goes to the field. */
function frame(kind, { width, height, title, className = '' }, ...children) {
  const node = el('span', { class: `vs-input ${kind} ${className}`.trim(), style: { width: px(width), height: px(height) } }, ...children);
  node.addEventListener('mousedown', (e) => { if (e.target === node || e.target.matches('.vs-unit, .vs-icon')) { e.preventDefault(); node.input.focus(); } });
  return title ? tooltip(node, title) : node;
}
/** Enter and leaving the field hand the value over, once per change. */
function commits(input, hand) {
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && input.tagName === 'INPUT') hand(e); });
  input.addEventListener('blur', hand);
}

/** Widgets/TextInput.cpp: the unit stands inside the box at the right.
 *  { value, unit, icon, placeholder, width = 120, height = 31, disabled, label, title, align, type = 'text', inputmode, maxlength,
 *    parse, onInput(text), onChange(value) }
 *  parse: (text) → the value to hand over, or undefined: then the old text comes back.
 *  node.value, node.disabled, node.unit, node.input, node.select() */
export function textInput({ value = '', unit = '', icon, placeholder, width = 120, height, disabled = false, label, title, align, type = 'text', inputmode, maxlength, parse = (s) => s, onInput, onChange, className, ...attrs } = {}) {
  let last = String(value ?? ''), typing = false; // typing: a new value from outside must not take away what somebody is writing
  const input = el('input', { type, placeholder, inputmode, maxlength, 'aria-label': label, autocomplete: 'off', spellcheck: 'false', style: { textAlign: align }, ...attrs });
  const units = el('span', { class: 'vs-unit' }, unit);
  const node = frame('', { width, height, title, className }, iconNode(icon, 16), input, units);
  node.input = input;
  input.addEventListener('input', () => { typing = true; });
  commits(input, () => {
    typing = false;
    if (input.value === last) return;
    const next = parse(input.value);
    if (next === undefined) { input.value = last; return; }
    last = input.value = String(next);
    onChange?.(next);
  });
  if (onInput) input.addEventListener('input', () => onInput(input.value));
  props(node, {
    value: [() => input.value, (v) => { last = String(v ?? ''); if (input.value !== last && !(typing && document.activeElement === input)) input.value = last; }],
    disabled: [() => input.disabled, (v) => { input.disabled = v; node.classList.toggle('vs-off', v); }],
    unit: [() => units.textContent, (v) => { units.textContent = v; }],
  });
  node.select = () => { focus(input); input.select(); };
  node.value = value;
  node.disabled = disabled;
  return node;
}

/** Widgets/SpinInput.cpp: whole numbers, the two buttons at the left. Holding one repeats after 0.4 s, ten times a second. */
export function spinInput({ value = 0, min = -Infinity, max = Infinity, step = 1, unit = '', width = 120, height, disabled = false, label, title, onChange, className } = {}) {
  let now, timer = 0, typing = false; // as in textInput
  const input = el('input', { type: 'text', inputmode: 'numeric', role: 'spinbutton', 'aria-label': label, 'aria-valuemin': Number.isFinite(min) ? min : undefined, 'aria-valuemax': Number.isFinite(max) ? max : undefined, autocomplete: 'off' });
  const show = (v) => { now = Math.max(min, Math.min(max, Math.round(v))); if (!(typing && document.activeElement === input)) input.value = now; input.setAttribute('aria-valuenow', now); };
  const change = (v) => { const old = now; typing = false; show(v); if (now !== old) onChange?.(now); };
  const typed = () => { const v = Number(input.value); return input.value.trim() !== '' && Number.isFinite(v) ? v : now; };
  const stop = () => { clearTimeout(timer); clearInterval(timer); timer = 0; };
  const half = (name, sign) => el('button', { type: 'button', tabindex: '-1', 'aria-hidden': 'true', class: 'vs-spin-half', onmousedown: (e) => e.preventDefault(), onpointerdown: (e) => { // the field keeps or takes the focus
    if (e.button) return;
    if (document.activeElement !== input) input.focus();
    const go = () => change(typed() + sign * step);
    go(); stop();
    timer = setTimeout(() => { timer = setInterval(go, 100); }, 400);
    e.target.setPointerCapture?.(e.pointerId);
  }, onpointerup: () => { stop(); input.select(); }, onpointercancel: stop }, makeIcon(name, 6, { width: 12 }));
  const node = frame('vs-spin', { width, height, title, className }, el('span', { class: 'vs-spin-halves' }, half('spin_inc', 1), half('spin_dec', -1)), input, el('span', { class: 'vs-unit' }, unit));
  node.input = input;
  input.addEventListener('input', () => { const clean = input.value.replace(min < 0 ? /(?!^-)[^\d]/g : /\D/g, ''); if (clean !== input.value) input.value = clean; typing = true; });
  input.addEventListener('keydown', (e) => {
    const sign = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (sign) { e.preventDefault(); change(typed() + sign * step); }
  });
  commits(input, () => { stop(); change(typed()); });
  props(node, {
    value: [() => now, show],
    disabled: [() => input.disabled, (v) => { input.disabled = v; for (const b of node.querySelectorAll('button')) b.disabled = v; node.classList.toggle('vs-off', v); }],
  });
  show(value);
  node.disabled = disabled;
  return node;
}

/** Several lines, for G-code and notes. */
export function textArea({ value = '', width = '100%', height = 150, disabled = false, label, title, placeholder, code = false, onInput, onChange, className = '' } = {}) {
  let last = value;
  const node = el('textarea', { class: `vs-area ${code ? 'vs-code' : ''} ${className}`.trim(), 'aria-label': label, placeholder, spellcheck: 'false', disabled, style: { width: px(width), height: px(height) } });
  node.value = value;
  if (onInput) node.addEventListener('input', () => onInput(node.value));
  commits(node, () => { if (node.value !== last) onChange?.(last = node.value); });
  return title ? tooltip(node, title) : node;
}
