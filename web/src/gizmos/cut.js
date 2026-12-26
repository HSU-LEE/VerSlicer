// Cut with a plane in any direction (04 §5.7; GLGizmoCut.cpp). What needs more than today's engine is there, greyed: connectors,
// dovetail, cutting into parts, giving single pieces to the other side.
import * as THREE from 'three';
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { select, repair } from '../core/actions.js';
import { ask, el, icon, im } from '../ui/index.js';
import { view } from '../canvas/viewport.js';
import { gizmo } from './gizmo.js';
import { AXIS, GREY, Overlay, WHITE, YELLOW, chain, cone, dispose, flat, grab, lines, ray, sphere, spot, tell } from './handles.js';
import { AXES, M, V, alongAxis, extent, meet, ringAngle, section, step } from './math.js';
import { help, later, rewrite, unit, wide } from './panels.js';
import { chosen, cutBy, oneWhole } from './selection.js';

const UPPER = [0, 1, 1], LOWER = [1, 0, 1], PLAIN = [0.9, 0.9, 0.9], BAD = [1, 0.8, 0.8], X = 0, Y = 1, Z = 2, PLANE = 3;
let now = null, middle = V(), radius = 1, center = V(), turn = M(), box = null, contour = [], key = '';
let upper = { keep: true, place: true, flip: false }, lower = { keep: true, place: false, flip: false };
let front = null, sheet = null, inner = null, knobs = {}, over = null, drag = null, line = null, host = null, ui = null;

const normal = () => V(0, 0, 1).transformDirection(turn), solids = () => now.items[0].parts.filter((p) => p.type === 'part');
const start = () => center.distanceTo(middle) < 1e-6 && turn.elements.every((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) < 1e-9);
const ready = () => (upper.keep || lower.keep) && contour.length > 0;

/** The model's box in the axes of the plane, seen from its middle: what lies above is positive. */
function bounds(at = center, m = turn) {
  const axes = AXES.map((a) => a.clone().transformDirection(m)), { min, max } = extent(solids(), axes);
  return { min: min.map((v, k) => v - at.dot(axes[k])), max: max.map((v, k) => v - at.dot(axes[k])) };
}
/** Moves the plane; it stays within half a millimetre of the model. */
function put(at) {
  const next = bounds(at);
  if (!(next.max[2] > -0.5 && next.min[2] < 0.5) && at.distanceTo(middle) >= center.distanceTo(middle)) return;
  center = at; box = next;
  show();
}
function turnTo(m) { turn = m; box = bounds(); show(); }
function reset() { center = middle.clone(); turnTo(M()); }
const flip = () => turnTo(turn.clone().multiply(M().makeRotationX(Math.PI)));

/** A new model, or the same one changed: the plane starts in its middle. */
function look() {
  now = chosen();
  if (now.kind !== 'instance') return;
  const { min, max } = extent(solids()), next = `${now.items[0].object}:${now.items[0].instance}:${[...min, ...max].map((v) => v.toFixed(3))}`;
  if (next === key) return;
  key = next;
  middle = V(...min).add(V(...max)).multiplyScalar(0.5);
  radius = V(...max).distanceTo(V(...min)) / 2;
  center = middle.clone(); turn = M(); box = bounds();
}
/** Plane, colours, outline and numbers after any change. */
function show() {
  const n = normal(), constant = -n.dot(center);
  contour = section(solids(), n, constant);
  view.tint(new THREE.Plane(n, constant), ['#FF00FF', '#00FFFF']);
  pose(); numbers();
  view.request();
}

// ---- in the scene ----------------------------------------------------------------------------------

