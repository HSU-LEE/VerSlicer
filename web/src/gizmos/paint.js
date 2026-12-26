// Painting supports, seam, fuzzy skin and colours: four tools with one brush (04 §5.9-5.13; GLGizmoPainterBase.cpp).
// canvas/viewport.js shows the model alone, in the colours of the tool. The engine paints when a stroke ends; until it has
// answered the stroke is shown here: a picture of where the brush went, laid over the model.
import * as THREE from 'three';
import { S, isMac } from '../state.js';
import { t, tr } from '../i18n.js';
import { clearPaint, paint, select } from '../core/actions.js';
import { emit } from '../core/bus.js';
import { applyToObject } from '../core/options.js';
import { el, im, tooltip } from '../ui/index.js';
import { lookOf, modelMaterial, shared } from '../canvas/materials.js';
import { meshes } from '../canvas/meshes.js';
import { dismiss, notify } from '../canvas/notify.js';
import { view } from '../canvas/viewport.js';
import { gizmo } from './gizmo.js';
import { flat, lines, ray, spot } from './handles.js';
import { V } from './math.js';
import { help, later, wide } from './panels.js';
import { chosen, oneWhole } from './selection.js';
import { surface } from './surface.js';

const NEUTRAL = '#CCCCCC', INK = { 1: '#80FF80', 2: '#FF8080' }, IDLE = '#000000', LEFT = '#0000FF', RIGHT = '#FF0000', FAR = 1e6;
const TOOLS = { circle: ['circle_paint', 'Circle', 'KeyC'], sphere: ['toolbar_modifier_sphere', 'Sphere', 'KeyS'], triangle: ['triangle_paint', 'Triangle', 'KeyT'], height: ['height_range', 'Height Range', 'KeyH'], fill: ['fill_paint', 'Fill', 'KeyF'], gap: ['gap_fill', 'Gap Fill', 'KeyG'] };
const NOT_YET = ['triangle', 'height', 'gap']; // these need more than today's engine
const nameOf = (id) => ({ circle: tr('Circle'), sphere: tr('Sphere'), triangle: tr('Triangle'), height: tr('Height Range'), fill: tr('Fill'), gap: tr('Gap Fill') })[id];
const clamp = THREE.MathUtils.clamp, brushes = {};

/** What is open now: { kind, brush, item, parts, host, ui } */
let now = null, stage = null, cursor = null, ball = null, rim = null, stroke = null, waiting = [], over = null, last = null, sectionAt = 0, planeOf = null, ctrlHeld = false, digit = 0;

const target = () => now.item.o, partOf = (p) => target().volumes.find((v) => v.id === p.id);
const colors = () => S.es?.colors ?? [];
const slotOf = (p) => { const v = partOf(p); return v?.extruder || target().extruder || 1; };
const inkOf = (state, p) => (now.kind === 'color' ? colors()[(state || slotOf(p)) - 1] ?? '#F2754E' : state ? INK[state] : NEUTRAL).slice(0, 7);
/** The setting as it counts for this object. */
const setting = (key) => String([target().config[key] ?? S.cfg.print[key]].flat()[0] ?? '');
const reach = () => now.brush.radius * (view.cam?.zoom ?? 1); // px

// ---- the surface under the pointer -----------------------------------------------------------------

/** The first triangle of the model a place of the canvas shows: { part, face, point (scene), local, eye }, or null. The section view opens the way. */
function hitAt(place) {
  const sight = ray(place), c = shared.clip.value, along = sight.direction.x * c.x + sight.direction.y * c.y + sight.direction.z * c.z, here = sight.origin.x * c.x + sight.origin.y * c.y + sight.origin.z * c.z + c.w;
  let near = 0, most = FAR, best = null;
  if (Math.abs(along) > 1e-12) { const cut = -here / along; if (along > 0) near = Math.max(0, cut); else most = cut; } else if (here < 0) return null;
  for (const part of now.parts) {
    const o = sight.origin.clone().applyMatrix4(part.back), d = sight.direction.clone().transformDirection(part.back), size = sight.direction.clone().applyMatrix4(part.turn).length(); // mm of the part for one of the scene
    const hit = surface(part.positions, part.indices).first(o.toArray(), d.toArray(), near * size, Math.min(most * size, best ? best.far * size : FAR));
    if (hit) best = { part, face: hit.face, far: hit.far / size, eye: o.toArray(), local: o.clone().addScaledVector(d, hit.far).toArray() };
  }
  if (best) best.point = sight.origin.clone().addScaledVector(sight.direction, best.far);
  return best;
}
/** A face that hangs enough for "On highlighted overhangs only"; in the axes of the part. */
function hanging(part) {
  const deg = now.kind === 'support' && now.brush.only ? now.brush.highlight : 0;
  if (!deg) return null;
  const e = new THREE.Matrix3().getNormalMatrix(part.matrix).elements, limit = -Math.cos(THREE.MathUtils.degToRad(deg));
  return (x, y, z) => { const a = e[0] * x + e[3] * y + e[6] * z, b = e[1] * x + e[4] * y + e[7] * z, c = e[2] * x + e[5] * y + e[8] * z; return c / Math.hypot(a, b, c) < limit; };
}

