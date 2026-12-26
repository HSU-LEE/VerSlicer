// The camera of the desktop (Camera.cpp; 04 §8.1): a point it looks at, a distance, a zoom in pixels per mm. The same numbers
// serve the perspective and the parallel view. canvas/viewport.js draws with it; the view.* actions are defined here.
import * as THREE from 'three';
import { S } from '../state.js';
import { define } from '../core/actions-registry.js';
import { on } from '../core/bus.js';
import { pref, setPref } from '../core/prefs.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 0, 1), rad = THREE.MathUtils.degToRad;
const BED = 2, PLATE = 1.25, BOX = 1.25, MAX_ZOOM = 250, H = Math.SQRT1_2;
/** What it looks from, and which way is up. */
export const VIEWS = {
  default: [V(0, -H, H), V(0, H, H)], top: [V(0, 0, 1), V(0, 1, 0)], bottom: [V(0, 0, -1), V(0, -1, 0)], front: [V(0, -1, 0), UP], rear: [V(0, 1, 0), UP],
  left: [V(-1, 0, 0), UP], right: [V(1, 0, 0), UP], iso: [V(-0.5, -0.5, H), UP],
};

export class Camera {
  target = V(); distance = 1000; zoom = 2; width = 1; height = 1;
  turn = new THREE.Quaternion(); // from the camera's axes to those of the scene
  persp = new THREE.PerspectiveCamera(45, 1, 1, 10000);
  ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 10000);
  perspective = true;
  touched = false; // the first view was changed
  constructor() { this.face(...VIEWS.iso); }
  get three() { return this.perspective ? this.persp : this.ortho; }
  get right() { return V(1, 0, 0).applyQuaternion(this.turn); }
  get up() { return V(0, 1, 0).applyQuaternion(this.turn); }
  get back() { return V(0, 0, 1).applyQuaternion(this.turn); }
  get position() { return this.back.multiplyScalar(this.distance).add(this.target); }
  /** Degrees above the plate, -90 to 90. */
  get zenith() { return 90 - THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(this.back.z, -1, 1))); }
  /** Looks from this side, the target stays. */
  face(from, up = UP) {
    const z = from.clone().normalize(), x = up.clone().cross(z).normalize(), y = z.clone().cross(x);
    this.turn.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }
  /** Drag: right and down in radians, around a point that stays where it is on the screen. */
  orbit(right, down, around = this.target, limit = true) {
    if (limit) down = THREE.MathUtils.clamp(this.zenith + THREE.MathUtils.radToDeg(down), -90, 90) - this.zenith, down = rad(down);
    const flat = new THREE.Quaternion().setFromAxisAngle(UP, -right);
    this.rotate(new THREE.Quaternion().setFromAxisAngle(this.right.applyQuaternion(flat), -down).multiply(flat), around);
  }
  /** Free camera: a ball under the pointer, no fixed up. */
  tumble(right, down) {
    const axis = this.right.multiplyScalar(-down).addScaledVector(this.up, -right), angle = axis.length();
    if (angle) this.rotate(new THREE.Quaternion().setFromAxisAngle(axis.normalize(), angle), this.target);
  }
  rotate(by, around) {
    const place = this.position.sub(around).applyQuaternion(by).add(around);
    this.turn.premultiply(by).normalize();
    this.target.copy(place).addScaledVector(this.back, -this.distance);
  }
  /** After the free camera the horizon can lie askew. */
  level() { if (Math.abs(this.right.z) > 1e-6 && Math.abs(this.back.z) < 0.9999) this.face(this.back); }
  /** Moves the picture by pixels. */
  pan(dx, dy) { this.target.addScaledVector(this.right, -dx / this.zoom).addScaledVector(this.up, dy / this.zoom); }
  /** The zoom that shows a box: { min: Vector3, max: Vector3 } */
  zoomFor(box, margin = 1.025) {
    const c = box.getCenter(V()), r = this.right, u = this.up;
    let x = 0, y = 0;
    for (let i = 0; i < 8; i++) { const p = V(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c); x = Math.max(x, Math.abs(p.dot(r))); y = Math.max(y, Math.abs(p.dot(u))); }
    return x > 0 && y > 0 ? Math.min(this.width / (2 * x * margin), this.height / (2 * y * margin)) : 0;
  }
  show(box, margin) { const zoom = this.zoomFor(box, margin); if (zoom > 0) { this.zoom = Math.min(zoom, MAX_ZOOM); box.getCenter(this.target); } }
  /** notches > 0: nearer. at: [x, y] of the canvas stays under the pointer. */
  step(notches, scene, at) {
    const old = this.zoom, least = scene ? 0.2 * this.zoomFor(scene) : 0;
    const dx = at ? at[0] - this.width / 2 : 0, dy = at ? at[1] - this.height / 2 : 0;
    this.zoom = Math.min(MAX_ZOOM, Math.max(old / (1 - THREE.MathUtils.clamp(notches, -4, 4) * 0.1), least));
    if (at) { const k = 1 / old - 1 / this.zoom; this.target.addScaledVector(this.right, dx * k).addScaledVector(this.up, -dy * k); }
  }
  /** Writes it into the camera of three.js; scene: the box that must not be clipped. */
  apply(scene) {
    const eye = scene.clone().applyMatrix4(new THREE.Matrix4().compose(this.position, this.turn, V(1, 1, 1)).invert());
    let near = -eye.max.z - 10, far = -eye.min.z + 10;
    if (far - near < 50) { const mid = (near + far) / 2; near = mid - 25; far = mid + 25; }
    if (near < 100) { const by = 100 - near; this.distance += by; near += by; far += by; }
    const c = this.three, w = this.width / this.zoom / 2, h = this.height / this.zoom / 2;
    c.position.copy(this.position); c.quaternion.copy(this.turn); c.up.copy(this.up);
    c.near = near; c.far = far;
    if (this.perspective) { c.fov = THREE.MathUtils.radToDeg(2 * Math.atan(h / this.distance)); c.aspect = this.width / this.height; } else Object.assign(c, { left: -w, right: w, top: h, bottom: -h });
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    return c;
  }
}