function draw(group) {
  clear();
  if (!now || now.kind !== 'instance') return;
  const half = (1.5 * radius) / Math.SQRT2, long = radius / 2;
  sheet = new THREE.Group(); // in the scene: the model hides it and shines through
  sheet.renderOrder = 900;
  sheet.outline = lines([], WHITE, 2.5); sheet.outline.material.depthTest = false;
  sheet.plane = flat(new THREE.PlaneGeometry(2 * half, 2 * half), PLAIN, 0.5); sheet.plane.matrixAutoUpdate = false; sheet.plane.renderOrder = 1;
  sheet.add(sheet.outline, sheet.plane);
  inner = new THREE.Object3D(); inner.matrixAutoUpdate = false;
  const ball = sphere(GREY, 0.2), pairs = [0, 1].map((axis) => [1, -1].map((way) => { const c = cone(AXIS[axis], 0.2), to = axis === X ? V(0, way, 0) : V(way, 0, 0); c.quaternion.setFromUnitVectors(V(0, 0, 1), to); c.to = to; return c; }));
  knobs = { ball, cones: pairs, stem: lines([0, 0, 0, 0, 0, long], YELLOW, 1.5), dial: lines([], WHITE, 1.5), arc: lines([], AXIS[0], 1.5), line: lines([], YELLOW, 1.5), sets: pairs.map((pair) => { const o = new THREE.Object3D(); o.add(...pair); return o; }) };
  inner.add(ball, knobs.stem, ...knobs.sets);
  const fixed = new THREE.Object3D(); fixed.matrixAutoUpdate = false; // the dial stays while the plane turns
  fixed.add(knobs.dial, knobs.arc); knobs.fixed = fixed;
  front = new Overlay((px) => {
    const size = 11.2 * px * (drag ? 1.25 : 1); // 32 px, 35 % of it to each side
    ball.position.set(0, 0, long); ball.scale.setScalar(size);
    for (const c of pairs.flat()) { c.position.copy(c.to).multiplyScalar(1.25 * size).setZ(long); c.scale.set(0.75 * size, 0.75 * size, 1.8 * size); }
    if (sheet) sheet.outline.material.linewidth = Math.max(1.5, 0.4 / px);
  });
  front.add(inner, fixed, knobs.line);
  group.add(sheet, front);
  show();
}
/** Where angle 0 and 90 degrees of the dial for X or Y lie, in the axes of the plane. */
const DIAL = [[V(0, 0, 1), V(0, -1, 0)], [V(0, 0, 1), V(1, 0, 0)]];
function dial(axis) {
  const [u, v] = DIAL[axis], r = 0.425 * radius, at = (a, far) => u.clone().multiplyScalar(Math.cos(a) * far).addScaledVector(v, Math.sin(a) * far), T = 2 * Math.PI, pair = (a, from, to) => [...at(a, from).toArray(), ...at(a, to).toArray()];
  return [...chain(Array.from({ length: 72 }, (_, i) => at((T * i) / 72, r)), true), ...Array.from({ length: 72 }, (_, i) => pair((T * i) / 72, r, r * (i % 2 ? 1.05 : 1.1))).flat(), ...Array.from({ length: 8 }, (_, i) => pair((T * i) / 8, r / 3, (2 * r) / 3)).flat(), 0, 0, 0, ...at(0, radius / 2).toArray()];
}
function pose() {
  if (!sheet) return;
  const place = turn.clone().setPosition(center), id = drag?.id ?? over, turning = id === X || id === Y;
  sheet.outline.pairs(contour);
  sheet.plane.matrix.copy(place); sheet.plane.matrixWorldNeedsUpdate = true;
  sheet.plane.visible = !line;
  sheet.plane.paint(upper.keep || lower.keep ? PLAIN : BAD, 0.5);
  inner.matrix.copy(place); inner.matrixWorldNeedsUpdate = true;
  inner.visible = !line;
  const bare = !(drag && id === PLANE);
  knobs.ball.visible = knobs.stem.visible = bare;
  knobs.ball.paint(id === Z ? YELLOW : turning ? AXIS[id] : GREY);
  knobs.stem.paint(turning ? AXIS[id] : YELLOW);
  knobs.sets.forEach((o, axis) => { o.visible = id === axis || (!drag && (id === null || id === PLANE)); });
  knobs.dial.pairs(turning && !line ? dial(id) : []);
  const angle = drag?.angle ?? 0;
  if (turning && drag && angle > 1e-6) { const [u, v] = DIAL[id]; knobs.arc.paint(AXIS[id]); knobs.arc.pairs(chain(Array.from({ length: 65 }, (_, i) => u.clone().multiplyScalar(Math.cos((angle * i) / 64) * radius / 2).addScaledVector(v, (Math.sin((angle * i) / 64) * radius) / 2)), false)); } else knobs.arc.pairs([]);
  knobs.fixed.matrix.copy(drag?.turn ?? turn).setPosition(center); knobs.fixed.matrixWorldNeedsUpdate = true;
  knobs.line.pairs(line ? [...line.from.toArray(), ...line.to.toArray()] : []);
}
function clear() { dispose(front); dispose(sheet); front = sheet = inner = null; knobs = {}; }

