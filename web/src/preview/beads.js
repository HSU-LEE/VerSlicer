// The toolpaths as the program draws them: every line a bead with mitred ends, every option a diamond (libvgcode/src/Shaders.hpp,
// SegmentTemplate.cpp, OptionTemplate.cpp). One instance per move, in print order; ranges, roles and the grey of the layers below
// are uniforms, so that sliders and eyes cost nothing. Colours are not converted.
import * as THREE from 'three';
import { isMac } from '../state.js';
import { MOVE } from '../toolpaths.js';
import { GREY, OPTIONS, optionOf, rgb, typeOf } from './data.js';

const TRAVEL = 20, WIPE = 21; // kinds of a line beside the roles 0-19
const LIGHT = /* glsl */`
  uniform vec3 grey;
  float light(vec3 at, vec3 n, float ambient, float front) {
    vec3 to = isOrthographic ? vec3(0.0, 0.0, 1.0) : -normalize(at);
    return ambient + 0.48 * max(dot(n, vec3(-0.4574957, 0.4574957, 0.7624929)), 0.0) + front * max(dot(n, vec3(0.6985074, 0.1397015, 0.6985074)), 0.0)
      + 0.075 * pow(max(dot(to, reflect(vec3(0.4574957, -0.4574957, -0.7624929), n)), 0.0), 20.0);
  }`;
const LINE = /* glsl */`${LIGHT}
  attribute vec3 a; attribute vec3 b; attribute vec2 size; attribute vec2 angle; attribute vec4 colorA; attribute vec4 colorB;
  uniform float on[22]; uniform int first; uniform int top; uniform float lift;
  centroid varying vec3 vColor;
  const vec2 SIGNS[16] = vec2[](vec2(1., 0.), vec2(0., 1.), vec2(0.), vec2(0., -1.), vec2(0., -1.), vec2(1., 0.), vec2(0., 1.), vec2(0.), vec2(0., 1.), vec2(-1., 0.), vec2(0.), vec2(1., 0.), vec2(1., 0.), vec2(0., 1.), vec2(-1., 0.), vec2(0.));
  void main() {
    int id = int(position.x + 0.5);
    if (gl_InstanceID < first || on[int(colorB.w * 255.0 + 0.5)] < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec3 dir = b - a;
    float len = length(dir);
    dir = len < 1e-4 ? vec3(1.0, 0.0, 0.0) : dir / len;
    vec3 right = normalize(cross(abs(dir.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : dir, abs(dir.z) > 0.9 ? dir : vec3(0.0, 0.0, 1.0)));
    vec3 up = normalize(cross(right, dir));
    vec3 end = id < 4 ? a : b;
    vec3 eye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    vec3 look = isOrthographic ? -normalize(transpose(mat3(modelViewMatrix)) * vec3(0.0, 0.0, 1.0)) : normalize((distance(eye, a) < distance(eye, b) ? a : b) - eye);
    vec3 diagonal = normalize(size.y * up + size.x * right);
    bool fromAbove = abs(dot(look, up)) / abs(dot(diagonal, up)) > abs(dot(look, right)) / abs(dot(diagonal, right));
    vec2 s = SIGNS[id + (fromAbove ? 8 : 0)];
    vec3 across = 0.5 * size.x * right;
    vec3 p = end + s.x * sign(dot(-look, right)) * across + s.y * sign(dot(-look, up)) * 0.5 * size.y * up;
    if (id == 2 || id == 7) {
      float turn = (id == 2 ? angle.x : angle.y) * 3.14159265, way = id == 2 ? -1.0 : 1.0;
      if (abs(turn) < 1e-4) p += way * dir * 0.5 * size.x;
      else p += way * dir * 0.5 * size.x * sin(abs(turn) * 0.5) + sign(turn) * across * cos(abs(turn) * 0.5);
    }
    vec4 at = modelViewMatrix * vec4(p, 1.0);
    if (colorB.w * 255.0 > 20.5) at.z += lift; // wipes lie in the lines they wipe over
    vec3 n = normalize(mat3(modelViewMatrix) * (p - end));
    vColor = (gl_InstanceID < top ? grey : id < 4 ? colorA.rgb : colorB.rgb) * light(at.xyz, n, 0.35, 0.12);
    gl_Position = projectionMatrix * at;
  }`;
const POINT = /* glsl */`${LIGHT}
  attribute vec3 a; attribute vec2 size; attribute float kind;
  uniform float on[6]; uniform vec3 colors[6]; uniform int first; uniform int top; uniform float scale;
  centroid varying vec3 vColor;
  void main() {
    int k = int(kind + 0.5);
    if (gl_InstanceID < first || on[k] < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec4 at = modelViewMatrix * vec4(position * scale * size.xxy + a - vec3(0.0, 0.0, 0.5 * size.y), 1.0);
    at.z += 0.1;
    vColor = (gl_InstanceID < top ? grey : colors[k]) * light(at.xyz, normalize(mat3(modelViewMatrix) * normal), 0.55, 0.18);
    gl_Position = projectionMatrix * at;
  }`;
