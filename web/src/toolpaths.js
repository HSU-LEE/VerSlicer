// Draws sliced paths: one instanced prism per extruded segment, in print order.
import * as THREE from 'three';

export const MOVE = { retract: 1, unretract: 2, seam: 3, travel: 8, wipe: 9, extrude: 10 };

// ExtrusionRole -> colour. Order follows src/libslic3r/ExtrusionEntity.hpp.
export const ROLE_COLOR = {
  1: '#f6c945', 2: '#f28a2e', 3: '#3f63d8', 4: '#c2506a', 5: '#9a7be0', 6: '#d9635d', 7: '#7f6a5f', 8: '#e79bb0', 9: '#5b87c7',
  10: '#6fb1d6', 11: '#e8e4d9', 12: '#4fa36b', 13: '#7db4ea', 14: '#45a7a1', 15: '#2f7d78', 16: '#6cc0a5', 17: '#b8cf8e', 18: '#7ad0c8', 19: '#999999',
};

// Range colours for speed, height, …: slow/low blue to fast/high red, readable for most colour-blind people.
const RAMP = ['#2c5fa8', '#3b91c4', '#69bfb3', '#c9d98a', '#f2c14e', '#ea7f3a', '#c43a31'].map((c) => new THREE.Color(c));

export function rampColor(t, out = new THREE.Color()) {
  const x = Math.min(0.9999, Math.max(0, t)) * (RAMP.length - 1), i = Math.floor(x);
  return out.copy(RAMP[i]).lerp(RAMP[i + 1], x - i);
}

/**
 * Splits the engine's move list into segments and layers. Pure, so it can be tested without WebGL.
 * Layers are the ones the engine marked in the G-code, as in the desktop preview (src/libvgcode/src/Layers.cpp):
 * heights do not tell them apart when a purge line is as high as the first layer, or in a vase that rises all the time.
 */
export function buildSegments(moves) {
  const n = moves.type.length;
  let count = 0, travels = 0;
  for (let i = 1; i < n; i++) {
    if (moves.type[i] === MOVE.extrude) count++;
    else if (moves.type[i] === MOVE.travel || moves.type[i] === MOVE.wipe) travels++;
  }
  const seg = {
    count, a: new Float32Array(count * 3), b: new Float32Array(count * 3), size: new Float32Array(count * 2),
    move: new Uint32Array(count), layer: new Uint32Array(count),
    travel: new Float32Array(travels * 6), travelLayer: new Uint32Array(travels), travelMove: new Uint32Array(travels), travels,
  };
  const zs = [];          // print height of each layer, in print order
  const firstOf = [];     // first segment of each layer
  const firstTravel = [];
  let k = 0, t = 0;
  for (let i = 1; i < n; i++) {
    const p = moves.pos, type = moves.type[i];
    while (count && zs.length <= moves.layer[i]) { zs.push(0); firstOf.push(k); firstTravel.push(t); }
    const layer = Math.max(0, zs.length - 1);
    if (type === MOVE.extrude) {
      const top = p[3 * i + 2];
      if (moves.role[i] !== 18) zs[layer] = top; // start-up lines (custom G-code) do not say how high a layer is
      seg.a.set([p[3 * i - 3], p[3 * i - 2], p[3 * i - 1]], 3 * k);
      seg.b.set([p[3 * i], p[3 * i + 1], top], 3 * k);
      seg.size[2 * k] = moves.width[i] || 0.4;
      seg.size[2 * k + 1] = moves.height[i] || 0.2;
      seg.move[k] = i;
      seg.layer[k++] = layer;
    } else if (type === MOVE.travel || type === MOVE.wipe) {
      seg.travel.set([p[3 * i - 3], p[3 * i - 2], p[3 * i - 1], p[3 * i], p[3 * i + 1], p[3 * i + 2]], 6 * t);
      seg.travelMove[t] = i;
      seg.travelLayer[t++] = layer;
    }
  }
  return { ...seg, zs: Float32Array.from(zs), firstOf: Uint32Array.from([...firstOf, count]), firstTravel: Uint32Array.from([...firstTravel, travels]) };
}