// ---- a stroke --------------------------------------------------------------------------------------

/** A picture of the canvas in which the brush leaves its trace, and the parts drawn once more where the trace is. */
class Trace {
  constructor(state) {
    const { width, height } = view.cam;
    this.state = state;
    this.pad = Object.assign(document.createElement('canvas'), { width: Math.ceil(width), height: Math.ceil(height) });
    this.pen = this.pad.getContext('2d');
    Object.assign(this.pen, { lineCap: 'round', lineJoin: 'round' });
    this.map = new THREE.CanvasTexture(this.pad);
    this.map.minFilter = THREE.LinearFilter; this.map.generateMipmaps = false;
    const ratio = Math.min(2, devicePixelRatio), size = new THREE.Vector2(width * ratio, height * ratio);
    this.skins = now.parts.map((part) => {
      const material = modelMaterial({ color: lookOf({ color: inkOf(state, part) }), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
      Object.assign(material.uniforms, { trace: { value: this.map }, traceSize: { value: size } });
      material.fragmentShader = material.fragmentShader.replace('void main() {', 'uniform sampler2D trace; uniform vec2 traceSize;\nvoid main() {\n  if (texture2D(trace, gl_FragCoord.xy / traceSize).a < 0.5) discard;');
      const skin = new THREE.Mesh(meshes.get(part.id).geometry, material);
      skin.matrixAutoUpdate = false; skin.matrix.copy(part.matrix); skin.renderOrder = 2;
      material.uniforms.worldNormal.value.getNormalMatrix(part.matrix);
      return skin;
    });
    stage.add(...this.skins);
  }
  to([x, y]) {
    this.pen.lineWidth = 2 * reach();
    this.pen.beginPath(); this.pen.moveTo(...(this.at ?? [x, y])); this.pen.lineTo(x + 0.01, y); this.pen.stroke();
    this.at = [x, y];
    this.map.needsUpdate = true;
  }
  lift() { this.at = null; }
  end() { this.map.dispose(); for (const s of this.skins) { s.material.dispose(); s.removeFromParent(); } }
}
function note(hit) { const key = `${now.item.object}:${now.item.instance}:${hit.part.id}`; if (!stroke.marks.has(key)) stroke.marks.set(key, []); stroke.marks.get(key).push({ face: hit.face, point: hit.local, eye: hit.eye }); }
/** From the last place to this one, close enough that the dots of the brush run together. */
function draw(to) {
  const { brush } = now, from = stroke.at ?? to, first = !stroke.at;
  if (!first && brush.vertical) to = [from[0], to[1]]; else if (!first && brush.horizontal) to = [to[0], from[1]];
  const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.max(1.5, reach() * 0.3)));
  for (let i = first ? n : 1; i <= n; i++) {
    const at = [from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n], hit = hitAt(at);
    if (hit) { note(hit); stroke.trace.to(at); } else stroke.trace.lift();
  }
  stroke.at = to;
}
const shapeOf = () => ({ kind: now.kind, radius: now.brush.radius, shape: now.brush.tool, angle: now.brush.angle, overhang: now.kind === 'support' && now.brush.only ? now.brush.highlight : 0 });
function begin(event, hit) {
  const erase = event.shiftKey || now.brush.hand === 'erase', right = event.button === 2 || now.brush.hand === 'right';
  const state = erase ? 0 : now.kind === 'color' ? now.brush.slot : right ? (now.kind === 'fuzzy' ? 0 : 2) : 1;
  if (now.brush.tool === 'fill') { stroke = { fill: true }; const key = `${now.item.object}:${now.item.instance}:${hit.part.id}`; send(new Map([[key, [{ face: hit.face, point: hit.local, eye: hit.eye }]]]), state); return; }
  stroke = { state, right, marks: new Map(), at: null, trace: new Trace(state) };
  draw(spot(event));
}
async function send(marks, state, trace = null) {
  if (trace) waiting.push(trace);
  const kind = now.kind, object = now.item.object;
  const ok = marks.size ? await paint(marks, { ...shapeOf(), state }) : false;
  if (trace) { waiting = waiting.filter((w) => w !== trace); trace.end(); view.request(); }
  if (ok) told(kind, object);
}
/** The program checks the plate after every stroke; of what it says only this is about painting. */
function told(kind, id) {
  const o = S.objects.find((x) => x.id === id);
  if (kind !== 'support' || !o) return;
  const on = String([o.config.enable_support ?? S.cfg.print.enable_support].flat()[0]) === '1', used = o.volumes.some((v) => meshes.get(v.id)?.paint.some((p) => p.kind === 'support' && p.state === 1));
  if (on || !used) dismiss('support-off');
  else notify({ id: 'support-off', level: 'warning', text: tr('Support enforcers are used but support is not enabled. Please enable support.'), link: { text: `${tr('Jump to')} [${o.name}]`, run: () => { emit('goto', { tab: 'prepare' }); select(o.instances.slice(0, 1).map((i) => ({ object: o.id, instance: i.id }))); return false; } } });
}

