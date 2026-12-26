// The 3D view of Prepare and Preview: the only owner of the renderer (04 §2, §8, §9, §10). plates.js draws the plates,
// camera.js moves the camera, input.js reads the mouse, materials.js has the shader and the colours.
//
// Scene coordinates are mm with z up. Plate n stands at plateOrigin(n); the matrices of core/ and the engine are relative
// to the plate: plate coordinate = scene coordinate - plateOrigin(plate).
// Colours are not converted: '#FF3C5B' in a material is #FF3C5B on the screen, as on the desktop.
import * as THREE from 'three';
import { shared, lookOf, modelMaterial, rgba, PAINT } from './materials.js'; // first: it switches the colour conversion off
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { drawFrame, nextFrame, watchFrames } from './frames.js';
import { S } from '../state.js';
import { emit, on } from '../core/bus.js';
import { isPlaced, placeOf } from '../core/plates.js';
import { pref } from '../core/prefs.js';
import { attachScene } from '../core/scene.js';
import { apart } from './assembly.js';
import { Camera, attachCamera, fitBed, fitBox, fitPlates, fitStart, look } from './camera.js';
import { meshes } from './meshes.js';
import { bed, faceBeds, hitPlates, originOf } from './plates.js';
import { hitTower } from './tower.js';
import { surface } from '../gizmos/surface.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const cam = new Camera(), layers = new Map(), ray = new THREE.Raycaster(), models = new THREE.Group(), marks = new THREE.Group();
const PAINTING = ['support', 'seam', 'fuzzy', 'color'];
let renderer = null, queued = 0, seen = false;

