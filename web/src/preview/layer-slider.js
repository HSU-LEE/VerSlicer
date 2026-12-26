// The vertical slider with two thumbs, the one-layer mode and "Jump to Layer" (05 §4, IMSlider.cpp:865). A child of 98.4 px at the right edge;
// all numbers are the program's, which draws this slider at 0.6 of its size.
import { S } from '../state.js';
import { on } from '../core/bus.js';
import { define } from '../core/actions-registry.js';
import { t, tr } from '../i18n.js';
import { el, icon, popup, setIcon, tooltip } from '../ui/index.js';
import { layerTime } from './data.js';
import { activeLayer, lastLayer, moveActive, now, setActive, switchOneLayer } from './current.js';

const P = S.preview;
const APART = 7.2; // how much the thumbs keep between them
/** From the end of the slider to where a thumb stops; the program's unit is another one in English. */
const edge = () => 36 * (Number(getComputedStyle(box).getPropertyValue('--vs-pv-k')) || 1) + 3.6;
let box, layer, thumbs, time, ticks, one, menu = null, dialog = null;

const label = (k) => (now.zs.length ? `${k + 1}\n${now.zs[k].toFixed(2)}` : '0');
const ratio = (k) => (lastLayer() ? k / lastLayer() : 0);
/** Where a layer stands, from the top: the two thumbs have a region of their own. */
function place(k, thumb) {
  const h = box.clientHeight, end = edge(), top = end + (thumb === 'low' ? APART : 0), bottom = h - end - (thumb === 'high' ? APART : 0);
  return bottom - (bottom - top) * ratio(k);
}
function layerAt(y, thumb) {
  const a = place(0, thumb), b = place(lastLayer(), thumb);
  return Math.round(Math.max(0, Math.min(1, (a - y) / (a - b || 1))) * lastLayer());
}
const active = () => (P.one ? 'one' : P.active);

function draw() {
  box.hidden = S.tab !== 'preview' || P.stats;
  one.hidden = box.hidden;
  if (box.hidden) { closeMenu(); return; }
  box.classList.toggle('vs-pv-single', P.one);
  for (const [name, node] of Object.entries(thumbs)) {
    const k = name === 'low' ? P.low : P.high;
    node.hidden = P.one && name === 'low';
    node.style.top = `${place(k, P.one ? 'one' : name)}px`;
    node.classList.toggle('vs-pv-active', P.one || P.active === name);
    node.lastChild.textContent = label(k);
    for (const [key, v] of [['valuemin', 1], ['valuemax', lastLayer() + 1], ['valuenow', k + 1], ['valuetext', label(k).replace('\n', ', ')]]) node.setAttribute(`aria-${key}`, v);
  }
  layer.style.top = `${place(P.high, 'high')}px`;
  layer.style.height = `${place(P.low, 'low') - place(P.high, 'high')}px`;
  setIcon(one.firstChild, P.one ? 'one_layer_on' : 'one_layer_off', one.matches(':hover') ? 'hover' : '');
  one.setAttribute('aria-pressed', String(P.one));
}
/** The two grey ticks at the mouse and the time at which that layer ends. */
function hover(e) {
  const r = box.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, shown = e.pointerType !== 'touch' && x > 21 && y >= 0 && y <= r.height && now.ends.length > 0;
  ticks.hidden = time.hidden = !shown;
  if (!shown) return;
  const k = layerAt(y, active());
  ticks.style.top = `${place(k, active())}px`;
  time.textContent = layerTime(now.ends[k]);
  time.style.top = `${y + 21}px`;
  time.style.left = `${Math.min(x + 16, r.width - 4 - time.offsetWidth)}px`;
}
const leave = () => { ticks.hidden = time.hidden = true; };

function down(e) {
  if (e.button !== 0) return;
  const r = box.getBoundingClientRect(), y = e.clientY - r.top, near = e.pointerType === 'touch' ? 22 : 7.2;
  if (e.clientX - r.left < 21) return;
  e.preventDefault();
  const hit = P.one ? null : ['high', 'low'].map((name) => [Math.abs(place(name === 'low' ? P.low : P.high, name) - y), name]).filter(([d]) => d <= near).sort((a, b) => a[0] - b[0])[0];
  if (hit) setActive(hit[1]);
  thumbs[P.one ? 'high' : P.active].focus({ preventScroll: true });
  const start = y - place(activeLayer(), active()), grabbed = Math.abs(start) <= near, to = (v) => moveActive(layerAt(v, active()));
  if (!grabbed) to(y);
  box.setPointerCapture(e.pointerId);
  const move = (m) => { to(m.clientY - r.top - (grabbed ? start : 0)); hover(m); };
  const up = () => { box.removeEventListener('pointermove', move); for (const type of ['pointerup', 'pointercancel']) box.removeEventListener(type, up); };
  box.addEventListener('pointermove', move);
  for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, up);
}
/** The keys of a thumb that has the focus; the canvas has its own (keys.js). */
function key(e) {
  const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key], to = { Home: 0, End: lastLayer() }[e.key];
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) openMenu(); else if (by) moveActive(activeLayer() + by * (e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1)); else if (to !== undefined) moveActive(to); else return;
  e.preventDefault(); e.stopPropagation();
}

