// What the visitor makes, brings along and hands on: printers and filaments of their own, files with presets, bundles, pictures of beds.
// The engine does the work (spec/ENGINE-5.md, E13); the files stay with the other own presets. Only words and values, no dialogs.
import { S } from '../state.js';
import { emit } from './bus.js';
import { engine } from './engine.js';
import { offered, presetsChanged, vendorFiles } from './presets.js';
import { ask, inTurn } from './queue.js';
import { saveSoon } from './session.js';
import { markStale } from './slicing.js';

/** Files from the computer, [] when nothing was chosen. */
export const chooseFiles = (accept, multiple = false) => new Promise((resolve) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple, hidden: true });
  for (const type of ['change', 'cancel']) input.addEventListener(type, () => { resolve([...input.files]); input.remove(); });
  document.body.append(input);
  input.click();
});

/** Gives the engine the profiles of a maker without loading them: printer_base and filament_bases read the files. switchPrinter() still loads them. */
export async function sendVendor(id) { if (id && !engine.vendors.has(id)) await engine.send('vendor', { files: await vendorFiles(id) }); }

/** The presets of the ticked printers, and the one in use. */
export function installedPrinters() {
  const ticked = offered().filter((p) => S.installed[`${p.vendor}/${p.model}`]);
  return { vendors: [...new Set(ticked.map((p) => p.vendor))], names: [...new Set([...ticked.flatMap((p) => p.variants.filter((v) => S.installed[`${p.vendor}/${p.model}`].includes(v.nozzle)).map((v) => v.preset)), S.es.printer.name])] };
}
/** Runs something that makes or takes presets, then reads and keeps them. run: → what the caller gets; changed(answer): the job changed, too. */
const making = (run, changed = () => false) => inTurn(async () => {
  let answer;
  try { answer = await run(); } finally { await presetsChanged(); }
  const stale = changed(answer);
  if (stale) { markStale('all'); saveSoon(); }
  emit('job', { what: ['presets', 'config'], plates: stale ? S.plates.map((_, i) => i) : [] });
  return answer;
});

// ---- files ----------------------------------------------------------------------------------------

export const PRESET_FILES = /\.(json|zip|orca_printer|orca_filament|orca_bundle)$/i;
async function written(files) {
  const paths = [];
  for (const [i, f] of files.entries()) { const path = `/work/presets/${i}/${f.name.replace(/[\\/]/g, '_')}`; await engine.send('write', { path, bytes: await f.arrayBuffer() }); paths.push(path); }
  return paths;
}
/** Looks into files with presets: [{ name, scope, exists, problem, bundle }] */
export const lookInto = (files) => inTurn(async () => (await engine.call('import_presets', { paths: await written(files), check: true })).presets);
/** overwrite: names that are there and may be replaced. Answers { count, kept, replaced, presets }. */
export const importPresets = (files, overwrite = []) => making(async () => engine.call('import_presets', { paths: await written(files), overwrite }), (r) => r.presets.some((p) => p.imported && [S.es.print, S.es.printer.name, ...S.es.filaments].includes(p.name)));

/** { printers: [{ name, user, filaments, processes }], filaments: [{ name, presets }] } */
export const exportList = () => ask('export_list', { printers: installedPrinters().names });
/** kind: 'printer_bundle' or 'filament_bundle' with one name, 'printers', 'filaments' or 'processes' with several. Answers the bytes of the archive. */
export const exportPresets = (kind, names) => inTurn(async () => {
  const path = `/work/presets.${{ printer_bundle: 'orca_printer', filament_bundle: 'orca_filament' }[kind] ?? 'zip'}`;
  await engine.call('export_presets', { kind, path, printers: installedPrinters().names, ...(/_bundle$/.test(kind) ? { name: names[0] } : { names }) });
  return engine.send('read', { path });
});

/** A picture or model of a bed; answers its path in the engine. Rejects with bad_format or bad_file. */
export const addBedFile = (name, bytes) => making(async () => {
  const path = `/work/bed${/\.[a-z]+$/i.exec(name)?.[0].toLowerCase() ?? ''}`;
  await engine.send('write', { path, bytes });
  const made = (await engine.call('bed_file', { path, name })).path;
  bedFiles.delete(made); // another file of the same name
  return made;
});