export const view = {
  canvas: null, scene: null, cam,
  hidden: new Set(), // parts the menu of the assembly view has hidden: volume ids
  assembly: null, // { ratio } while the assembly view is open (canvas/assembly.js)
  held: null, // canvas/input.js: puts what is being moved back under the pointer after all models were drawn anew
  /** The camera of three.js; another object after switching between perspective and parallel. */
  get camera() { return renderer ? cam.three : null; },
  controls: { enabled: true, get target() { return cam.target; } }, // enabled = false while a tool has the pointer: the view stands still
  /** Draws the next frame. */
  request() { queued ||= nextFrame(() => { queued = 0; render(); }, (id) => { queued = id; }); },
  /** What is under a place of the canvas (CSS pixels from its corner), or null: { object, instance, volume, plate, icon, face, point, normal, local, eye }.
   *  point and normal are in the scene, local (the point) and eye (the camera) in the volume, as the engine's paint takes them;
   *  face is the triangle of the volume. Only a plate was hit: object is null, icon is one of its buttons or null; tower: the number of the plate
   *  whose prime tower was hit. parts: also modifiers and the like. */
  pick(x, y, { parts = false } = {}) {
    if (!renderer) return null;
    settle();
    ray.setFromCamera(new THREE.Vector2((x / cam.width) * 2 - 1, 1 - (y / cam.height) * 2), cam.three);
    const cutOff = shared.clip.value, clear = (p) => p.x * cutOff.x + p.y * cutOff.y + p.z * cutOff.z + cutOff.w >= 0;
    const hit = models.visible ? ray.intersectObjects(models.children, true).find((i) => i.object.userData.volume && (parts || i.object.userData.type === 'part') && clear(i.point)) : null, ground = hitPlates(ray.ray), tower = hitTower(ray.ray);
    if (tower && !(hit?.distance < tower.distance) && !(ground?.icon && ground.point.distanceTo(ray.ray.origin) < tower.distance)) return { object: null, instance: null, volume: null, plate: tower.plate, tower: tower.plate, icon: null, face: null, point: tower.point.toArray(), normal: [0, 0, 1], local: tower.point.toArray(), eye: cam.position.toArray() };
    if (!hit || (ground?.icon && ground.point.distanceTo(ray.ray.origin) < hit.distance)) return ground ? { object: null, instance: null, volume: null, plate: ground.plate, icon: ground.icon, face: null, point: ground.point.toArray(), normal: [0, 0, 1], local: ground.point.toArray(), eye: cam.position.toArray() } : null;
    const { object, instance, volume, plate } = hit.object.userData, into = hit.object.matrixWorld.clone().invert();
    return { object, instance, volume, plate, icon: null, face: hit.faceIndex, point: hit.point.toArray(), normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray(), local: hit.point.clone().applyMatrix4(into).toArray(), eye: ray.ray.origin.clone().applyMatrix4(into).toArray() };
  },
  /** The THREE.Ray under a place of the canvas. */
  ray(x, y) { settle(); ray.setFromCamera(new THREE.Vector2((x / cam.width) * 2 - 1, 1 - (y / cam.height) * 2), cam.three); return ray.ray.clone(); },
  /** [x, y, in front of the camera] of a point of the scene, in CSS pixels of the canvas. */
  project(point) {
    if (!renderer) return [0, 0, false];
    settle();
    const v = new THREE.Vector3(...point).project(cam.three);
    return [(v.x + 1) / 2 * cam.width, (1 - v.y) / 2 * cam.height, v.z < 1];
  },
  /** mm for one CSS pixel at a point of the scene: for handles that keep their size on the screen. */
  pixel(point) { const c = cam.three; return cam.perspective ? new THREE.Vector3(...point).sub(c.position).dot(cam.back.negate()) / cam.distance / cam.zoom : 1 / cam.zoom; },
  plateOrigin(plate) { return originOf(plate); },
  /** The THREE.Group of a copy: tools change its matrix while they drag (scene coordinates); the next 'job' puts it right. */
  instance(object, instance) { return models.children.find((g) => g.userData.object === object && g.userData.instance === instance) ?? null; },
  /** The groups of all copies that are drawn. */
  get copies() { return models.children; },
  /** The THREE.Mesh of a part of a copy; its matrix is relative to instance(). */
  part(object, instance, volume) { return view.instance(object, instance)?.children.find((m) => m.userData.volume === volume) ?? null; },
  /** The box around some copies or parts as they stand now, in the scene: THREE.Box3; without a list the selection. */
  boxOf(items = S.selected) { const box = new THREE.Box3(); for (const i of items) { const g = view.instance(i.object, i.instance); for (const m of g?.children ?? []) if (m.userData.volume && (i.volume ? m.userData.volume === i.volume : m.userData.type === 'part')) box.union(boxAround(m, g)); } return box; },
  /** Draws the brackets of the selection again, after a tool or the mouse moved a copy. */
  moved() { drawMarks(); view.request(); },
  /** Everything as the job has it, after a drag that came to nothing. */
  refresh() { drawModels(); view.request(); },
  /** Section view: only the side of a THREE.Plane its normal points to is drawn; null: everything. */
  clip(plane) { shared.clip.value.set(...(plane ? [plane.normal.x, plane.normal.y, plane.normal.z, plane.constant] : [0, 0, 0, 1])); view.request(); },
  /** Cut: the two sides of a THREE.Plane in two colours, [behind, in front]; null: the usual colours. */
  tint(plane, colors = ['#FF00FF', '#00FFFF']) {
    shared.cutOn.value = Boolean(plane);
    if (plane) { shared.cut.value.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant); shared.cutColors.value = colors.map((c) => new THREE.Vector3(...rgba(c).slice(0, 3))); }
    view.request();
  },
  thumbnail,
  /** A THREE.Group of its own: 'preview' (preview/scene.js), 'gizmo' (the open tool), 'overlay' (canvas/overlays.js), 'beds' (canvas/plates.js), 'ground' (canvas/ground.js), 'tower' (canvas/tower.js). The owner fills, empties and hides it. */
  layer(name) {
    if (!layers.has(name)) { const g = new THREE.Group(); g.name = name; layers.set(name, g); view.scene?.add(g); }
    return layers.get(name);
  },
  /** Looks at the plate on show. */
  fit: () => fitBed(),
  // for camera.js
  bedBox(plate = S.plate) { const b = bed(), [x, y] = originOf(plate, S.plates.length, b); return new THREE.Box3(new THREE.Vector3(x + b.x, y + b.y, 0), new THREE.Vector3(x + b.x + b.w, y + b.y + b.d, 0)); },
  platesBox() { const box = new THREE.Box3(), b = bed(); for (let n = 0; n < S.plates.length; n++) { const one = view.bedBox(n); one.min.y -= b.d * 0.06; box.union(one); } return box; },
  sceneBox() { const box = view.platesBox().expandByScalar(bed().w * 0.1); box.max.z = Math.max(box.max.z, bed().height); box.min.z = -bed().height; return box; },
  selectionBox() { const box = view.boxOf(); return box.isEmpty() ? null : box; },
};