// ---- the pointer's picture --------------------------------------------------------------------------

function point(event, hit) {
  if (event) last = { at: spot(event), touch: event.pointerType === 'touch' };
  const { tool } = now.brush, ink = stroke && !stroke.fill ? (stroke.right ? RIGHT : LEFT) : now.kind === 'color' ? inkOf(now.brush.slot, now.parts[0]) : IDLE;
  const round = Boolean(hit && tool === 'circle');
  cursor.classList.toggle('vs-on', round);
  if (round) { const r = reach(), size = 2 * r + 4; cursor.setAttribute('width', size); cursor.setAttribute('height', size); cursor.style.transform = `translate(${last.at[0] - r - 2}px, ${last.at[1] - r - 2}px)`; const c = cursor.firstChild; c.setAttribute('cx', r + 2); c.setAttribute('cy', r + 2); c.setAttribute('r', r); cursor.style.color = ink; }
  ball.visible = Boolean(hit && tool === 'sphere');
  if (ball.visible) { ball.position.copy(hit.point); ball.scale.setScalar(now.brush.radius); const [r, g, b] = lookOf({ color: ink === IDLE ? '#010101' : ink }); ball.paint(ink === IDLE ? [0, 0, 0] : [r, g, b], 1); }
  outline(tool === 'fill' && !stroke ? hit : null);
  view.request();
}
/** The white line around what the bucket would fill. */
function outline(hit) {
  if (hit && over?.part === hit.part && over.key === `${now.brush.angle}:${now.brush.only}:${now.brush.highlight}` && over.has(hit.face)) return;
  over = null;
  if (!hit) { rim.pairs([]); return; }
  const { has, rim: edge } = surface(hit.part.positions, hit.part.indices).region(hit.face, now.brush.angle, hanging(hit.part));
  over = { part: hit.part, has, key: `${now.brush.angle}:${now.brush.only}:${now.brush.highlight}` };
  rim.matrix.copy(hit.part.matrix); rim.matrixWorldNeedsUpdate = true;
  rim.pairs(edge);
}
/** The same place once more, after the brush became another one. */
const again = () => { if (last && !stroke) { over = null; point(null, last.touch ? null : hitAt(last.at)); } };

// ---- section view ----------------------------------------------------------------------------------

