// Printers, filaments, processes. Only this file selects presets: select_print and select_filament {name} throw unsaved
// changes away without a word.
import { S, first } from '../state.js';
import { t, tr } from '../i18n.js';
import { prefs, store } from '../store.js';
import { emit, on, question } from './bus.js';
import { EngineError, engine, fetchJson } from './engine.js';
import { openLink } from './links.js';
import { setOptions } from './options.js';
import { pref } from './prefs.js';
import { applyPurpose, forgetPurpose, purposeChanges } from './purpose.js';
import { afterOthers, change, inTurn, queued, readConfig, readObjects, readPresets } from './queue.js';
import { openPending } from './files.js';
import { recorded } from './history.js';
import { openRecent } from './recent.js';
import { saveSoon } from './session.js';
import { cancel, markStale, rescue } from './slicing.js';

/** 'all': every printer of the profiles. 'bbl': Bambu Lab only, as in the desktop program. */
export const BRANDS = 'all';
export const offered = () => (BRANDS === 'bbl' ? S.printers.filter((p) => p.vendor === 'BBL') : S.printers);

export async function loadVendor(id) {
  if (engine.vendors.has(id)) return false;
  const files = await fetchJson(`data/profiles/${encodeURIComponent(id)}.json`).catch((e) => { console.warn(e); throw new EngineError('no_profiles'); });
  await engine.send('vendor', { files });
  engine.vendors.set(id, files);
  return true;
}

// ---- what the profiles say and the engine does not ------------------------------------------------

const indexed = new WeakMap(); // the files of a vendor -> 'filament/<name>' -> profile
function byName(files) {
  if (!indexed.has(files)) indexed.set(files, new Map(Object.values(files).filter((f) => f?.type && f.name).map((f) => [`${f.type}/${f.name}`, f])));
  return indexed.get(files);
}
const makers = new WeakMap(); // profile -> its vendor: the parents of a profile are those of the same vendor, several have a fdm_filament_pla
function profile(type, name, child) {
  for (const vendor of new Set([makers.get(child) ?? S.printer?.vendor, 'OrcaFilamentLibrary', ...engine?.vendors?.keys() ?? []])) {
    const files = engine?.vendors?.get(vendor), found = files && byName(files).get(`${type}/${name}`);
    if (found) { makers.set(found, vendor); return found; }
  }
  return own.get(`${type}/${name}`) ?? null;
}
/** The value of a key in a preset, or in the first of its parents that has one. type: 'filament', 'machine', 'process' or 'machine_model' */
export function profileValue(type, name, key) {
  for (let p = profile(type, name), n = 0; p && n < 20; p = profile(type, p.inherits, p), n++) if (p[key] !== undefined && first(p[key]) !== '') return p[key];
  return null;
}

const own = new Map(); // the visitor's presets, as files: 'machine/<name>' -> { name, inherits, … }
/** From the kept files; also those of vendors that are not loaded yet. */
export function readOwn(files) {
  own.clear();
  for (const [path, text] of Object.entries(files ?? {})) try {
    const type = /\/(filament|machine|process)\/(?:.*\/)?[^/]+\.json$/.exec(path)?.[1], p = type && JSON.parse(text);
    if (p?.name) own.set(`${type}/${p.name}`, { ...p, type });
  } catch (e) { console.warn(path, e); }
}
store.get('presets').then(readOwn);
/** The visitor's own printers: [{ name, vendor, model }] */
export const ownPrinters = () => [...own.values()].filter((p) => p.type === 'machine').map((p) => {
  const entry = S.printers.find((e) => e.variants.some((v) => v.preset === p.inherits)) ?? S.printers.find((e) => e.model === p.printer_model);
  return entry && { name: p.name, vendor: entry.vendor, model: entry.model };
}).filter(Boolean);

// ---- what is offered ------------------------------------------------------------------------------

