// The job is kept on this device: soon after a change, at the latest 5 s after the first one that is not kept yet.
import { S } from '../state.js';
import { t } from '../i18n.js';
import { store } from '../store.js';
import { emit, question } from './bus.js';
import { engine } from './engine.js';
import { forgetMeshes, friendly, isDead, isReviving, queued, readConfig, readObjects, readPresets, revive, settled } from './queue.js';
import { openPending } from './files.js';
import { recorded } from './history.js';
import { lockedPlates, lockPlates } from './plates.js';
import { choosePrinter, syncPrinter } from './presets.js';
import { cancel, renumbered } from './slicing.js';

let timer, unsavedSince = 0;
export function saveSoon() {
  unsavedSince ||= Date.now();
  clearTimeout(timer);
  timer = setTimeout(saveNow, Math.max(0, Math.min(1500, unsavedSince + 5000 - Date.now())));
}
export async function saveNow() {
  clearTimeout(timer);
  if (!unsavedSince) return;
  if (S.phase === 'slicing' || isReviving()) { timer = setTimeout(saveNow, 1500); return; } // the engine is busy, or still empty
  const since = unsavedSince;
  unsavedSince = 0;
  try {
    const session = await saveSession();
    if (session) await keep(session); else if (last && !S.objects.length) await forgetSession(); // all models deleted: they must not come back
  } catch { unsavedSince = since; } // tried again with the next change
}

let last = null; // this tab's own copy: the stored one is shared by all tabs, and storage can be refused
/** What a new engine starts with. */
export const lastSession = () => last;
export async function keep(session) { if (!session) return; last = session; holdTab(); if (await store.set('session', { ...session, tab }) !== false) S.kept = session.date; }
/** The job is over: nothing to restore. */
export function forgetSession() { last = null; S.recent = null; return dropKept(); }
async function dropKept() { const s = await store.get('session'); if (s && !last && !await openElsewhere(s)) await store.remove('session'); }

// The kept job names its tab, and a tab holds a lock of that name for as long as it is open: nobody else asks about its job or drops it.
const tab = `verslicer-${Date.now()}-${Math.random()}`;
let held = false;
function holdTab() { if (held) return; held = true; globalThis.navigator?.locks?.request(tab, () => new Promise(() => {})).catch(() => {}); }
async function openElsewhere(s) {
  try { return Boolean(s.tab && s.tab !== tab && (await navigator.locks.query()).held.some((l) => l.name === s.tab)); } catch { return false; } // no locks: as if it were the only tab
}

/** Everything needed to rebuild the job in a new engine: models as 3MF, settings as differences. */
export async function saveSession() {
  if (!S.printerReady || !S.objects.length) return null;
  const { objects } = await engine.call('objects');
  if (objects.length !== S.objects.length) return null; // an engine that lost the job must not overwrite it
  const bytes = await engine.send('exportFile', { command: 'export_3mf', path: '/work/session.3mf', args: { gcode: false } });
  return { name: S.project.name, date: Date.now(), dirty: S.project.dirty, handle: S.project.handle, printer: S.printer, print: S.es.print, filaments: S.es.filaments, colors: S.es.colors, bed: S.es.bed_type, diff: unsaved(), purpose: S.purpose, purposeKeys: S.purposeKeys, plate: S.plate, locked: lockedPlates(), slot: S.es.filaments[S.slot] === S.es.filament ? S.slot : Math.max(0, S.es.filaments.indexOf(S.es.filament)), platesOf: objects.map((o) => o.instances.map((i) => i.plate)), bytes };
}
/** The changed settings of the edited presets: { print: { key: value }, filament, printer } */
export const unsaved = () => Object.fromEntries(['print', 'filament', 'printer'].map((scope) => [scope, Object.fromEntries((S.es?.dirty[scope]?.changed ?? []).filter((k) => k in S.cfg[scope]).map((k) => [k, S.cfg[scope][k]]))]));
const setUnsaved = async (diff) => { for (const [scope, values] of Object.entries(diff)) if (Object.keys(values).length) await engine.call('set_options', { scope, values, force: true, keep_plates: true }).catch((e) => console.warn(scope, e.message)); };
/** Gives them to an engine that has no models. */
export async function putBack(diff) { await setUnsaved(diff); await readConfig(); emit('job', { what: ['config'], plates: [] }); }

