// The vertical slider with two thumbs, the one-layer mode, and what happens at a layer: ticks and bands of colour (05 §4, IMSlider.cpp:569, 865). A child of 98.4 px at the right edge;
// all numbers are the program's, which draws this slider at 0.6 of its size.
import { S } from '../state.js';
import { on } from '../core/bus.js';
import { define } from '../core/actions-registry.js';
import { t, tr } from '../i18n.js';
import { firstFilament } from '../core/plate-gcode.js';
import { el, icon, longPress, setIcon } from '../ui/index.js';
import { layerTime } from './data.js';
import { activeLayer, lastLayer, moveActive, now, setActive, switchOneLayer, tickAt, toView } from './current.js';
import { closeMenu, jump, menuHost, menuOpen, nameOf, openMenu, removeTick, wordsOf } from './layer-menu.js';

const P = S.preview;
const APART = 7.2; // how much the thumbs keep between them
/** From the end of the slider to where a thumb stops; the program's unit is another one in English. */
const edge = () => 36 * (Number(getComputedStyle(box).getPropertyValue('--vs-pv-k')) || 1) + 3.6;
let box, layer, thumbs, time, ticks, one, marks, bands;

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
    for (const [key, v] of [['valuemin', 1], ['valuemax', lastLayer() + 1], ['valuenow', k + 1], ['valuetext', [label(k).replace('\n', ', '), ...[tickAt(k)].filter(Boolean).map(nameOf)].join(', ')]]) node.setAttribute(`aria-${key}`, v);
  }
  layer.style.top = `${place(P.high, 'high')}px`;
  layer.style.height = `${place(P.low, 'low') - place(P.high, 'high')}px`;
  drawTicks();
  setIcon(one.firstChild, P.one ? 'one_layer_on' : 'one_layer_off', one.matches(':hover') ? 'hover' : '');
  one.setAttribute('aria-pressed', String(P.one));
}
/** Label, two grey lines and a picture for each tick; with the active thumb on it the picture deletes it. With a filament change
 *  the groove shows the filaments instead of the range: the first one from the bottom, another one from its tick upwards. */
function drawTicks() {
  const at = activeLayer(), changes = now.ticks.filter((t) => t.type === 'tool_change' || t.type === 'color_change'), h = box.clientHeight;
  marks.replaceChildren(...now.ticks.map((t) => {
    const here = t.layer === at, picture = here ? 'im_slider_delete' : { pause: 'im_gcode_pause', custom: 'im_gcode_custom', template: 'im_gcode_custom' }[t.type];
    return el('div', { class: `vs-pv-tick${here ? ' vs-pv-here' : ''}`, style: { top: `${place(t.layer, active())}px` }, data: { layer: t.layer } }, el('b', {}, nameOf(t)), picture && icon(picture, 8.4));
  }));
  layer.hidden = changes.length > 0;
  const colors = S.es?.colors ?? [], band = (color, top) => el('div', { class: 'vs-pv-band', style: { background: color, top: `${edge() - 0.6}px`, height: `${top - edge() + 0.6}px` } });
  bands.replaceChildren(...(changes.length ? [band(colors[firstFilament() - 1] ?? colors[0], h - edge() + 0.6), ...changes.map((t) => band((t.type === 'tool_change' && colors[t.extruder - 1]) || t.color, t.layer ? place(t.layer, active()) : h - edge() + 0.6))].map((b, i) => { if (i) b.classList.add('vs-pv-cut'); return b; }) : []));
}
/** The tick under the pointer: 31.2 × 9.6 px around its lines, for a finger more. */
function tickUnder(x, y, touch) {
  const wide = touch ? 21 : 15.6, high = touch ? 12 : 4.8;
  return Math.abs(x - box.clientWidth + 20.4) <= wide ? now.ticks.filter((t) => Math.abs(place(t.layer, active()) - y) <= high).sort((a, b) => Math.abs(place(a.layer, active()) - y) - Math.abs(place(b.layer, active()) - y))[0] ?? null : null;
}
/** On the picture that deletes the tick of the active thumb. */
const onDelete = (x, y, touch) => { const t = tickAt(activeLayer()), dx = x - box.clientWidth + 20.4; return t && dx >= (touch ? 8 : 9.6) && dx <= 21 && Math.abs(place(t.layer, active()) - y) <= (touch ? 12 : 4.2) ? t : null; };

/** The two grey ticks at the mouse and the time at which that layer ends; on a tick what happens there and when. */
function hover(e) {
  const r = box.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, shown = e.pointerType !== 'touch' && x > 21 && y >= 0 && y <= r.height && now.ends.length > 0;
  ticks.hidden = time.hidden = !shown;
  if (!shown) return;
  const tick = tickUnder(x, y), k = tick ? tick.layer : layerAt(y, active());
  for (const node of marks.children) node.classList.toggle('vs-pv-over', node.dataset.layer === String(tick?.layer));
  box.style.cursor = tick || onDelete(x, y) ? 'pointer' : '';
  ticks.hidden = Boolean(tick);
  ticks.style.top = `${place(k, active())}px`;
  time.textContent = tick ? [tick.layer && layerTime(now.ends[k - 1]), wordsOf(tick)].filter(Boolean).join('\n') : layerTime(now.ends[k]);
  time.style.top = `${y + 21}px`;
  time.style.left = `${Math.min(x + 16, r.width - 4 - time.offsetWidth)}px`;
}
const leave = () => { ticks.hidden = time.hidden = true; for (const node of marks.children) node.classList.remove('vs-pv-over'); };

