// Move: world or object coordinates, X Y Z, 1 mm steps with Shift (04 §5.3; GLGizmoMove.cpp).
import * as THREE from 'three';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { im } from '../ui/index.js';
import { dropTower, pickedTower, shiftTower } from '../canvas/tower.js';
import { view } from '../canvas/viewport.js';
import { gizmo } from './gizmo.js';
import { AXIS, AXIS_HOVER, GRABBER, Overlay, cone, dispose, grab, lines, ray, spot, tell } from './handles.js';
import { hint, hintAgain } from './hints.js';
import { M, V, alongAxis, step, turnOf } from './math.js';
import { axesChoice, coordinates, help, triple, unit } from './panels.js';
import { apply, boxIn, chosen, drift, endPreview, preview } from './selection.js';

const LIMIT = 9999.99;
/** The axes in use, shared by Move and Scale as in the program: 'world' | 'object' | 'part' */
export const frame = { coords: 'world' };

let now = null, box = null, layer = null, handles = [], over = null, drag = null, host = null, table = null, last = '';
const same = (n) => (n.tower ? `tower ${pickedTower()}` : '') + n.items.map((i) => `${i.object}:${i.instance}:${i.volume ?? ''}`).join();

/** Where the thing is, as the number fields say it, in mm of the scene. */
function position() {
  if (now.kind === 'none') return [0, 0, 0];
  if (now.tower) return boxIn(now).center.toArray();
  if (now.kind === 'instance') return frame.coords === 'object' ? [0, 0, 0] : V().setFromMatrixPosition(now.items[0].place).toArray();
  if (now.kind === 'part') return (frame.coords === 'world' ? V().setFromMatrixPosition(M().multiplyMatrices(now.items[0].place, M().fromArray(now.items[0].v.matrix))) : V(...now.items[0].v.matrix.slice(12, 15))).toArray();
  return [0, 0, 0];
}
function moveAxis(axis, value) {
  const by = value / unit().factor - position()[axis];
  if (Math.abs(by) < 1e-6) return;
  // Numbers of a part count in the axes of its object, scaled with it.
  const d = V().setComponent(axis, by);
  if (now.tower) { shiftTower(d.x, d.y); dropTower('Set Position'); return; } // not up or down
  if (now.kind === 'part' && frame.coords !== 'world') d.applyMatrix4(now.items[0].place.clone().setPosition(0, 0, 0)); else if (frame.coords !== 'world') d.applyMatrix4(turnOf(now.items[0].place));
  apply('Set Position', now, () => M().makeTranslation(d));
}
function fill() {
  if (!host) return;
  const many = now.kind === 'many' || Boolean(now.tower), { name, factor } = unit();
  const choice = axesChoice({ items: [{ value: 'world', label: tr('World coordinates') }, ...(many ? [] : [{ value: 'object', label: tr('Object coordinates') }])], value: frame.coords, onChange: (v) => { frame.coords = v; fill(); rebuild(); } });
  const label = now.kind === 'instance' && frame.coords === 'object' ? tr('Translate(Relative)') : tr('Position');
  table = triple({ name: label, min: -LIMIT, max: LIMIT, onChange: moveAxis, onFocus: (axis) => hint(axis < 0 ? null : { kind: 'position', axis, now, coords: frame.coords }) });
  table.set(position().map((v) => v * factor));
  host.replaceChildren(im.panel({ label: tr('Move'), className: 'vs-giz-coords' }, coordinates({ head: choice.node, rows: [[label, table, name]], first: choice.width + 18, end: 24 }), help(() => [['alt', tr('Left mouse button'), tr('Part selection')], ['shift', tr('Left mouse button'), tr('Fixed step drag')]])));
}