/** share: 0 (whole) to 1; the cut looks at the viewer as it did when it was opened. fresh: turn it to the viewer now. */
function sectionTo(share, fresh = false) {
  sectionAt = share;
  if (!share) { planeOf = null; view.clip(null); caps(); return; }
  if (!planeOf || fresh) planeOf = view.cam.back.clone().normalize();
  const c = V().setFromMatrixPosition(now.item.place), r = now.ball, d = planeOf.dot(c) + r - share * 2 * r;
  view.clip(new THREE.Plane(planeOf.clone().negate(), d));
  caps();
}
/** The cut is closed with grey: behind it one looks at the inner side of the skin, and that is drawn in one colour. */
function caps() {
  for (const c of stage.caps ?? []) { c.material.dispose(); c.removeFromParent(); }
  stage.caps = !sectionAt ? [] : now.parts.map((part) => {
    const cap = new THREE.Mesh(meshes.get(part.id).geometry, new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { clip: shared.clip }, vertexShader: 'varying vec3 at; void main() { vec4 w = modelMatrix * vec4(position, 1.0); at = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: 'uniform vec4 clip; varying vec3 at; void main() { if (dot(vec4(at, 1.0), clip) < 0.0) discard; gl_FragColor = vec4(0.25, 0.25, 0.25, 1.0); }' }));
    cap.matrixAutoUpdate = false; cap.matrix.copy(part.matrix); cap.raycast = () => {};
    stage.add(cap);
    return cap;
  });
}
/** Alt+Shift+Enter in Color painting: the edges of the triangles. */
function wires() {
  for (const w of stage.wires ?? []) { w.geometry.dispose(); w.material.dispose(); w.removeFromParent(); }
  stage.wires = !(now.kind === 'color' && now.brush.wires) ? [] : now.parts.map((part) => {
    const [r, g, b] = lookOf({ color: inkOf(0, part) }), dark = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.75;
    const w = new THREE.LineSegments(new THREE.WireframeGeometry(meshes.get(part.id).geometry), new THREE.LineBasicMaterial({ color: dark ? '#1C2A35' : '#FCFCFC', transparent: true, opacity: 0.6 }));
    w.matrixAutoUpdate = false; w.matrix.copy(part.matrix); w.renderOrder = 3; w.raycast = () => {};
    stage.add(w);
    return w;
  });
  view.request();
}

// ---- panel -----------------------------------------------------------------------------------------

const slope = () => { if (now?.kind !== 'support') return; view.slopeAngle = now.brush.highlight; shared.slope.value = -Math.cos(THREE.MathUtils.degToRad(now.brush.highlight)); view.request(); };
/** The support angle of the settings, 0 when the program places no supports by itself. */
const autoAngle = () => (setting('enable_support') === '1' && /auto/.test(setting('support_type')) ? Number(setting('support_threshold_angle')) || 0 : 0);

function pick(tool) { if (NOT_YET.includes(tool) || !now.set.tools.includes(tool) || tool === now.brush.tool) return; now.brush.tool = tool; fill(); again(); }
function brushRow() {
  const { brush, set } = now;
  if (brush.tool === 'fill') {
    const row = im.slider({ label: tr('Smart fill angle'), value: brush.angle, min: 0, max: 90, onInput: (v) => { brush.angle = v; again(); } });
    now.ui.size = row; row.classList.add('vs-giz-size');
    return now.kind === 'color' ? [later(im.check({ label: tr('Edge detection'), checked: true }), t('gzEdges')), row] : [row];
  }
  now.ui.size = im.slider({ label: tr('Brush size'), value: brush.radius, min: set.least, max: 8, onInput: (v) => { brush.radius = v; again(); } });
  now.ui.size.classList.add('vs-giz-size');
  const straight = (key, label, other) => (now.ui[key] = im.check({ label, checked: brush[key], onChange: (on) => { brush[key] = on; if (on && other) { brush[other] = false; if (now.ui[other]) now.ui[other].checked = false; } } }));
  return [now.ui.size, set.straight > 0 && straight('vertical', tr('Vertical'), 'horizontal'), set.straight > 1 && straight('horizontal', tr('Horizontal'), 'vertical')];
}
function swatch(n, { chosen: on = false, title, onClick, disabled = false }) {
  const hex = inkOf(n, now.parts[0]), [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const node = el('button', { type: 'button', class: 'vs-giz-ink', 'aria-pressed': String(on), 'aria-label': `${tr('Filament')} ${n}`, disabled, onclick: onClick, style: { background: hex, color: 0.299 * r + 0.587 * g + 0.114 * b < 0.51 ? '#FFFFFF' : '#000000' } }, String(n));
  return title ? tooltip(node, title, { look: 'canvas' }) : node;
}
function filaments() {
  const { brush } = now, all = el('div', { class: 'vs-giz-inks', role: 'group', 'aria-label': tr('Filaments') }, colors().map((_, i) => swatch(i + 1, { chosen: brush.slot === i + 1, title: i < 16 ? `${tr('Shortcut Key ')}${i + 1}` : '', onClick: () => slot(i + 1) })));
  now.ui.inks = all;
  const used = new Set(now.parts.flatMap((p) => [slotOf(p), ...(meshes.get(p.id)?.paint ?? []).filter((l) => l.kind === 'color' && l.arrays.indices.length).map((l) => l.state)]));
  const fold = el('details', { class: 'vs-giz-fold', open: brush.remap }, el('summary', {}, tr('Remap filaments')), el('div', { class: 'vs-giz-inks' }, [...used].filter((n) => n <= colors().length).sort((a, b) => a - b).map((n) => later(swatch(n, {}), t('gzLater')))), later(im.button({ label: tr('Remap') }), t('gzLater')));
  fold.addEventListener('toggle', () => { brush.remap = fold.open; });
  return [im.text(tr('Filaments')), all, fold];
}
function slot(n) { if (n < 1 || n > colors().length) return; now.brush.slot = n; [...now.ui.inks.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === n))); again(); }
/** Fingers have no right button and no Shift: they choose here what a stroke does. */
function hands() {
  if (!matchMedia('(pointer: coarse)').matches) return null;
  const { left, right } = now.set;
  return im.tabs({ label: tr('Tool type'), items: [{ value: 'left', label: left() }, ...(right ? [{ value: 'right', label: right() }] : []), { value: 'erase', label: now.kind === 'fuzzy' ? tr('Remove fuzzy skin') : tr('Erase') }], value: now.brush.hand ?? 'left', onChange: (v) => { now.brush.hand = v; } });
}
function keys() {
  const { left, right } = now.set, wheel = now.brush.tool === 'fill' ? tr('Smart fill angle') : tr('Brush size');
  return [['', tr('Left mouse button'), left()], ...(right ? [['', tr('Right mouse button'), right()]] : []), ['shift', tr('Left mouse button'), now.kind === 'fuzzy' ? tr('Remove fuzzy skin') : tr('Erase')], ['ctrl', tr('Mouse wheel'), wheel], ['alt', tr('Mouse wheel'), tr('Section view')], ...(now.kind === 'color' && now.brush.tool !== 'gap' ? [['alt+shift', tr('Enter'), tr('Toggle Wireframe')]] : [])];
}
function fuzzyOff() {
  if (now.kind !== 'fuzzy' || setting('fuzzy_skin') !== 'disabled_fuzzy') return null;
  return el('div', { class: 'vs-giz-warning' }, el('p', {}, tr('Warning: Fuzzy skin is disabled, painted fuzzy skin will not take effect!')), el('button', { type: 'button', onclick: () => applyToObject(now.item.object, { fuzzy_skin: 'none' }) }, tr('Enable painted fuzzy skin for this object')));
}
function fill() {
  const { brush, kind, set, host } = now;
  now.ui = {};
  const icons = im.tools({ label: tr('Tool type'), value: brush.tool, items: set.tools.map((id) => ({ value: id, icon: TOOLS[id][0], title: NOT_YET.includes(id) ? `${nameOf(id)}\n${t('gzLater')}` : nameOf(id), disabled: NOT_YET.includes(id) })), onChange: pick });
  now.ui.section = im.sectionView({ value: sectionAt, onInput: (v) => sectionTo(v), onReset: () => sectionTo(sectionAt, true) });
  const light = kind === 'support' && im.slider({ label: tr('Highlight overhang areas'), title: () => `${tr('Highlight faces according to overhang angle.')}\n${autoAngle() ? tr('Auto support threshold angle: ') + autoAngle() : tr('No auto support')}`, value: brush.highlight, min: 0, max: 90, onInput: (v) => { brush.highlight = v; slope(); again(); } });
  host.replaceChildren(im.panel({ label: set.name(), className: `vs-giz-paint vs-giz-${kind}`, style: { '--name': `${Math.round(set.first() - 10.5)}px`, '--back': `${kind === 'fuzzy' && brush.tool !== 'fill' ? Math.max(slider(...base()), reset()) - set.first() : 0}px` } },
    ...(kind === 'color' ? filaments() : []), im.text(tr('Tool type')), icons, hands(), ...brushRow().filter(Boolean),
    kind === 'support' && im.check({ label: tr('On highlighted overhangs only'), checked: brush.only, title: tr('Allows painting only on facets selected by: "%1%"').replace('%1%', tr('Highlight overhang areas')), onChange: (on) => { brush.only = on; again(); } }),
    im.separator(), ...(light ? [light, im.separator()] : []), now.ui.section, im.separator(),
    im.row(help(keys, true), im.button({ label: tr('Erase all painting'), onClick: () => clearPaint(kind, [target()]).then((ok) => ok && told(kind, now?.item.object)) })), fuzzyOff()));
}