function down(e) {
  if (e.button !== 0) return;
  const r = box.getBoundingClientRect(), y = e.clientY - r.top, near = e.pointerType === 'touch' ? 22 : 7.2;
  if (e.clientX - r.left < 21) return;
  e.preventDefault();
  const x = e.clientX - r.left, touch = e.pointerType === 'touch', doomed = onDelete(x, y, touch), tick = tickUnder(x, y, touch);
  const hit = P.one ? null : ['high', 'low'].map((name) => [Math.abs(place(name === 'low' ? P.low : P.high, name) - y), name]).filter(([d]) => d <= near).sort((a, b) => a[0] - b[0])[0];
  if (hit) setActive(hit[1]); else if (tick) moveActive(tick.layer);
  toView();
  const start = y - place(activeLayer(), active()), grabbed = Math.abs(start) <= near, to = (v) => moveActive(layerAt(v, active()));
  if (!grabbed && !doomed) to(y);
  box.setPointerCapture(e.pointerId);
  let moved = false;
  const move = (m) => { if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < (touch ? 6 : 2)) return; moved = true; to(m.clientY - r.top - (grabbed ? start : 0)); hover(m); };
  const up = (u) => {
    box.removeEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel']) box.removeEventListener(type, up);
    if (doomed && !moved && !menuOpen() && u.type === 'pointerup' && tickAt(activeLayer()) === doomed) removeTick(doomed);
  };
  box.addEventListener('pointermove', move);
  for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, up);
}
/** The keys of a thumb that has the focus; the canvas has its own (keys.js). */
function key(e) {
  const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key], to = { Home: 0, End: lastLayer() }[e.key];
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) showMenu(); else if (by) moveActive(activeLayer() + by * (e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1)); else if (to !== undefined) moveActive(to); else return;
  e.preventDefault(); e.stopPropagation();
}

const showMenu = () => openMenu(thumbs[P.one ? 'high' : P.active].firstChild);

export function mount(host) {
  const thumb = (name, text) => el('div', { class: `vs-pv-thumb vs-pv-${name}`, role: 'slider', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': t(text), onfocus: () => { if (!P.one) setActive(name); }, onkeydown: key }, el('i'), el('span', { class: 'vs-pv-label' }));
  thumbs = { high: thumb('high', 'pvUpper'), low: thumb('low', 'pvLower') };
  layer = el('div', { class: 'vs-pv-range' });
  marks = el('div', { class: 'vs-pv-marks' });
  bands = el('div', { class: 'vs-pv-bands' });
  ticks = el('div', { class: 'vs-pv-ticks', hidden: true });
  menuHost(host);
  time = el('div', { class: 'vs-pv-tip', hidden: true });
  box = el('div', { class: 'vs-pv-layers', role: 'group', 'aria-label': t('pvLayers'), hidden: true, onpointerdown: down, onpointermove: hover, onpointerleave: leave }, el('div', { class: 'vs-pv-strip' }), marks, bands, layer, thumbs.high, thumbs.low, ticks, time);
  box.addEventListener('wheel', (e) => { e.preventDefault(); moveActive(activeLayer() + (Math.sign(-(e.deltaY || e.deltaX)) * (e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1))); hover(e); }, { passive: false });
  const onThumb = (e) => { const r = thumbs[P.one ? 'high' : P.active].firstChild.getBoundingClientRect(); return Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) < (e.pointerType === 'touch' ? 24 : 7.2); };
  box.addEventListener('contextmenu', (e) => { e.preventDefault(); if (onThumb(e)) showMenu(); });
  box.addEventListener('pointerdown', closeMenu);
  longPress(box, (e) => { if (onThumb(e)) showMenu(); }); // the right button of a touch screen
  one = el('button', { type: 'button', class: 'vs-pv-one', 'aria-label': tr('On/Off one layer mode of the vertical slider'), hidden: true, data: { action: 'preview.one_layer' }, onclick: () => switchOneLayer(), onpointerenter: draw, onpointerleave: () => setTimeout(draw) }, icon('one_layer_off', 33.6));
  host.append(box, one);
  const enabled = () => S.tab === 'preview' && now.zs.length > 0;
  define({ id: 'preview.one_layer', enabled, checked: () => P.one, run: () => switchOneLayer() });
  define({ id: 'preview.jump', enabled: () => S.tab === 'preview' && Boolean(now.paths), run: jump });
  on('preview', draw);
  on('tab', draw);
  new ResizeObserver(draw).observe(host);
}