/** Before anything asks where a point is: the camera may have moved since the last picture. */
const settle = () => { if (queued) cam.apply(reach()); };
/** Everything that must not be cut off by the near and the far side. */
function reach() {
  const box = view.platesBox(), b = bed(), wide = Math.max(b.w, b.d) * 0.15;
  box.min.sub(new THREE.Vector3(wide, wide, 2)); box.max.add(new THREE.Vector3(wide, wide, 2));
  if (models.visible) for (const g of models.children) for (const m of g.children) box.union(boxAround(m, g));
  for (const name of ['gizmo', 'preview', 'overlay', 'tower', 'ground']) { const g = layers.get(name); if (g?.visible && g.children.length) { const own = new THREE.Box3().setFromObject(g); if (!own.isEmpty() && Number.isFinite(own.min.x + own.max.x)) box.union(own); } }
  return box;
}
function render() {
  if (!renderer || !cam.width) return;
  const c = cam.apply(reach());
  faceBeds(cam.back.z < 0);
  for (const g of models.children) for (const m of g.children) if (m.material.uniforms) m.material.uniforms.worldNormal.value.getNormalMatrix(m.matrixWorld);
  drawFrame(renderer, view.scene, c);
  emit('view'); // cube, labels
}
function resize() {
  const { clientWidth: w, clientHeight: h } = view.canvas.parentElement;
  if (!w || !h) return;
  Object.assign(cam, { width: w, height: h });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(w, h, false);
  if (!seen || (!cam.touched && !S.printerReady)) { seen = true; fitStart(); } // later another size keeps the zoom, as in the program
  render(); // at once: an emptied canvas would flash
}

// ---- models --------------------------------------------------------------------------------------