const modelKey = (vendor, model) => `${vendor}/${model}`;
S.installed ??= prefs.get('installed', null) ?? {}; // the ticked printers: { 'BBL/Bambu Lab P1S': ['0.4', '0.6'] }
const listsChanged = () => emit('job', { what: ['presets'], plates: [] });
export function install(models) {
  S.installed = models;
  prefs.set('installed', models);
  listsChanged();
}
/** A printer that is used is in the list, however it came. */
function use(vendor, model, preset) {
  const key = modelKey(vendor, model), nozzle = S.printers.find((p) => p.vendor === vendor && p.model === model)?.variants.find((v) => v.preset === preset)?.nozzle ?? '0.4', now = S.installed[key] ?? [];
  if (!now.includes(nozzle)) { S.installed = { ...S.installed, [key]: [...now, nozzle] }; prefs.set('installed', S.installed); }
}
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0), byText = (a, b) => byCode(a.toLowerCase(), b.toLowerCase()) || byCode(a, b);
const group = (label, rows) => (rows.length ? [{ split: true, label: tr(label) }, ...rows] : []);
const starred = (name, on) => (on ? `* ${name}` : name);

/** The value of the chosen row in printerItems(). */
export const printerValue = () => (!S.printer ? null : own.has(`machine/${S.printer.preset}`) || S.presets.printer.some((p) => p.user && p.name === S.printer.preset) ? S.printer.preset : modelKey(S.printer.vendor, S.printer.model));
/** PlaterPresetComboBox::update for printers: own presets, then one row for each ticked model. */
export function printerItems() {
  const dirty = S.printerReady && S.es.dirty.printer.changed.length > 0, value = printerValue(), there = new Set(offered().map((p) => modelKey(p.vendor, p.model)));
  const row = (id, name, target) => ({ value: id, label: starred(name, dirty && id === value), target });
  return [
    ...group('User presets', ownPrinters().sort((a, b) => byText(a.name, b.name)).map((p) => row(p.name, p.name, { vendor: p.vendor, model: p.model, preset: p.name }))),
    ...group('System presets', Object.keys(S.installed).filter((k) => there.has(k)).map((k) => { const i = k.indexOf('/'); return { vendor: k.slice(0, i), model: k.slice(i + 1) }; }).sort((a, b) => byCode(a.model, b.model)).map((p) => row(modelKey(p.vendor, p.model), p.model, p))),
  ];
}

const variantsNow = () => S.printers.find((p) => p.vendor === S.printer?.vendor && p.model === S.printer?.model)?.variants ?? [];
/** The diameter of the first nozzle, as the lists write it. */
export const nozzleNow = () => (S.printerReady ? String(S.es.printer.nozzles[0] ?? '') : variantsNow().find((v) => v.preset === S.printer.preset)?.nozzle ?? '');
export function nozzleItems() {
  const all = new Set(variantsNow().map((v) => v.nozzle).sort(byCode));
  return [...all.add(nozzleNow())].filter(Boolean).map((v) => ({ value: v, label: v }));
}
/** The preset of this model for another nozzle; null: there is none. */
export const nozzlePreset = (nozzle) => variantsNow().find((v) => v.nozzle === nozzle)?.preset ?? null;

/** Plate types the printer takes; some profiles name those it does not. */
export function bedItems(model = S.printer?.model) {
  const d = S.defs.curr_bed_type, not = String(profileValue('machine_model', model, 'not_support_bed_type') ?? '').split(';');
  return (d?.values ?? []).map((value, i) => ({ value, label: tr(d.labels[i]), name: d.labels[i] })).filter((i) => !not.includes(i.name));
}

// Filaments: ticked ones only, at first those the printer's maker names.
const aliasOf = (name) => name.replace(/\s*@.*$/, '');
let ticked = prefs.get('filaments', null) ?? {}; // alias -> false or true where it differs from the maker's choice
export function filamentsOffered() {
  const usualOnes = new Set(String(profileValue('machine_model', S.printer?.model, 'default_materials') ?? '').split(';').map((n) => aliasOf(n.trim())).filter(Boolean));
  const fit = S.presets.filament.filter((p) => p.compatible && !p.user), some = fit.some((p) => usualOnes.has(p.alias));
  return new Map(fit.map((p) => [p.alias, ticked[p.alias] ?? (!some || usualOnes.has(p.alias))]));
}
/** choice: Map alias -> ticked, as filamentsOffered() gives it. */
export function offerFilaments(choice) {
  ticked = { ...ticked, ...Object.fromEntries(choice) };
  prefs.set('filaments', ticked);
  listsChanged();
}

