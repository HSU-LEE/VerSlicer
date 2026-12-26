// What the tools draw on top of the model and how the pointer finds it: arrows, cubes, rings, lines and the dark box with
// the value (04 §5.3-5.7; GLGizmoBase.cpp). All of it lies over the scene, as in the program, but hides itself where it is behind itself.
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { view } from '../canvas/viewport.js';
import { el } from '../ui/index.js';
import { V } from './math.js';

/** X, Y, Z as the program has them, and with the pointer on them; [r, g, b] from 0 to 1. */
export const AXIS = [[1, 60 / 255, 91 / 255], [100 / 255, 200 / 255, 24 / 255], [47 / 255, 136 / 255, 233 / 255]];
export const AXIS_HOVER = AXIS.map((c, k) => c.map((v, i) => Math.min(1, v * (k === 0 && i ? 1.4 : 1.2))));
export const WHITE = [1, 1, 1], GREY = [0.5, 0.5, 0.5], YELLOW = [1, 1, 0], CYAN = [0, 1, 1], CYAN_HOVER = [0, 0.7, 0.7];
export const GRABBER = 16;              // px, the cubes; cones are measured from it

/** mm that one pixel of the canvas covers, at the point the camera looks at. */
export function pixel() {
  if (view.cam?.zoom) return 1 / view.cam.zoom;
  const { camera: c, controls, canvas } = view;
  if (!c || !canvas.clientHeight) return 1;
  return c.isPerspectiveCamera ? 2 * c.position.distanceTo(controls?.target ?? V()) * Math.tan(THREE.MathUtils.degToRad(c.fov / 2)) / canvas.clientHeight : (c.top - c.bottom) / c.zoom / canvas.clientHeight;
}

// ---- shapes ----------------------------------------------------------------------------------------

const shape = (g) => { g.userData.shared = true; return g; };
const CUBE = shape(new THREE.BoxGeometry(1, 1, 1)), CONE = shape(new THREE.ConeGeometry(1, 1, 36).rotateX(Math.PI / 2).translate(0, 0, 0.5)), BALL = shape(new THREE.SphereGeometry(1, 24, 12));
// The program's gouraud_light: the light hangs on the camera.
const LIT = { vertexShader: `varying vec2 light; void main() {
  vec3 n = normalize(normalMatrix * normal); vec4 eye = modelViewMatrix * vec4(position, 1.0); const vec3 top = vec3(-0.4574957, 0.4574957, 0.7624929);
  light.x = 0.3 + 0.48 * max(dot(n, top), 0.0) + 0.18 * max(dot(n, vec3(0.6985074, 0.1397015, 0.6985074)), 0.0);
  light.y = 0.075 * pow(max(dot(-normalize(eye.xyz), reflect(-top, n)), 0.0), 20.0); gl_Position = projectionMatrix * eye; }`,
fragmentShader: 'uniform vec3 color; uniform float glow; varying vec2 light; void main() { gl_FragColor = vec4(vec3(light.y) + color * (light.x + glow), 1.0); }' };
/** A shaded body. transparent only puts it behind everything else in the order of drawing. */
export function solid(geometry, color, glow = 0.1) {
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ ...LIT, transparent: true, uniforms: { color: { value: V(...color) }, glow: { value: glow } } }));
  mesh.paint = (c) => mesh.material.uniforms.color.value.set(...c);
  return mesh;
}
export const cube = (color, glow) => solid(CUBE, color, glow);
/** Its foot in the origin, one high, pointing along z. */
export const cone = (color, glow) => solid(CONE, color, glow);
export const sphere = (color, glow) => solid(BALL, color, glow);
/** One flat colour, see-through. */
export function flat(geometry, color, alpha) {
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, uniforms: { color: { value: new THREE.Vector4(...color, alpha) } }, vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'uniform vec4 color; void main() { gl_FragColor = color; }' }));
  mesh.paint = (c, a = mesh.material.uniforms.color.value.w) => mesh.material.uniforms.color.value.set(...c, a);
  return mesh;
}