// ---- the four tools ---------------------------------------------------------------------------------

function look() {
  const { items: [item] } = chosen(), parts = item.parts.filter((p) => p.type === 'part');
  for (const p of parts) { p.back = p.matrix.clone().invert(); p.turn = p.back.clone().setPosition(0, 0, 0); }
  const size = V(...item.i.max).sub(V(...item.i.min));
  return { item, parts, ball: size.length() / 2 };
}
// The sliders stand behind the longest name, whether it is shown or not.
const slider = (...texts) => Math.max(...texts.map(wide)), base = () => [tr('Section view'), tr('Brush size')], reset = () => wide(tr('Reset direction')) + 8;
const held = (e) => { if (e.key === 'Control' || e.key === 'Meta') ctrlHeld = e.type === 'keydown'; };

function tool(kind, own) {
  const { set, ...rest } = own;
  brushes[kind] = { tool: 'circle', radius: 1, angle: 30, vertical: false, horizontal: false, only: false, highlight: 0, slot: 1, remap: false, wires: false, hand: null };
  return gizmo({
    id: kind, enabled: oneWhole,
    enter() {
      now = { kind, set, brush: brushes[kind], host: null, ui: {}, ...look() };
      stage = new THREE.Group();
      ball = flat(new THREE.SphereGeometry(1, 24, 12), [0, 0, 0], 1); ball.material.side = THREE.FrontSide; ball.material.depthWrite = true; ball.renderOrder = 4; ball.visible = false;
      rim = lines([], [1, 1, 1], 1.5); rim.matrixAutoUpdate = false; rim.renderOrder = 3; Object.assign(rim.material, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 });
      cursor = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      cursor.setAttribute('class', 'vs-giz-brush'); cursor.append(document.createElementNS('http://www.w3.org/2000/svg', 'circle'));
      view.canvas.parentElement.append(cursor);
      stage.add(ball, rim);
      sectionAt = 0; planeOf = null; waiting = []; stroke = over = last = null;
      if (now.brush.slot > colors().length) now.brush.slot = 1;
      now.brush.highlight = kind === 'support' ? autoAngle() : 0;
      slope(); wires();
      for (const type of ['keydown', 'keyup']) addEventListener(type, held, true);
    },
    refresh() {
      const old = now.item;
      Object.assign(now, look());
      const was = `${colors()}:${setting('fuzzy_skin')}`;
      if (old.object !== now.item.object || old.instance !== now.item.instance) { sectionAt = 0; planeOf = null; view.clip(null); }
      over = null;
      if (!stroke && now.host && (now.kind === 'color' || now.was !== was) && !(now.host.contains(document.activeElement) && document.activeElement.matches('input'))) fill();
      now.was = was;
      slope(); caps(); if (now.brush.wires) wires();
    },
    leave() {
      for (const type of ['keydown', 'keyup']) removeEventListener(type, held, true);
      stroke?.trace?.end();
      for (const w of waiting) w.end();
      now.host?.querySelector('.vs-im-help')?.close();
      cursor.remove(); sectionAt = 0; caps(); now.brush.wires = false; wires();
      ball.geometry.dispose(); ball.material.dispose(); rim.geometry.dispose(); rim.material.dispose();
      stage.removeFromParent(); view.clip(null); view.slopeAngle = undefined; clearTimeout(digit);
      now = stage = stroke = over = last = null; digit = 0; ctrlHeld = false;
    },
    panel(host) { now.host = host; now.was = `${colors()}:${setting('fuzzy_skin')}`; fill(); },
    draw(group) { group.add(stage); },
    pointer(type, event) {
      if (type === 'down') {
        if (event.button === 1 || event.ctrlKey || event.metaKey || (event.button === 2 && kind === 'color')) return false; // the camera's
        const hit = hitAt(spot(event));
        if (!hit) return false;
        begin(event, hit); point(event, hit);
        return true;
      }
      if (type === 'move') {
        if (stroke) { if (!stroke.fill) draw(spot(event)); point(event, hitAt(spot(event))); return true; }
        const hit = event.buttons || event.pointerType === 'touch' ? null : hitAt(spot(event));
        point(event, hit);
        return Boolean(hit);
      }
      if (!stroke) return false;
      const { fill: filled, trace, marks, state } = stroke;
      stroke = null;
      if (!filled) { if (type === 'cancel') trace.end(); else send(marks, state, trace); }
      point(event, event.pointerType === 'touch' ? null : hitAt(spot(event)));
      return true;
    },
    wheel(event) {
      const up = event.deltaY < 0 || (!event.deltaY && event.deltaX < 0) ? 1 : -1, { brush } = now;
      if ((event.ctrlKey && ctrlHeld) || (isMac && event.metaKey)) { // two fingers on a trackpad also say "ctrl", but no key is down then: that is zoom
        if (stroke?.marks?.size) { const { state, right, at } = stroke; send(stroke.marks, state, stroke.trace); stroke = { state, right, marks: new Map(), at, trace: new Trace(state) }; } // what was painted keeps the size it was painted with
        if (brush.tool === 'fill') brush.angle = clamp(brush.angle + up, 0, 90); else brush.radius = clamp(brush.radius + up * 0.2, set.least, 8);
        now.ui.size.value = brush.tool === 'fill' ? brush.angle : brush.radius;
        const hit = hitAt(spot(event)); over = null; point(event, hit);
        return true;
      }
      if (!event.altKey) return false;
      sectionTo(clamp(Math.round((sectionAt + up * 0.01) * 100) / 100, 0, 1));
      now.ui.section.value = sectionAt;
      return true;
    },
    key(event) {
      if (kind === 'color' && event.altKey && event.shiftKey && event.key === 'Enter') { now.brush.wires = !now.brush.wires; wires(); return true; }
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
      if (stroke) return true; // another brush only for the next stroke
      const n = kind === 'color' ? /^(?:Digit|Numpad)(\d)$/.exec(event.code) : null;
      if (n) { // 1 waits half a second for a second digit
        const d = Number(n[1]);
        if (digit) { clearTimeout(digit); digit = 0; if (d < 7) { slot(10 + d); return true; } }
        if (d === 1 && colors().length > 9) digit = setTimeout(() => { digit = 0; if (now) slot(1); }, 500); else slot(d);
        return true;
      }
      const id = set.tools.find((x) => TOOLS[x][2] === event.code);
      if (!id || kind === 'fuzzy') return false; // there the letters are not taken in the program either
      pick(id);
      return true;
    },
    ...rest,
  });
}

