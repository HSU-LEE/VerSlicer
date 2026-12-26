// Variable layer height: the panel under its button in the main part of the toolbar, a bar of 70 px at the right edge of the view, and the
// object in the colours of its layers (04 §3.4; GLCanvas3D.cpp:173-730, 9639). Left button: finer, right: coarser, with Shift: back to
// the usual height, smoother. A finger has the four as a choice in the panel; at the bar Enter and Delete are the two buttons.
import * as THREE from 'three';
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { instanceOf, objectOf } from '../core/actions.js';
import { adaptLayers, editLayers, readProfile, resetLayers, smoothLayers } from '../core/layer-profile.js';
import { modelMaterial } from '../canvas/materials.js';
import { el, im, narrow } from '../ui/index.js';
import { gizmo } from './gizmo.js';
import { help } from './panels.js';

const WIDTH = 70, COLORS = [[0x1A, 0x98, 0x50], [0x66, 0xBD, 0x63], [0xA6, 0xD9, 0x6A], [0xD9, 0xF1, 0xEB], [0xFE, 0xE6, 0xEB], [0xFD, 0xAE, 0x61], [0xF4, 0x6D, 0x43], [0xD7, 0x30, 0x27]];
const HOW = [['decrease', 'Add detail'], ['increase', 'Remove detail'], ['reduce', 'Reset to base'], ['smooth', 'Smoothing']];
// Kept while the page is open, as in the program.
let quality = 0.5, radius = 5, keepMin = false, band = 2, how = 'decrease';
let view = null, object = null, now = null; // the object shown, and the engine's answer about it
let bar = null, picture = null, tip = null, zone = null, watcher = null, buttons = [];
let cursor = null, held = null;     // height under the pointer; held: { act, steps, wake, timer } while a button is down

// ---- colours ---------------------------------------------------------------------------------------