function rebuild() { layer?.removeFromParent(); draw(view.layer('gizmo')); view.request(); }
function draw(group) {
  dispose(layer);
  layer = null; handles = [];
  if (!now || now.kind === 'none') return;
  box = boxIn(now, frame.coords);
  const axes = [0, 1, 2].map((k) => lines([], AXIS[k], 1.5)), tips = [0, 1, 2].map((k) => { const c = cone(AXIS[k]); c.quaternion.setFromUnitVectors(V(0, 0, 1), V().setComponent(k, 1)); return c; });
  const inner = new THREE.Object3D();
  inner.matrixAutoUpdate = false;
  inner.matrix.copy(box.matrix);
  inner.add(...axes, ...tips);
  layer = new Overlay((px) => {
    if (!drag && layer) layer.position.copy(drift(now));
    const size = 0.75 * GRABBER * px; // the cone: radius 9 px, 24 px long
    tips.forEach((c, k) => {
      const far = box.size[k] / 2 + 20 * px;
      c.position.set(0, 0, 0).setComponent(k, far);
      c.scale.set(0.75 * size, 0.75 * size, 2 * size);
      if (axes[k].far !== far) { axes[k].far = far; axes[k].pairs([0, 0, 0, ...c.position.toArray()]); }
    });
  });
  layer.add(inner);
  if (frame.coords === 'object') { const at = turnOf(now.items[0].place).setPosition(V().setFromMatrixPosition(now.items[0].place)), cross = [0, 1, 2].map((k) => lines([0, 0, 0, ...V().setComponent(k, 4).toArray()], AXIS[k], 2)), mark = new THREE.Object3D(); mark.matrixAutoUpdate = false; mark.matrix.copy(at); mark.add(...cross); layer.add(mark); layer.mark = mark; }
  layer.inner = inner;
  if (now.tower) { axes[2].visible = tips[2].visible = false; tips.pop(); }
  handles = tips.map((node, id) => ({ id, node }));
  group.add(layer);
  light(over);
  hintAgain(now);
}
function light(id) { over = id; for (const { id: k, node } of handles) node.paint(k === id ? AXIS_HOVER[k] : AXIS[k]); view.request(); }
const told = (axis, by) => `${'XYZ'[axis]}: ${(now.kind === 'instance' ? box.center.getComponent(axis) + (frame.coords === 'world' ? by : box.axes[axis].getComponent(axis) * by) : by).toFixed(2)}`;

export default gizmo({
  id: 'move', icon: 'toolbar_move', key: 'M', order: 1, tooltip: 'Move', reason: () => tr('Please select at least one object.'), enabled: (selection) => selection.length > 0 || pickedTower() !== null,
  enter() { last = ''; this.refresh(); },
  refresh() {
    now = chosen();
    if (same(now) !== last) { last = same(now); frame.coords = now.kind === 'part' ? 'object' : 'world'; }
    if (frame.coords === 'part') frame.coords = 'object';
    if (host && !host.contains(document.activeElement)) fill(); else if (host) table.set(position().map((v) => v * unit().factor));
  },
  leave() { hint(null); tell(''); if (drag) { if (now.tower) dropTower('', true); else endPreview(true); } dispose(layer); host?.querySelector('.vs-im-help')?.close(); layer = host = now = drag = over = null; handles = []; },
  panel(h) { host = h; fill(); },
  pointer(type, event, hit, handle = null) {
    if (type === 'down') {
      const id = handle ?? (event.button ? null : grab(event, handles));
      if (id === null || !handles[id]) return false;
      if (S.working) return { wait: id };
      const start = V().setFromMatrixPosition(handles[id].node.matrixWorld), axis = box.axes[id];
      drag = { id, axis, start, from: alongAxis(ray(spot(event)), start, axis), by: 0 };
      light(id);
      return true;
    }
    if (type === 'move') {
      if (!drag) { const id = event.pointerType === 'touch' ? null : grab(event, handles); if (id !== over) light(id); tell(id === null ? '' : told(id, 0), event); return id !== null; }
      drag.by = alongAxis(ray(spot(event)), drag.start, drag.axis) - drag.from;
      if (event.shiftKey) drag.by = step(drag.by, 1);
      const D = M().makeTranslation(drag.axis.clone().multiplyScalar(drag.by));
      if (now.tower) shiftTower(D.elements[12], D.elements[13]); else preview(now, () => D);
      layer.inner.matrix.copy(box.matrix).premultiply(D);
      layer.inner.matrixWorldNeedsUpdate = true;
      tell(told(drag.id, drag.by), event);
      return true;
    }
    if (!drag) return false;
    const { axis, by } = drag;
    drag = null;
    light(null); tell('');
    if (now.tower) { dropTower('Gizmo-Move', type === 'cancel').then(() => { if (now) rebuild(); }); return true; }
    if (type === 'cancel' || Math.abs(by) < 1e-6) { endPreview(true); rebuild(); } else apply('Gizmo-Move', now, () => M().makeTranslation(axis.clone().multiplyScalar(by))).then((ok) => { if (!ok && now) rebuild(); });
    return true;
  },
  draw,
});
