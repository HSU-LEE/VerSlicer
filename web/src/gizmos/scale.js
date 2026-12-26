// Scale: percent and size, uniform or not, cubes to drag on the sides, corners and top (04 §5.5; GLGizmoScale.cpp).
import * as THREE from 'three';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { im } from '../ui/index.js';
import { view } from '../canvas/viewport.js';
import { frame } from './move.js';
import { gizmo } from './gizmo.js';
import { AXIS, AXIS_HOVER, CYAN, CYAN_HOVER, GRABBER, GREY, Overlay, cube, dispose, grab, lines, ray, spot, tell } from './handles.js';
import { hint, hintAgain } from './hints.js';
import { M, V, meet, step } from './math.js';
import { arrow, axesChoice, coordinates, help, triple, unit } from './panels.js';
import { apply, boxIn, chosen, drift, endPreview, plainSize, preview } from './selection.js';

const LIMIT = 9999.99;
// Where the cubes sit in the box (-1 to 1), as the program numbers them; the fifth, under the model, is never shown.
const PLACES = [[-1, 0, -1], [1, 0, -1], [0, -1, -1], [0, 1, -1], null, [0, 0, 1], [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]], ACROSS = [1, 0, 3, 2, 5, 4, 8, 9, 6, 7];
let now = null, box = null, size = [1, 1, 1], percent = [100, 100, 100], uniform = true, layer = null, handles = [], over = null, drag = null, host = null, ui = null, last = '';
const same = (n) => n.items.map((i) => `${i.object}:${i.instance}:${i.volume ?? ''}`).join();
const axisOf = (id) => (id < 6 ? id >> 1 : -1);

/** The scene's matrix that makes the box s times as big along its axes; whole models keep standing where they stand. */
function grower(s, move = 0, axis = 0) {
  const B = box.matrix, h = box.size.map((v) => v / 2), D = B.clone().multiply(M().makeScale(...s)).multiply(B.clone().invert());
  if (move) D.premultiply(M().makeTranslation(box.axes[axis].clone().multiplyScalar(move)));
  if (now.kind !== 'part') D.premultiply(M().makeTranslation(0, 0, box.axes.reduce((z, a, k) => z + Math.abs(a.z) * h[k] * (s[k] - 1), 0)));
  return D;
}
function resize(axis, share, name = 'Set Scale') { // share: how many times as big the axis shall be than it is
  if (!(share > 0) || !Number.isFinite(share)) return numbers();
  let s = [1, 1, 1];
  if (uniform && now.kind === 'instance') s = percent.map((p) => (percent[axis] * share) / p); // all three get the same percentage
  else if (uniform) s = [share, share, share]; else s[axis] = share;
  s = s.map((v, k) => Math.min(v, LIMIT / Math.max(size[k], 1e-6)));
  const D = grower(s);
  return apply(name, now, () => D, { together: true }).then(() => numbers());
}
function measure() {
  now = chosen();
  if (now.kind === 'none') return;
  if (same(now) !== last) { last = same(now); if (now.kind === 'many') frame.coords = 'world'; else if (now.kind === 'part') frame.coords = 'part'; }
  if (now.kind === 'instance' && frame.coords === 'part') frame.coords = 'object';
  box = boxIn(now, frame.coords); size = box.size;
  if (now.kind === 'instance') { const plain = plainSize(now, frame.coords); percent = size.map((v, k) => (plain[k] > 1e-9 ? (v / plain[k]) * 100 : 100)); } else if (now.kind === 'part' && frame.coords === 'part') { const s = V(); M().fromArray(now.items[0].v.matrix).decompose(V(), new THREE.Quaternion(), s); percent = s.toArray().map((v) => Math.abs(v) * 100); } else percent = [100, 100, 100];
}
function numbers() {
  if (!ui || !now) return;
  ui.percent.set(percent); ui.size.set(size.map((v) => v * unit().factor));
  ui.reset.hidden = Math.hypot(...percent.map((p) => p / 100 - 1)) <= 0.001;
}
function fill() {
  const items = [{ value: 'world', label: tr('World coordinates') }];
  if (now.kind !== 'many') items.push({ value: 'object', label: tr('Object coordinates') });
  if (now.kind === 'part') items.push({ value: 'part', label: tr('Part coordinates') });
  const choice = axesChoice({ items, value: frame.coords, onChange: (v) => { frame.coords = v; measure(); fill(); draw(view.layer('gizmo')); view.request(); } }), focus = (axis) => hint(axis < 0 ? null : { kind: 'scale', axis, now, coords: frame.coords, uniform });
  ui = {
    percent: triple({ name: tr('Scale'), min: 0, max: 99999.99, onChange: (axis, v) => resize(axis, v / percent[axis]), onFocus: focus }),
    size: triple({ name: tr('Size'), min: 0, max: LIMIT, onChange: (axis, v) => resize(axis, v / unit().factor / size[axis]), onFocus: focus }),
    reset: arrow(['toolbar_reset', 'toolbar_reset_hover'], tr('Reset'), () => { const D = grower(percent.map((p) => 100 / p)); apply('Reset scale', now, () => D, { together: true }); }),
  };
  host.replaceChildren(im.panel({ label: tr('Scale'), className: 'vs-giz-coords' }, coordinates({ head: choice.node, rows: [[tr('Scale'), ui.percent, '%', ui.reset], [tr('Size'), ui.size, unit().name]], first: choice.width + 18, end: 47 }), im.separator(),
    im.check({ label: tr('Uniform scale'), checked: uniform, onChange: (on) => { uniform = on; } }), help(() => [['alt', tr('Left mouse button'), tr('Part selection')], ['shift', tr('Left mouse button'), tr('Fixed step drag')], ['ctrl', tr('Left mouse button'), tr('Single sided scaling')]])));
  numbers();
}