/** Red, green and blue of a layer of this height: thin is green, thick is red (Slicing.cpp generate_layer_height_texture). */
export function colorOf(h, { min, max, layer_height: usual }) {
  const scale = 2 * Math.max(max - usual, usual - min) || usual, at = Math.max(0, Math.min(COLORS.length - 1, (0.5 * scale + h - usual) * (COLORS.length - 1) / scale)), i = Math.floor(at), a = COLORS[i], b = COLORS[Math.min(COLORS.length - 1, i + 1)];
  return a.map((v, k) => v + (b[k] - v) * (at - i));
}
/** The object from the bottom to the top, 16 cells for the thinnest layer: colour, and in the fourth place how bright, so that each layer can be told from the next. */
export function cells(p, most = 1023 * 1024) {
  const count = Math.max(2, Math.min(most, Math.ceil(16 * p.height / p.min))), data = new Uint8Array(4 * count);
  for (let k = 0, low = 0; k < p.layers.length; k++) {
    const top = Math.min(p.layers[k], p.height), h = p.layers[k] - low, color = colorOf(h, p), middle = (low + p.layers[k]) / 2;
    const end = k === p.layers.length - 1 ? count - 1 : Math.floor(top * (count - 1) / p.height + 1e-6);
    for (let c = Math.ceil(low * (count - 1) / p.height - 1e-6); c <= Math.min(count - 1, end); c++) data.set([...color.map(Math.round), Math.round(255 * Math.max(0, Math.cos(Math.PI * 0.7 * (middle - c * p.height / (count - 1)) / h)))], 4 * c);
    low = p.layers[k];
  }
  return { data, count };
}
const looks = { cells: { value: null }, count: { value: 1 }, perZ: { value: 1 }, mark: { value: -1e6 }, band: { value: band } };
const FRAGMENT = /* glsl */`
uniform sampler2D cells; uniform float count; uniform float perZ; uniform float mark; uniform float band; uniform mat3 normalMatrix;
varying vec3 vLocal; varying vec3 vEye; varying vec3 vWorld;
void main() {
  vec3 to = isOrthographic ? vec3(0.0, 0.0, 1.0) : -normalize(vEye), normal = normalize(normalMatrix * normalize(cross(dFdx(vLocal), dFdy(vLocal))));
  normal *= dot(normal, to) < 0.0 ? -1.0 : 1.0;
  float at = vWorld.z * perZ, cell = clamp(floor(at + 0.5), 0.0, count - 1.0), fine = at / 1024.0 * 190.0, x = dFdx(fine), y = dFdy(fine);
  vec4 c = vWorld.z < 0.0 ? vec4(0.25, 0.25, 0.25, 1.0) : texelFetch(cells, ivec2(int(mod(cell, 1024.0)), int(cell / 1024.0)), 0);
  vec3 color = c.rgb * mix(c.a, 1.0, clamp(0.5 * log2(max(max(x * x, y * y), 1e-9)), 0.0, 1.0));
  color = mix(color, vec3(1.0, 1.0, 0.0), 0.25 * cos(min(3.14159265, abs(3.14159265 * (vWorld.z - mark) * 1.8 / band))) + 0.25);
  float light = 0.3 + 0.48 * max(dot(normal, vec3(-0.4574957, 0.4574957, 0.7624929)), 0.0) + 0.18 * max(dot(normal, vec3(0.6985074, 0.1397015, 0.6985074)), 0.0);
  float shine = 0.075 * pow(max(dot(to, reflect(vec3(0.4574957, -0.4574957, -0.7624929), normal)), 0.0), 20.0);
  gl_FragColor = vec4(vec3(shine) + light * color, 1.0);
}`;
let painted = [], shades = { data: new Uint8Array(8), count: 2 }; // painted: [{ mesh, before, mine }]
function shade() {
  shades = cells(now);
  const rows = Math.ceil(shades.count / 1024);
  let map = looks.cells.value;
  if (map?.image.height !== rows) { map?.dispose(); map = looks.cells.value = new THREE.DataTexture(new Uint8Array(4096 * rows), 1024, rows); }
  map.image.data.set(shades.data);
  map.needsUpdate = true;
  looks.count.value = shades.count;
  looks.perZ.value = (shades.count - 1) / now.height;
}
/** All copies of the object in the colours of their layers; without one everything looks as before. */
function dress() {
  for (const { mesh, before, mine } of painted) { if (mesh.material === mine) mesh.material = before; mine.dispose(); }
  painted = [];
  if (now) for (const i of objectOf(object)?.instances ?? []) for (const mesh of view.instance(object, i.id)?.children ?? []) if (mesh.userData.volume && mesh.userData.type === 'part') {
    const mine = modelMaterial({ color: [1, 1, 1, 1], fragmentShader: FRAGMENT });
    Object.assign(mine.uniforms, looks);
    painted.push({ mesh, before: mesh.material, mine });
    mesh.material = mine;
  }
  view.request();
}
function drawBar() {
  if (!bar) return;
  const w = WIDTH, h = bar.clientHeight, scale = Math.min(3, devicePixelRatio || 1), pen = picture.getContext('2d');
  looks.mark.value = cursor ?? -1e6;
  looks.band.value = band;
  view.request();
  if (!now || !h) { picture.width = 0; return; }
  picture.width = Math.round(w * scale); picture.height = Math.round(h * scale);
  const rows = picture.height, image = pen.createImageData(1, rows), { data, count } = shades, steep = Math.max(0, Math.min(1, Math.log2(Math.max(1e-9, (count - 1) / 1024 * 190 / rows))));
  for (let y = 0; y < rows; y++) {
    const z = now.height * (1 - (y + 0.5) / rows), at = 4 * Math.round(z / now.height * (count - 1)), bright = data[at + 3] / 255 * (1 - steep) + steep;
    const mark = cursor === null ? 0 : 0.25 * Math.cos(Math.min(Math.PI, Math.abs(Math.PI * (z - cursor) * 1.8 / band))) + 0.25;
    for (let c = 0; c < 3; c++) image.data[4 * y + c] = 0.79173 * (data[at + c] * bright * (1 - mark) + (c < 2 ? 255 : 0) * mark);
    image.data[4 * y + 3] = 255;
  }
  const strip = document.createElement('canvas');
  strip.width = 1; strip.height = rows;
  strip.getContext('2d').putImageData(image, 0, 0);
  pen.drawImage(strip, 0, 0, picture.width, rows);
  pen.scale(scale, scale);
  const x = (v) => v * w / (1.12 * now.max), y = (z) => h * (1 - z / now.height), line = (color, points) => { pen.beginPath(); for (const [a, b] of points) pen.lineTo(a, b); pen.strokeStyle = color; pen.lineWidth = 1.5; pen.stroke(); };
  line('#000000', [[x(now.layer_height), 0], [x(now.layer_height), h]]);
  line('#0000FF', Array.from({ length: now.profile.length / 2 }, (_, k) => [x(now.profile[2 * k + 1]), y(now.profile[2 * k])]));
}
function show(answer) {
  const other = !now || !answer;
  now = answer;
  if (now) shade();
  if (other) dress();
  drawBar();
  drawTip();
}