/** The exact box of a mesh in the scene. The corners of its own box are enough while it is not turned. */
function boxAround(mesh, group) {
  const m = new THREE.Matrix4().multiplyMatrices(group.matrix, mesh.matrix), g = mesh.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const e = m.elements, straight = [0, 4, 8].every((c) => [0, 1, 2].filter((r) => Math.abs(e[c + r]) > 1e-9).length === 1);
  if (straight || !g.attributes.position) return g.boundingBox.clone().applyMatrix4(m);
  const key = e.slice(0, 12).filter((_, i) => i % 4 !== 3).join();
  if (mesh.userData.boxKey !== key) { // turned: look at every point, once
    const p = g.attributes.position, v = new THREE.Vector3(), only = m.clone().setPosition(0, 0, 0);
    mesh.userData.boxKey = key; mesh.userData.box = new THREE.Box3();
    for (let i = 0; i < p.count; i++) mesh.userData.box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(only));
  }
  return mesh.userData.box.clone().translate(new THREE.Vector3().setFromMatrixPosition(m));
}
/** Instead of three.js looking at every triangle for each step of the pointer. With a section view the first triangle is not always the one that is seen. */
function strike(caster, hits) {
  if (shared.clip.value.w !== 1 || shared.clip.value.lengthSq() !== 1) { THREE.Mesh.prototype.raycast.call(this, caster, hits); return; }
  const { attributes, index } = this.geometry, back = this.matrixWorld.clone().invert(), o = caster.ray.origin.clone().applyMatrix4(back), d = caster.ray.direction.clone().transformDirection(back), net = surface(attributes.position.array, index.array), hit = net.first(o.toArray(), d.toArray());
  if (!hit) return;
  const point = o.addScaledVector(d, hit.far).applyMatrix4(this.matrixWorld);
  hits.push({ distance: point.distanceTo(caster.ray.origin), point, object: this, faceIndex: hit.face, face: { normal: new THREE.Vector3(...net.normal(hit.face)) } });
}
/** Which plate volume a copy is compared with: only copies that stand partly outside are darkened there. */
function setBed(material, i) {
  const b = bed(), [x, y] = originOf(Math.max(0, i.plate), S.plates.length, b), u = material.uniforms;
  u.bed.value = isPlaced(i) ? 0 : b.round ? 2 : 1;
  if (b.round) u.bedXY.value.set(x + b.x + b.w / 2, y + b.y + b.d / 2, b.w / 2, 0); else u.bedXY.value.set(x + b.x, y + b.y, x + b.x + b.w, y + b.y + b.d);
  u.bedZ.value.set(-1e9, b.height);
}
function drawModels() {
  for (const g of models.children) for (const m of g.children) m.material.dispose();
  models.clear();
  for (const g of gone.splice(0)) g.dispose();
  const colors = S.es?.colors ?? [], tool = S.tab === 'prepare' ? S.tool : 'none', painting = PAINTING.includes(tool), overhang = tool === 'support' || (S.tab === 'prepare' && pref('show_overhang'));
  shared.slope.value = overhang ? -Math.cos(THREE.MathUtils.degToRad(view.slopeAngle ?? threshold())) : -2;
  const error = S.phase === 'error' ? new Set([S.error?.objects ?? []].flat()) : new Set();
  for (const o of S.objects) for (const i of view.assembly ? o.instances.slice(0, 1) : o.instances) {
    if (painting && !view.assembly && !S.selected.some((s) => s.object === o.id && s.instance === i.id)) continue; // only what is being painted
    const g = new THREE.Group(), [x, y] = view.plateOrigin(Math.max(0, i.plate));
    g.matrixAutoUpdate = false;
    g.matrix.makeTranslation(x, y, 0).multiply(new THREE.Matrix4().fromArray(i.matrix));
    g.userData = { object: o.id, instance: i.id, plate: i.plate };
    for (const v of o.volumes) if (meshes.has(v.id) && (!view.assembly || v.type === 'part')) {
      const slot = v.extruder || o.extruder || 1, color = painting && tool !== 'color' ? '#CCCCCC' : colors[slot - 1] ?? colors[0], { geometry, paint } = meshes.get(v.id);
      const selected = !painting && S.selected.some((s) => s.object === o.id && s.instance === i.id && (!s.volume || s.volume === v.id));
      const hidden = view.assembly && view.hidden.has(v.id), material = modelMaterial({ color: hidden ? [0, 0, 0, 0.3] : lookOf({ type: v.type, color, selected, printable: i.printable !== false, error: error.has(o.name) || error.has(o.id) }), slope: v.type === 'part', ...(view.assembly && { side: THREE.DoubleSide }) });
      const mesh = new THREE.Mesh(geometry, material);
      if (!view.assembly) setBed(material, i);
      mesh.raycast = strike;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(v.matrix);
      if (view.assembly?.ratio > 1) mesh.matrix.premultiply(g.matrix).premultiply(new THREE.Matrix4().makeTranslation(...apart(v.matrix, view.assembly.ratio))).premultiply(g.matrix.clone().invert());
      mesh.userData = { object: o.id, instance: i.id, volume: v.id, plate: i.plate, type: v.type };
      g.add(mesh);
      if (!hidden) for (const layer of paint) if (layer.kind === 'color' || layer.kind === tool) {
        const own = layer.kind === 'color' ? colors[layer.state - 1] : PAINT[layer.kind][layer.state];
        const over = modelMaterial({ color: lookOf({ color: own, selected }), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
        setBed(over, i);
        const skin = new THREE.Mesh(layer.geometry ??= toGeometry(layer.arrays), over);
        skin.matrixAutoUpdate = false; skin.matrix.copy(mesh.matrix); skin.renderOrder = 1; skin.raycast = () => {};
        skin.userData = { paint: v.id };
        g.add(skin);
      }
    }
    models.add(g);
  }
  models.updateMatrixWorld(true);
  view.held?.();
  drawMarks();
  emit('models'); // the outlines
}
const threshold = () => { const p = S.cfg.print, a = Number([p.support_threshold_angle].flat()[0]); return a > 0 ? a : 30; };

const bracket = new LineMaterial({ color: '#FFFFFF', linewidth: 2 }), yellow = new LineMaterial({ color: '#FFFF00', linewidth: 2 });
/** The eight corners of the selection box, three short lines each (Selection.cpp). */
export function corners({ min, max }) {
  const out = [];
  for (let c = 0; c < 8; c++) {
    const p = [0, 1, 2].map((k) => (c >> k & 1 ? max[k] : min[k]));
    for (let k = 0; k < 3; k++) { const q = [...p]; q[k] += (c >> k & 1 ? -0.2 : 0.2) * (max[k] - min[k]); out.push(...p, ...q); }
  }
  return out;
}
/** Below the lower corners, pointing up: this copy stays in the air ("Auto Drop" is off). */
function arrows({ min, max }) {
  return [0, 1, 2, 3].flatMap((c) => {
    const x = c & 1 ? max[0] : min[0], y = c & 2 ? max[1] : min[1], tip = [x, y, min[2] - 1], wing = tip[2] - 2;
    return [x, y, tip[2] - 5, ...tip, ...tip, x + (c & 1 ? -2 : 2), y, wing, ...tip, x, y + (c & 2 ? -2 : 2), wing];
  });
}
const falls = (s) => S.objects.find((o) => o.id === s.object)?.instances.find((i) => i.id === s.instance)?.auto_drop !== false;
function drawMarks() {
  for (const m of marks.children) m.geometry.dispose();
  marks.clear();
  if (S.tab !== 'prepare' || S.tool !== 'none') return;
  const box = view.boxOf();
  if (box.isEmpty()) return;
  const at = { min: box.min.toArray(), max: box.max.toArray() };
  marks.add(new LineSegments2(new LineSegmentsGeometry().setPositions([...corners(at), ...(S.selected.every(falls) ? [] : arrows(at))]), view.assembly ? yellow : bracket));
}

const toGeometry = ({ positions, indices }) => new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)).setIndex(new THREE.BufferAttribute(indices, 1));
// Freed with the next drawing: until then it is on the screen, and three.js would load it once more and keep it.
const gone = [], drop = (m) => { gone.push(m.geometry); dropPaint(m); }, dropPaint = (m) => { for (const p of m.paint) if (p.geometry) gone.push(p.geometry); };
/** What core/ needs: core/scene.js. */
const forCore = {
  hasMesh: (id) => meshes.has(id),
  setMesh(id, arrays) { const old = meshes.get(id); if (old) drop(old); meshes.set(id, { geometry: toGeometry(arrays), paint: [] }); },
  setPaint(id, paint) { const m = meshes.get(id); if (m) { dropPaint(m); m.paint = paint; } }, // [{ kind, state, arrays }]
  dropMeshes(keep) { for (const [id, m] of meshes) if (!keep.has(id)) { drop(m); meshes.delete(id); } },
  forgetMeshes() { forCore.dropMeshes(new Set()); },
  geometry(id) { const g = meshes.get(id)?.geometry; return g ? { positions: g.attributes.position.array, indices: g.index.array } : null; },
  update() { if (renderer) { drawModels(); view.request(); } },
  thumbnail: (plate, size) => view.thumbnail(plate, size), fit() {}, // the program does not move the camera for a model
};