function draw(group) {
  dispose(layer);
  layer = null; handles = [];
  if (!now || now.kind === 'none') return;
  const h = size.map((v) => v / 2), at = (p) => V(...p.map((v, k) => v * h[k])), edge = (a, b, color) => lines([...at(PLACES[a]).toArray(), ...at(PLACES[b]).toArray()], color, 1.5), inner = new THREE.Object3D();
  inner.matrixAutoUpdate = false;
  inner.matrix.copy(box.matrix);
  inner.add(edge(6, 7, AXIS[1]), edge(7, 8, AXIS[1]), edge(8, 9, AXIS[0]), edge(9, 6, AXIS[0]));
  for (const [id, p] of PLACES.entries()) if (p && (id > 5 || now.kind !== 'many')) { const node = cube(id > 5 ? CYAN : AXIS[axisOf(id)]); node.position.copy(at(p)); inner.add(node); handles.push({ id, node }); }
  layer = new Overlay((px) => {
    if (!drag && layer) layer.position.copy(drift(now));
    const s = layer?.grown ?? inner.scale; // the box grows while it is dragged, its cubes do not
    for (const { node } of handles) node.scale.set((GRABBER * px) / s.x, (GRABBER * px) / s.y, (GRABBER * px) / s.z);
  });
  layer.inner = inner;
  layer.add(inner);
  group.add(layer);
  light(over);
  hintAgain(now);
}
function light(id, ctrl = false) {
  over = id;
  for (const { id: k, node } of handles) node.paint(k === id ? (k > 5 ? CYAN_HOVER : AXIS_HOVER[axisOf(k)]) : ctrl && id !== null && ACROSS[id] === k ? GREY : k > 5 ? CYAN : AXIS[axisOf(k)]);
  view.request();
}
function told(id, D) {
  let p = [100, 100, 100];
  if (now.kind !== 'many') { const item = now.items[0], s = V(), m = item.v ? item.place.clone().invert().multiply(D).multiply(item.place).multiply(M().fromArray(item.v.matrix)) : D.clone().multiply(item.place); m.decompose(V(), new THREE.Quaternion(), s); p = s.toArray().map((v) => Math.abs(v) * 100); }
  return id > 5 ? p.map((v, k) => `${'XYZ'[k]}: ${v.toFixed(2)}%`).join('\n') : `${'XYZ'[axisOf(id)]}: ${p[axisOf(id)].toFixed(4)}%`;
}
/** GLGizmoScale3D::calc_ratio */
function ratio(sight, { id, start, ctrl, from }) {
  const up = box.axes[2], foot = box.center.clone().addScaledVector(up, -size[2] / 2), pivot = ctrl && id < 6 ? at3(ACROSS[id]) : foot, away = start.clone().sub(pivot), long = away.length();
  const normal = id === 5 ? sight.direction.clone().cross(up).cross(up).normalize() : up;
  if (long < 1e-9 || Math.abs(sight.direction.dot(normal)) < Math.cos(THREE.MathUtils.degToRad(85))) return null;
  const p = meet(sight, start, normal);
  return p ? (long + p.sub(start).dot(away.normalize()) - from) / long : null;
}
const at3 = (id) => V(...(PLACES[id] ?? [0, 0, -1]).map((v, k) => (v * size[k]) / 2)).applyMatrix4(box.matrix);