const vertexShader = /* glsl */`
  attribute vec3 segA; attribute vec3 segB; attribute vec2 segSize; attribute vec3 segColor; attribute float segRole;
  uniform float roleOn[20]; uniform float topFrom;
  varying vec3 vNormal2; varying vec3 vColor; varying float vDim;
  void main() {
    if (roleOn[int(segRole + 0.5)] < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 0.0); return; }
    vec3 dir = segB - segA;
    float len = length(dir.xy);
    vec2 d = len > 1e-5 ? dir.xy / len : vec2(1.0, 0.0);
    vec3 side = vec3(-d.y, d.x, 0.0);
    // position.x: 0 start, 1 end. position.y: across. position.z: 0 top, -1 bottom.
    vec3 p = mix(segA, segB, position.x);
    p.xy += d * (position.x * 2.0 - 1.0) * segSize.x * 0.18;
    p += side * position.y * segSize.x * 0.5;
    p.z += position.z * segSize.y;
    vNormal2 = normalize(side * position.y * 1.2 + vec3(0.0, 0.0, position.z + 0.5) * 2.0 + vec3(d * (position.x * 2.0 - 1.0) * 0.25, 0.0));
    vColor = segColor;
    vDim = float(gl_InstanceID) < topFrom ? 0.72 : 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const fragmentShader = /* glsl */`
  varying vec3 vNormal2; varying vec3 vColor; varying float vDim;
  void main() {
    vec3 n = normalize(vNormal2);
    float light = 0.52 + 0.38 * max(0.0, dot(n, normalize(vec3(0.35, -0.55, 0.9)))) + 0.16 * max(0.0, dot(n, normalize(vec3(-0.8, 0.5, 0.2))));
    gl_FragColor = vec4(vColor * light * vDim, 1.0);
    #include <colorspace_fragment>
  }`;

function prism() { // four long edges (top, left, right, bottom) and two caps
  const rim = [[0, 0], [0.98, -0.5], [0, -1], [-0.98, -0.5]];
  const v = [];
  for (const x of [0, 1]) for (const [y, z] of rim) v.push(x, y, z);
  const i = [];
  for (let k = 0; k < 4; k++) { const a = k, b = (k + 1) % 4; i.push(a, a + 4, b, b, a + 4, b + 4); }
  i.push(0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex(i);
  return g;
}

export class Toolpaths extends THREE.Group {
  constructor(moves, extruderColors) {
    super();
    this.moves = moves;
    this.extruderColors = extruderColors;
    this.seg = buildSegments(moves);
    const g = prism(), inst = (a, n) => new THREE.InstancedBufferAttribute(a, n);
    g.setAttribute('segA', inst(this.seg.a, 3));
    g.setAttribute('segB', inst(this.seg.b, 3));
    g.setAttribute('segSize', inst(this.seg.size, 2));
    const role = new Uint8Array(this.seg.count);
    for (let k = 0; k < this.seg.count; k++) role[k] = moves.role[this.seg.move[k]];
    this.role = role;
    g.setAttribute('segRole', new THREE.InstancedBufferAttribute(role, 1, false));
    this.color = new THREE.InstancedBufferAttribute(new Uint8Array(this.seg.count * 3), 3, true);
    g.setAttribute('segColor', this.color);
    this.uniforms = { roleOn: { value: new Array(20).fill(1) }, topFrom: { value: 0 } };
    this.body = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, side: THREE.DoubleSide }));
    this.body.frustumCulled = false;
    this.add(this.body);

    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.seg.travel, 3));
    this.travel = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: 0x3f7bd9, transparent: true, opacity: 0.55 }));
    this.travel.frustumCulled = false;
    this.travel.visible = false;
    this.add(this.travel);
    this.paint('role');
    this.show(this.layerCount - 1);
  }

  get layerCount() { return this.seg.zs.length; }
  heightOf(layer) { return this.seg.zs[layer] ?? 0; }
  lineOf(segment) { return this.moves.line[this.seg.move[segment]]; }

  /** Show layers 0..layer; `moves` limits the last one (0..1). */
  show(layer, part = 1) {
    layer = Math.max(0, Math.min(this.layerCount - 1, layer));
    const from = this.seg.firstOf[layer] ?? 0, to = this.seg.firstOf[layer + 1] ?? this.seg.count;
    const end = part >= 1 ? to : from + Math.max(1, Math.round((to - from) * part));
    this.body.geometry.instanceCount = end;
    this.uniforms.topFrom.value = layer === this.layerCount - 1 && part >= 1 ? 0 : from;
    this.travel.geometry.setDrawRange(0, 2 * (this.seg.firstTravel[layer + 1] ?? this.seg.travels));
    this.current = { layer, segment: Math.max(0, end - 1) };
  }

  setRole(role, on) { this.uniforms.roleOn.value[role] = on ? 1 : 0; }

  /** Colour by 'role', 'extruder' or a measured value. Returns the legend range, if any. */
  paint(mode) {
    const out = this.color.array, c = new THREE.Color(), { move, count } = this.seg;
    let range = null;
    const put = (k) => { out[3 * k] = Math.round(c.r * 255); out[3 * k + 1] = Math.round(c.g * 255); out[3 * k + 2] = Math.round(c.b * 255); };
    if (mode === 'role' || mode === 'extruder') {
      const table = mode === 'role' ? Array.from({ length: 20 }, (_, i) => new THREE.Color(ROLE_COLOR[i] ?? '#999999')) : this.extruderColors.map((x) => new THREE.Color(x.slice(0, 7)));
      for (let k = 0; k < count; k++) { c.copy(table[mode === 'role' ? this.role[k] : this.moves.extruder[move[k]]] ?? table[0]); put(k); }
    } else {
      const v = this.moves[mode];
      let min = Infinity, max = -Infinity;
      for (let k = 0; k < count; k++) if (this.role[k] !== 18) { const x = v[move[k]]; if (x < min) min = x; if (x > max) max = x; }
      if (!(max >= min)) min = max = 0;
      for (let k = 0; k < count; k++) { rampColor(max > min ? (v[move[k]] - min) / (max - min) : 0.5, c); put(k); }
      range = { min, max };
    }
    this.color.needsUpdate = true;
    return range;
  }

  dispose() { this.body.geometry.dispose(); this.body.material.dispose(); this.travel.geometry.dispose(); this.travel.material.dispose(); }
}
