// Lay on face: plates on the flat sides of the convex hull; a click puts the model on that side (04 §5.6; GLGizmoFlatten.cpp).
import * as THREE from 'three';
import { S } from '../state.js';
import { view } from '../canvas/viewport.js';
import { gizmo } from './gizmo.js';
import { Overlay, dispose, flat, grab } from './handles.js';
import { M, V, around } from './math.js';
import { standingPlanes } from './planes.js';
import { apply, chosen, drift, oneWhole } from './selection.js';

const COLOR = [0.96, 0.93, 0.93], ALPHA = 0.5;
let layer = null, plates = [], over = null, made = { key: '', planes: [] };

function draw(group) {
  dispose(layer);
  layer = null; plates = []; over = null;
  const now = chosen(), item = now.items[0];
  if (now.kind !== 'instance') return;
  const parts = item.parts.filter((p) => p.type === 'part'), key = parts.map((p) => `${p.id}:${p.positions.length}:${p.matrix.elements.map((v) => v.toFixed(5))}`).join();
  if (made.key !== key) made = { key, planes: standingPlanes(parts) };
  layer = new Overlay(() => layer?.position.copy(drift(now)));
  for (const [id, { points }] of made.planes.entries()) {
    const at = new Float32Array(points.flatMap((p) => p.toArray())), fan = Array.from({ length: points.length - 2 }, (_, i) => [0, i + 1, i + 2]).flat();
    const node = flat(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3)).setIndex(fan), COLOR, ALPHA);
    node.material.side = THREE.FrontSide; node.material.depthWrite = true; node.renderOrder = id;
    plates.push({ id, node });
    layer.add(node);
  }
  group.add(layer);
}
function light(id) {
  if (id === over) return;
  over = id;
  for (const { id: k, node } of plates) node.paint(k === id ? [1, 1, 1] : COLOR, k === id ? 0.75 : ALPHA);
  view.request();
}

export default gizmo({
  id: 'flatten', icon: 'toolbar_flatten', key: 'F', order: 4, tooltip: 'Lay on face', enabled: oneWhole,
  leave() { dispose(layer); layer = null; plates = []; over = null; },
  pointer(type, event) {
    if (type === 'move' && event.pointerType !== 'touch') { light(event.buttons ? null : grab(event, plates)); return over !== null; }
    if (type !== 'down' || event.button || event.ctrlKey || event.metaKey || S.working) return false;
    const id = grab(event, plates), now = chosen();
    if (id === null) return false;
    const down = M().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(made.planes[id].normal, V(0, 0, -1)));
    apply('Gizmo-Place on Face', now, (item) => around(V().setFromMatrixPosition(item.place), down), { together: true }); // the other copies follow, as in the program
    return true;
  },
  draw,
});
