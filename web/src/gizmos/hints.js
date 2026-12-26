// The thick arrows that show, while a number has the focus, which way it goes (Selection::render_sidebar_hints).
import * as THREE from 'three';
import { view } from '../canvas/viewport.js';
import { AXIS, Overlay, dispose, solid } from './handles.js';
import { M, V, turnOf } from './math.js';
import { boxIn } from './selection.js';

const slab = (shape) => new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -0.5);
/** Along y: stem 5 x 10, head 10 x 5, 1 mm thick. */
const straight = () => slab(new THREE.Shape([[2.5, 0], [2.5, 10], [5, 10], [0, 15], [-5, 10], [-2.5, 10], [-2.5, 0]].map((p) => new THREE.Vector2(...p))));
/** A quarter turn around z at 10 mm, its head at the top pointing to -x. */
const curved = () => { const s = new THREE.Shape(); s.moveTo(12.5, 0); s.absarc(0, 0, 12.5, 0, Math.PI / 2, false); s.lineTo(0, 15); s.lineTo(-5, 10); s.lineTo(0, 5); s.lineTo(0, 7.5); s.absarc(0, 0, 7.5, Math.PI / 2, 0, true); return slab(s); };
// From the shape's own axis to the axis it stands for.
const ALONG = [M().makeRotationZ(-Math.PI / 2), M(), M().makeRotationX(Math.PI / 2)], TURN = [M().makeRotationY(Math.PI / 2), M().makeRotationX(-Math.PI / 2), M()];

let shown = null, last = null;
/** what: { kind: 'position' | 'rotation' | 'scale', axis: 0 | 1 | 2, now, coords, uniform }, or null */
export function hint(what) {
  last = what;
  if (!what && !shown) return;
  dispose(shown); shown = null;
  if (what && what.now.kind !== 'none') {
    const { kind, axis, now, coords, uniform } = what, world = coords === 'world', at = boxIn(now, coords), base = world ? M().setPosition(at.center) : kind === 'position' && now.kind === 'part' ? turnOf(now.items[0].place).setPosition(at.center) : at.matrix;
    shown = new Overlay(null, 1100);
    const put = (geometry, color, matrix) => { const m = solid(geometry, color, 0.05); m.matrixAutoUpdate = false; m.matrix.multiplyMatrices(base, matrix); shown.add(m); };
    if (kind === 'position') put(straight(), AXIS[axis], ALONG[axis]);
    if (kind === 'rotation') for (const half of [0, Math.PI]) put(curved(), AXIS[axis], TURN[axis].clone().multiply(M().makeRotationZ(half)));
    if (kind === 'scale') for (const k of uniform ? [0, 1, 2] : [axis]) for (const way of [0, Math.PI]) put(straight(), uniform ? [0.923, 0.504, 0.264] : AXIS[k], ALONG[k].clone().multiply(M().makeRotationZ(way)).multiply(M().makeTranslation(V(0, 5, 0))));
    view.layer('gizmo').add(shown);
  }
  view.request();
}
/** After the model changed while the field still has the focus. */
export const hintAgain = (now) => { if (last) hint({ ...last, now }); };
