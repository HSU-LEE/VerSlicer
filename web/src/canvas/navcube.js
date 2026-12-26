// The navigation cube with its 26 zones (ImGuizmo::ViewManipulate, GLCanvas3D::_render_3d_navigator; 04 §8.2).
// Drawn on a canvas of its own, seen from where the camera is, without perspective.
import * as THREE from 'three';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { pref } from '../core/prefs.js';
import { el } from '../ui/index.js';
import { cameraNow, orbit, turnTo } from './camera.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), EDGE = [[0, 0.25], [0.25, 0.75], [0.75, 1]];
// n: where the face looks; r, u: to the right and up for somebody who looks at it; its words
export const FACES = [
  { n: V(0, -1, 0), r: V(1, 0, 0), u: V(0, 0, 1), label: () => tr('Front') }, { n: V(0, 1, 0), r: V(-1, 0, 0), u: V(0, 0, 1), label: () => tr('Back') },
  { n: V(0, 0, 1), r: V(1, 0, 0), u: V(0, 1, 0), label: () => tr('Top') }, { n: V(0, 0, -1), r: V(1, 0, 0), u: V(0, -1, 0), label: () => tr('Bottom') },
  { n: V(-1, 0, 0), r: V(0, -1, 0), u: V(0, 0, 1), label: () => tr('Left', 'Camera') }, { n: V(1, 0, 0), r: V(0, 1, 0), u: V(0, 0, 1), label: () => tr('Right', 'Camera') },
];
/** The way to look from for a zone of a face: i, j from 0 to 2, to the right and up. */
export const wayOf = ({ n, r, u }, i, j) => n.clone().addScaledVector(r, i - 1).addScaledVector(u, j - 1);
/** The zone under a place of the cube, -1 … 1 with y up; turn: the camera's. { face, i, j, way } or null */
export function zoneAt(x, y, turn) {
  const back = V(0, 0, 1).applyQuaternion(turn), right = V(1, 0, 0).applyQuaternion(turn), up = V(0, 1, 0).applyQuaternion(turn);
  const eye = right.multiplyScalar(x).addScaledVector(up, y).addScaledVector(back, 3);
  for (const face of FACES) {
    const facing = face.n.dot(back);
    if (facing <= 1e-6) continue;
    const p = eye.clone().addScaledVector(back, -(eye.dot(face.n) - 0.5) / facing), a = p.dot(face.r) + 0.5, b = p.dot(face.u) + 0.5;
    if (a < 0 || a > 1 || b < 0 || b > 1) continue;
    const at = (v) => (v < 0.25 ? 0 : v < 0.75 ? 1 : 2), i = at(a), j = at(b);
    return { face, i, j, way: wayOf(face, i, j) };
  }
  return null;
}
/** Up for a view from this way: along Z, seen from above or below along Y (the back of the plate, or its front). */
export const upFor = (way) => (Math.abs(way.z) > 0.99 * way.length() ? V(0, Math.sign(way.z), 0) : V(0, 0, 1));