/** Lines of a width in pixels. pairs: [x, y, z, x, y, z, …], two points each. lines.pairs(…) replaces them. */
export function lines(pairs, color, width = 1.5) {
  const material = new LineMaterial({ linewidth: width, transparent: true });
  material.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <colorspace_fragment>', ''); }; // colours are meant as written
  const mesh = new LineSegments2(new LineSegmentsGeometry(), material);
  mesh.frustumCulled = false;
  mesh.pairs = (p) => { mesh.visible = p.length > 0; if (p.length) { mesh.geometry.dispose(); mesh.geometry = new LineSegmentsGeometry().setPositions(p); } };
  mesh.paint = (c) => material.color.setRGB(...c, THREE.ColorManagement.workingColorSpace);
  mesh.pairs(pairs); mesh.paint(color);
  return mesh;
}
/** A closed or open line through points, as pairs. */
export const chain = (points, closed) => points.flatMap((p, i) => (i || closed ? [...points.at(i - 1).toArray(), ...p.toArray()] : []));

/** A group over the whole scene. layout(px) runs before each picture: sizes that stay the same on the screen need mm per pixel. */
export class Overlay extends THREE.Group {
  constructor(layout, order = 1000) {
    super();
    this.layout = layout;
    this.renderOrder = order;
    const wipe = new THREE.Mesh(CUBE, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, colorWrite: false, vertexShader: 'void main() { gl_Position = vec4(2.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }' }));
    wipe.renderOrder = -1000; wipe.frustumCulled = false; wipe.raycast = () => {};
    wipe.onBeforeRender = (renderer) => renderer.clearDepth(); // over the scene, yet with depth among themselves
    this.add(wipe);
  }
  updateMatrixWorld(force) { this.layout?.(pixel()); super.updateMatrixWorld(force); }
}
/** Frees what a tool made; the shapes above are kept. */
export function dispose(root) { root?.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); o.material?.dispose?.(); }); root?.removeFromParent(); }

// ---- pointer ---------------------------------------------------------------------------------------

const caster = new THREE.Raycaster();
/** [x, y] of an event in the canvas. */
export const spot = (event) => { const r = view.canvas.getBoundingClientRect(); return [event.clientX - r.left, event.clientY - r.top]; };
/** The line of sight through a place of the canvas: { origin, direction } */
export function ray([x, y]) {
  view.camera.updateMatrixWorld();
  caster.setFromCamera(new THREE.Vector2((x / view.canvas.clientWidth) * 2 - 1, 1 - (y / view.canvas.clientHeight) * 2), view.camera);
  return caster.ray.clone();
}
/** Which handle is under the pointer, or null. handles: [{ id, node, off }]; fingers also get the nearest one. */
export function grab(event, handles) {
  const at = spot(event), sight = ray(at), ready = handles.filter((h) => !h.off && h.node.visible);
  caster.ray.copy(sight);
  for (const h of ready) h.node.updateWorldMatrix(true, true);
  let best = null;
  for (const h of ready) for (const hit of caster.intersectObject(h.node, true)) if (!best || hit.distance < best.far) best = { id: h.id, far: hit.distance };
  if (!best && event.pointerType === 'touch') for (const h of ready) {
    const [x, y, front] = view.project(V().setFromMatrixPosition(h.node.matrixWorld).toArray()), far = Math.hypot(x - at[0], y - at[1]);
    if (front && far < 26 && (!best || far < best.far)) best = { id: h.id, far };
  }
  return best?.id ?? null;
}

let tip = null;
/** The dark box beside the pointer that tells the value; an empty text takes it away. */
export function tell(text, event) {
  if (!text || !event) { tip?.remove(); tip = null; return; }
  tip ??= el('div', { class: 'vs-giz-tip', 'aria-hidden': 'true' });
  if (!tip.isConnected) (view.canvas.parentElement ?? document.body).append(tip);
  if (tip.textContent !== text) tip.textContent = text;
  const [x, y] = spot(event), { clientWidth: w, clientHeight: h } = view.canvas;
  tip.style.left = `${Math.max(0, Math.min(x + 1, w - tip.offsetWidth))}px`;
  tip.style.top = `${y + 16 + tip.offsetHeight > h ? y - tip.offsetHeight - 4 : y + 16}px`;
}