// ---- pictures for files and lists -----------------------------------------------------------------

/** The models of a plate as the desktop draws them into its files: from the front left above, parallel, nothing else.
 *  { width, height, pixels }: RGBA, rows from the bottom up; null when the plate is empty. top: from above, the whole plate. */
function thumbnail(plate = S.plate, size = 512, { top = false } = {}) {
  if (!renderer) return null;
  const scene = new THREE.Scene(), box = new THREE.Box3(), colors = S.es?.colors ?? [], made = [];
  for (const o of S.objects) for (const i of o.instances) if (i.plate === plate && i.printable !== false && placeOf(i) === 'in') for (const v of o.volumes) if (v.type === 'part' && meshes.has(v.id)) {
    const { geometry, paint } = meshes.get(v.id), matrix = new THREE.Matrix4().fromArray(i.matrix).multiply(new THREE.Matrix4().fromArray(v.matrix));
    const add = (g, color, more) => { const m = new THREE.Mesh(g, modelMaterial({ color: lookOf({ color }), slope: false, free: true, ...more })); m.material.uniforms.emission.value = 0.1; m.matrixAutoUpdate = false; m.matrix.copy(matrix); m.frustumCulled = false; scene.add(m); made.push(m.material); return m; };
    const mesh = add(geometry, colors[(v.extruder || o.extruder || 1) - 1] ?? colors[0]);
    box.union(boxAround(mesh, { matrix: new THREE.Matrix4() }));
    for (const layer of paint) if (layer.kind === 'color') add(layer.geometry ??= toGeometry(layer.arrays), colors[layer.state - 1], { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  }
  if (box.isEmpty()) return null;
  const own = new Camera(), b = bed(), extent = box.getSize(new THREE.Vector3()).multiply(new THREE.Vector3(0.01, 0.01, 0.02));
  Object.assign(own, { width: size, height: size, perspective: false });
  if (top) { own.face(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)); own.show(new THREE.Box3(new THREE.Vector3(b.x, b.y, 0), new THREE.Vector3(b.x + b.w, b.y + b.d, 0)), 1); } else own.show(new THREE.Box3(box.min.clone().sub(extent), box.max.clone().add(extent)));
  const target = new THREE.WebGLRenderTarget(size, size, { samples: 4 }), clear = new THREE.Color(), alpha = renderer.getClearAlpha(), pixels = new Uint8Array(size * size * 4);
  renderer.getClearColor(clear);
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, own.apply(box));
  renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
  renderer.setRenderTarget(null);
  renderer.setClearColor(clear, alpha);
  target.dispose();
  for (const m of made) m.dispose();
  return { width: size, height: size, pixels };
}