export const support = tool('support', { icon: 'toolbar_support', order: 7, tooltip: 'Support Painting', set: { name: () => tr('Support Painting'), tools: ['circle', 'sphere', 'fill', 'gap'], least: 0.4, straight: 0, left: () => tr('Enforce supports'), right: () => tr('Block supports'), first: () => Math.max(slider(...base(), tr('Highlight overhang areas'), tr('Smart fill angle'), tr('Gap area')), reset()) } });
export const seam = tool('seam', { icon: 'toolbar_seam', order: 8, tooltip: 'Seam painting', set: { name: () => tr('Seam painting'), tools: ['circle', 'sphere'], least: 0.05, straight: 1, left: () => tr('Enforce seam'), right: () => tr('Block seam'), first: () => Math.max(slider(...base()), reset()) } });
export const fuzzy = tool('fuzzy', { icon: 'toolbar_fuzzy_skin_paint', order: 9, tooltip: 'Paint-on fuzzy skin', set: { name: () => tr('Paint-on fuzzy skin'), tools: ['circle', 'sphere', 'triangle', 'fill'], least: 0.4, straight: 0, left: () => tr('Add fuzzy skin'), right: null, first: () => Math.max(slider(...base(), tr('Smart fill angle')), reset()) } });
export const color = tool('color', { icon: 'mmu_segmentation', order: 10, tooltip: 'Color Painting', inBar: () => S.es?.filaments.length > 1, enabled: (selection) => oneWhole(selection) && S.es?.filaments.length > 1, set: { name: () => tr('Color Painting'), tools: ['circle', 'sphere', 'triangle', 'height', 'fill', 'gap'], least: 0.1, straight: 2, left: () => tr('Paint'), right: null, first: () => Math.max(slider(...base(), tr('Smart fill angle'), `${tr('Height range')}:`, `${tr('Gap area')}:`), reset()) + 8 } });
