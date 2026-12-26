// What the preview shows now and every change of it. Legend, sliders, windows and the 3D drawing read `now` and S.preview and
// draw on the event 'preview' { what: 'result' | 'layers' | 'step' | 'type' | 'visible' | 'fold' | 'gcode' | 'stats' | 'ticks' }.
import { S } from '../state.js';
import { emit, on } from '../core/bus.js';
import { readGcodes, setGcodes } from '../core/plate-gcode.js';
import { fresh, result as last } from '../core/slicing.js';
import { Paths, layerOf, readGcode } from './data.js';

const P = Object.assign(S.preview, {
  low: 0, high: 0,           // layers shown, from 0
  hidden: new Set(), options: new Set(['seams']),
  marker: false,             // the nozzle appears when the moves slider leaves its end for the first time
  unfolded: false, profile: false, // position window
  stats: false,              // "All Plates" is chosen in the plate list
});
export const now = {
  result: null, plate: 0, paths: null, // null while there is no true result
  zs: [], ends: [],          // heights of the layers and time at their end: the sliders keep them when a result gets old
  steps: { first: 0, ends: [] },
  ticks: [],                 // pauses, filament changes and other G-code on the slider: { layer, type, extruder, color, extra }, from the bottom
};
let oneValue = 0; // the layer of the one-layer mode, kept while it is off

export const lastLayer = () => Math.max(0, now.zs.length - 1);
export const lastStep = () => Math.max(0, now.steps.ends.length - 1);
/** The last move that is drawn, or -1. */
export const currentMove = () => now.steps.ends[P.step] ?? -1;
export const atEnd = () => P.step >= lastStep();
/** A seam has no values of its own: other views show the move before it (GCodeViewer.cpp:325). */
export const shownMove = () => { const i = currentMove(); return i > 0 && P.type !== 'FeatureType' && now.paths?.moves.type[i] === 3 ? i - 1 : i; };
const tell = (what) => emit('preview', { what });

/** Counts the steps again. to: 'end' (or the start, when it was there), or null: stay on the same move. */
function count(to) {
  const move = currentMove(), start = P.step === 0 && now.steps.ends.length > 1;
  now.steps = now.paths ? now.paths.steps(P.low, P.high, P) : { first: 0, ends: [] };
  const { ends } = now.steps;
  if (to === 'end') P.step = start ? 0 : lastStep();
  else { let k = 0; while (k < ends.length - 1 && ends[k] < move) k++; P.step = k; }
  if (now.paths && !atEnd()) P.marker = true;
}
export function setLayers(low, high) {
  const max = lastLayer(), h = Math.max(0, Math.min(max, high)), l = P.one ? h : Math.max(0, Math.min(h, low));
  if (l === P.low && h === P.high) return;
  Object.assign(P, { low: l, high: h });
  if (P.one) oneValue = h;
  count('end');
  tell('layers');
}
/** Moves the active thumb; the other one is pushed along. */
export function moveActive(layer) {
  const to = Math.max(0, Math.min(lastLayer(), layer));
  if (P.one || P.active === 'high') setLayers(Math.min(P.low, to), to); else setLayers(to, Math.max(P.high, to));
}
export const activeLayer = () => (P.one || P.active === 'high' ? P.high : P.low);
export function setActive(thumb) { if (P.active !== thumb) { P.active = thumb; tell('layers'); } }
export function setStep(step) {
  const to = Math.max(0, Math.min(lastStep(), step));
  if (to === P.step) return;
  P.step = to;
  if (!atEnd()) P.marker = true;
  tell('step');
}
/** One step on or back, over the edge of the layer (05 §12). */
export function stepBy(by) {
  if (by < 0 && P.step === 0 && P.high > 0) { moveTop(P.high - 1); P.step = lastStep(); tell('step'); } else if (by > 0 && atEnd() && P.high < lastLayer()) { moveTop(P.high + 1); P.step = 0; P.marker = true; tell('step'); } else setStep(P.step + by);
}
/** After the mouse has used a slider or a list the keys belong to the 3D view, as in the program. */
export const toView = () => document.getElementById('view').focus({ preventScroll: true });
const moveTop = (to) => setLayers(Math.min(P.low, to), to);

export function setType(id) {
  if (id === 'FeatureType') P.hidden.clear(); // GCodeViewer.cpp reset_visible
  P.folded = false;
  P.type = id;
  count(atEnd() ? 'end' : null);
  tell('type');
}
/** kind: 'hidden' with the id of a role, 'options' with the id of an option. */
export function toggle(kind, id) {
  const end = atEnd();
  if (!P[kind].delete(id)) P[kind].add(id);
  count(null);
  if (kind === 'options' && end) P.step = lastStep(); // roles keep the place, as in the program
  if (now.paths && !atEnd()) P.marker = true;
  tell('visible');
}
export function fold(on = !P.folded) { P.folded = on; tell('fold'); }
export function unfold(key, on = !P[key]) { P[key] = on; tell('step'); }