/** What the pointer is on: the ball, the cones, or the plane where no model is in front or behind. */
function find(event, hit) {
  if (!inner) return null;
  const id = grab(event, [{ id: Z, node: knobs.ball }, { id: X, node: knobs.sets[X] }, { id: Y, node: knobs.sets[Y] }]);
  if (id !== null) return id;
  if (hit?.object != null) return null;
  const at = meet(ray(spot(event)), center, normal());
  if (!at) return null;
  const p = at.sub(center), half = (1.5 * radius) / Math.SQRT2;
  return Math.abs(p.dot(V(1, 0, 0).transformDirection(turn))) < half && Math.abs(p.dot(V(0, 1, 0).transformDirection(turn))) < half ? PLANE : null;
}
function told(id) {
  if (id === null) return '';
  if (id === X || id === Y) return `${'XY'[id]}: ${THREE.MathUtils.radToDeg(drag?.angle ?? 0).toFixed(1)}°`;
  if (id === PLANE && !drag) return tr('Click to flip the cut plane\nDrag to move the cut plane');
  const { factor, name } = unit(), lo = box.min[2], hi = box.max[2], what = tr('Object'), row = (v, side) => `${(v * factor).toFixed(2)}  ${name} (${what} ${side})`;
  return [hi >= 0 && row(lo <= 0 ? hi : hi - lo, 'A'), lo <= 0 && row(hi <= 0 ? hi - lo : -lo, 'B')].filter(Boolean).join('\n');
}
/** A line drawn over the view with Shift: the plane goes through it, straight away from the viewer. */
function byLine() {
  const across = line.to.clone().sub(line.from), sight = line.sight;
  if (Math.hypot(line.end[0] - line.begin[0], line.end[1] - line.begin[1]) < 6 || across.length() < 1e-6) return false;
  const n = across.cross(sight).normalize(), m = M().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), n)), at = middle.clone().addScaledVector(n, n.dot(line.to.clone().sub(middle))), b = bounds(at, m);
  line = null;
  if (b.min[2] < 0 && b.max[2] > 0) { center = at; turnTo(m); } else { pose(); view.request(); }
  return true;
}
/** A point just in front of the viewer under the pointer. */
const near = (event) => { const r = ray(spot(event)), far = Math.max(1, r.direction.dot(center.clone().sub(r.origin)) * 0.5); return [r.origin.clone().addScaledVector(r.direction, far), r.direction.clone()]; };

// ---- panel -----------------------------------------------------------------------------------------