// ---- the bar ---------------------------------------------------------------------------------------

/** The height of the layers at a place, as the profile has it. */
export function heightAt(z, profile) {
  for (let i = profile.length - 2; i >= 2; i -= 2) {
    const a = profile[i - 2], b = profile[i];
    if (a <= z && z <= b) return b > a ? profile[i - 1] + (profile[i + 1] - profile[i - 1]) * (z - a) / (b - a) : profile[i + 1];
  }
  return 0;
}
function drawTip(e = null) {
  if (e) { tip.dataset.x = e.clientX; tip.dataset.y = e.clientY; }
  const h = now && cursor !== null ? heightAt(cursor, now.profile) : 0;
  tip.hidden = !(h > 0);
  if (tip.hidden) return;
  tip.textContent = h.toFixed(3);
  const r = bar.getBoundingClientRect(), x = Number(tip.dataset.x || r.left), y = tip.dataset.x ? Number(tip.dataset.y) : r.top + r.height * (1 - cursor / now.height);
  tip.style.left = `${Math.min(x, innerWidth - tip.offsetWidth - 2)}px`;
  tip.style.top = `${y + 16 + tip.offsetHeight > innerHeight ? y - tip.offsetHeight - 4 : y + 16}px`;
  bar.setAttribute('aria-valuenow', cursor.toFixed(2));
  bar.setAttribute('aria-valuetext', `${cursor.toFixed(2)} ${tr('mm')}: ${h.toFixed(3)} ${tr('mm')}`);
}
function place(e) {
  const r = bar.getBoundingClientRect();
  cursor = now ? now.height * Math.max(0, Math.min(1, (r.bottom - e.clientY - 1) / (r.height - 1))) : null;
  drawTip(e);
}
const push = () => { if (!held || cursor === null) return; held.steps.push({ z: cursor, action: held.act, band }); held.wake?.(); };
/** A step for each move and every tenth of a second, until the button is up; all of it is one step of undo. */
async function hold(act) {
  if (held || !now || S.phase === 'slicing') return;
  const mine = held = { act, steps: [], wake: null, over: false, timer: setInterval(push, 100) }, id = object;
  push();
  const next = async () => { while (!mine.steps.length && !mine.over) await new Promise((r) => { mine.wake = r; }); return mine.steps.shift() ?? null; };
  await editLayers(id, next, (answer) => { if (bar && object === id) show(answer); });
}
function release() {
  if (!held) return;
  clearInterval(held.timer);
  held.over = true;
  held.wake?.();
  held = null;
}
const widen = (by) => { band = Math.max(1.5, Math.min(10, band * (1 + 0.1 * by))); if (zone) zone.value = band; if (held) push(); drawBar(); };
function makeBar(host) {
  picture = el('canvas', { 'aria-hidden': 'true' });
  tip = el('div', { class: 'vs-tooltip vs-tooltip-canvas', 'aria-hidden': 'true', hidden: true });
  bar = el('div', { class: 'vs-giz-layers', role: 'slider', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': tr('Variable layer height'), 'aria-valuemin': '0', 'aria-description': t('gzLayerKeys') }, picture);
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault(); e.stopPropagation();
    bar.focus({ preventScroll: true });
    bar.setPointerCapture(e.pointerId);
    place(e);
    hold(e.pointerType === 'touch' ? how : HOW[(e.button ? 1 : 0) + (e.shiftKey ? 2 : 0)][0]);
  });
  bar.addEventListener('pointermove', (e) => { place(e); push(); drawBar(); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) bar.addEventListener(type, (e) => { release(); if (e.pointerType === 'touch') leaveBar(); });
  const leaveBar = () => { if (held || document.activeElement === bar && !tip.dataset.x) return; cursor = null; tip.hidden = true; drawBar(); };
  bar.addEventListener('pointerleave', leaveBar);
  bar.addEventListener('contextmenu', (e) => e.preventDefault());
  bar.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); widen(-Math.sign(e.deltaY || e.deltaX)); }, { passive: false });
  bar.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key], act = { Enter: 0, ' ': 0, Delete: 1, Backspace: 1 }[e.key];
    if (e.ctrlKey || e.metaKey || e.altKey || !now) return;
    if (step) { delete tip.dataset.x; cursor = Math.max(0, Math.min(now.height, (cursor ?? now.height / 2) + step * now.height / 100)); push(); } else if (act !== undefined) { cursor ??= now.height / 2; if (!e.repeat) hold(HOW[act + (e.shiftKey ? 2 : 0)][0]); } else if (e.key === '+' || e.key === '-') widen(e.key === '+' ? 1 : -1); else return;
    e.preventDefault(); e.stopPropagation();
    drawBar(); drawTip();
  });
  bar.addEventListener('keyup', (e) => { if (['Enter', ' ', 'Delete', 'Backspace'].includes(e.key)) release(); });
  bar.addEventListener('blur', () => { release(); if (!bar?.matches(':hover')) { cursor = null; if (tip) tip.hidden = true; drawBar(); } });
  host.append(bar);
  document.getElementById('layers').append(tip);
  watcher = new ResizeObserver(() => { const sheet = narrow() ? document.getElementById('gizmo-panel') : null; bar.style.bottom = sheet ? `${sheet.offsetHeight}px` : ''; drawBar(); });
  watcher.observe(host);
  watcher.observe(document.getElementById('gizmo-panel'));
}

