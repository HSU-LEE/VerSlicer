// Rotate: numbers relative and absolute, a ring for each axis that snaps to 45 and 5 degrees (04 §5.4; GLGizmoRotate.cpp).
import * as THREE from 'three';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { im } from '../ui/index.js';
import { view } from '../canvas/viewport.js';
import { frame } from './move.js';
import { gizmo } from './gizmo.js';
import { AXIS, AXIS_HOVER, GRABBER, Overlay, WHITE, chain, cone, cube, dispose, grab, lines, ray, spot, tell } from './handles.js';
import { hint, hintAgain } from './hints.js';
import { AXES, M, RINGS, V, around, euler, ringAngle, turnOf } from './math.js';
import { arrow, coordinates, help, triple, wide } from './panels.js';
import { apply, ballAround, chosen, drift, endPreview, preview } from './selection.js';

const { degToRad, radToDeg } = THREE.MathUtils, STEPS = 72, DIM = [0.6, 0.6, 0.6];
let now = null, center = V(), radius = 0, layer = null, rings = [], over = null, drag = null, host = null, ui = null, opened = null, last = '';
const same = (n) => n.items.map((i) => `${i.object}:${i.instance}:${i.volume ?? ''}`).join();
/** The turn of what is selected: of the instance, or of the part in its object. */
const own = () => (now.kind === 'instance' ? M().fromArray(now.items[0].i.matrix) : now.kind === 'part' ? M().fromArray(now.items[0].v.matrix) : M());
const differs = (a, b) => a.elements.some((v, i) => Math.abs(v - b.elements[i]) > 1e-5);

/** One whole copy turns around its own middle, everything else around the middle of the selection. apart (Alt): each thing around itself. */
const turner = (axis, angle, apart) => { const R = M().makeRotationAxis(AXES[axis], angle); return (item) => around(apart ? V().setFromMatrixPosition(item.v ? M().multiplyMatrices(item.place, M().fromArray(item.v.matrix)) : item.place) : center, R); };
const turn = (axis, degrees) => { if (Math.abs(degrees) > 1e-6) apply('Set Orientation', now, turner(axis, degToRad(degrees), now.kind === 'instance'), { together: axis !== 2 }); };
/** target: the turn it shall have, as a matrix without place. */
function turnTo(name, target) {
  const item = now.items[0], was = turnOf(own()), D = target.clone().multiply(was.invert());
  apply(name, now, () => (item.v ? (() => { const up = item.place.clone(), v = M().fromArray(item.v.matrix), at = V().setFromMatrixPosition(v); return up.clone().multiply(around(at, D)).multiply(up.clone().invert()); })() : around(V().setFromMatrixPosition(item.place), D)), { together: true });
}
function numbers() {
  if (!ui || !now) return;
  const turned = euler(own()), one = now.kind === 'instance' || now.kind === 'part';
  ui.relative.set([0, 0, 0]);
  ui.absolute.set(one ? turned : [0, 0, 0]);
  ui.back.hidden = !(one && opened && differs(turnOf(own()), opened));
  ui.zero.hidden = !(one && differs(turnOf(own()), M()));
}
function fill() {
  const focus = (axis) => hint(axis < 0 ? null : { kind: 'rotation', axis, now, coords: 'world' });
  const relative = triple({ name: tr('Rotate (relative)'), min: -9999.99, max: 9999.99, onChange: (axis, v) => { turn(axis, v); numbers(); }, onFocus: focus });
  const absolute = triple({ name: tr('Rotate (absolute)'), min: -9999.99, max: 9999.99, onChange: (axis, v) => turn(axis, v - (now.kind === 'many' ? 0 : euler(own())[axis])), onFocus: focus });
  const back = arrow(['toolbar_reset', 'toolbar_reset_hover'], tr('Reset current rotation to the value when open the rotation tool.'), () => turnTo('Reset Rotation', opened)), zero = arrow(['toolbar_reset_zero', 'toolbar_reset_zero_hover'], tr('Reset current rotation to real zeros.'), () => turnTo('Reset Rotation', M()));
  ui = { relative, absolute, back, zero };
  const first = Math.max(wide(tr('World coordinates')), wide(tr('Rotate (relative)')), wide(tr('Rotate (absolute)'))) + 33;
  host.replaceChildren(im.panel({ label: tr('Rotate'), className: 'vs-giz-coords' }, coordinates({ head: tr('World coordinates'), rows: [[tr('Rotate (relative)'), relative, '°', back], [tr('Rotate (absolute)'), absolute, '°', zero]], first, end: 47 }), help(() => [['alt', tr('Left mouse button'), tr('Part selection')]])));
  numbers();
}

const at = (axis, angle, far) => { const [u, v] = RINGS[axis]; return u.clone().multiplyScalar(Math.cos(angle) * far).addScaledVector(v, Math.sin(angle) * far); };
const circle = (axis, far, to = 2 * Math.PI, n = STEPS) => Array.from({ length: n + (to < 2 * Math.PI ? 1 : 0) }, (_, i) => at(axis, (to * i) / n, far));
/** The white dial of the ring in hand: scale, the marks every 45 degrees, where it began. */
const dial = (axis) => [...chain(circle(axis, radius), true), ...Array.from({ length: STEPS }, (_, i) => [...at(axis, (2 * Math.PI * i) / STEPS, radius).toArray(), ...at(axis, (2 * Math.PI * i) / STEPS, radius * (i % 2 ? 1.05 : 1.1)).toArray()]).flat(),
  ...Array.from({ length: 8 }, (_, i) => [...at(axis, (Math.PI * i) / 4, radius / 3).toArray(), ...at(axis, (Math.PI * i) / 4, (2 * radius) / 3).toArray()]).flat(), 0, 0, 0, ...at(axis, 0, radius * 1.15).toArray()];