const FRAGMENT = 'centroid varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0); }';
// In the list of transparent things but not blended: they come after the shells, which would tint them otherwise.
const material = (vertexShader, uniforms) => new THREE.ShaderMaterial({ vertexShader, fragmentShader: FRAGMENT, side: THREE.DoubleSide, transparent: true, blending: THREE.NoBlending, uniforms: { grey: { value: new THREE.Vector3(...rgb(GREY).map((v) => v / 255)) }, first: { value: 0 }, top: { value: 0 }, ...uniforms } });

function instances(geometry, count, attributes, box) {
  const g = new THREE.InstancedBufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) g.setAttribute(name, attribute);
  if (geometry.index) g.setIndex(geometry.index);
  for (const [name, [array, size, normalized]] of Object.entries(attributes)) g.setAttribute(name, new THREE.InstancedBufferAttribute(array, size, Boolean(normalized)));
  g.instanceCount = count;
  g.boundingBox = box;
  return g;
}
const segment = () => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i, 0, 0]), 3)).setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 1, 5, 4, 7, 5, 7, 6]);
function diamond(sides = 10) {
  const p = [], n = [];
  for (let i = 0; i < sides; i++) for (const z of [0.5, -0.5]) {
    const [c, d] = [i, i + 1].map((k) => [Math.cos(k * 2 * Math.PI / sides), Math.sin(k * 2 * Math.PI / sides), 0]);
    for (const v of z > 0 ? [[0, 0, 1], c, d] : [[0, 0, -1], d, c]) { n.push(...v); p.push(...v.map((x) => x * 0.5)); }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
}
/** The first index whose move is above a limit. */
function after(moves, limit) { let a = 0, b = moves.length; while (a < b) { const m = (a + b) >> 1; if (moves[m] <= limit) a = m + 1; else b = m; } return a; }

/** The lines of one kind (extrusions, or travel with wipes): where they are, and their colours. */
class Lines {
  constructor(paths, move, a, b, size, kind, box) {
    const count = move.length, angle = new Int16Array(2 * count), v = [0, 0, 0], w = [0, 0, 0];
    Object.assign(this, { paths, move, kind, colorA: new Uint8Array(4 * count), colorB: new Uint8Array(4 * count) });
    const way = (k, out) => { for (let c = 0; c < 3; c++) out[c] = b[3 * k + c] - a[3 * k + c]; };
    for (let k = 1; k < count; k++) if (move[k] === move[k - 1] + 1 && paths.goesOn(move[k])) { // the corner between two lines
      way(k - 1, v); way(k, w);
      angle[2 * k] = angle[2 * k - 1] = Math.round(Math.atan2(v[0] * w[1] - v[1] * w[0], v[0] * w[0] + v[1] * w[1] + v[2] * w[2]) / Math.PI * 32767);
    }
    for (let k = 0; k < count; k++) this.colorA[4 * k + 3] = this.colorB[4 * k + 3] = kind(k);
    this.geometry = instances(segment(), count, { a: [a, 3], b: [b, 3], size: [size, 2], angle: [angle, 2, true], colorA: [this.colorA, 4, true], colorB: [this.colorB, 4, true] }, box);
    this.mesh = new THREE.Mesh(this.geometry, material(LINE, { on: { value: new Array(22).fill(1) }, lift: { value: 0.05 } }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 51;
  }
  /** color(move, out, at) writes the colour of a move; from(move) that of its beginning. */
  paint(color, from) {
    const { move, colorA, colorB, paths } = this;
    for (let k = 0; k < move.length; k++) {
      color(move[k], colorB, 4 * k);
      if (k && move[k - 1] === move[k] - 1 && paths.goesOn(move[k])) for (let c = 0; c < 3; c++) colorA[4 * k + c] = colorB[4 * k - 4 + c]; else (from ?? color)(move[k], colorA, 4 * k);
    }
    this.geometry.attributes.colorA.needsUpdate = this.geometry.attributes.colorB.needsUpdate = true;
  }
  show(first, last, top) { show(this, first, last, top); }
}
/** Only the moves first … last; those before top are grey. */
function show(part, first, last, top) {
  part.geometry.instanceCount = after(part.move, last);
  part.mesh.material.uniforms.first.value = after(part.move, first - 1);
  part.mesh.material.uniforms.top.value = after(part.move, top - 1);
}

export class Beads extends THREE.Group {
  constructor(paths) {
    super();
    this.paths = paths;
    const { segments: s, moves } = paths, box = new THREE.Box3(), at = new THREE.Vector3();
    for (let k = 0; k < s.count; k++) if (moves.role[s.move[k]] !== 18) box.expandByPoint(at.fromArray(s.b, 3 * k));
    // Lines lie half a height below their Z; the ends stay what they are in the data of buildSegments().
    const lower = (list) => { const out = Float32Array.from(list); for (let k = 0; k < s.count; k++) out[3 * k + 2] -= s.size[2 * k + 1] / 2; return out; };
    this.lines = new Lines(paths, s.move, lower(s.a), lower(s.b), s.size, (k) => moves.role[s.move[k]], box);
    const a = new Float32Array(3 * s.travels), b = new Float32Array(3 * s.travels);
    for (let k = 0; k < s.travels; k++) { a.set(s.travel.subarray(6 * k, 6 * k + 3), 3 * k); b.set(s.travel.subarray(6 * k + 3, 6 * k + 6), 3 * k); }
    this.travel = new Lines(paths, s.travelMove, a, b, new Float32Array(2 * s.travels).fill(0.1), (k) => (moves.type[s.travelMove[k]] === MOVE.wipe ? WIPE : TRAVEL), box);
    const points = []; // options but travel and wipe
    for (let i = 1; i < moves.type.length; i++) { const t = moves.type[i]; if (t >= MOVE.retract && t <= 4) points.push(i); }
    const kinds = new Uint8Array(points.length), where = new Float32Array(3 * points.length), size = new Float32Array(2 * points.length);
    points.forEach((i, k) => { kinds[k] = OPTIONS.indexOf(optionOf(moves.type[i])); where.set(moves.pos.subarray(3 * i, 3 * i + 3), 3 * k); size[2 * k] = moves.width[i] || 0.4; size[2 * k + 1] = moves.height[i] || 0.2; });
    const geometry = instances(diamond(), points.length, { a: [where, 3], size: [size, 2], kind: [kinds, 1] }, box);
    this.points = { move: Uint32Array.from(points), geometry, mesh: new THREE.Mesh(geometry, material(POINT, { on: { value: new Array(6).fill(0) }, colors: { value: OPTIONS.map((o) => new THREE.Vector3(...rgb(o.color).map((v) => v / 255))) }, scale: { value: isMac ? 0.75 : 1.5 } })) };
    this.points.mesh.frustumCulled = false;
    this.points.mesh.renderOrder = 51;
    this.add(this.lines.mesh, this.travel.mesh, this.points.mesh);
  }
  /** shown: what is visible, as in data.js; the colours of a range follow it. */
  paint(type, shown) {
    const { paths } = this, { moves } = paths, info = typeOf(type), put = (c, out, at) => { out[at] = c[0]; out[at + 1] = c[1]; out[at + 2] = c[2]; }, option = [rgb(OPTIONS[0].color), rgb(OPTIONS[1].color)], grey = rgb(GREY);
    const filament = (i) => (paths.paused[moves.layer[i]] ? grey : paths.colors[moves.extruder[i]] ?? paths.colors[0] ?? grey);
    let color, from;
    if (info.title) {
      const range = paths.range(type, shown);
      color = (i, out, at) => range.color(paths.value(type, i), out, at);
      if (type === 'ActualSpeed') from = (i, out, at) => range.color(paths.arriving(i), out, at);
      if (type === 'ActualFlow') from = (i, out, at) => range.color(paths.area(i) * paths.arriving(i), out, at);
    } else if (type === 'FeatureType') { const roles = this.roles ??= Array.from({ length: 20 }, (_, r) => rgb(paths.roles.find(([id]) => id === r)?.[2] ?? '#808080')); color = (i, out, at) => put(roles[moves.role[i]] ?? grey, out, at); } else color = (i, out, at) => put(filament(i), out, at);
    this.lines.paint(color, from);
    const wipe = (i) => moves.type[i] === MOVE.wipe;
    this.travel.paint(info.speed ? color : info.title || type === 'FeatureType' ? (i, out, at) => put(option[wipe(i) ? 1 : 0], out, at) : (i, out, at) => put(wipe(i) ? option[1] : filament(i), out, at), info.speed ? from : undefined);
  }
  /** Which roles and options are drawn. */
  filter({ hidden, options }) {
    const line = Array.from({ length: 22 }, (_, k) => (k < TRAVEL ? !hidden.has(k) : options.has(k === TRAVEL ? 'travel' : 'wipe')) ? 1 : 0);
    this.lines.mesh.material.uniforms.on.value = this.travel.mesh.material.uniforms.on.value = line;
    this.travel.mesh.visible = options.has('travel') || options.has('wipe');
    this.points.mesh.material.uniforms.on.value = OPTIONS.map((o) => (options.has(o.id) ? 1 : 0));
    this.points.mesh.visible = OPTIONS.some((o) => o.move < MOVE.travel && options.has(o.id));
  }
  /** Moves first … last; what comes before top is grey (0: nothing). */
  range(first, last, top) { for (const part of [this.lines, this.travel, this.points]) show(part, first, last, top); }
  dispose() { for (const part of [this.lines, this.travel, this.points]) { part.geometry.dispose(); part.mesh.material.dispose(); } }
}