function numbers() {
  if (!ui) return;
  const { factor, name } = unit(), still = start();
  ui.size.textContent = `${box.max.map((v, k) => ((v - box.min[k]) * factor).toFixed(2)).join(' x ')} ${name}`;
  ui.z.value = center.z * factor;
  ui.revert.disabled = still; ui.reset.disabled = still;
  for (const [side, row] of [[upper, ui.upper], [lower, ui.lower]]) { row.keep.checked = side.keep; row.place.checked = side.place; row.flip.checked = side.flip; row.place.disabled = row.flip.disabled = !side.keep; }
  ui.go.disabled = !ready();
  const warn = [!upper.keep && !lower.keep && tr('Select at least one object to keep after cutting.'), !contour.length && tr('Cut plane is placed out of object')].filter(Boolean);
  ui.warnings.replaceChildren(...warn.map((w) => im.text(`${tr('Warning')}: ${w}`)));
}
function side(state, color, label) {
  const change = (what) => (on) => { state[what] = on; if (on && what === 'place') state.flip = false; if (on && what === 'flip') state.place = false; pose(); numbers(); view.request(); };
  const row = { keep: im.check({ label: tr('Keep'), onChange: change('keep') }), place: im.check({ label: tr('Place on cut'), onChange: change('place') }), flip: im.check({ label: tr('Flip'), onChange: change('flip') }) };
  for (const [k, c] of Object.entries(row)) c.querySelector('input').setAttribute('aria-label', `${label}: ${{ keep: tr('Keep'), place: tr('Place on cut'), flip: tr('Flip') }[k]}`);
  row.node = el('div', { class: 'vs-giz-side' }, el('span', { class: 'vs-giz-dot', style: { background: color } }), el('span', { class: 'vs-giz-part', style: { width: `${Math.max(wide(tr('Upper part')), wide(tr('Lower part')))}px` } }, label), row.keep, row.place, row.flip);
  return row;
}
async function perform() {
  if (!ready() || S.working) return;
  const old = new Set(S.objects.map((o) => o.id)), plane = turn.clone().setPosition(center), made = cutBy(now.items[0], plane, { upper: { ...upper }, lower: { ...lower } });
  select([]); // closes the tool, as the program does before it cuts
  if (!(await made)) return;
  const torn = S.objects.filter((o) => !old.has(o.id) && o.open_edges).map((o) => o.id);
  if (torn.length && await ask({ icon: 'question', title: tr('Cut'), text: tr('Non-manifold edges be caused by cut tool, do you want to fix it now?'), buttons: ['yes', 'cancel'] }) === 'yes') repair(torn);
}
function fill() {
  const first = Math.max(wide(tr('Mode')), wide(tr('Build Volume')), wide(tr('Cut position'))) + 16, name = (words) => el('span', { class: 'vs-giz-name', style: { width: `${first}px` } }, words), row = (...cells) => el('div', { class: 'vs-giz-row' }, ...cells);
  ui = {
    size: el('span', { class: 'vs-giz-size-text' }), z: im.number({ width: 40, name: tr('Cut position'), onChange: (v) => { put(center.clone().setZ(v / unit().factor)); rewrite(ui.z, center.z * unit().factor); } }),
    revert: im.iconButton({ icon: () => icon('revert_btn', 16, { mask: true }), title: tr('Reset cutting plane'), onClick: reset }), reset: im.button({ label: tr('Reset cut'), title: tr('Reset cutting plane and remove connectors'), onClick: reset }),
    upper: side(upper, '#00FFFF', tr('Upper part')), lower: side(lower, '#FF00FF', tr('Lower part')), go: im.button({ label: tr('Perform cut'), onClick: perform }), warnings: el('div', { class: 'vs-giz-warnings', role: 'status' }),
  };
  const mode = im.combo({ items: [{ value: 'plane', label: tr('Planar') }, { value: 'groove', label: tr('Dovetail'), disabled: true, title: t('gzLater') }], value: 'plane', width: 135, name: tr('Mode') });
  host.replaceChildren(im.panel({ label: tr('Cut'), className: 'vs-giz-cut' },
    row(name(tr('Mode')), mode), row(name(tr('Build Volume')), ui.size), row(name(tr('Cut position')), el('span', { class: 'vs-giz-z' }, 'Z:'), ui.z, ui.revert),
    row(el('span', { class: 'vs-giz-left' }, later(im.button({ label: tr('Add connectors') }), t('gzLater'))), ui.reset), im.separator(),
    el('div', { class: 'vs-giz-row vs-giz-after' }, `${tr('After cut')}: `), ui.upper.node, ui.lower.node, row(later(im.check({ label: tr('Cut to parts') }), t('gzLater'))), im.separator(),
    row(help(() => [['', tr('Drag'), tr('Move cut line')], ['shift', tr('Drag'), tr('Draw cut line')]]), ui.go), ui.warnings));
  numbers();
}