// ---- the tool --------------------------------------------------------------------------------------

const chosen = () => { const all = new Set(S.selected.map((s) => s.object)); return all.size === 1 ? [...all][0] : null; };
let asked = 0;
/** What the engine says now. The picture stays until then, unless another object is chosen. */
async function read() {
  const mine = ++asked, id = chosen();
  if (id !== object) { object = id; show(null); }
  if (!id) return;
  const answer = await readProfile(id).catch(() => null);
  if (mine === asked && bar && object === id && answer && !held) { bar.setAttribute('aria-valuemax', answer.height.toFixed(2)); show(answer); }
}
/** A button that changes all layers; while it works the others wait. */
const change = (label, run) => im.button({ label: tr(label), onClick: async () => { if (!object) return; for (const b of buttons) b.disabled = true; try { await run(); } finally { for (const b of buttons) b.disabled = false; } } });
export default gizmo({
  id: 'layer_height', icon: 'toolbar_variable_layer_height', order: 0, tooltip: 'Variable layer height', inBar: () => false,
  enabled: () => { const id = chosen(); return Boolean(id) && S.selected.some((s) => (instanceOf(s)?.max[2] ?? 0) > 0.001); },
  enter(ctx) { view = ctx.view; makeBar(document.getElementById('overlay')); object = null; read(); },
  refresh() { read(); },
  draw() { dress(); }, // the models are new ones after each change
  leave() {
    release();
    watcher.disconnect();
    bar.remove(); tip.remove();
    bar = tip = picture = zone = null;
    asked++; cursor = null; object = null; now = null;
    dress();
    looks.cells.value?.dispose();
    looks.cells.value = null;
  },
  panel(host) {
    const adapt = change('Adaptive', () => adaptLayers(object, quality)), smooth = change('Smooth', () => smoothLayers(object, { radius, keepMin })), reset = change('Reset', () => resetLayers(object));
    buttons = [adapt, smooth, reset];
    const line = (button, label, options) => el('div', { class: 'vs-giz-line' }, button, im.slider({ label: tr(label), width: 115, ...options }));
    const finger = matchMedia('(pointer: coarse)').matches; // no right button, no Shift and no wheel there
    if (finger) zone = im.slider({ label: t('gzLayerZone'), value: band, min: 1.5, max: 10, step: 0.1, digits: 1, onInput: (v) => { band = v; drawBar(); } });
    host.append(im.panel({ label: tr('Variable layer height'), className: 'vs-giz-heights' },
      line(adapt, 'Quality / Speed', { value: quality, min: 0, max: 1, onInput: (v) => { quality = v; } }),
      line(smooth, 'Radius', { value: radius, min: 1, max: 10, step: 1, digits: 0, onInput: (v) => { radius = v; } }),
      im.check({ label: tr('Keep min'), checked: keepMin, onChange: (v) => { keepMin = v; } }),
      finger && im.tabs({ items: HOW.map(([value, label]) => ({ value, label: tr(label) })), value: how, label: tr('Variable layer height'), onChange: (v) => { how = v; } }), finger && zone,
      im.separator(),
      im.row(help(() => [['', tr('Left mouse button'), tr('Add detail')], ['', tr('Right mouse button'), tr('Remove detail')], ['shift', tr('Left mouse button'), tr('Reset to base')], ['shift', tr('Right mouse button'), tr('Smoothing')], ['', tr('Mouse wheel'), tr('Increase/decrease edit area')]], true), reset)));
  },
});