/** IMSlider.cpp:441: back to the layer of last time, first to the middle; a chosen upper layer stays. */
export function switchOneLayer(on = !P.one) {
  if (on === P.one) return;
  const max = lastLayer();
  P.one = on;
  if (on) {
    if (P.high === max) P.high = oneValue && oneValue <= max ? oneValue : Math.floor(max / 2);
    P.low = oneValue = P.high;
  } else { oneValue = P.high; P.low = 0; P.high = max; }
  count('end');
  tell('layers');
}

// ---- what happens at a layer ----------------------------------------------------------------------

let kept = null, mine = false; // kept: a result that only such a change made old. It stays on show until the next slice, as in the program
export const tickAt = (layer) => now.ticks.find((t) => t.layer === layer) ?? null;
/** What lies above the last layer is not shown, and goes with the next change (Preview::check_layers_slider_values). */
function placeTicks(items) {
  now.ticks = items.map(({ z, ...item }) => ({ ...item, layer: layerOf(now.zs, z) })).filter((t) => t.layer >= 0).filter((t, k, all) => all.findLast((x) => x.layer === t.layer) === t);
  tell('ticks');
}
async function readTicks(paths) {
  if (S.project.only) { placeTicks([]); return; } // a file that is only looked at
  const items = await readGcodes(now.plate).catch(() => null); // another slice has begun, or the plate is gone: then this result goes, too
  if (items && paths === now.paths) placeTicks(items);
}
/** Puts something at a layer, in the place of what is there; tick null takes it away. name: of the step of undo. */
export async function setTick(name, layer, tick) {
  const shown = now.result, items = now.ticks.filter((t) => t.layer !== layer);
  if (!shown) return false;
  if (tick) items.push({ extruder: 1, color: '', extra: '', ...tick, layer });
  // The engine's layers are doubles, ours were floats: without the noise behind the fifth digit.
  const list = items.sort((a, b) => a.layer - b.layer).map(({ layer: l, ...item }) => ({ z: Number(now.zs[l].toFixed(5)), ...item }));
  kept = shown;
  let done = false;
  try { done = await setGcodes(name, list, now.plate, () => { mine = true; }); } finally { mine = false; }
  if (done && now.result === shown) placeTicks(done.items);
  return Boolean(done);
}

/** The G-code text of what is shown, read once: { bytes, lines }, or null while it is read. */
async function read(paths, result) {
  const gcode = await readGcode(await result.gcode(), () => new Promise((r) => setTimeout(r)));
  if (paths !== now.paths) return;
  paths.gcode = gcode;
  tell('gcode');
}
function open(result) {
  const before = { low: now.zs[P.low], high: now.zs[P.high], top: now.zs.at(-1), atLow: P.low === 0, atHigh: P.high >= lastLayer(), was: now.zs.length > 0 };
  const paths = new Paths(result, S.es?.colors ?? []);
  Object.assign(now, { result, plate: S.plate, paths, zs: [...paths.zs], ends: paths.ends, ticks: [] });
  const many = paths.filaments.length > 1;
  if (many) P.type = 'ColorPrint'; else if (P.type === 'ColorPrint') P.type = 'FeatureType';
  // GUI_Preview.cpp:541: all layers when the height is another one, else each thumb keeps its height.
  const at = (z) => { const k = now.zs.findIndex((v) => Math.abs(v - z) < 1e-4); return k < 0 ? null : k; }, all = !before.was || Math.abs(before.top - now.zs.at(-1)) > 1e-4;
  P.low = all || before.atLow ? 0 : at(before.low) ?? 0;
  P.high = all || before.atHigh ? lastLayer() : at(before.high) ?? lastLayer();
  if (all) P.one = false;
  if (P.one) P.low = P.high;
  P.marker = false;
  now.steps = { first: 0, ends: [] };
  P.step = 0;
  count('end');
  tell('result');
  read(paths, result).catch((e) => console.warn('G-code', e));
  readTicks(paths).catch((e) => console.warn('ticks', e));
}
/** Shows the result of the current plate; one that is no longer true disappears, as in the program. */
export function refresh() {
  if (S.tab !== 'preview') { if (now.result?.stale) close(); return; } // what is built stays for coming back
  const result = fresh() ?? (kept && kept === last() ? kept : null);
  if (!result?.moves.type) { if (now.paths) close(); return; }
  if (result !== now.result || now.plate !== S.plate) open(result);
}
function close() { kept = null; Object.assign(now, { result: null, paths: null }); tell('result'); }

on('job', ({ plates }) => { if (!mine && plates.includes(now.plate)) kept = null; });
for (const name of ['slicing', 'tab']) on(name, () => { kept = null; });
for (const name of ['job', 'result', 'plate', 'tab', 'state']) on(name, refresh);