/** The menu on the plus. What changes the G-code needs a command the engine does not have yet (E4): those rows stay grey. */
function openMenu() {
  if (!now.paths || menu) return;
  const row = (text, tip, run) => tooltip(el('button', { type: 'button', role: 'menuitem', 'aria-disabled': run ? null : 'true', onclick: () => { if (run) { closeMenu(); run(); } } }, tr(text)), tip && (() => tr(tip)), { look: 'canvas' });
  const template = String([S.cfg.printer.template_custom_gcode].flat()[0] ?? '');
  const rows = [row('Add Pause', 'Insert a pause command at the beginning of this layer.'), row('Add Custom G-code', 'Insert custom G-code at the beginning of this layer.'),
    template && row('Add Custom Template', 'Insert template custom G-code at the beginning of this layer.'), row('Jump to Layer', '', jump),
    (S.es?.colors ?? []).length > 1 && el('button', { type: 'button', role: 'menuitem', 'aria-disabled': 'true', class: 'vs-pv-more' }, tr('Change Filament'))].filter(Boolean);
  const node = el('div', { class: 'vs-pv-menu', role: 'menu', 'aria-label': t('pvMenu'), onkeydown: (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { rows[(rows.indexOf(document.activeElement) + step + rows.length) % rows.length].focus(); e.preventDefault(); e.stopPropagation(); }
  } }, rows);
  const thumb = thumbs[P.one ? 'high' : P.active].getBoundingClientRect();
  menu = popup(node, { at: { x: innerWidth, y: thumb.top + thumb.height / 2 }, onClose: () => { menu = null; } });
  rows[0].focus({ preventScroll: true });
}
function closeMenu() { menu?.close(); }

/** "Jump to Layer": a small window in the middle of the canvas, which is dimmed meanwhile. */
function jump() {
  if (dialog || !now.paths) return;
  const back = document.activeElement, max = lastLayer() + 1, input = el('input', { inputmode: 'numeric', autocomplete: 'off', 'aria-label': tr('Please enter the layer number') });
  const value = () => (/^\d+$/.test(input.value) && input.value >= 1 && Number(input.value) <= max ? Number(input.value) : 0);
  const close = () => { dialog.remove(); dialog = null; if (back?.isConnected) back.focus({ preventScroll: true }); }, go = () => { const n = value(); if (n) { close(); moveActive(n - 1); } };
  const ok = el('button', { type: 'button', class: 'vs-pv-ok', disabled: true, onclick: go }, tr('OK')), cancel = el('button', { type: 'button', onclick: close }, tr('Cancel'));
  input.addEventListener('input', () => { ok.disabled = !value(); });
  dialog = el('div', { class: 'vs-pv-veil' }, el('div', { class: 'vs-pv-jump', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Jump to Layer'), onkeydown: (e) => {
    if (e.key === 'Escape') close(); else if (e.key === 'Enter' && document.activeElement !== cancel) go(); else if (e.key === 'Tab') { const all = [input, ok, cancel].filter((n) => !n.disabled); all[(all.indexOf(document.activeElement) + (e.shiftKey ? all.length - 1 : 1)) % all.length].focus(); } else { e.stopPropagation(); return; }
    e.preventDefault(); e.stopPropagation();
  } }, el('h2', {}, tr('Jump to Layer')), el('div', {}, el('p', {}, `${tr('Please enter the layer number')} (1 - ${max}):`), input, el('div', { class: 'vs-pv-buttons' }, ok, cancel))));
  box.parentElement.append(dialog);
  input.focus();
}

export function mount(host) {
  const thumb = (name, text) => el('div', { class: `vs-pv-thumb vs-pv-${name}`, role: 'slider', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': t(text), onfocus: () => { if (!P.one) setActive(name); }, onkeydown: key }, el('i'), el('span', { class: 'vs-pv-label' }));
  thumbs = { high: thumb('high', 'pvUpper'), low: thumb('low', 'pvLower') };
  layer = el('div', { class: 'vs-pv-range' });
  ticks = el('div', { class: 'vs-pv-ticks', hidden: true });
  time = el('div', { class: 'vs-pv-tip', hidden: true });
  box = el('div', { class: 'vs-pv-layers', role: 'group', 'aria-label': t('pvLayers'), hidden: true, onpointerdown: down, onpointermove: hover, onpointerleave: leave }, el('div', { class: 'vs-pv-strip' }), layer, thumbs.high, thumbs.low, ticks, time);
  box.addEventListener('wheel', (e) => { e.preventDefault(); moveActive(activeLayer() + (Math.sign(-(e.deltaY || e.deltaX)) * (e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1))); hover(e); }, { passive: false });
  const onThumb = (e) => { const r = thumbs[P.one ? 'high' : P.active].firstChild.getBoundingClientRect(); return Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) < (e.pointerType === 'touch' ? 24 : 10); };
  box.addEventListener('contextmenu', (e) => { e.preventDefault(); if (onThumb(e)) openMenu(); });
  let press = 0; // a long press is the right button of a touch screen
  box.addEventListener('pointerdown', (e) => { closeMenu(); if (e.pointerType === 'touch' && onThumb(e)) press = setTimeout(openMenu, 500); });
  for (const type of ['pointermove', 'pointerup', 'pointercancel']) box.addEventListener(type, (e) => { if (type !== 'pointermove' || Math.abs(e.movementY) > 2) clearTimeout(press); });
  one = el('button', { type: 'button', class: 'vs-pv-one', 'aria-label': tr('On/Off one layer mode of the vertical slider'), hidden: true, data: { action: 'preview.one_layer' }, onclick: () => switchOneLayer(), onpointerenter: draw, onpointerleave: () => setTimeout(draw) }, icon('one_layer_off', 33.6));
  host.append(box, one);
  const enabled = () => S.tab === 'preview' && now.zs.length > 0;
  define({ id: 'preview.one_layer', enabled, checked: () => P.one, run: () => switchOneLayer() });
  define({ id: 'preview.jump', enabled: () => S.tab === 'preview' && Boolean(now.paths), run: jump });
  on('preview', draw);
  on('tab', draw);
  new ResizeObserver(draw).observe(host);
}
