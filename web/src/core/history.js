// Undo, redo, and whether the project has changes that are not in its file. As in the program a step holds models, plates
// and the selection, never the settings of printer, filament and process.
import { S } from '../state.js';
import { run } from './actions-registry.js';
import { emit, on } from './bus.js';
import { engine } from './engine.js';
import { queued, readConfig, readObjects, readPresets, repaint } from './queue.js';
import { syncPrinter, syncSlot } from './presets.js';
import { checkPurpose } from './purpose.js';
import { saveSoon } from './session.js';
import { cancel, markStale, rescue } from './slicing.js';

// ---- is it as in the file? ------------------------------------------------------------------------

// Steps from where the project was opened. The saved place can be reached again by undo, until another change covers it.
let at = 0, saved = 0, kept = '';
/** The settings a project holds (ProjectDirtyStateManager). */
function settings() {
  if (!S.es) return '';
  const unsaved = Object.entries(S.es.dirty).map(([scope, { changed }]) => changed.map((k) => [k, S.cfg[scope]?.[k]]));
  return JSON.stringify([unsaved, S.es.printer.name, S.es.print, S.es.filaments, S.es.colors, S.cfg.project]);
}
/** Models or plates changed since the project was opened or saved. Settings alone are no reason to ask about saving, as in the program. */
export const modelsChanged = () => at !== saved && Boolean(S.objects.length || S.project.name);
function look() {
  const empty = !S.objects.length && !S.project.name; // no project yet, whatever was set
  if (empty) kept = settings();
  const dirty = !empty && (at !== saved || settings() !== kept);
  if (dirty === S.project.dirty) return;
  S.project.dirty = dirty;
  emit('dirty');
}
on('job', ({ what }) => { if (what.includes('config') || what.includes('presets')) look(); });
/** A change of models or plates was made: one step. */
export function recorded() { if (saved > at) saved = NaN; at++; look(); }
/** Where the project stands now, for clean() after a file was written: changes made meanwhile are not in it. */
export const place = () => ({ at, kept: settings() });
/** The project is as in its file: saved, opened or new. */
export function clean(now = place()) { saved = now.at; kept = now.kept; look(); }
/** Something changed that is no step of undo. */
export function touched() { saved = NaN; look(); }

// ---- the steps ------------------------------------------------------------------------------------

let done = [], undone = []; // of each step in the engine: the plates it changed
const MOST = 40; // so many the engine keeps
let tool = null;            // an open tool with steps of its own: { name, at, undo, redo, done, undone }
/** What was selected before the command itself emptied the selection: that is what undo brings back. */
const chosen = () => ({ selected: S.selected, kind: S.selKind, layers: S.layers ?? null });
let known = chosen(), left = null;
on('selection', () => { if (S.selected.length < known.selected.length) { left = known; queueMicrotask(() => { left = null; }); } known = chosen(); });
export const picked = () => left ?? chosen();

/** A step was taken by core/queue.js. */
export function stepped(plates) { done.push(plates); if (done.length > MOST) done.shift(); undone = []; }
export const toolOpen = () => Boolean(tool);
/** The engine is a new one: it knows no steps. */
export function forgetSteps() { done = []; undone = []; tool = null; if (S.es) S.es.undo = S.es.redo = 0; }
/** The project is another one: nothing leads back to the one before. Inside an action only. */
export async function clearSteps() {
  if (tool) await engine.call('end_tool', {}).catch(() => {});
  for (let n = (await engine.call('history')).undo.length; n > 0; n--) await engine.call('drop_snapshot');
  await engine.call('drop_redo');
  forgetSteps();
}

export const canUndo = () => Boolean(S.es?.undo || tool?.undo);
export const canRedo = () => Boolean(S.es?.redo || tool?.redo);
export const undo = () => step('undo', -1);
export const redo = () => step('redo', 1);

/** Models and settings on each plate, to see what a step changed there. */
const marks = () => S.plates.map((_, plate) => JSON.stringify([S.plateInfo?.[plate]?.values, S.plateInfo?.[plate]?.gcodes, S.objects.flatMap((o) => {
  const on = o.instances.filter((i) => i.plate === plate).map((i) => [i.id, i.matrix, i.printable]);
  return on.length ? [[o.id, on, o.config, o.height_ranges, o.variable_height, o.volumes.map((v) => [v.id, v.type, v.config, v.matrix, v.triangles, v.painted])]] : [];
})]));

/** The answer is false when there was nothing to go back to. */
function step(name, by) {
  return queued(async () => {
    if (S.phase === 'slicing') await cancel();
    let close = '';
    if (tool && !S.es[name] && tool[name]) { close = S.tool; await end(); } // before the first step of a tool: it closes, as in the program
    await rescue();
    const before = marks(), step = await engine.call(name, { details: true, selection: picked() });
    if (!step.done) return false;
    const plates = (name === 'undo' ? done : undone).pop();
    (name === 'undo' ? undone : done).push(plates ?? 'all');
    repaint();
    const all = step.scope === 'all';
    if (all) { await readConfig(); syncPrinter(); syncSlot(); }
    const was = step.selection, had = JSON.stringify(chosen());
    if (was?.selected) { S.selected = was.selected; S.selKind = was.kind; S.layers = was.layers; }
    await readObjects(); // it tells when something of the selection is not there
    if (was?.selected && was.selected.length === S.selected.length && JSON.stringify(chosen()) !== had) emit('selection');
    if (all) await readPresets();
    if (!S.project.name && S.objects.length) S.project.name = S.objects[0].name;
    if (all) checkPurpose();
    at += by;
    look();
    let changed = S.plates.map((_, n) => n);
    if (S.plates.length !== before.length) S.results = {}; else {
      const now = marks();
      if (!all && Array.isArray(plates)) changed = changed.filter((n) => plates.includes(n) || now[n] !== before[n]);
      markStale(changed);
    }
    emit('job', { what: ['objects', 'plates', ...(all ? ['config', 'presets'] : [])], plates: changed });
    saveSoon();
    if (close && S.tool === close) run(`tool.${close}`);
    return true;
  }, { stops: true });
}

// ---- inside a tool --------------------------------------------------------------------------------

/** Tools whose steps become one when they are left: wants_enter_leave_snapshots() and get_action_snapshot_name() of the program. */
const NAMES = { support: 'Paint-on supports editing', seam: 'Paint-on seam editing', color: 'Color painting editing', fuzzy: 'Paint-on fuzzy skin editing', cut: 'Cut gizmo editing', text: 'Embossing actions', svg: 'SVG actions', brim_ears: 'Gizmo action', measure: 'Gizmo action', assemble: 'Gizmo action' };
async function counts() { const h = await engine.call('history'); S.es.undo = h.undo.length; S.es.redo = h.redo.length; emit('state'); }
async function begin(id) {
  tool = { name: NAMES[id], at, undo: S.es.undo, redo: S.es.redo, done, undone };
  done = []; undone = [];
  await engine.call('begin_tool', { selection: picked() });
  await counts();
}
async function end() {
  const t = tool, inside = done;
  tool = null;
  const { changed } = await engine.call('end_tool', { name: t.name });
  ({ done, undone } = t);
  if (changed) stepped(inside.includes('all') ? 'all' : [...new Set(inside.flat())]);
  if (saved > t.at) saved = changed && saved === at ? t.at + 1 : NaN; // saved with the tool open
  at = t.at + (changed ? 1 : 0);
  look();
  await counts();
}
on('tool', ({ id }) => { if (tool || id in NAMES) queued(async () => { if (tool) await end(); if (id in NAMES && S.tool === id && S.es) await begin(id); }, { stops: true }); });