const ORDER = ['Bambu PLA Basic', 'Bambu PLA Matte', 'Bambu PETG HF', 'Bambu ABS', 'Bambu PLA Silk', 'Bambu PLA-CF', 'Bambu PLA Galaxy', 'Bambu PLA Metal', 'Bambu PLA Marble', 'Bambu PETG-CF', 'Bambu PETG Translucent', 'Bambu ABS-GF'];
const VENDORS = ['', 'Bambu', 'Generic'], TYPES = ['PLA', 'PETG', 'ABS', 'TPU'];
const brand = (p) => (p.vendor === 'Bambu Lab' ? 'Bambu' : p.vendor ?? '');
const place = (list, value) => { const i = list.indexOf(value); return i < 0 ? list.length : i; };
export const filamentColour = (name) => { const c = first(profileValue('filament', name, 'default_filament_colour')); return /^#[0-9a-f]{6}/i.test(c ?? '') ? c.slice(0, 7).toUpperCase() : null; };
/** The list of one slot: own presets, then a second list for each vendor. square(colour) draws the preset's own colour. */
export function filamentItems(slot, square = () => null) {
  const now = S.es?.filaments[slot], offer = filamentsOffered(), dirty = slot === S.slot && S.es?.dirty.filament.changed.length > 0;
  const row = (p) => { const colour = filamentColour(p.name); return { value: p.name, label: starred(p.alias, dirty && p.name === now), name: p.name, ...(colour && { icon: () => square(colour) }) }; };
  const bundled = (list, keyOf) => { const by = new Map(); for (const p of list) { const k = keyOf(p) || tr('Unspecified'); by.set(k, [...by.get(k) ?? [], row(p)]); } return [...by].map(([label, items]) => ({ label, items })); };
  const shown = S.presets.filament.filter((p) => p.name === now || (p.compatible && (p.user || offer.get(p.alias)))), user = shown.filter((p) => p.user);
  const system = shown.filter((p) => !p.user).sort((a, b) => place(ORDER, a.name) - place(ORDER, b.name) || place(VENDORS, brand(a)) - place(VENDORS, brand(b)) || place(TYPES, a.type) - place(TYPES, b.type) || byCode(a.name, b.name));
  const how = pref('group_filament_presets'), keyed = { 2: (p) => p.type ?? '', 3: brand }[how];
  user.sort((a, b) => (keyed ? Number(!keyed(a)) - Number(!keyed(b)) || byText(keyed(a), keyed(b)) : 0) || byText(a.alias, b.alias));
  return [
    ...group('User presets', keyed ? bundled(user, keyed) : how === '0' && user.length ? [{ label: tr('Custom'), items: user.map(row) }] : user.map(row)),
    ...group('System presets', bundled(system, brand)),
  ];
}

// ---- leaving a changed preset -------------------------------------------------------------------

/** Before another preset is chosen: asks what becomes of the changed settings, through the question 'unsaved'
 *  { scope, preset, next, changed: [keys], transfer: can they be taken along }; answers 'transfer', 'discard' or 'cancel'.
 *  A dialog with "Save" saves by itself (savePresets) and then answers 'discard'.
 *  Returns what to take along, { key: value }; null: stay. Not from inside an action. */
export async function leaving(scope, next, transfer = true) {
  const changed = S.es.dirty[scope].changed;
  if (!changed.length) return {};
  const preset = { print: S.es.print, filament: S.es.filament, printer: S.es.printer.name }[scope];
  const values = Object.fromEntries(changed.filter((k) => k in S.cfg[scope]).map((k) => [k, S.cfg[scope][k]]));
  const what = await question('unsaved', { scope, preset, next, changed, transfer }, 'cancel');
  return what === 'transfer' && transfer ? values : what === 'discard' ? {} : null;
}

// ---- printer ------------------------------------------------------------------------------------

const usual = (entry) => (entry.variants.find((v) => v.nozzle === '0.4') ?? entry.variants[0]).preset;
/** What a row of the printer list means: the model with the nozzle of now, else its first one. */
export const samePreset = (vendor, model) => { const { variants } = S.printers.find((p) => p.vendor === vendor && p.model === model); return (variants.find((v) => S.printer && v.nozzle === nozzleNow()) ?? variants.find((v) => S.installed[modelKey(vendor, model)]?.includes(v.nozzle)) ?? variants[0]).preset; };
/** A person chooses a printer: asks about changed settings first. False: it stays as it was. */
export async function changePrinter({ vendor, model, preset = samePreset(vendor, model) }) {
  if (S.printer?.preset === preset && S.printerReady) return true;
  if (S.printerReady) for (const scope of ['printer', 'print', 'filament']) if (!await leaving(scope, scope === 'printer' ? preset : '', false)) return false;
  await choosePrinter(vendor, model, preset);
  return S.printer?.preset === preset;
}

// Each printer comes back with its process, filaments and colours, as PresetBundle::export_selections keeps them.
const KEPT = ['filament_multi_colour', 'filament_colour_type', 'flush_volumes_matrix', 'flush_multiplier'];
function keepSetup() {
  if (!S.printerReady || !S.es) return;
  prefs.set(`setup.${S.es.printer.name}`, { print: S.es.print, filaments: S.es.filaments, colors: S.es.colors, project: Object.fromEntries(KEPT.map((k) => [k, S.cfg.project[k]])) });
}
on('job', ({ what }) => { if (what.includes('config') || what.includes('presets')) keepSetup(); });
/** Without a kept one the printer starts with one filament for each nozzle. Inside an action only. */
async function restoreSetup(state, preset) {
  const kept = pref('remember_printer_config') ? prefs.get(`setup.${preset}`, null) : null, lists = await engine.call('presets');
  const fits = (kind, name) => name && lists[kind].some((p) => p.name === name && p.compatible);
  if (kept && fits('print', kept.print)) await engine.call('select_print', { name: kept.print });
  const names = kept?.filaments ?? [prefs.get(`filament.${preset}`, null)], count = Math.min(kept ? names.length : Math.max(1, state.printer.nozzles.length), state.printer.max_filaments ?? 16);
  await engine.call('set_filament_count', { count });
  for (let slot = 0; slot < count; slot++) {
    if (fits('filament', names[slot])) await engine.call('select_filament', { slot, name: names[slot] });
    await engine.call('set_color', { slot, color: kept?.colors[slot] ?? '#FFB07A' });
  }
  const project = Object.fromEntries(Object.entries(kept?.project ?? {}).filter(([k, v]) => Array.isArray(v) && (!/colour/.test(k) || v.length === count)));
  if (Object.keys(project).length) await engine.call('set_options', { scope: 'project', values: project }).catch((e) => console.warn(e.message));
  await engine.call('select_filament', { slot: 0 });
}

/** Without a preset: the model's 0.4 mm nozzle. Changed settings go without a question: ask leaving() before. */
export async function choosePrinter(vendor, model, preset) {
  const entry = S.printers.find((p) => p.vendor === vendor && p.model === model);
  if (!entry) return;
  const wanted = { vendor, model, preset: preset ?? usual(entry) };
  if (!S.engineReady) { S.printer = wanted; prefs.set('printer', wanted); emit('state'); return; }
  S.busy = t('loadingPrinter');
  emit('state');
  await queued(() => switchPrinter(wanted, true), { stops: true });
  S.busy = '';
  emit('state');
  if (S.printerReady && S.wantRecent) { S.wantRecent = false; await openRecent(); }
  await openPending();
}
/** Puts the engine and the page on a printer. The page follows only when the engine is there. Inside an action only. */
export async function switchPrinter(wanted, undoable) {
  if (S.phase === 'slicing') await cancel();
  const before = S.printerReady ? { purpose: S.purpose } : null;
  let taken = false, lost = [];
  try {
    const fresh = [await loadVendor('OrcaFilamentLibrary'), await loadVendor(wanted.vendor)].some(Boolean);
    lost = await rescue(S.plates.map((_, i) => i));
    if (before && undoable) { await engine.call('snapshot', { name: 'Change printer' }); taken = true; }
    if (fresh || !S.printerReady) await engine.call('load_profiles');
    let now;
    try { now = await engine.call('select_printer', { name: wanted.preset }); } catch (e) {
      const entry = S.printers.find((p) => p.vendor === wanted.vendor && p.model === wanted.model); // an own preset that is gone
      if (entry.variants.some((v) => v.preset === wanted.preset)) throw e;
      wanted = { ...wanted, preset: usual(entry) };
      now = await engine.call('select_printer', { name: wanted.preset });
    }
    await restoreSetup(now, wanted.preset);
    // The program begins with the first plate type of its list and keeps it for the first printer (AppConfig.cpp:524); later ones start with their own.
    if (!prefs.get('printer', null) && now.printer.multi_beds) prefs.set(`bed.${wanted.model}`, bedItems(wanted.model)[0]?.value ?? null);
    const bed = prefs.get(`bed.${wanted.model}`, null);
    if (bed && now.printer.multi_beds) await engine.call('set_options', { scope: 'project', values: { curr_bed_type: bed } });
    await readConfig();
    await readPresets();
    S.printer = wanted;
    prefs.set('printer', wanted);
    use(wanted.vendor, wanted.model, wanted.preset);
    S.printerReady = true; S.slot = 0;
    const purpose = before?.purpose ?? S.purpose;
    forgetPurpose();
    if (purpose !== 'plain') await applyPurpose(purpose).catch(console.warn);
    await readConfig();
    markStale('all');
    emit('printer');
    await readObjects();
    if (S.link) await openLink();
    if (taken) recorded();
    emit('job', { what: ['objects', 'config', 'presets'], plates: S.plates.map((_, i) => i) });
    saveSoon();
    return true;
  } catch (e) {
    if (taken && e.code !== 'crashed' && e.code !== 'canceled') { await engine.call('undo').then(() => engine.call('drop_redo')).catch(() => {}); await readConfig(); syncPrinter(); }
    markStale(lost);
    throw e;
  }
}
/** The page shows the printer the engine is on: after undo, or with a project. */
export function syncPrinter() {
  const { name, model, nozzles } = S.es.printer;
  if (S.printer?.preset === name) return;
  const known = S.printers.find((p) => p.variants.some((v) => v.preset === name)) ?? S.printers.find((p) => p.model === model);
  if (!known) return;
  const variant = known.variants.find((v) => v.preset === name) ?? known.variants.find((v) => Number(v.nozzle) === nozzles[0]) ?? known.variants[0];
  const own = S.presets?.printer.some((p) => p.user && p.name === name);
  S.printer = { vendor: known.vendor, model: known.model, preset: own ? name : variant.preset };
  prefs.set('printer', S.printer);
  use(S.printer.vendor, S.printer.model, variant.preset);
  emit('printer');
}
export function chooseBed(type) {
  prefs.set(`bed.${S.printer.model}`, type);
  return change('Change plate type', () => engine.call('set_options', { scope: 'project', values: { curr_bed_type: type } }).then(() => true), { objects: false });
}

// ---- filaments ----------------------------------------------------------------------------------

/** The slot whose filament is being edited: undo and projects can change it. */
export const syncSlot = () => { if (S.es.filaments[S.slot] !== S.es.filament) S.slot = Math.max(0, S.es.filaments.indexOf(S.es.filament)); };

/** Edits the filament of another slot. The engine holds unsaved changes for one filament at a time, so it may ask. */
export async function editSlot(slot) {
  const name = S.es.filaments[slot], leaves = name !== S.es.filament && S.es.dirty.filament.changed.length > 0;
  if (leaves && !await leaving('filament', name, false)) return false;
  const select = async () => { await engine.call('select_filament', { slot }); S.slot = slot; };
  return leaves ? change('Change Filament', select, { objects: false }) : queued(async () => { await select(); await readConfig(); return true; });
}
/** Puts a filament into a slot, which is then the one being edited. A preset with a colour of its own brings it along.
 *  keep: settings to take along; without it changed ones are asked about. */
export async function chooseFilament(slot, name, keep) {
  keep ??= await leaving('filament', name, slot === S.slot);
  if (!keep) return false;
  const colour = filamentColour(name);
  return change('Change Filament', async () => {
    await keepingFlush('filament', async () => {
      await engine.call('select_filament', { slot, name });
      if (colour) await keepingColours(() => engine.call('set_color', { slot, color: colour }), (n) => (n === slot ? null : n));
    });
    S.slot = slot;
    if (Object.keys(keep).length) await engine.call('set_options', { scope: 'filament', values: keep, force: true });
  }, { objects: false });
}
export const setFilamentCount = (count) => change('Change Filaments', async () => { await keepingColours(() => engine.call('set_filament_count', { count })); S.slot = Math.min(S.slot, count - 1); });

/** The engine makes every filament one-coloured when one of them changes: gives the others their colours back.
 *  from: the slot now -> the slot before. Inside an action only. */
async function keepingColours(run, from = (slot) => slot) {
  const { filament_multi_colour: many = [], filament_colour_type: types = [] } = S.cfg.project;
  await run();
  if (!many.some((c) => c.trim().includes(' '))) return;
  const { colors } = await engine.call('state'), old = colors.map((c, slot) => { const n = from(slot); return n !== null && many[n]?.trim().split(/\s+/)[0]?.toUpperCase() === c.toUpperCase() ? n : null; });
  await engine.call('set_options', { scope: 'project', values: { filament_multi_colour: colors.map((c, i) => (old[i] === null ? c : many[old[i]])), filament_colour_type: colors.map((_, i) => (old[i] === null ? '1' : types[old[i]] ?? '1')) } });
}
/** The preference "Auto flush after changing…": the engine always calculates, so the table of before is put back. why: 'color' or 'filament' */
async function keepingFlush(why, run) {
  const matrix = S.cfg.project.flush_volumes_matrix, mode = pref('auto_calculate_flush');
  await run();
  if (mode === 'disabled' || (mode === 'color change' && why !== 'color')) await engine.call('set_options', { scope: 'project', values: { flush_volumes_matrix: matrix } });
}
/** colours: '#RRGGBB' or a list of such for a filament of several colours; gradient: they run into each other. */
export const setFilamentColor = (slot, colours, gradient = false) => change('Change Filament', async () => {
  const list = [colours].flat().map((c) => c.toUpperCase());
  await keepingFlush('color', () => keepingColours(() => engine.call('set_color', { slot, color: list[0] }), (n) => (n === slot ? null : n)));
  if (list.length < 2) return;
  const { filament_multi_colour: many, filament_colour_type: types } = await engine.call('config', { scope: 'project' });
  await engine.call('set_options', { scope: 'project', values: { filament_multi_colour: many.map((c, i) => (i === slot ? list.join(' ') : c)), filament_colour_type: types.map((v, i) => (i === slot ? (gradient ? '0' : '1') : v)) } });
}, { objects: false });
/** The colours of a slot: { colors: ['#RRGGBB', …], gradient } */
export function slotColours(slot) {
  const many = S.cfg.project.filament_multi_colour?.[slot]?.trim().split(/\s+/).filter(Boolean) ?? [], one = S.es.colors[slot];
  return many.length > 1 && many[0].toUpperCase() === one?.toUpperCase() ? { colors: many, gradient: S.cfg.project.filament_colour_type?.[slot] === '0' } : { colors: [one ?? '#FFFFFF'], gradient: false };
}

/** What the engine would calculate for these colours, without keeping it: a list as long as flush_volumes_matrix. Null while it slices. */
export const flushDefaults = () => queued(async () => {
  const { flush_volumes_matrix: matrix, flush_multiplier } = S.cfg.project;
  await rescue(); // the engine forgets its sliced plate
  await keepingColours(async () => { for (const [slot, color] of S.es.colors.entries()) await engine.call('set_color', { slot, color }); });
  const made = (await engine.call('config', { scope: 'project' })).flush_volumes_matrix;
  await engine.call('set_options', { scope: 'project', values: { flush_volumes_matrix: matrix, flush_multiplier } });
  return made.map(Number);
}).then((list) => list || null);
const MEASURED = [26, 60, 90]; // the smallest value in each file of resources/flush, by nozzle_flush_dataset
/** The least that has to be flushed at a nozzle: what is in it, less what is pulled out before the cut (get_min_flush_volumes). */
export function leastFlush(nozzle) {
  const at = (list, i, otherwise) => { const v = Number([list].flat()[i] ?? [list].flat()[0]); return Number.isFinite(v) ? v : otherwise; }, p = S.cfg.printer, level = Number(first(p.enable_long_retraction_when_cut) ?? 0);
  const printer = level && at(p.long_retractions_when_cut, nozzle, 0) === 1 ? at(p.retraction_distances_when_cut, nozzle, 18) : 0;
  return Math.min(MEASURED[at(p.nozzle_flush_dataset, nozzle, 0)] ?? Infinity, ...S.es.filaments.map((name) => {
    const own = profileValue('filament', name, 'filament_long_retractions_when_cut'), pull = !own ? printer : at(own, 0, 0) !== 1 ? 0 : level === 2 ? at(profileValue('filament', name, 'filament_retraction_distances_when_cut'), 0, printer || 18) : printer;
    return Math.max(0, Math.trunc(at(p.nozzle_volume, nozzle, 0) - Math.trunc(Math.PI * 1.75 * 1.75 / 4 * pull)));
  }));
}
export const setFlush = (matrix, factors) => change('Change flushing volumes', () => engine.call('set_options', { scope: 'project', values: { flush_volumes_matrix: matrix.map(String), flush_multiplier: factors.map(String) } }).then(() => true), { objects: false });

const NEXT = ['#FF8F4A', '#F4E2C1', '#ED1C24', '#FFB07A', '#F26722', '#FFEB31', '#7841CE', '#115877', '#ED1E79', '#2EBDEF', '#345B2F', '#800080', '#FA8173', '#800000', '#F7B763', '#A4C41E'];
let turn = 0; // goes on for as long as the page is open (Plater::get_next_color_for_filament)
export const maxFilaments = () => S.es?.printer.max_filaments ?? 16;
/** One more slot: the preset of the last one and the next colour. */
export const addFilament = () => afterOthers(() => {
  const count = S.es.filaments.length;
  if (count >= maxFilaments()) return false;
  return change('Add Filament', () => keepingColours(async () => {
    await engine.call('set_filament_count', { count: count + 1 });
    await engine.call('set_color', { slot: count, color: NEXT[turn++ % NEXT.length] });
  }));
});

/** Colour painting names slots, and the engine cannot rename them yet: with it only the last slot can go. */
export const canRemove = (slot) => S.es.filaments.length > 1 && (slot === S.es.filaments.length - 1 || !S.objects.some((o) => o.volumes.some((v) => v.painted?.color)));
/** Flush volumes without one filament. nozzles tables of n x n. */
export function withoutSlot(matrix, n, slot) {
  const size = n * n;
  return matrix.filter((_, i) => { const at = i % size; return Math.floor(at / n) !== slot && at % n !== slot; });
}
/** Takes a slot out; what used it goes to slot `into`, without one to the first. The slots behind it move up. */
export const removeFilament = (slot, into = 0) => afterOthers(async () => {
  slot ??= S.es.filaments.length - 1;
  if (!canRemove(slot)) return false;
  const n = S.es.filaments.length, names = S.es.filaments.filter((_, i) => i !== slot), colours = S.es.colors.filter((_, i) => i !== slot), edited = S.slot === slot ? Math.max(0, names.indexOf(S.es.filament)) : S.slot - (S.slot > slot);
  const renumber = (id, gone) => (id === slot + 1 ? gone : id > slot + 1 ? id - 1 : id), target = into > slot ? into : into + 1;
  const unsaved = names[edited] === S.es.filament ? Object.fromEntries(S.es.dirty.filament.changed.map((k) => [k, S.cfg.filament[k]])) : {};
  return change('Delete Filament', async () => {
    const matrix = withoutSlot(S.cfg.project.flush_volumes_matrix, n, slot);
    for (const o of S.objects) for (const v of [null, ...o.volumes]) {
      const old = Number((v ?? o).config.extruder ?? 0), now = renumber(old, target);
      if (now !== old) await engine.call('set_object_options', { object: o.id, ...(v && { volume: v.id }), values: { extruder: String(now) } });
    }
    const moved = {}, reset = [];
    for (const [key, value] of Object.entries(S.cfg.print)) if (/_filament$/.test(key) && Number(value) > slot) { if (Number(value) === slot + 1) reset.push(key); else moved[key] = String(Number(value) - 1); }
    if (reset.length) await engine.call('reset_options', { scope: 'print', keys: reset });
    if (Object.keys(moved).length) await engine.call('set_options', { scope: 'print', values: moved, force: true });
    await keepingColours(async () => {
      if (slot < n - 1) for (let i = slot; i < n - 1; i++) {
        if (S.es.filaments[i] !== names[i]) await engine.call('select_filament', { slot: i, name: names[i] });
        await engine.call('set_color', { slot: i, color: colours[i] });
      }
      await engine.call('set_filament_count', { count: n - 1 });
    }, (i) => (i >= slot ? i + 1 : i));
    if (matrix.length) await engine.call('set_options', { scope: 'project', values: { flush_volumes_matrix: matrix } });
    S.slot = edited;
    await engine.call('select_filament', { slot: edited });
    if (Object.keys(unsaved).length) await engine.call('set_options', { scope: 'filament', values: unsaved, force: true });
  });
});

// ---- process ------------------------------------------------------------------------------------

/** keep: settings the new process takes over, { key: value }; without it changed ones are asked about. */
export async function chooseProcess(name, keep) {
  keep ??= await leaving('print', name);
  if (!keep) return false;
  return change('Change process', async () => {
    const purpose = S.purpose;
    await engine.call('select_print', { name });
    await readConfig();
    S.purposeKeys = [];
    if (purpose !== 'plain') {
      const { list, keys } = purposeChanges(purpose);
      await setOptions(list.filter((c) => c.key !== 'layer_height' && c.key in S.cfg.print));
      S.purposeKeys = keys.filter((k) => k !== 'layer_height');
    }
    if (Object.keys(keep).length) await engine.call('set_options', { scope: 'print', values: keep, force: true });
  });
}
export const resetAll = () => change('Reset settings', async () => {
  for (const scope of ['print', 'filament', 'printer']) if (S.es.dirty[scope].changed.length) await engine.call('reset_options', { scope });
  forgetPurpose();
}, { objects: false });

// ---- own presets --------------------------------------------------------------------------------

let known = {}; // the files as this page last read or wrote them
/** The files kept in the browser with what this page changed. Another tab can have saved or deleted presets meanwhile. */
export function mergeFiles(kept, before, now) {
  const out = { ...kept };
  for (const path of Object.keys(before)) if (!(path in now)) delete out[path];
  for (const [path, text] of Object.entries(now)) if (before[path] !== text) out[path] = text;
  return out;
}
async function keepPresets() {
  const files = await engine.send('userFiles'), before = known;
  readOwn(files);
  await store.update('presets', (kept) => mergeFiles(kept ?? {}, before, files));
  known = files;
}
/** Gives a new engine the visitor's presets; those of this page when the browser refuses to keep any. */
export async function restoreOwn() {
  known = (await store.get('presets')) ?? known;
  readOwn(known);
  await engine.send('restoreUserFiles', { files: known });
}

async function presetsChanged() {
  await keepPresets();
  await readConfig(); await readPresets();
  syncPrinter(); syncSlot();
}
/** names: { print?, filament?, printer? }. Rejects with bad_name, system_name … */
export const savePresets = (names) => inTurn(async () => {
  for (const [scope, name] of Object.entries(names)) await engine.call('save_preset', { scope, name, ...(scope === 'filament' ? { slot: S.slot } : {}) });
  await presetsChanged();
  forgetPurpose();
  emit('job', { what: ['presets', 'config'], plates: [] });
  saveSoon(); // the kept job names its presets
});
export const deletePreset = (scope, name) => queued(async () => {
  const { changed } = await engine.call('delete_preset', { scope, name });
  await presetsChanged();
  if (changed) { markStale('all'); saveSoon(); }
  emit('job', { what: ['presets', 'config'], plates: [] });
  return true;
});