export default gizmo({
  id: 'cut', icon: 'toolbar_cut', order: 5, tooltip: 'Cut', enabled: (selection) => S.tool !== 'layer_height' && oneWhole(selection), inBar: () => S.mode !== 'simple',
  enter() { key = ''; look(); },
  refresh() { look(); numbers(); },
  leave() { tell(''); clear(); view.tint(null); host?.querySelector('.vs-im-help')?.close(); host = ui = now = drag = over = line = null; },
  panel(h) { host = h; contour = section(solids(), normal(), -normal().dot(center)); fill(); },
  draw,
  pointer(type, event, hit) {
    if (type === 'down') {
      if (event.button === 2) return true; // no menu while cutting
      if (event.button) return false;
      if (line) { line.end = spot(event); [line.to] = near(event); byLine(); return true; }
      const id = find(event, hit);
      if (event.shiftKey && (id === null || id === PLANE)) { const [from, sight] = near(event); line = { from, to: from, sight, begin: spot(event), end: spot(event) }; tell(''); pose(); view.request(); return true; }
      if (event.ctrlKey || event.metaKey || id === null) return false;
      over = id;
      if (id === X || id === Y) drag = { id, turn: turn.clone(), angle: 0 };
      else { const n = normal(), at = id === Z ? center.clone().addScaledVector(n, radius / 2) : meet(ray(spot(event)), center, n); drag = { id, n, at, from: alongAxis(ray(spot(event)), at, n), center: center.clone(), begin: spot(event), moved: false }; }
      pose(); view.request();
      return true;
    }
    if (type === 'move') {
      if (line) { if (!event.shiftKey) line = null; else { line.end = spot(event); [line.to] = near(event); } pose(); view.request(); return true; }
      if (!drag) { const id = event.pointerType === 'touch' || event.buttons ? null : find(event, hit); if (id !== over) { over = id; pose(); view.request(); } tell(told(id), event); return id !== null; }
      if (drag.id === X || drag.id === Y) {
        const [u, v] = DIAL[drag.id].map((d) => d.clone().transformDirection(drag.turn)), long = radius / 2;
        drag.angle = ringAngle(ray(spot(event)), center, u, v, { coarse: (0.85 * long) / 3, fine: [0.85 * long, 1.15 * long] });
        turnTo(drag.turn.clone().multiply(M().makeRotationAxis(AXES[drag.id], drag.angle)));
      } else {
        const [x, y] = spot(event);
        if (!drag.moved && Math.hypot(x - drag.begin[0], y - drag.begin[1]) < 3) return true;
        drag.moved = true;
        let by = alongAxis(ray([x, y]), drag.at, drag.n) - drag.from;
        if (event.shiftKey) by = step(by, 1);
        put(drag.center.clone().addScaledVector(drag.n, by));
      }
      tell(told(drag.id), event);
      return true;
    }
    if (line) { if (type === 'cancel') { line = null; pose(); view.request(); } else { line.end = spot(event); [line.to] = near(event); byLine(); } return true; }
    if (!drag) return false;
    const { id, moved } = drag;
    drag = over = null;
    tell('');
    if (type === 'up' && id === PLANE && !moved) flip(); else { pose(); view.request(); }
    return true;
  },
  key(event) {
    const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!by || event.ctrlKey || event.metaKey || event.altKey) return false;
    put(center.clone().addScaledVector(normal(), by));
    return true;
  },
});
