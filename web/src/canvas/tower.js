// The prime towers: see-through blocks with a stripe for each filament, one solid block once the plate is sliced
// (GLVolumeCollection::load_wipe_tower_preview). They are chosen and dragged like a model, but are none: nothing else can be done to them.
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { S } from '../state.js';
import { select } from '../core/actions.js';
import { emit, on } from '../core/bus.js';
import { moveTower, primeTowers } from '../core/plates.js';
import { fresh } from '../core/slicing.js';
import { lookOf, modelMaterial } from './materials.js';
import { bed } from './plates.js';
import { corners, view } from './viewport.js';

const PAINTING = ['support', 'seam', 'fuzzy', 'color'], EDGE = 0.5, MARGIN = 1; // width of a line; WIPE_TOWER_MARGIN
const group = new THREE.Group(), marks = new LineMaterial({ color: '#FFFFFF', linewidth: 2 });
let towers = [], picked = null, moved = null; // picked: the plate whose tower is chosen; moved: { x, y } while it is not where the engine has it
const shown = () => S.tab === 'prepare' && !PAINTING.includes(S.tool) && !view.assembly;
const placeOf = (t) => (moved && t.plate === picked ? moved : t);
export const pickedTower = () => (picked !== null && towers.some((t) => t.plate === picked) ? picked : null);

/** The tower with its ribs and brim as the slice made it. */
function shapeOf({ points, faces }) {
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(Float32Array.from(points), 3)).setIndex(faces), flat = g.toNonIndexed(); // each face by itself: edges stay sharp
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}
function draw() {
  for (const m of group.children) { m.geometry.dispose(); if (m.material !== marks) m.material.dispose(); }
  group.clear();
  group.visible = shown();
  if (group.visible) for (const t of towers) if (t.plate < S.plates.length) {
    const [ox, oy] = view.plateOrigin(t.plate), { x, y } = placeOf(t), colors = t.filaments.map((f) => S.es.colors[f - 1] ?? S.es.colors[0]);
    const solid = (geometry, color) => { const [r, g, b] = lookOf({ color }), m = new THREE.Mesh(geometry, modelMaterial({ color: [r, g, b, 1], slope: false })); m.position.set(ox + x, oy + y, 0); group.add(m); };
    const block = (w, d, h, dx, dy, color, see) => { const [r, g, b] = lookOf({ color }), m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), modelMaterial({ color: [r, g, b, see ? 0.66 : 1], slope: false })); m.position.set(ox + x + dx + w / 2, oy + y + dy + d / 2, h / 2); group.add(m); };
    if (t.mesh) solid(shapeOf(t.mesh), colors[0]); else if (t.sliced) { block(t.width, t.depth, t.height, 0, 0, colors[0]); if (t.brim > 0) block(t.width + 2 * t.brim, t.depth + 2 * t.brim, 0.2, -t.brim, -t.brim, colors[0]); } else colors.forEach((c, n) => block(t.width, t.depth / colors.length, t.height, 0, (n * t.depth) / colors.length, c, true));
    if (t.plate === picked && S.tool === 'none') group.add(new LineSegments2(new LineSegmentsGeometry().setPositions(corners({ min: [ox + x, oy + y, 0], max: [ox + x + t.width, oy + y + t.depth, t.height] })), marks));
  }
  group.updateMatrixWorld(true);
  view.request();
}

let timer = 0, asked = 0;
/** Asks for them soon: the engine needs a moment for each. Not while it slices; the end of the slice asks again. */
function later() { clearTimeout(timer); timer = setTimeout(load, 100); }
async function load() {
  if (S.phase === 'slicing' || !S.printerReady || !S.es) return;
  const mine = ++asked;
  try {
    const now = S.objects.length ? await primeTowers() : [];
    if (mine !== asked) return;
    towers = now.map((t) => ({ ...t, ...fresh(t.plate)?.tower })); // the engine keeps only the last slice
    if (pickedTower() === null) picked = null;
  } catch (e) { if (e.code !== 'busy' && e.code !== 'canceled') console.warn('prime tower', e); return; }
  draw();
  if (picked !== null) emit('selection');
}
export const towersNow = () => towers.map((t) => ({ ...t, ...placeOf(t) }));

/** A THREE.Ray → { plate, point: Vector3, distance } of the nearest tower, or null */
export function hitTower(ray) {
  let best = null;
  if (shown()) for (const t of towers) {
    const [ox, oy] = view.plateOrigin(t.plate), { x, y } = placeOf(t), point = ray.intersectBox(new THREE.Box3(new THREE.Vector3(ox + x, oy + y, 0), new THREE.Vector3(ox + x + t.width, oy + y + t.depth, t.height)), new THREE.Vector3()), distance = point?.distanceTo(ray.origin);
    if (point && (!best || distance < best.distance)) best = { plate: t.plate, point, distance };
  }
  return best;
}
/** Chooses the tower of a plate, or none; it is never chosen together with models. */
export function pickTower(plate) {
  if (plate === picked) return;
  picked = plate; moved = null;
  if (plate !== null && S.selected.length) select([]); else emit('selection');
  draw();
}
/** Moves the chosen one on the screen, in mm from where the engine has it, and keeps it on the plate. */
export function shiftTower(dx, dy) {
  const t = towers.find((o) => o.plate === picked), b = bed();
  if (!t) return; // it went meanwhile
  const edge = t.sliced ? t.brim + MARGIN : t.brim + EDGE, keep = (v, from, size, own) => Math.max(from + edge, Math.min(from + size - edge - own, v));
  moved = { x: keep(t.x + dx, b.x, b.w, t.width), y: keep(t.y + dy, b.y, b.d, t.depth) };
  draw();
}
/** Its box in the scene where the engine has it, { min, max }, or null. */
export function towerBox() {
  const t = towers.find((o) => o.plate === picked);
  if (!t || t.plate >= S.plates.length) return null;
  const [ox, oy] = view.plateOrigin(t.plate);
  return { min: [ox + t.x, oy + t.y, 0], max: [ox + t.x + t.width, oy + t.y + t.depth, t.height] };
}
/** How far it is from there on the screen. */
export const towerShift = () => { const t = towers.find((o) => o.plate === picked); return moved && t ? [moved.x - t.x, moved.y - t.y] : [0, 0]; };
/** Tells the engine; name: the step of undo. back: it was let go for nothing. */
export async function dropTower(name = 'Move Object', back = false) {
  const to = moved, plate = picked, t = towers.find((o) => o.plate === plate);
  if (!to || !t) return false;
  if (back || (Math.abs(to.x - t.x) < 1e-3 && Math.abs(to.y - t.y) < 1e-3)) { moved = null; draw(); return false; }
  const ok = await moveTower(plate, to.x, to.y, name);
  if (ok) Object.assign(t, to, { sliced: false, mesh: null }); // until the engine has been asked again
  if (moved === to) moved = null;
  draw();
  if (picked === plate) emit('selection'); // an open Move tool goes along
  return ok;
}

export function mount() {
  view.layer('tower').add(group);
  on('job', later); on('result', later);
  on('selection', () => { if (S.selected.length) pickTower(null); });
  on('tab', () => pickTower(null));
  let slicing = false;
  on('state', () => { const now = S.phase === 'slicing'; if (slicing && !now) later(); slicing = now; });
  for (const name of ['job', 'plate', 'tab', 'tool', 'theme', 'assembly', 'printer']) on(name, draw);
}
