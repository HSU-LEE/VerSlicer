// The shader and the colours of the desktop (resources/shaders/110/gouraud.*, 3DScene.cpp; 04 §2, §9.1).
// Numbers are the ones of the desktop's source: nothing here converts between colour spaces, a colour comes out as it is written.
import * as THREE from 'three';

THREE.ColorManagement.enabled = false; // before anybody makes a colour

const hue = (p, q, t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
/** A selected model: the same hue, lightness + 0.25 (GLVolume::brighten_color). [r, g, b] from 0 to 1 */
export function brighten([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  }
  const up = Math.min(l + 0.25, 1);
  if (!s) return [up, up, up];
  const q = up < 0.5 ? up * (1 + s) : up + s - up * s, p = 2 * up - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
}
/** '#RRGGBB' or '#RRGGBBAA' → [r, g, b, a] from 0 to 1 */
export function rgba(hex) {
  const n = (i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255;
  return /^#[\da-f]{6}([\da-f]{2})?$/i.test(hex ?? '') ? [n(1), n(3), n(5), hex.length > 7 ? n(7) : 1] : [0.95, 0.46, 0.31, 1];
}

const PARTS = { negative: [0.3, 0.3, 0.3, 0.4], modifier: [1, 1, 0, 0.6], support_blocker: [1, 0.3, 0.3, 0.4], support_enforcer: [0.3, 0.3, 1, 0.4] };
/** How a part is drawn: type of the volume, colour of its filament, state → [r, g, b, a] */
export function lookOf({ type = 'part', color = '#F2754E', selected = false, printable = true, error = false }) {
  if (error) return [1, 0, 0, 1];
  if (!printable) return selected ? [0.25, 0.25, 0.25, 0.5] : [0, 0, 0, 0.5];
  let [r, g, b, a] = PARTS[type] ?? rgba(color);
  if (a < 0.1) [r, g, b, a] = [1, 1, 1, 0.3];                    // clear filament: white glass
  else if (Math.max(r, g, b) < 0.2) [r, g, b] = [0.2, 0.2, 0.2]; // black, but the shape can be seen
  return [...(selected ? brighten([r, g, b]) : [r, g, b]), a];
}
export const PAINT = { support: { 1: '#80FF80', 2: '#FF8080' }, seam: { 1: '#80FF80', 2: '#FF8080' }, fuzzy: { 1: '#80FF80', 2: '#FF8080' } };

/** What all models share. clip: nothing is drawn where the plane is negative (section view). cut: two colours, one for each side of a plane. */
export const shared = { clip: { value: new THREE.Vector4(0, 0, 0, 1) }, cut: { value: new THREE.Vector4(0, 0, 0, 1) }, cutColors: { value: [new THREE.Vector3(0, 1, 1), new THREE.Vector3(1, 0, 1)] }, cutOn: { value: false }, slope: { value: -2 } };

const VERTEX = `
varying vec3 vLocal; varying vec3 vEye; varying vec3 vWorld;
void main() { vLocal = position; vec4 world = modelMatrix * vec4(position, 1.0); vWorld = world.xyz; vec4 eye = modelViewMatrix * vec4(position, 1.0); vEye = eye.xyz; gl_Position = projectionMatrix * eye; }`;
// The normal of the triangle comes from the derivatives, so that a mesh needs no normals of its own.
const FRAGMENT = `
uniform vec4 color; uniform vec4 clip; uniform vec4 cut; uniform vec3 cutColors[2]; uniform bool cutOn; uniform float slope; uniform int bed; uniform vec4 bedXY; uniform vec2 bedZ; uniform float emission;
uniform mat3 normalMatrix; uniform mat3 worldNormal;
varying vec3 vLocal; varying vec3 vEye; varying vec3 vWorld;
void main() {
  if (dot(vec4(vWorld, 1.0), clip) < 0.0) discard;
  if (!gl_FrontFacing) { gl_FragColor = vec4(0.25, 0.25, 0.25, color.a); return; } // the inside, seen where the section view cut: it looks like a filled cut
  vec3 n = normalize(cross(dFdx(vLocal), dFdy(vLocal)));
  vec3 normal = normalize(normalMatrix * n);
  vec3 to = isOrthographic ? vec3(0.0, 0.0, 1.0) : -normalize(vEye);
  float side = dot(normal, to) < 0.0 ? -1.0 : 1.0;
  normal *= side;
  vec4 c = color;
  if (cutOn) c.rgb = dot(vec4(vWorld, 1.0), cut) < 0.0 ? cutColors[0] : cutColors[1];
  if (slope > -2.0) {
    if (abs(vWorld.z) < 0.1) c = vec4(0.73, 1.0, 1.0, 0.8);
    else if (normalize(worldNormal * n).z * side < slope - 0.0001) c = vec4(c.rgb * 0.5 + vec3(0.39, 0.0, 0.0), 0.8);
  }
  if (bed == 1 && (any(lessThan(vWorld, vec3(bedXY.xy, bedZ.x))) || any(greaterThan(vWorld, vec3(bedXY.zw, bedZ.y)))) || bed == 2 && (distance(vWorld.xy, bedXY.xy) > bedXY.z || vWorld.z < bedZ.x || vWorld.z > bedZ.y)) c.rgb *= 0.6667;
  float light = 0.3 + emission + 0.48 * max(dot(normal, vec3(-0.4574957, 0.4574957, 0.7624929)), 0.0) + 0.18 * max(dot(normal, vec3(0.6985074, 0.1397015, 0.6985074)), 0.0);
  float shine = 0.075 * pow(max(dot(to, reflect(vec3(0.4574957, -0.4574957, -0.7624929), normal)), 0.0), 20.0);
  gl_FragColor = vec4(vec3(shine) + c.rgb * light, c.a);
}`;
/** The desktop's "gouraud" with flat faces. own: { color: [r, g, b, a], bed: { type: 1 | 2, xy, z }, slope: bool, free: bool }
 *  free: not cut by the section view and the like (thumbnails). Everything stays a uniform and can be changed later. */
export function modelMaterial({ color, slope = true, free = false, ...options }) {
  const transparent = color[3] < 1;
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent, depthWrite: !transparent, side: THREE.FrontSide,
    uniforms: {
      color: { value: new THREE.Vector4(...color) }, emission: { value: 0 }, bed: { value: 0 }, bedXY: { value: new THREE.Vector4() }, bedZ: { value: new THREE.Vector2() }, worldNormal: { value: new THREE.Matrix3() },
      ...(free ? { clip: { value: new THREE.Vector4(0, 0, 0, 1) }, cut: { value: new THREE.Vector4() }, cutColors: shared.cutColors, cutOn: { value: false }, slope: { value: -2 } } : { ...shared, ...(!slope && { slope: { value: -2 } }) }),
    },
    ...options,
  });
}
export const materials = { model: modelMaterial, shared, lookOf, brighten, PAINT };