// ---- start ----------------------------------------------------------------------------------------

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function background() { view.scene.background = new THREE.Color(css('--vs-canvas')); view.request(); }
export function mount(canvas) {
  attachScene(forCore); // also without WebGL: the weak spots need the geometry
  view.canvas = canvas;
  attachCamera(view);
  view.scene = new THREE.Scene();
  view.scene.add(models, marks, ...layers.values());
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: pref('opengl_antialiasing_samples') !== '0', alpha: false }); } catch (e) { console.warn(e); S.noWebgl = true; return; }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // as written
  const all = () => { drawModels(); background(); };
  for (const name of ['plate', 'job', 'selection', 'tool']) on(name, all);
  let size = '';
  on('printer', () => { all(); const now = JSON.stringify(S.es?.printer.area); if (now === size) return; size = now; if (cam.touched) fitBed(); else fitStart(); }); // Bed3D: only another plate is looked at anew
  on('theme', background);
  on('assembly', all);
  // A project shows all its plates from the front, a new one its plate.
  const project = () => { look('default'); fitPlates(); };
  on('opened', (e) => { if (e.project || /\.3mf$/i.test(e.name ?? '')) project(); });
  on('restored', project);
  on('goto', ({ tab }) => { if (tab === 'prepare' && !S.objects.length && !S.project.name) look('default'); });
  on('result', all);
  on('slicing', all);
  let wasError = false;
  on('state', () => { const now = S.phase === 'error'; if (now !== wasError) { wasError = now; all(); } });
  on('prefs', ({ key }) => { if (key === 'show_overhang') all(); });
  on('tab', () => { models.visible = S.tab !== 'preview'; all(); }); // there preview/scene.js draws
  watchFrames(view.request);
  canvas.addEventListener('webglcontextrestored', all);
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize(); all();
}
export { fitBox };