let canvas = null, over = null, dragged = null;
const css = (name) => getComputedStyle(canvas).getPropertyValue(name).trim();
function draw() {
  const cam = cameraNow();
  if (!canvas || canvas.hidden || !cam) return;
  const size = canvas.clientWidth, k = Math.min(3, devicePixelRatio || 1), g = canvas.getContext('2d'), dark = S.theme === 'dark';
  if (canvas.width !== Math.round(size * k)) canvas.width = canvas.height = Math.round(size * k);
  const right = cam.right, up = cam.up, back = cam.back, at = (p) => [(0.5 + p.dot(right) / 2) * size, (0.5 - p.dot(up) / 2) * size];
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, size, size);
  const paper = dark ? '#3B3B3B' : '#C4C4C4', ink = dark ? '#E0E0E0' : '#333333';
  const hot = dragged ? null : over, hits = (face, i, j) => hot && wayOf(face, i, j).distanceTo(hot.way) < 1e-6;
  for (const face of FACES) {
    if (face.n.dot(back) <= 1e-6) continue;
    const point = (a, b) => at(face.n.clone().multiplyScalar(0.5).addScaledVector(face.r, a - 0.5).addScaledVector(face.u, b - 0.5));
    const area = (a0, a1, b0, b1, color) => { g.fillStyle = color; g.beginPath(); g.moveTo(...point(a0, b0)); g.lineTo(...point(a1, b0)); g.lineTo(...point(a1, b1)); g.lineTo(...point(a0, b1)); g.closePath(); g.fill(); };
    if (!face.n.z) area(0, 1, 0, 1, paper); // only above and below do the nine fields show as fine lines
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { if (face.n.z) area(...EDGE[i], ...EDGE[j], paper); if (hits(face, i, j)) area(...EDGE[i], ...EDGE[j], 'rgba(240, 160, 96, .5)'); }
    const [cx, cy] = point(0.5, 0.5), [rx, ry] = point(1.5, 0.5), [ux, uy] = point(0.5, 1.5);
    g.save();
    g.transform((rx - cx) / size * 2, (ry - cy) / size * 2, -(ux - cx) / size * 2, -(uy - cy) / size * 2, cx, cy); // 1 unit of the face: half the picture
    g.fillStyle = ink; g.font = `13px ${css('--vs-font')}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(face.label(), 0, 1);
    g.restore();
  }
  const corner = V(-0.5, -0.5, -0.5);
  g.translate(0.5, 0.5);
  g.font = `13px ${css('--vs-font')}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3;
  // An axis is faint when both faces beside it look away.
  for (const [name, axis, beside, color] of [['Y', V(0, 1, 0), [V(-1, 0, 0), V(0, 0, -1)], '--vs-y'], ['Z', V(0, 0, 1), [V(-1, 0, 0), V(0, -1, 0)], '--vs-z'], ['X', V(1, 0, 0), [V(0, -1, 0), V(0, 0, -1)], '--vs-x']]) {
    g.globalAlpha = beside.some((n) => n.dot(back) > 1e-6) ? 1 : 0.35;
    g.strokeStyle = g.fillStyle = css(color);
    g.beginPath(); g.moveTo(...at(corner)); g.lineTo(...at(corner.clone().add(axis))); g.stroke();
    g.fillText(name, ...at(corner.clone().addScaledVector(axis, 1.2)));
  }
  g.globalAlpha = 1;
}
const go = (way) => turnTo(way, upFor(way), [way.x, way.y, way.z].filter((c) => Math.abs(c) > 0.5).length === 1);

export function mount(host) {
  canvas = el('canvas', { class: 'vs-cv-cube', tabindex: '0', role: 'img', 'aria-label': tr('3D Navigator') });
  host.append(canvas);
  const place = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2]; };
  const look = (e) => { const cam = cameraNow(); over = cam && zoneAt(...place(e), cam.turn); draw(); };
  canvas.addEventListener('pointerdown', (e) => { if (e.button) return; look(e); if (!over) return; dragged = null; canvas.setPointerCapture(e.pointerId); canvas.dataset.down = `${e.clientX},${e.clientY}`; });
  canvas.addEventListener('pointermove', (e) => {
    if (!canvas.dataset.down) { look(e); return; }
    const [x, y] = canvas.dataset.down.split(',').map(Number), from = dragged ?? { x, y };
    if (!dragged && Math.hypot(e.clientX - x, e.clientY - y) < 2) return;
    orbit((e.clientX - from.x) * 0.01, (e.clientY - from.y) * 0.01);
    dragged = { x: e.clientX, y: e.clientY };
  });
  const lift = (e) => { const click = canvas.dataset.down && !dragged && e.type === 'pointerup'; delete canvas.dataset.down; dragged = null; if (click && over) go(over.way); if (e.pointerType === 'touch') over = null; draw(); };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('pointerleave', () => { if (!canvas.dataset.down) { over = null; draw(); } });
  canvas.addEventListener('keydown', (e) => { const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (by) { e.preventDefault(); e.stopPropagation(); orbit(by[0] * Math.PI / 12, by[1] * Math.PI / 12); } });
  const show = () => { canvas.hidden = !pref('show_3d_navigator'); host.classList.toggle('vs-cv-nocube', canvas.hidden); draw(); };
  on('view', draw); on('theme', draw); on('prefs', show);
  document.fonts?.ready.then(draw);
  show();
}