const bedFiles = new Map(); // path in the engine -> address of the file for the 3D view, '' while it is read
/** The address of a picture or model of a bed; null: none, or not read yet, then the event 'printer' tells when it is. */
export function bedFile(path) {
  if (!path) return null;
  if (!bedFiles.has(path) && S.phase !== 'slicing') {
    bedFiles.set(path, '');
    inTurn(() => engine.send('read', { path })).then((bytes) => { const end = /\.[a-z]+$/i.exec(path)[0].toLowerCase(); bedFiles.set(path, `${URL.createObjectURL(new Blob([bytes], { type: { '.svg': 'image/svg+xml', '.png': 'image/png' }[end] ?? 'model/stl' }))}#bed${end}`); emit('printer'); }).catch((e) => { if (e.code === 'busy') bedFiles.delete(path); else console.warn(path, e); });
  }
  return bedFiles.get(path) || null;
}

// ---- printers -------------------------------------------------------------------------------------

/** What the second page of Create Printer lists: { printer, nozzles, filaments: [{ name }], processes: [{ name }] }. */
export const printerBase = (vendor, model, variant, template) => inTurn(async () => { await sendVendor(vendor); return engine.call('printer_base', { vendor, model, variant, template }); });
/** wanted: the arguments of create_printer. check: only looks what is there. */
export const createPrinter = (wanted, { check = false, overwrite = false } = {}) => (check ? inTurn(() => engine.call('create_printer', { ...wanted, check: true })) : making(() => engine.call('create_printer', { ...wanted, overwrite }), (r) => overwrite && r.created));
/** The program has this printer with this nozzle already: { vendor, model, preset, nozzles }, or null. */
export function systemPrinter(name) {
  const entry = S.printers.find((p) => p.variants.some((v) => v.preset === name));
  return entry ? { vendor: entry.vendor, model: entry.model, preset: name, nozzles: entry.variants.map((v) => v.nozzle) } : null;
}

// ---- filaments ------------------------------------------------------------------------------------

/** { types, filaments: [{ name, from: [{ printer, preset }] }], printers: [{ printer, presets }] }; type '': the types alone. */
export const filamentBases = (type) => inTurn(async () => {
  const { vendors, names } = installedPrinters();
  for (const id of vendors) await sendVendor(id);
  return engine.call('filament_bases', { type, printers: names });
});
/** wanted: { vendor, type, serial, from } or, for one that is there, { vendor, type, name, filament_id, from }. */
export const createFilament = (wanted, { check = false, overwrite = false } = {}) => (check ? inTurn(() => engine.call('create_filament', { ...wanted, check: true })) : making(() => engine.call('create_filament', { ...wanted, overwrite }), (r) => overwrite && r.presets?.some((n) => S.es.filaments.includes(n))));
/** The presets of a filament by the printer they are for: { name, vendor, type, serial, printers: Map printer -> [preset] }, null when it is gone. */
export function filamentOf(id) {
  const list = S.presets.filament.filter((p) => p.user && !p.bundle && p.filament_id === id), printers = new Map();
  for (const p of list) for (const n of p.compatible_printers ?? []) printers.set(n, [...printers.get(n) ?? [], p]);
  const main = list.find((p) => !p.inherits) ?? list[0];
  if (!main) return null;
  const name = main.name.split(' @')[0], type = main.type === 'PLA-AERO' ? 'PLA Aero' : main.type, at = name.indexOf(type);
  return { name, vendor: main.vendor ?? '', type: main.type, serial: at < 0 ? '' : name.slice(at + type.length).trim(), printers, presets: list };
}

// ---- bundles --------------------------------------------------------------------------------------

/** [{ id, name, type, version, printers, filaments, presets }] */
export const readBundles = () => ask('bundles');
export const removeBundle = (id) => making(() => engine.call('remove_bundle', { id }), (r) => r.changed);