export default gizmo({
  id: 'scale', icon: 'toolbar_scale', key: 'S', order: 3, tooltip: 'Scale', reason: () => tr('Please select at least one object.'),
  enter() { last = ''; measure(); },
  refresh() { const kind = now?.kind, coords = frame.coords; measure(); if (host && (kind !== now.kind || coords !== frame.coords)) fill(); else numbers(); },
  leave() { hint(null); tell(''); if (drag) endPreview(true); dispose(layer); host?.querySelector('.vs-im-help')?.close(); layer = host = ui = now = drag = over = null; handles = []; },
  panel(h) { host = h; fill(); },
  pointer(type, event, hit, handle = null) {
    if (type === 'down') {
      const id = handle ?? (event.button ? null : grab(event, handles));
      if (id === null || !handles.length) return false;
      if (S.working) return { wait: id };
      drag = { id, ctrl: event.ctrlKey || event.metaKey, start: at3(id), from: 0, by: 1 };
      const r = ratio(ray(spot(event)), drag);
      if (r) drag.from = (r - 1) * drag.start.distanceTo(drag.ctrl && id < 6 ? at3(ACROSS[id]) : box.center.clone().addScaledVector(box.axes[2], -size[2] / 2));
      drag.D = M();
      light(id, drag.ctrl);
      return true;
    }
    if (type === 'move') {
      if (!drag) { const id = event.pointerType === 'touch' ? null : grab(event, handles); if (id !== over || event.ctrlKey || event.metaKey) light(id, event.ctrlKey || event.metaKey); tell(id === null ? '' : told(id, M()), event); return id !== null; }
      let r = ratio(ray(spot(event)), drag);
      if (r !== null && event.shiftKey) r = step(r, 0.05);
      if (r !== null && r > 0.001) {
        const { id } = drag, axis = axisOf(id), s = id > 5 ? [r, r, r] : [1, 1, 1];
        if (id < 6) s[axis] = r;
        s.forEach((v, k) => { s[k] = Math.min(v, LIMIT / Math.max(size[k], 1e-6)); });
        drag.by = r;
        drag.D = grower(s, drag.ctrl && id < 6 ? (id % 2 ? 0.5 : -0.5) * (r - 1) * size[axis] : 0, Math.max(axis, 0));
        preview(now, () => drag.D);
        layer.grown = V(...s);
        layer.inner.matrix.copy(box.matrix).premultiply(drag.D);
        layer.inner.matrixWorldNeedsUpdate = true;
      }
      tell(told(drag.id, drag.D), event);
      return true;
    }
    if (!drag) return false;
    const { D, by } = drag;
    drag = null;
    light(null); tell('');
    if (type === 'cancel' || Math.abs(by - 1) < 1e-6) { endPreview(true); layer?.removeFromParent(); draw(view.layer('gizmo')); } else apply('Gizmo-Scale', now, () => D, { together: true }).then((ok) => { if (!ok && now) { draw(view.layer('gizmo')); view.request(); } });
    return true;
  },
  draw,
});
