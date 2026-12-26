// The assembly view (GLCanvas3D::_render_assemble_control, _render_paint_toolbar, _render_return_toolbar; 04 §12): the objects
// alone, without a plate, taken apart by the explosion ratio. The engine does not tell assembly positions (E11), so they stand
// as on the plates, and the tools that would change such positions stay greyed.
import * as THREE from 'three';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { el, icon, im, tooltip } from '../ui/index.js';
import { cameraNow, fitBox, look } from './camera.js';
import { selectTool } from './gizmobar.js';
import { paintAs } from './keys.js';
import { TOOLS } from '../gizmos/all.js';
import { view } from './viewport.js';

let box = null, before = null, normal = null, parts = {};
const state = { ratio: 1, section: 0, parts: false };
export const isOpen = () => Boolean(box);
/** With "Part" as selection mode a click takes a part without Alt. */
export const takesParts = () => isOpen() && state.parts;

/** Where a part goes when the objects are taken apart: its place in the object, once more for each whole step of the ratio. */
export const apart = (matrix, ratio) => [matrix[12], matrix[13], matrix[14]].map((v) => v * (ratio - 1));

const all = () => view.boxOf(S.objects.map((o) => ({ object: o.id, instance: o.instances[0].id })));
function cut() {
  if (!state.section) { view.clip(null); return; }
  normal ??= cameraNow().back;
  const b = all(), c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
  view.clip(new THREE.Plane(normal.clone().negate(), normal.dot(c) + r - state.section * 2 * r));
}
function explode(ratio) { state.ratio = ratio; view.assembly = { ratio }; view.refresh(); cut(); }

const gray = (hex) => { const n = (i) => Number.parseInt(hex.slice(i, i + 2), 16); return 0.299 * n(1) + 0.587 * n(3) + 0.114 * n(5); };
function filaments() {
  const types = [S.cfg.filament.filament_type].flat();
  return el('div', { class: 'vs-cv-paints' }, (S.es?.colors ?? []).map((color, i) => {
    const [first, ...rest] = String(S.presets.filament.find((p) => p.name === S.es.filaments[i])?.type ?? types[0] ?? '').split(' ');
    return tooltip(el('button', { type: 'button', disabled: !S.selected.length, style: { background: color.slice(0, 7), color: gray(color) < 80 ? '#FFFFFF' : '#000000' }, onclick: () => paintAs(i + 1) }, el('b', {}, String(i + 1)), el('span', {}, first), el('span', {}, rest.join(' '))), () => (i < 9 ? `${tr('Shortcut Key ')}${i + 1}` : ''), { look: 'canvas', delay: 0 });
  }));
}
function tools() {
  return el('div', { class: 'vs-cv-part' }, ['move', 'rotate', 'color', 'measure', 'assemble'].map((id) => {
    const t = TOOLS.find((x) => x.id === id), can = id === 'color' && t.built && t.inBar() && t.enabled(S.selected);
    return tooltip(el('button', { type: 'button', class: 'vs-cv-tool', 'aria-label': tr(t.tooltip), 'aria-disabled': String(!can), 'aria-pressed': String(S.tool === id), onclick: () => { if (can) selectTool(id); } }, icon(t.icon, 40, { mask: true }), icon(t.icon, 40)), () => tr(t.tooltip), { look: 'canvas' });
  }));
}
function controls() {
  const key = tr('Left mouse button'), alt = tr('Alt+');
  parts.section = im.sectionView({ value: state.section, onInput: (v) => { state.section = v; cut(); }, onReset: () => { normal = cameraNow().back; cut(); } });
  parts.ratio = im.slider({ label: tr('Explosion Ratio'), value: state.ratio, min: 1, max: 3, width: 60, onInput: explode });
  return im.panel({ label: tr('Assemble Control'), className: 'vs-cv-control' }, im.helpIcon([[key, tr('Object Selection')], [`${alt}${key}`, tr('Part Selection')], [`1~16 ${tr('number keys')}`, tr('Number keys can quickly change the color of objects')]]), el('span', { class: 'vs-cv-split' }),
    parts.section, parts.ratio, el('span', { class: 'vs-cv-mode' }, `${tr('Selection Mode')}:`), im.combo({ items: [{ value: false, label: tr('Object') }, { value: true, label: tr('Part') }], value: state.parts, name: tr('Selection Mode'), onChange: (v) => { state.parts = v; } }));
}
function info() {
  const b = view.boxOf();
  if (b.isEmpty()) return null;
  const s = b.getSize(new THREE.Vector3()), n = (v) => v.toFixed(2);
  return el('div', { class: 'vs-cv-assinfo' }, el('b', {}, tr('Assembly Info')), el('dl', {}, el('dt', {}, tr('Volume:')), el('dd', {}, n(s.x * s.y * s.z)), el('dt', {}, tr('Size:')), el('dd', {}, `${n(s.x)} x ${n(s.y)} x ${n(s.z)}`)));
}
function draw() {
  if (!box) return;
  if (S.tab !== 'prepare' || !S.objects.length) { leave(); return; }
  parts.top.replaceChildren(filaments(), tools());
  parts.info.replaceChildren(info() ?? '');
  parts.control.hidden = S.tool === 'color';
}
export function enter() {
  if (box || !S.objects.length) return;
  if (S.tool !== 'none') selectTool('none');
  const cam = cameraNow();
  before = { target: cam.target.clone(), turn: cam.turn.clone(), zoom: cam.zoom };
  Object.assign(state, { ratio: 1, section: 0 }); normal = null;
  view.assembly = { ratio: 1 };
  parts = { top: el('div', { class: 'vs-cv-asstop' }), info: el('div'), control: el('div', { class: 'vs-cv-asscontrol' }) };
  parts.control.append(controls());
  box = el('div', { class: 'vs-cv-assembly' }, el('button', { type: 'button', class: 'vs-cv-return', onclick: leave }, icon('assemble_return', 20, { mask: true, width: 10 }), tr('Return')), parts.top, parts.control, parts.info);
  document.getElementById('overlay').append(box);
  document.getElementById('overlay').classList.add('vs-cv-inassembly');
  emit('assembly');
  look('iso');
  const b = all();
  if (!b.isEmpty()) fitBox(b, 1.25);
  draw();
}
export function leave() {
  if (!box) return;
  if (S.tool !== 'none') selectTool('none');
  box.remove(); box = null;
  document.getElementById('overlay').classList.remove('vs-cv-inassembly');
  view.assembly = null;
  view.clip(null);
  Object.assign(cameraNow(), before);
  emit('assembly');
}
/** Alt + wheel: section, Cmd or Ctrl + wheel: explosion, a hundredth each. true: it was one of them */
export function wheel(e) {
  if (!box || !(e.altKey || e.ctrlKey || e.metaKey)) return false;
  const by = e.deltaY > 0 ? -0.01 : 0.01, field = e.altKey ? parts.section : parts.ratio, least = e.altKey ? 0 : 1, most = e.altKey ? 1 : 3, v = Math.max(least, Math.min(most, field.value + by));
  field.value = v;
  if (e.altKey) { state.section = v; cut(); } else explode(v);
  return true;
}
define({ id: 'view.assembly', enabled: () => S.tab === 'prepare' && S.phase !== 'slicing' && S.objects.length > 0, run: () => (box ? leave() : enter()) });
for (const name of ['job', 'selection', 'tab', 'tool']) on(name, draw);
on('slicing', leave);
