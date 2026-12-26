// Preferences ▸ Graphics for the 3D view: FPS cap, FPS overlay and FXAA (GLCanvas3D.cpp _get_effective_fps_cap, _render_fps_overlay, _render_fxaa_pass).
import * as THREE from 'three';
import { on } from '../core/bus.js';
import { pref } from '../core/prefs.js';
import { el } from '../ui/el.js';

let last = 0;
/** Calls draw() in the next frame that the FPS cap allows; started(number) gets the request, as from requestAnimationFrame. */
export function nextFrame(draw, started) {
  const step = (now) => {
    const cap = Number(pref('opengl_fps_cap')) || 0;
    if (cap && now - last < 1000 / cap - 2) { started(requestAnimationFrame(step)); return; } // 2: the screen's frames do not come to the millisecond
    last = now;
    draw();
  };
  return requestAnimationFrame(step);
}

let box = null, count = 0, since = 0;
/** After each picture. The number is that of the last second, and stays while nothing is drawn. */
function tell() {
  if (!pref('opengl_show_fps_overlay')) { box?.remove(); box = null; count = 0; return; }
  if (!box) { box = el('div', { class: 'vs-cv-fps', 'aria-hidden': 'true' }, 'FPS: 0'); document.getElementById('overlay').append(box); since = performance.now(); count = 0; }
  count++;
  const now = performance.now();
  if (now - since < 1000) return;
  box.textContent = `FPS: ${Math.round((count * 1000) / (now - since))}`;
  since = now; count = 0;
}

// resources/shaders/140/fxaa.fs
const SMOOTH = `uniform sampler2D picture; uniform vec2 dot1; varying vec2 at;
vec3 pick(vec2 by) { return texture2D(picture, at + by).rgb; }
float light(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  float nw = light(pick(vec2(-1.0, -1.0) * dot1)), ne = light(pick(vec2(1.0, -1.0) * dot1)), sw = light(pick(vec2(-1.0, 1.0) * dot1)), se = light(pick(dot1)), m = light(pick(vec2(0.0)));
  float low = min(m, min(min(nw, ne), min(sw, se))), high = max(m, max(max(nw, ne), max(sw, se)));
  vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  float reduce = max((nw + ne + sw + se) * 0.03125, 0.0078125);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * dot1;
  vec3 a = 0.5 * (pick(dir * (1.0 / 3.0 - 0.5)) + pick(dir * (2.0 / 3.0 - 0.5))), b = a * 0.5 + 0.25 * (pick(dir * -0.5) + pick(dir * 0.5));
  float l = light(b);
  gl_FragColor = vec4(l < low || l > high ? a : b, 1.0);
}`;
let pass = null;
function smooth(renderer) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (!pass) {
    const material = new THREE.ShaderMaterial({ uniforms: { picture: { value: null }, dot1: { value: new THREE.Vector2() } }, vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: SMOOTH, depthTest: false, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    mesh.frustumCulled = false;
    pass = { material, scene: new THREE.Scene().add(mesh), camera: new THREE.Camera(), texture: null };
  }
  if (pass.texture?.image.width !== size.x || pass.texture.image.height !== size.y) { pass.texture?.dispose(); pass.texture = new THREE.FramebufferTexture(size.x, size.y); pass.texture.minFilter = pass.texture.magFilter = THREE.LinearFilter; }
  renderer.copyFramebufferToTexture(pass.texture);
  pass.material.uniforms.picture.value = pass.texture;
  pass.material.uniforms.dot1.value.set(1 / size.x, 1 / size.y);
  const clear = renderer.autoClear;
  renderer.autoClear = false;
  renderer.render(pass.scene, pass.camera);
  renderer.autoClear = clear;
}

/** Draws the scene and what the preferences add to it. */
export function drawFrame(renderer, scene, camera) {
  renderer.render(scene, camera);
  if (pref('opengl_fxaa_enabled')) smooth(renderer);
  tell();
}
/** request: draws again when one of them changes. */
export const watchFrames = (request) => on('prefs', ({ key }) => { if (key.startsWith('opengl_')) request(); });
