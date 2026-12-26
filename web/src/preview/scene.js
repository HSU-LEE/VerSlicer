// The preview in the 3D view: toolpaths of the current plate, its models around them as glass, and the nozzle at the current move
// (05 §1, §3, §6). Everything is in view.layer('preview'), which stands at the origin of the plate.
import * as THREE from 'three';
import { S } from '../state.js';
import { on } from '../core/bus.js';
import { placeOf } from '../core/plates.js';
import { lookOf, modelMaterial } from '../canvas/materials.js';
import { meshes } from '../canvas/meshes.js';
import { view } from '../canvas/viewport.js';
import { Beads } from './beads.js';
import { atEnd, currentMove, now, refresh } from './current.js';
import { unreachable, watch } from './warnings.js';

const shells = new THREE.Group();
let beads = null, nozzle = null, painted = '';

/** The models of the plate, without modifiers: half clear before slicing, a hint of them around the paths. */
function drawShells() {
  for (const m of shells.children) m.material.dispose();
  shells.clear();
  if (S.tab !== 'preview') return;
  const colors = S.es?.colors ?? [], alpha = now.paths ? 0.2 : 0.5, red = unreachable(now.paths?.summary);
  for (const o of S.objects) for (const i of o.instances) if (i.plate === S.plate && i.printable !== false && placeOf(i) !== 'out') for (const v of o.volumes) if (v.type === 'part' && meshes.has(v.id)) {
    const [r, g, b] = red.has(o.id) ? [1, 0, 0] : lookOf({ color: colors[(v.extruder || o.extruder || 1) - 1] ?? colors[0] }), m = new THREE.Mesh(meshes.get(v.id).geometry, modelMaterial({ color: [r, g, b, alpha], slope: false, free: true }));
    m.material.uniforms.emission.value = 0.1;
    m.matrixAutoUpdate = false;
    m.matrix.fromArray(i.matrix).multiply(new THREE.Matrix4().fromArray(v.matrix));
    m.renderOrder = 50;
    shells.add(m);
  }
}
/** The hotend of the program, upside down as its file has it: the tip at the origin. */
async function loadNozzle() {
  const data = new DataView(await (await fetch(new URL('./hotend.stl', import.meta.url))).arrayBuffer()), count = data.getUint32(80, true), p = new Float32Array(9 * count);
  let high = -Infinity;
  for (let t = 0; t < count; t++) for (let k = 0; k < 9; k++) { const v = data.getFloat32(84 + 50 * t + 12 + 4 * k, true); p[9 * t + k] = v; if (k % 3 === 2) high = Math.max(high, v); }
  for (let k = 0; k < p.length; k += 3) { p[k + 1] *= -1; p[k + 2] = high - p[k + 2]; }
  const material = modelMaterial({ color: [1, 1, 1, 0.5], slope: false, free: true });
  material.depthWrite = true;
  nozzle = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)), material);
  nozzle.renderOrder = 52;
  view.layer('preview').add(nozzle);
  place();
}
let loading = null;
function place() {
  const wanted = Boolean(beads) && S.preview.marker && !S.preview.stats;
  if (wanted) loading ??= loadNozzle().catch((e) => { loading = null; console.warn('hotend', e); });
  if (nozzle) { nozzle.visible = wanted; if (wanted) { const { pos } = now.paths.moves, i = Math.max(0, currentMove()); nozzle.position.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2] + 0.5); } }
  view.request();
}
function range() {
  if (!beads) return;
  const { paths, steps } = now;
  beads.range(steps.first, currentMove(), atEnd() ? 0 : paths.start[S.preview.high]);
  place();
}
function paint() {
  if (!beads) return;
  const { type, options, hidden } = S.preview, key = `${type} ${options.has('travel')} ${options.has('wipe')} ${hidden.has(18)}`;
  if (key !== painted) { painted = key; beads.paint(type, S.preview); }
  beads.filter(S.preview);
}
function build() {
  if (beads?.paths !== now.paths) {
    if (beads) { view.layer('preview').remove(beads); beads.dispose(); beads = null; }
    painted = '';
    if (now.paths) view.layer('preview').add(beads = new Beads(now.paths));
  }
  layer();
  paint(); range();
}
/** Where the plate stands, and whether anything is to be seen. */
function layer() {
  const g = view.layer('preview'), [x, y] = view.plateOrigin(S.plate);
  g.visible = S.tab === 'preview' && !S.preview.stats;
  g.position.set(x, y, 0);
  drawShells();
  g.updateMatrixWorld(true);
  view.request();
}

export function mount() {
  watch();
  view.layer('preview').add(shells);
  on('preview', ({ what }) => {
    if (what === 'result') build();
    else if (what === 'type' || what === 'visible' ) { paint(); range(); }
    else if (what === 'stats') { layer(); place(); }
    else if (what === 'layers' || what === 'step') range();
  });
  for (const name of ['tab', 'job', 'plate', 'result']) on(name, layer);
}
/** The lines as they are coloured now, for export-obj.js. */
export const colouredLines = () => beads?.lines ?? null;
/** Shows what there is of a plate; the current one is the only one that can be shown. */
export function show() { refresh(); build(); }
