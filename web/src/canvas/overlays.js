// Labels on objects, the selection rectangle and the outline of the selection (04 §9.1-9.3). The overhang colours are in the
// shader (materials.js), the brackets of the selection in viewport.js.
import * as THREE from 'three';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { pref } from '../core/prefs.js';
import { el } from '../ui/index.js';
import { brighten, rgba } from './materials.js';
import { view } from './viewport.js';

let labels = null, frame = null;
/** Draws the dashed rectangle from a to b, [x, y] each; without them it goes. */
export function drawRectangle(a, b) {
  frame.hidden = !a;
  if (a) Object.assign(frame.style, { left: `${Math.min(a[0], b[0])}px`, top: `${Math.min(a[1], b[1])}px`, width: `${Math.abs(a[0] - b[0])}px`, height: `${Math.abs(a[1] - b[1])}px` });
}

const byObject = () => { const own = [S.cfg.print.print_sequence].flat()[0]; return own === 'by object'; };
/** Every copy on the plate on show: { object, instance, text, order, selected } */
export function labelsOf(objects, plate, selected, sequence = false) {
  let n = 0;
  return objects.flatMap((o) => o.instances.map((i, k) => ({ object: o.id, instance: i.id, plate: i.plate, box: i, text: o.name + (o.instances.length > 1 ? ` (${k + 1})` : ''), order: sequence && i.plate === plate ? ++n : 0, selected: selected.some((s) => s.object === o.id && s.instance === i.id && !s.volume) }))).filter((l) => l.plate === plate);
}
let drawn = '';
function draw() {
  const on = pref('show_labels') && S.tab === 'prepare' && S.tool === 'none' && !view.assembly;
  labels.hidden = !on;
  if (!on) return;
  const all = labelsOf(S.objects, S.plate, S.selected, byObject()), key = JSON.stringify(all.map((l) => [l.text, l.order, l.selected]));
  if (key !== drawn) { drawn = key; labels.replaceChildren(...all.map((l) => el('div', { class: `vs-cv-label${l.selected ? ' vs-cv-picked' : ''}` }, el('span', {}, l.text), l.order ? el('span', { class: 'vs-cv-order' }, `${tr('Sequence')}#: ${l.order}`) : null))); }
  const back = view.cam.back;
  all.forEach((l, i) => {
    const box = view.boxOf([l]), c = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()), [x, y, front] = view.project(c.toArray()), node = labels.children[i];
    node.hidden = !front || x < 0 || y < 0 || x > view.cam.width || y > view.cam.height;
    node.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    node.style.zIndex = String(Math.round(c.dot(back)) + (l.selected ? 100000 : 0));
  });
}

// The outline: the far sides of a copy that is a little bigger show around the model, plus its sharp edges.
const edges = new WeakMap(), OUT = `
uniform vec2 size; uniform float width;
void main() { vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); vec4 q = projectionMatrix * modelViewMatrix * vec4(position + normal, 1.0); vec2 way = q.xy / q.w - p.xy / p.w; p.xy += normalize(way * size + 1e-9) / size * width * 2.0 * p.w; gl_Position = p; }`;
function outline() {
  const group = view.layer('overlay');
  for (const m of group.children) m.material.dispose();
  group.clear();
  if (!pref('show_outline') || S.tab !== 'prepare') { view.request(); return; }
  for (const s of S.selected) for (const mesh of view.instance(s.object, s.instance)?.children ?? []) {
    if (!mesh.userData.volume || (s.volume && s.volume !== mesh.userData.volume)) continue;
    let own = edges.get(mesh.geometry);
    if (!own) { const g = mesh.geometry.clone(), lines = new THREE.EdgesGeometry(mesh.geometry, 40); g.computeVertexNormals(); own = { hull: g, lines }; edges.set(mesh.geometry, own); mesh.geometry.addEventListener('dispose', () => { g.dispose(); lines.dispose(); }); }
    const [r, g, b] = brighten(rgba(S.es.colors[0])), color = new THREE.Color(0.2126 * r + 0.7152 * g + 0.0722 * b > 0.75 ? '#1C2A35' : '#FCFCFC');
    const hull = new THREE.Mesh(own.hull, new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { size: { value: new THREE.Vector2(view.cam.width, view.cam.height) }, width: { value: 2 }, color: { value: color } }, vertexShader: OUT, fragmentShader: 'uniform vec3 color; void main() { gl_FragColor = vec4(color, 1.0); }' })), lines = new THREE.LineSegments(own.lines, new THREE.LineBasicMaterial({ color }));
    for (const m of [hull, lines]) { m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false; m.matrixWorld = mesh.matrixWorld; m.raycast = () => {}; group.add(m); } // the same matrix: it goes along with a drag
  }
  view.request();
}

export function mount(host) {
  labels = el('div', { class: 'vs-cv-labels', 'aria-hidden': 'true' });
  frame = el('div', { class: 'vs-cv-rectangle', hidden: true });
  host.prepend(labels, frame);
  for (const name of ['view', 'job', 'selection', 'tool', 'tab']) on(name, draw);
  on('models', outline);
  on('prefs', ({ key }) => { if (key === 'show_labels') { draw(); view.request(); } if (key === 'show_outline') outline(); });
}