function draw(group) {
  dispose(layer);
  layer = null; rings = [];
  if (!now || now.kind === 'none') return;
  const b = ballAround(now);
  center = b.center; radius = b.radius + 5;
  layer = new Overlay((px) => {
    if (!drag && layer) layer.position.copy(drift(now));
    const size = GRABBER * px, e = 0.75 * size;
    for (const r of rings) { r.box.scale.setScalar(size); r.cones.forEach((c, i) => { c.scale.set(0.75 * e, 0.75 * e, 3 * e); c.position.set(0, i ? -2 * e : 2 * e, 0); }); }
  });
  const middle = new THREE.Object3D();
  middle.position.copy(center);
  for (let axis = 0; axis < 3; axis++) {
    const all = new THREE.Object3D(), ring = lines(chain(circle(axis, radius), true), AXIS[axis], 1.5), spoke = lines([], DIM, 1.5), arc = lines([], AXIS[axis], 1.5), scale = lines([], WHITE, 1.5), knob = new THREE.Object3D(), box = cube(AXIS[axis]), cones = [cone(AXIS[axis]), cone(AXIS[axis])];
    cones[0].rotation.x = -Math.PI / 2; cones[1].rotation.x = Math.PI / 2;
    knob.add(box, ...cones);
    all.add(ring, spoke, arc, scale, knob);
    middle.add(all);
    rings.push({ axis, all, ring, spoke, arc, scale, knob, box, cones });
  }
  layer.add(middle);
  group.add(layer);
  pose();
  hintAgain(now);
}
/** Draws the rings for the pointer: all three, or only the one in hand with its dial. */
function pose() {
  const id = drag?.axis ?? over;
  for (const r of rings) {
    const mine = r.axis === id, angle = drag && mine ? drag.angle : 0, end = at(r.axis, angle, radius * 1.15), [u, v] = RINGS[r.axis];
    r.all.visible = id === null || mine;
    r.ring.visible = !mine;
    r.scale.pairs(mine ? dial(r.axis) : []);
    r.arc.pairs(drag && mine && angle ? chain(circle(r.axis, radius * 1.15, angle, 64).slice(0, 65), false) : []);
    r.spoke.pairs([0, 0, 0, ...end.toArray()]); r.spoke.paint(mine ? WHITE : DIM);
    r.knob.position.copy(end);
    r.knob.quaternion.setFromRotationMatrix(M().makeBasis(u, v, AXES[r.axis]).multiply(M().makeRotationZ(angle)));
    for (const m of [r.box, ...r.cones]) m.paint(mine ? AXIS_HOVER[r.axis] : AXIS[r.axis]);
  }
  view.request();
}
const told = (axis, angle) => `${'XYZ'[axis]}: ${radToDeg(angle).toFixed(2)}`;

export default gizmo({
  id: 'rotate', icon: 'toolbar_rotate', key: 'R', order: 2, tooltip: 'Rotate', reason: () => tr('Please select at least one object.'),
  enter() { last = ''; frame.coords = 'world'; this.refresh(); },
  refresh() { now = chosen(); if (same(now) !== last) { last = same(now); opened = turnOf(own()); } numbers(); },
  leave() { hint(null); tell(''); if (drag) endPreview(true); dispose(layer); host?.querySelector('.vs-im-help')?.close(); layer = host = ui = now = drag = over = null; rings = []; },
  panel(h) { host = h; fill(); },
  pointer(type, event, hit, handle = null) {
    if (type === 'down') {
      const axis = handle ?? (event.button ? null : grab(event, rings.map((r) => ({ id: r.axis, node: r.knob, off: !r.all.visible }))));
      if (axis === null || !rings[axis]) return false;
      if (S.working) return { wait: axis };
      drag = { axis, angle: 0 }; over = axis;
      pose();
      return true;
    }
    if (type === 'move') {
      if (!drag) { const id = event.pointerType === 'touch' ? null : grab(event, rings.map((r) => ({ id: r.axis, node: r.knob, off: !r.all.visible }))); if (id !== over) { over = id; pose(); } tell(id === null ? '' : told(id, 0), event); return id !== null; }
      drag.angle = ringAngle(ray(spot(event)), center, ...RINGS[drag.axis], { coarse: radius / 3, fine: [radius, radius * 1.1] });
      drag.apart = event.altKey;
      preview(now, turner(drag.axis, drag.angle, drag.apart));
      pose();
      tell(told(drag.axis, drag.angle), event);
      return true;
    }
    if (!drag) return false;
    const { axis, angle, apart } = drag;
    drag = over = null;
    tell(''); pose();
    if (type === 'cancel' || angle < 1e-6) endPreview(true); else apply('Gizmo-Rotate', now, turner(axis, angle, apart), { together: axis !== 2 });
    return true;
  },
  draw,
});
