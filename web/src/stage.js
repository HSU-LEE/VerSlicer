// The build plate: models, selection, handles, weak-spot shading, layer preview, thumbnails.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { Toolpaths } from './toolpaths.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

const PART_COLORS = { negative: '#8a939a', modifier: '#7a6fd0', support_blocker: '#c8434f', support_enforcer: '#2f8f83' };
const PAINT_COLORS = { support: { 1: '#2f8f83', 2: '#c8434f' }, seam: { 1: '#2f8f83', 2: '#c8434f' }, fuzzy: { 1: '#7a6fd0', 2: '#c8434f' } };

// Standard lighting plus: red where a surface hangs over empty space, darker outside the plate.
function modelMaterial(color, options = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0, flatShading: true, ...options });
  m.userData.uniforms = { overhangCos: { value: 2 }, bedMin: { value: new THREE.Vector2(-1e6, -1e6) }, bedMax: { value: new THREE.Vector2(1e6, 1e6) }, riskColor: { value: new THREE.Color('#c62839') } };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, m.userData.uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorld; uniform float overhangCos; uniform vec2 bedMin; uniform vec2 bedMax; uniform vec3 riskColor;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 faceUp = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        if (vWorld.z > 0.3 && faceUp.z < -overhangCos) diffuseColor.rgb = mix(diffuseColor.rgb, riskColor, 0.82);
        if (any(lessThan(vWorld.xy, bedMin - 0.01)) || any(greaterThan(vWorld.xy, bedMax + 0.01))) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.35), 0.6);`);
  };
  return m;
}

export class Stage extends EventTarget {
  constructor(canvas) {
    super();
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 1, 6000);
    this.camera.position.set(-90, -420, 330);
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = false;
    this.orbit.maxPolarAngle = Math.PI * 0.93;
    this.orbit.addEventListener('change', () => this.draw());
    this.orbit.addEventListener('start', () => { this.moved = false; });
    this.orbit.addEventListener('change', () => { this.moved = true; });

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8c99a3, 1.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(260, -380, 620);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-400, 300, 150);
    this.scene.add(fill);

    this.plate = new THREE.Group();
    this.models = new THREE.Group();
    this.scene.add(this.plate, this.models);
    this.geometry = new Map();  // volume id -> BufferGeometry
    this.paints = new Map();    // volume id -> [{ geometry, color }]
    this.ray = new THREE.Raycaster();
    this.selection = new Set(); // "object:instance"
    this.tool = 'none';

    this.handle = new TransformControls(this.camera, canvas);
    this.handle.setSpace('world');
    this.pivot = new THREE.Object3D();
    this.scene.add(this.pivot, this.handle.getHelper());
    this.handle.addEventListener('dragging-changed', (e) => { this.orbit.enabled = !e.value; e.value ? this.#dragStart() : this.#dragEnd(); });
    this.handle.addEventListener('objectChange', () => this.#dragMove());
    this.handle.addEventListener('change', () => this.draw());

    this.cutPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x1259b0, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
    this.cutPlane.visible = false;
    this.scene.add(this.cutPlane);

    this.#pointer();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  // ---- drawing ----------------------------------------------------------------------------------

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  draw() {
    if (this.queued) return;
    this.queued = requestAnimationFrame(() => {
      this.queued = 0;
      this.renderer.render(this.scene, this.camera);
      this.dispatchEvent(new Event('drawn'));
    });
  }

  theme(colors) {
    this.colors = colors;
    this.scene.background = new THREE.Color(colors.stage);
    if (this.bed) this.setPlate(this.bed);
    this.draw();
  }

  setPlate(bed) {
    this.bed = bed;
    this.plate.traverse((o) => { o.geometry?.dispose(); for (const m of [].concat(o.material ?? [])) { m.map?.dispose(); m.dispose(); } });
    this.plate.clear();
    const c = this.colors, pts = bed.area.map(([x, y]) => new THREE.Vector2(x, y));
    const box = new THREE.Box2().setFromPoints(pts), size = box.getSize(new THREE.Vector2());
    this.box = box;
    const shape = new THREE.Shape(pts);
    const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false }), [new THREE.MeshBasicMaterial({ color: c.plate }), new THREE.MeshBasicMaterial({ color: c.plateSide })]);
    slab.position.z = -3.05;
    this.plate.add(slab);
    const inside = (x, y) => { let hit = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i].y > y) !== (pts[j].y > y) && x < (pts[j].x - pts[i].x) * (y - pts[i].y) / (pts[j].y - pts[i].y) + pts[i].x) hit = !hit; return hit; };
    const lines = (every, skip, color) => {
      const v = [];
      const run = (fixed, from, to, vertical) => { // clip to round or odd plates
        const steps = pts.length > 4 ? 48 : 1, d = (to - from) / steps;
        for (let s = 0; s < steps; s++) {
          const a = from + s * d, b = a + d, m = (a + b) / 2;
          if (pts.length > 4 && !inside(vertical ? fixed : m, vertical ? m : fixed)) continue;
          v.push(...(vertical ? [fixed, a, 0, fixed, b, 0] : [a, fixed, 0, b, fixed, 0]));
        }
      };
      for (let x = Math.ceil(box.min.x / every) * every; x <= box.max.x + 0.01; x += every) if (!skip || Math.round(x) % skip) run(x, box.min.y, box.max.y, true);
      for (let y = Math.ceil(box.min.y / every) * every; y <= box.max.y + 0.01; y += every) if (!skip || Math.round(y) % skip) run(y, box.min.x, box.max.x, false);
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      this.plate.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color })));
    };
    lines(10, 50, c.plateLine);
    lines(50, 0, c.plateLine2);
    if (bed.excluded?.length > 2) {
      const ex = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(bed.excluded.map(([x, y]) => new THREE.Vector2(x, y)))), new THREE.MeshBasicMaterial({ color: c.risk, transparent: true, opacity: 0.32, depthWrite: false }));
      ex.position.z = 0.02;
      this.plate.add(ex);
    }
    this.#plateName(bed.name, box, size, c);
    for (const m of this.#materials()) this.#uniforms(m);
    this.handle.size = 0.85;
    if (!this.framed) { this.framed = true; this.fit(); }
    this.draw();
  }

  #plateName(name, box, size, c) {
    const cv = document.createElement('canvas');
    cv.width = 1024; cv.height = 96;
    const x = cv.getContext('2d');
    x.font = '700 64px "Apple SD Gothic Neo", "Noto Sans KR", system-ui, sans-serif';
    x.fillStyle = c.onPlate;
    x.fillText(name, 4, 68, 1016);
    const map = new THREE.CanvasTexture(cv);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const w = Math.min(size.x * 0.62, 170), label = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 96 / 1024), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
    label.position.set(box.min.x + size.x * 0.03 + w / 2, box.min.y + size.y * 0.02 + w * 48 / 1024, 0.03);
    this.plate.add(label);
  }

  // ---- models -----------------------------------------------------------------------------------

  /** objects: the engine's list; meshes and paint must be registered first with setMesh/setPaint. */
  setObjects(objects, plate, colors) {
    this.objects = objects;
    this.models.traverse((o) => { if (o.isMesh) o.material.dispose(); });
    this.models.clear();
    for (const o of objects) for (const i of o.instances) {
      if (i.plate !== plate) continue;
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.matrix.fromArray(i.matrix);
      g.userData = { object: o.id, instance: i.id };
      for (const v of o.volumes) {
        const geometry = this.geometry.get(v.id);
        if (!geometry) continue;
        const solid = v.type === 'part', slot = (v.extruder || o.extruder || 1) - 1;
        const color = solid ? (colors[slot] ?? colors[0] ?? '#e6b33d').slice(0, 7) : PART_COLORS[v.type];
        const mesh = new THREE.Mesh(geometry, modelMaterial(color, solid && i.printable ? {} : { transparent: true, opacity: solid ? 0.35 : 0.42, depthWrite: false }));
        if (!solid) mesh.renderOrder = 2;
        mesh.matrixAutoUpdate = false;
        mesh.matrix.fromArray(v.matrix);
        mesh.userData = { volume: v.id, type: v.type, base: color };
        g.add(mesh);
        for (const p of this.paints.get(v.id) ?? []) {
          const skin = new THREE.Mesh(p.geometry, modelMaterial(p.kind === 'color' ? (colors[p.state - 1] ?? '#ffffff').slice(0, 7) : PAINT_COLORS[p.kind]?.[p.state] ?? '#7a6fd0', { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
          skin.matrixAutoUpdate = false;
          skin.matrix.fromArray(v.matrix);
          skin.userData = { paint: true };
          skin.raycast = () => {};
          g.add(skin);
        }
      }
      this.models.add(g);
    }
    for (const m of this.#materials()) this.#uniforms(m);
    this.models.updateMatrixWorld(true);
    for (const key of [...this.selection]) if (!this.#group(key)) this.selection.delete(key);
    this.#highlight();
    this.#attach();
    this.draw();
  }

  #toGeometry({ positions, indices }) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setIndex(new THREE.BufferAttribute(indices, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
  hasMesh(id) { return this.geometry.has(id); }
  setMesh(id, arrays) { this.geometry.get(id)?.dispose(); this.geometry.set(id, this.#toGeometry(arrays)); }
  dropMeshes(keep) { for (const [id, g] of this.geometry) if (!keep.has(id)) { g.dispose(); this.geometry.delete(id); this.paints.delete(id); } }
  forgetMeshes() { this.dropMeshes(new Set()); }
  setPaint(id, layers) {
    for (const p of this.paints.get(id) ?? []) p.geometry.dispose();
    this.paints.set(id, layers.filter((l) => l.arrays.indices.length).map((l) => ({ kind: l.kind, state: l.state, geometry: this.#toGeometry(l.arrays) })));
  }

  *#materials() { for (const g of this.models.children) for (const m of g.children) yield m.material; }
  #uniforms(m) {
    const u = m.userData.uniforms;
    if (!u) return;
    if (this.box) { u.bedMin.value.copy(this.box.min); u.bedMax.value.copy(this.box.max); }
    u.overhangCos.value = this.overhang ? Math.cos(THREE.MathUtils.degToRad(this.overhang)) : 2;
  }
  /** angle in degrees from vertical-down that counts as hanging, or 0 for off */
  showOverhang(angle) { this.overhang = angle; for (const m of this.#materials()) this.#uniforms(m); this.draw(); }

  // ---- selection and handles ----------------------------------------------------------------------

  #group(key) { return this.models.children.find((g) => `${g.userData.object}:${g.userData.instance}` === key); }
  selected() { return [...this.selection].map((k) => { const [object, instance] = k.split(':').map(Number); return { object, instance }; }); }
  select(items, quiet) {
    this.selection = new Set(items.map((i) => `${i.object}:${i.instance}`));
    this.#highlight();
    this.#attach();
    if (!quiet) this.dispatchEvent(new Event('select'));
    this.draw();
  }
  #highlight() {
    for (const g of this.models.children) {
      const on = this.selection.has(`${g.userData.object}:${g.userData.instance}`);
      for (const m of g.children) if (!m.userData.paint) { m.material.emissive.set(on ? '#1259b0' : '#000000'); m.material.emissiveIntensity = on ? 0.32 : 0; }
    }
  }
  setTool(tool) { this.tool = tool; this.#attach(); this.draw(); }
  /** The models cannot be touched while the layers are shown or the engine is slicing. */
  #busy() { return Boolean(this.paths?.visible || this.locked); }
  #attach() {
    const groups = [...this.selection].map((k) => this.#group(k)).filter(Boolean);
    const mode = { move: 'translate', rotate: 'rotate', scale: 'scale' }[this.tool];
    this.cutPlane.visible = this.tool === 'cut' && groups.length > 0;
    if (this.cutPlane.visible) this.setCut(this.cut ?? 0.5);
    if (!mode || !groups.length || this.#busy()) { this.handle.detach(); return; }
    const box = new THREE.Box3();
    for (const g of groups) box.expandByObject(g);
    box.getCenter(this.pivot.position);
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.scale.set(1, 1, 1);
    this.pivot.updateMatrixWorld(true);
    this.handle.setMode(mode);
    this.handle.showZ = mode !== 'translate';
    this.handle.attach(this.pivot);
    this.dragged = groups;
  }
  #dragStart() {
    this.pivot.updateMatrixWorld(true);
    this.startInverse = this.pivot.matrixWorld.clone().invert();
    this.startMatrices = this.dragged.map((g) => g.matrix.clone());
  }
  #dragMove() {
    if (!this.startInverse) return;
    if (this.tool === 'scale') { // whole-model scaling from any handle: stretching one axis is done by numbers
      const s = this.pivot.scale, by = [s.x, s.y, s.z].reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a), 1);
      this.pivot.scale.setScalar(Math.max(0.01, by));
    }
    this.pivot.updateMatrixWorld(true);
    const delta = this.pivot.matrixWorld.clone().multiply(this.startInverse);
    this.dragged.forEach((g, i) => { g.matrix.multiplyMatrices(delta, this.startMatrices[i]); g.updateMatrixWorld(true); });
    this.dispatchEvent(new Event('dragging'));
  }
  #dragEnd() {
    if (!this.startInverse) return;
    this.startInverse = null;
    this.dispatchEvent(new CustomEvent('transformed', { detail: this.dragged.map((g) => ({ ...g.userData, matrix: [...g.matrix.elements] })) }));
  }
  bounds(items = this.selected()) {
    const box = new THREE.Box3();
    for (const { object, instance } of items) { const g = this.#group(`${object}:${instance}`); if (g) box.expandByObject(g); }
    return box;
  }

  setCut(part) {
    this.cut = part;
    const box = this.bounds();
    if (box.isEmpty()) return 0;
    const z = THREE.MathUtils.lerp(box.min.z, box.max.z, part), size = box.getSize(new THREE.Vector3());
    this.cutPlane.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, z);
    this.cutPlane.scale.set(size.x + 20, size.y + 20, 1);
    this.draw();
    return z;
  }

  // ---- pointer ----------------------------------------------------------------------------------

  #pick(e, volumesOnly) {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hits = this.ray.intersectObjects(this.models.children, true);
    return hits.find((h) => !volumesOnly || h.object.userData.type === 'part');
  }
  #pointer() {
    let down = null, painting = false;
    const fingers = new Set();
    const lift = (e) => fingers.delete(e.pointerId);
    for (const type of ['pointerup', 'pointercancel']) this.canvas.addEventListener(type, lift, { capture: true });
    // A second finger means zoom, not paint. The orbit control missed the first one: tell it again.
    const pinch = (e, first) => { painting = false; this.orbit.enabled = true; this.dispatchEvent(new Event('paintcancel')); this.canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: first.pointerId, pointerType: 'touch', clientX: first.clientX, clientY: first.clientY, button: 0, buttons: 1, isPrimary: true })); };
    let first = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted) return; // our own, for the orbit control
      if (e.pointerType === 'touch') fingers.add(e.pointerId);
      if (painting && fingers.size > 1) { pinch(e, first); return; }
      down = fingers.size > 1 ? null : [e.clientX, e.clientY];
      first = e;
      if (this.tool === 'paint' && e.button === 0 && fingers.size < 2 && !this.#busy()) {
        const hit = this.#pick(e, true);
        if (hit) { painting = true; this.orbit.enabled = false; this.canvas.setPointerCapture(e.pointerId); this.dispatchEvent(new Event('paintstart')); this.#stroke(hit); }
      }
    }, { capture: true });
    this.canvas.addEventListener('pointermove', (e) => { if (painting) { first = e; const hit = this.#pick(e, true); if (hit) this.#stroke(hit); } });
    const finish = () => { if (painting) { painting = false; this.orbit.enabled = true; this.dispatchEvent(new Event('paintend')); } };
    this.canvas.addEventListener('pointercancel', finish);
    this.canvas.addEventListener('pointerup', (e) => {
      if (painting) return finish();
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || this.handle.dragging || this.#busy()) return;
      if (this.tool === 'paint') return;
      const hit = this.#pick(e);
      if (this.tool === 'flat' && hit) {
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        this.dispatchEvent(new CustomEvent('face', { detail: { ...hit.object.parent.userData, normal: n.toArray() } }));
        return;
      }
      if (this.handle.axis) return;
      const item = hit && hit.object.parent.userData, key = item && `${item.object}:${item.instance}`;
      const items = this.selected();
      if (e.shiftKey || e.metaKey || e.ctrlKey) { if (item) this.select(this.selection.has(key) ? items.filter((i) => `${i.object}:${i.instance}` !== key) : [...items, item]); }
      else this.select(item ? [item] : []);
    });
  }
  #stroke(hit) {
    const toLocal = hit.object.matrixWorld.clone().invert();
    this.dispatchEvent(new CustomEvent('paint', { detail: {
      ...hit.object.parent.userData, volume: hit.object.userData.volume, face: hit.faceIndex,
      point: hit.point.clone().applyMatrix4(toLocal).toArray(), eye: this.camera.position.clone().applyMatrix4(toLocal).toArray(),
    } }));
  }

  // ---- view -------------------------------------------------------------------------------------

  project(p) {
    const v = new THREE.Vector3(...p).project(this.camera), { clientWidth: w, clientHeight: h } = this.canvas;
    return [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h, v.z < 1];
  }
  zoomBy(f) {
    if (!f) return this.fit();
    const d = this.camera.position.clone().sub(this.orbit.target).multiplyScalar(1 / f);
    this.camera.position.copy(this.orbit.target).add(d);
    this.orbit.update();
    this.draw();
  }
  fit() {
    const box = new THREE.Box3().expandByObject(this.models);
    const sphere = new THREE.Sphere();
    if (!box.isEmpty()) { // the models, with enough plate around them to see where they stand
      box.getBoundingSphere(sphere);
      const plate = this.box ? this.box.getSize(new THREE.Vector2()).length() / 2 : 180;
      sphere.radius = Math.max(sphere.radius, Math.min(plate, Math.max(sphere.radius * 1.75, 55)));
    } else if (this.box) box.set(new THREE.Vector3(this.box.min.x, this.box.min.y, 0), new THREE.Vector3(this.box.max.x, this.box.max.y, 1)).getBoundingSphere(sphere);
    else return;
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2), wide = Math.atan(Math.tan(half) * this.camera.aspect);
    const dist = (sphere.radius * 0.82) / Math.sin(Math.min(half, wide));
    const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    this.orbit.target.copy(sphere.center);
    this.orbit.target.z = Math.min(sphere.center.z, box.max.z * 0.5);
    this.camera.position.copy(this.orbit.target).addScaledVector(dir, dist);
    this.orbit.update();
    this.draw();
  }
  look(from) {
    const dir = { iso: [-0.22, -0.8, 0.56], top: [0, -0.001, 1], front: [0, -1, 0.02], right: [1, 0, 0.02] }[from];
    const dist = this.camera.position.distanceTo(this.orbit.target);
    this.camera.position.copy(this.orbit.target).addScaledVector(new THREE.Vector3(...dir).normalize(), dist);
    this.orbit.update();
    this.fit();
  }

  // ---- layer preview ----------------------------------------------------------------------------

  setPaths(moves, colors) {
    this.clearPaths();
    this.paths = new Toolpaths(moves, colors);
    this.scene.add(this.paths);
    return this.paths;
  }
  clearPaths() {
    if (!this.paths) return;
    this.scene.remove(this.paths);
    this.paths.dispose();
    this.paths = null;
  }
  showPaths(on) {
    if (this.paths) this.paths.visible = on;
    this.models.visible = !on;
    if (on) { this.handle.detach(); this.cutPlane.visible = false; } else this.#attach();
    this.draw();
  }

  // ---- thumbnail --------------------------------------------------------------------------------

  /** Picture of the plate for the printer's screen: RGBA rows from the bottom up. */
  thumbnail(size = 512) {
    const target = new THREE.WebGLRenderTarget(size, size, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    const cam = new THREE.PerspectiveCamera(30, 1, 1, 6000);
    const box = new THREE.Box3().expandByObject(this.models);
    if (box.isEmpty()) return null;
    const s = box.getBoundingSphere(new THREE.Sphere());
    cam.position.copy(s.center).addScaledVector(new THREE.Vector3(-0.5, -0.9, 0.62).normalize(), (s.radius * 1.04) / Math.sin(THREE.MathUtils.degToRad(15)));
    cam.lookAt(s.center);
    const keep = { bg: this.scene.background, plate: this.plate.visible, models: this.models.visible, paths: this.paths?.visible, over: this.overhang, helper: this.handle.getHelper().visible, cut: this.cutPlane.visible };
    this.scene.background = null; this.plate.visible = false; this.models.visible = true; this.handle.getHelper().visible = false; this.cutPlane.visible = false;
    if (this.paths) this.paths.visible = false;
    this.overhang = 0;
    for (const m of this.#materials()) { this.#uniforms(m); if (m.emissive) m.emissiveIntensity = 0; }
    const alpha = this.renderer.getClearAlpha();
    this.renderer.setClearAlpha(0);
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(this.scene, cam);
    const pixels = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearAlpha(alpha);
    target.dispose();
    this.scene.background = keep.bg; this.plate.visible = keep.plate; this.models.visible = keep.models; this.overhang = keep.over; this.handle.getHelper().visible = keep.helper; this.cutPlane.visible = keep.cut;
    if (this.paths) this.paths.visible = keep.paths;
    for (const m of this.#materials()) this.#uniforms(m);
    this.#highlight();
    this.draw();
    return { width: size, height: size, pixels };
  }
}

/** Where a weak spot should be marked: the widest group of faces hanging over nothing. */
export function overhangAnchor(positions, indices, matrix, cos) {
  const m = new THREE.Matrix4().fromArray(matrix), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
  const cells = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    a.fromArray(positions, 3 * indices[i]).applyMatrix4(m); b.fromArray(positions, 3 * indices[i + 1]).applyMatrix4(m); c.fromArray(positions, 3 * indices[i + 2]).applyMatrix4(m);
    n.subVectors(b, a).cross(e.subVectors(c, a));
    const area = n.length() / 2;
    if (area < 1e-6 || n.z / (2 * area) > -cos || Math.max(a.z, b.z, c.z) < 0.4) continue;
    const x = (a.x + b.x + c.x) / 3, y = (a.y + b.y + c.y) / 3, z = (a.z + b.z + c.z) / 3;
    const key = `${Math.round(x / 12)},${Math.round(y / 12)},${Math.round(z / 12)}`, cell = cells.get(key) ?? [0, 0, 0, 0];
    cell[0] += area; cell[1] += x * area; cell[2] += y * area; cell[3] += z * area;
    cells.set(key, cell);
  }
  const best = [...cells.values()].sort((p, q) => q[0] - p[0])[0];
  return best ? [best[1] / best[0], best[2] / best[0], best[3] / best[0]] : null;
}
