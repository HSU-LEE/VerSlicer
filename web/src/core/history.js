// Undo, redo, and whether the project has changes that are not in its file.
import { S } from '../state.js';
import { emit } from './bus.js';
import { engine } from './engine.js';
import { queued, readConfig, readObjects, readPresets, repaint } from './queue.js';
import { syncPrinter, syncSlot } from './presets.js';
import { checkPurpose } from './purpose.js';
import { saveSoon } from './session.js';
import { cancel, markStale } from './slicing.js';

// Steps from where the project was opened. The saved place can be reached again by undo, until another change covers it.
let at = 0, saved = 0;
function look() {
  const dirty = at !== saved && Boolean(S.objects.length || S.project.name); // an empty page is no project yet, whatever was set
  if (dirty === S.project.dirty) return;
  S.project.dirty = dirty;
  emit('dirty');
}
/** A change was made. */
export function recorded() { if (saved > at) saved = NaN; at++; look(); }
/** Where the project stands now, for clean() after a file was written: changes made meanwhile are not in it. */
export const place = () => at;
/** The project is as in its file: saved, opened or new. */
export function clean(now = at) { saved = now; look(); }
/** Something changed that is no step of undo. */
export function touched() { saved = NaN; look(); }

export const canUndo = () => Boolean(S.es?.undo) && S.phase !== 'slicing';
export const canRedo = () => Boolean(S.es?.redo) && S.phase !== 'slicing';
export const undo = () => step('undo', -1);
export const redo = () => step('redo', 1);

/** The answer is false when there was nothing to go back to. */
function step(name, by) {
  return queued(async () => {
    if (S.phase === 'slicing') await cancel();
    const plates = S.plates.length;
    if (!await engine.call(name)) return false;
    repaint();
    await readConfig(); syncPrinter(); syncSlot(); await readObjects(); await readPresets();
    if (!S.project.name && S.objects.length) S.project.name = S.objects[0].name;
    checkPurpose();
    at += by;
    look();
    if (S.plates.length !== plates) S.results = {}; else markStale('all');
    emit('job', { what: ['objects', 'config', 'plates', 'presets'], plates: S.plates.map((_, i) => i) });
    saveSoon();
    return true;
  }, { stops: true });
}