/** same: the job is the one on the page, so what is selected stays selected. */
export async function restoreSession(s, same = false) {
  await engine.call('select_printer', { name: s.printer.preset }).catch(() => engine.call('select_printer', { name: S.printer.preset })); // an own preset deleted since
  // The file holds everything, also filaments that exist only in a project. What it cannot tell is which of its values
  // are unsaved changes, and of which preset.
  await engine.send('load', { name: 'session.3mf', bytes: s.bytes, args: { as_project: true, restore: true, replace: true, plates_of: s.platesOf ?? [] } });
  const now = await engine.call('state'), presets = await engine.call('presets'), project = await engine.call('config', { scope: 'project' });
  const known = (kind, name) => presets[kind].some((p) => p.name === name), lost = [];
  if (now.print !== s.print) { if (known('print', s.print)) await engine.call('select_print', { name: s.print }); else lost.push(s.print); }
  for (let slot = 0; slot < now.filaments.length; slot++) if (now.filaments[slot] !== s.filaments[slot]) { if (known('filament', s.filaments[slot])) await engine.call('select_filament', { slot, name: s.filaments[slot] }); else lost.push(s.filaments[slot]); }
  S.slot = Math.min(s.slot ?? 0, now.filaments.length - 1); // the unsaved changes below belong to this one
  await engine.call('select_filament', { slot: S.slot });
  await setUnsaved(s.diff);
  await engine.call('set_options', { keep_plates: true, scope: 'project', values: { flush_volumes_matrix: project.flush_volumes_matrix, flush_multiplier: project.flush_multiplier }, force: true }).catch((e) => console.warn(e.message));
  if (lost.length) emit('notice', { level: 'warning', text: t('presetLost', { n: lost.join(', ') }) });
  const { objects } = await engine.call('objects');
  if (!same) lockPlates(s.locked ?? []);
  if (s.plate) await engine.call('set_plate', { plate: s.plate }).catch(() => {});
  S.purpose = s.purpose; S.purposeKeys = s.purposeKeys; S.project.name = s.name; S.project.handle = s.handle ?? null;
  forgetMeshes();
  await readConfig();
  syncPrinter();
  await readPresets();
  if (same) { const ids = renumbered(S.objects, objects); S.selected = S.selected.map((i) => ({ object: ids.get(i.object), instance: ids.get(i.instance), ...(i.volume && { volume: ids.get(i.volume) }) })); }
  await readObjects();
  emit('job', { what: ['objects', 'config', 'plates', 'presets'], plates: S.plates.map((_, i) => i) });
}

/** Opens a kept job; files dropped meanwhile come on top of it. */
export async function openSession(s) {
  const later = S.pending;
  S.pending = null;
  try {
    if (S.printer?.preset !== s.printer.preset || !S.printerReady) await choosePrinter(s.printer.vendor, s.printer.model, s.printer.preset);
    if (!S.printerReady) { S.wantRecent = true; return; }
    S.busy = t('reading', { n: s.name });
    emit('state');
    await queued(async () => {
      if (S.phase === 'slicing') await cancel();
      try { await restoreSession(s); keep(s); S.results = {}; recorded(); emit('restored'); } catch (e) {
        console.warn(e);
        emit('notice', { level: 'error', text: friendly(e) });
        S.recent = null; // this job does not open: do not start the next engine with it either
        if (isDead(e)) await revive(null);
      }
    }, { stops: true });
    S.busy = '';
    emit('state');
  } finally { if (later) S.pending = [...later, ...(S.pending ?? [])]; }
  await openPending();
}
/** Loads the page again and goes on with the same job, without a question. */
export async function keepAndReload() {
  await settled();
  try { await keep(await saveSession()); globalThis.sessionStorage.setItem('vs.goOn', '1'); } catch (e) { console.warn(e); return; }
  S.leaving = true; // no question of the browser: nothing is lost
  const url = new URL(location.href);
  url.searchParams.delete('lang'); // a language in the address counts more than the chosen one
  if (url.href === location.href) location.reload(); else location.replace(url);
}
/** The desktop's question after a crash: "Previous unsaved project detected, do you want to restore it?" A project that was
 *  saved is not asked about: it is among the recent files. "No" drops the kept job, as there. */
export async function offerRestore() {
  const s = await store.get('session');
  let goOn = false;
  try { goOn = Boolean(globalThis.sessionStorage.getItem('vs.goOn')); globalThis.sessionStorage.removeItem('vs.goOn'); } catch { /* storage refused */ }
  if (goOn && s && !S.objects.length) { await openSession(s); S.project.dirty = s.dirty !== false; emit('dirty'); return; }
  if (!s || s.dirty === false || S.objects.length || await openElsewhere(s)) return;
  S.recent = { name: s.name, date: s.date };
  emit('state');
  const yes = await question('restore', S.recent, false);
  if (yes) await openSession(s); else await dropKept();
  S.recent = null;
  emit('state');
}