// ---- views ---------------------------------------------------------------------------------------

let view = null, running = 0;
/** canvas/viewport.js hands itself over: { cam, bedBox(), platesBox(), sceneBox(), selectionBox(), request() } */
export function attachCamera(v) {
  view = v;
  view.cam.perspective = pref('use_perspective_camera');
  on('prefs', ({ key, value }) => { if (key === 'use_perspective_camera') { view.cam.perspective = value; view.request(); } });
}
const own = (change) => { if (!view) return; cancelAnimationFrame(running); view.cam.touched = true; change(view.cam); view.request(); };
/** "Auto Perspective": the six flat views are parallel, every other one is not. */
const auto = (flat) => { if (pref('auto_perspective')) setPref('use_perspective_camera', !flat); };

/** name: 'default', 'top', 'bottom', 'front', 'rear', 'left', 'right', 'plate', 'iso'. default also shows the whole plate, as Ctrl+0 does. */
export function look(name) {
  own((cam) => {
    cam.distance = 1000;
    cam.face(...VIEWS[name === 'plate' ? 'default' : name]);
    if (name === 'default') cam.show(view.bedBox(), BED);
    if (name === 'plate') view.bedBox().getCenter(cam.target); // the zoom stays
  });
  auto(!['default', 'plate', 'iso'].includes(name));
}
/** The button: the default view on the selection, else on the plate. */
export const fit = () => own((cam) => { cam.face(...VIEWS.default); const box = view.selectionBox(); if (box) cam.show(box, BOX); else cam.show(view.bedBox(), BED); });
/** The view of a new project, which is also the one the program starts with. */
export function fitStart() { view.cam.distance = 1000; view.cam.face(...VIEWS.default); view.cam.show(view.bedBox(), BED); view.request(); }
export const fitBed = () => own((cam) => cam.show(view.bedBox(), BED));
export const fitPlates = () => own((cam) => cam.show(view.platesBox(), PLATE));
export const fitBox = (box, margin) => own((cam) => cam.show(box, margin));
/** > 0: nearer; at: [x, y] in the canvas that stays where it is. */
export const zoom = (notches, at) => own((cam) => cam.step(notches, view.sceneBox(), at));
export function orbit(right, down, around, limit = true) {
  own((cam) => { if (pref('use_free_camera') && limit) cam.tumble(right, down); else { if (limit) cam.level(); cam.orbit(right, down, around, limit); } });
  auto(false);
}
export const pan = (dx, dy) => own((cam) => { if (!pref('use_free_camera')) cam.level(); cam.pan(dx, dy); });
/** The navigation cube: turns there in 40 pictures. from, up: Vector3 */
export function turnTo(from, up, flat = false) {
  if (!view) return;
  cancelAnimationFrame(running);
  view.cam.touched = true;
  const to = new Camera(), quick = matchMedia('(prefers-reduced-motion: reduce)').matches;
  to.face(from, up);
  let left = quick ? 1 : 40;
  const next = () => { if (--left > 0) { view.cam.turn.slerp(to.turn, 0.2); running = requestAnimationFrame(next); } else view.cam.turn.copy(to.turn); view.request(); };
  running = requestAnimationFrame(next);
  auto(flat);
}
export const cameraNow = () => view?.cam ?? null;

const shown = () => S.tab === 'prepare' || S.tab === 'preview';
for (const name of ['default', 'top', 'bottom', 'front', 'rear', 'left', 'right', 'plate']) define({ id: `view.${name}`, enabled: shown, run: () => look(name) });
define({ id: 'view.zoom_in', enabled: shown, run: () => zoom(1) });
define({ id: 'view.zoom_out', enabled: shown, run: () => zoom(-1) });
define({ id: 'view.fit', enabled: shown, run: fit });
