// Create Printer/Nozzle (PLAN 10.3, CreatePrinterPresetDialog): what kind of printer, then which filaments and processes it gets.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { changePrinter, offered, ownPrinters } from '../core/presets.js';
import { createPrinter, printerBase, systemPrinter } from '../core/own-presets.js';
import { friendly } from '../core/queue.js';
import { openWindow } from '../settings/window.js';
import { button, checkBox, comboBox, dialogButtons, el, focus, icon, openDialog, radioGroup, setIcon, textInput } from '../ui/index.js';
import { chooseBedFile } from './bed-shape.js';
import { ask } from './ask.js';

export const NOZZLES = ['0.4', '0.15', '0.2', '0.25', '0.3', '0.35', '0.5', '0.6', '0.75', '0.8', '1.0', '1.2', '1.75'];
export const info = (text, more = {}) => ask({ title: `VerSlicer - ${tr('Info')}`, icon: 'info', text, ...more });
/** What the program lets nobody type into a name (cannot_input_key), and what it takes out of pasted text. */
export const nameText = (text) => text.replace(/[\t\r\n\v!#-&()*,./;<>?@\\^_|~]/g, '');
export const nameField = (label, maxlength) => { const field = textInput({ width: '100%', placeholder: label, label, maxlength, onInput: (text) => { const good = nameText(text); if (good !== text) field.input.value = good; } }); return field; };
/** One line of these dialogs: its name at the left. */
export const line = (label, ...inside) => el('div', { class: 'vs-dlg-make-line' }, el('span', {}, tr(label)), el('div', {}, ...inside));
/** The presets of a maker for the second page, the nearest nozzle first (printer_preset_sort_with_nozzle_diameter): [{ model, nozzle, preset }] */
export function basesOf(models, nozzle) {
  const wanted = Number(nozzle) || 0.4, all = models.flatMap((m) => m.variants.map((v) => ({ model: m.model, nozzle: v.nozzle })));
  return all.filter((v) => Number.isFinite(Number(v.nozzle))).sort((a, b) => Math.abs(a.nozzle - wanted) - Math.abs(b.nozzle - wanted) || b.nozzle - a.nozzle);
}
/** Names to tick in three columns, with "Select All" and "Deselect All" below: { node, picked(), fill(names) } */
export function tickList(title, { foot = true } = {}) {
  let boxes = [];
  const grid = el('div', { class: 'vs-dlg-make-ticks', role: 'group', 'aria-label': tr(title) }), all = (on) => el('button', { type: 'button', onclick: () => { for (const b of boxes) b.checked = on; } }, tr(on ? 'Select All' : 'Deselect All'));
  return { node: el('section', { class: 'vs-dlg-make-list' }, title ? el('div', { class: 'vs-dlg-make-head' }, tr(title)) : null, grid, foot ? el('div', { class: 'vs-dlg-make-foot' }, all(true), all(false)) : null), grid,
    picked: () => boxes.filter((b) => b.checked).map((b) => b.name), fill(names) { boxes = names.map((name) => Object.assign(checkBox({ label: name, title: name }), { name })); grid.replaceChildren(...boxes); } };
}
const say = (text) => { info(text); return false; };

let shown = null;
export async function open() {
  if (shown || !S.printerReady) return null;
  // ---- page 1
  const makers = new Map();
  for (const p of offered()) if (p.vendor !== 'Custom') makers.set(p.vendorName ?? p.vendor, [...makers.get(p.vendorName ?? p.vendor) ?? [], p]);
  const names = [...makers.keys()].sort((a, b) => a.localeCompare(b, 'en')), items = (list) => list.map((v) => ({ value: v, label: v }));
  const vendor = comboBox({ items: items(names), placeholder: tr('Select Vendor'), label: tr('Vendor'), width: 200, onChange: (v) => { const list = makers.get(v).map((p) => p.model); model.items = items(list); model.value = list[0]; } });
  const model = comboBox({ items: [], placeholder: tr('Select Model'), label: tr('Select Model'), width: 200 }), ownVendor = nameField(tr('Input Custom Vendor')), ownModel = nameField(tr('Input Custom Model'));
  // Another nozzle for a printer that is there: those the engine has, one for each model
  const there = [...new Set(S.presets.printer.filter((p) => p.user || S.installed && Object.keys(S.installed).some((k) => k.endsWith(`/${p.model}`))).map((p) => p.model).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const printer = comboBox({ items: items(there), placeholder: tr('Select Printer'), label: tr('Select Printer'), width: 280 });
  const unknown = checkBox({ label: tr("Can't find my printer model"), onChange: draw }), nozzle = comboBox({ items: NOZZLES.map((v) => ({ value: v, label: `${v} mm` })), value: NOZZLES[0], label: tr('Nozzle Diameter'), width: 100 });
  const ownNozzle = textInput({ width: 200, placeholder: tr('Input Custom Nozzle Diameter'), label: tr('Input Custom Nozzle Diameter'), inputmode: 'decimal' }), otherNozzle = checkBox({ label: tr("Can't find my nozzle diameter"), onChange: draw });
  const mm = (value, label, axis) => textInput({ value, unit: 'mm', width: 100, icon: axis && `inputbox_${axis}`, label: `${tr(label)} ${axis ?? ''}`.trim(), inputmode: 'decimal', parse: (s) => { const n = Number(s.replace(',', '.')); return s.trim() !== '' && Number.isFinite(n) ? String(n) : undefined; } });
  const size = [mm('200', 'Printable Space', 'x'), mm('200', 'Printable Space', 'y')], origin = [mm('0', 'Origin', 'x'), mm('0', 'Origin', 'y')], height = mm('200', 'Max Print Height');
  const files = { model: '', picture: '' }, file = (kind) => { const name = el('span', { class: 'vs-dlg-make-file' }, tr('Empty')); return [button({ label: tr('Load...'), type: 'parameter', onClick: async () => { const path = await chooseBedFile(kind); if (path) { files[kind] = path; name.textContent = name.title = path.split('/').pop(); } } }), name]; };
  const type = radioGroup({ label: tr('Create Type'), value: 'printer', items: [{ value: 'printer', label: tr('Create Printer') }, { value: 'nozzle', label: tr('Create Nozzle for Existing Printer') }], onChange: draw });
  const own = el('span', { class: 'vs-dlg-make-pair' }, ownVendor, ownModel), known = el('span', { class: 'vs-dlg-make-pair' }, vendor, model);
  const bed = el('div', {}, line('Bed Shape', tr('Rectangle')), line('Printable Space', el('span', { class: 'vs-dlg-make-pair' }, size)), line('Origin', el('span', { class: 'vs-dlg-make-pair' }, origin)), line('Hot Bed STL', ...file('model')), line('Hot Bed SVG', ...file('picture')), line('Max Print Height', height));
  const page1 = el('div', {}, line('Create Type', type), line('Printer', known, own, printer, unknown), line('Nozzle Diameter', nozzle, ownNozzle, otherNozzle), bed);
  function draw() {
    const made = type.value === 'printer';
    known.hidden = !made || unknown.checked; own.hidden = !made || !unknown.checked; unknown.hidden = !made; printer.hidden = made; bed.hidden = !made;
    nozzle.hidden = otherNozzle.checked; ownNozzle.hidden = !otherNozzle.checked;
  }
  const nozzleText = () => (otherNozzle.checked ? ownNozzle.value.trim().replace(',', '.') : nozzle.value);
  /** What page 1 says, or false when something is missing: that has been told. */
  function wanted() {
    if (type.value === 'nozzle') { if (!printer.value) return say(tr('You have not yet selected the printer to replace the nozzle, please choose.')); } else {
      const typed = unknown.checked, [v, m] = typed ? [ownVendor.value, ownModel.value] : [vendor.value ?? '', model.value ?? ''];
      if (!v || !m) return say(tr('You have not selected the vendor and model or entered the custom vendor and model.'));
      if (!v.trim() || !m.trim()) return say(tr('All inputs in the custom printer vendor or model are spaces. Please re-enter.'));
      const [x, y, dx, dy] = [...size, ...origin].map((f) => Number(f.value));
      if (!(x > 0 && y > 0 && dx < x && dy < y && Number(height.value) > 0)) return say(tr('Please check bed printable shape and origin input.'));
    }
    const n = Number(nozzleText());
    if (!(n > 0 && n <= 10)) return say(tr('The entered nozzle diameter is invalid, please re-enter:\n').trim());
    return { nozzle: nozzleText(), ...(type.value === 'nozzle' ? { printer: printer.value } : { new_vendor: (unknown.checked ? ownVendor.value : vendor.value).trim(), new_model: (unknown.checked ? ownModel.value : model.value).trim(), size: size.map((f) => Number(f.value)), origin: origin.map((f) => Number(f.value)), height: Number(height.value), bed_model: files.model, bed_texture: files.picture }) };
  }
  const nameOf = (w) => `${w.printer ?? `${w.new_vendor} ${w.new_model}`} ${w.nozzle} nozzle`;
  async function next() {
    const w = wanted();
    if (!w) return;
    const there_ = systemPrinter(nameOf(w));
    if (there_) {
      const text = `${tr('The system preset does not allow creation. \nPlease re-enter the printer model or nozzle diameter.')}${tr('\n\nAvailable nozzle profiles for this printer:')}\n${there_.nozzles.join('  ')}${tr('\n\nChoose YES to switch existing preset:')}\n${there_.preset}`;
      if (await info(text, { buttons: ['yes', 'no'] }) === 'yes') { dialog.close('done'); await changePrinter(there_); }
      return;
    }
    job = w; step(2);
  }

  // ---- page 2
  let job = null, base = null, reading = 0;
  const mine = () => { const by = new Map(); for (const p of ownPrinters().filter((x) => !x.bundle && !x.project && !x.vendor)) by.set(p.model, [...by.get(p.model) ?? [], { nozzle: p.nozzle, preset: p.name }]); return [...by].map(([m, variants]) => ({ model: m, variants })); };
  const sources = () => { const by = new Map(); for (const p of offered()) if (p.vendor !== 'Custom') by.set(p.vendor, [...by.get(p.vendor) ?? [], p]); if (mine().length) by.set('Custom', mine()); return new Map([...by].sort(([a], [b]) => (a < b ? -1 : 1))); };
  const baseVendor = comboBox({ items: () => items([...sources().keys()]), placeholder: tr('Select Vendor'), label: tr('Vendor'), width: 150, onChange: () => { base = null; lists(); } });
  const baseModel = comboBox({ items: [], placeholder: tr('Select Model'), label: tr('Select Model'), width: 280, onChange: () => { base = baseModel.value; read(); } });
  const from = radioGroup({ label: tr('Presets'), value: 'template', items: [{ value: 'template', label: tr('Create from Template') }, { value: 'printer', label: tr('Create Based on Current Printer') }], onChange: () => read() });
  const filaments = tickList('Filament Preset Template'), processes = tickList('Process Preset Template'), both = el('div', { class: 'vs-dlg-make-lists' }, filaments.node, processes.node);
  const page2 = el('div', {}, line('Printer Preset', el('span', { class: 'vs-dlg-make-small' }, tr('Create Based on Current Printer')), el('span', { class: 'vs-dlg-make-pair' }, baseVendor, baseModel)), line('Presets', from), both);
  function lists() {
    const all = baseVendor.value ? basesOf(sources().get(baseVendor.value) ?? [], job.nozzle).map((b) => ({ value: `${b.model} @ ${b.nozzle} nozzle`, label: `${b.model} @ ${b.nozzle} nozzle`, ...b })) : [];
    baseModel.items = all; base = all.some((b) => b.value === base) ? base : all[0]?.value ?? null; baseModel.value = base;
    read();
  }
  const chosen = () => { const b = baseModel.items.find((i) => i.value === base); return b && { vendor: baseVendor.value, model: b.model, variant: b.nozzle }; };
  /** The filaments and processes the new printer can have. */
  async function read() {
    const b = chosen(), now = ++reading;
    filaments.fill([]); processes.fill([]);
    if (!b) return;
    both.classList.add('vs-dlg-make-busy');
    try {
      const got = await printerBase(b.vendor, b.model, b.variant, from.value === 'template');
      if (now !== reading) return;
      filaments.fill(got.filaments.map((f) => f.name)); processes.fill(got.processes.map((p) => p.name));
    } catch (e) { if (now === reading) info(/no_printer|no_vendor/.test(e.message) ? tr('The printer preset was not found, please reselect.') : friendly(e)); } finally { if (now === reading) both.classList.remove('vs-dlg-make-busy'); }
  }
  async function create() {
    const b = chosen();
    if (!b) return say(tr('You have not yet chosen which printer preset to create based on. Please choose the vendor and model of the printer'));
    if (!filaments.picked().length) return say(tr('You need to select at least one filament preset.'));
    if (!processes.picked().length) return say(tr('You need to select at least one process preset.'));
    const w = { ...job, ...b, template: from.value === 'template', filaments: filaments.picked(), processes: processes.picked() };
    try {
      const { exists } = await createPrinter(w, { check: true });
      if ((exists.printer || exists.presets.length) && await info(tr('The printer preset you created already has a preset with the same name. Do you want to overwrite it?\n\tYes: Overwrite the printer preset with the same name, and filament and process presets with the same preset name will be recreated \nand filament and process presets without the same preset name will be reserve.\n\tCancel: Do not create a preset, return to the creation interface.'), { buttons: ['yes', 'cancel'] }) !== 'yes') return false;
      const made = await createPrinter(w, { overwrite: true });
      dialog.close('done');
      const mineNow = ownPrinters().find((p) => p.name === made.printer);
      if (mineNow && await changePrinter({ vendor: mineNow.vendor, model: mineNow.model, preset: made.printer }) && await created('Printer')) openWindow('printer');
    } catch (e) { info(e.message === 'system_name' ? tr('The system preset does not allow creation. \nPlease re-enter the printer model or nozzle diameter.') : friendly(e)); }
    return true;
  }

  // ---- the frame of both
  const one = icon('step_1', 20), two = icon('step_2_ready', 20), body = el('div', { class: 'vs-dlg-make' }), page = el('div', { class: 'vs-dlg-make-page' }), foot = el('div', {});
  body.append(el('div', { class: 'vs-dlg-make-steps' }, one, el('span', {}, tr('Create Printer')), el('i', {}), two, el('span', {}, tr('Import Preset'))), page, foot);
  let working = false;
  const once = (run) => async () => { if (working) return; working = true; try { await run(); } finally { working = false; } };
  function step(n) {
    setIcon(one, n === 1 ? 'step_1' : 'step_is_ok'); setIcon(two, n === 1 ? 'step_2_ready' : 'step_2');
    page.replaceChildren(n === 1 ? page1 : page2);
    const buttons = n === 1 ? [{ id: 'ok', onClick: once(next) }, { id: 'cancel', onClick: () => dialog.close() }] : [{ id: 'return', label: tr('Return'), onClick: () => step(1) }, { id: 'create', label: tr('Create'), onClick: once(create) }, { id: 'cancel', onClick: () => dialog.close() }];
    foot.replaceChildren(dialogButtons({ buttons, primary: n === 1 ? 'ok' : 'create', left: n === 1 ? 0 : 1, tr, onPick: (_, b) => b.onClick() }));
    if (n === 2) { baseVendor.items = baseVendor.items; lists(); }
    if (dialog) focus(foot.querySelector(`[data-button="${n === 1 ? 'ok' : 'create'}"]`));
  }
  let dialog = null;
  draw(); step(1);
  dialog = shown = openDialog({ title: tr('Create Printer/Nozzle'), body, padding: false, className: 'vs-dlg-making', focus: foot.querySelector('[data-button="ok"]') });
  await dialog.closed;
  shown = null;
  return null;
}

/** "Printer Created", "Filament Created" (CreatePresetSuccessfulDialog); true: go to the settings. */
export async function created(what) {
  const printer = what === 'Printer', words = printer ? tr('Please go to printer settings to edit your presets') : tr('Please go to filament setting to edit your presets if you need.\nPlease note that nozzle temperature, hot bed temperature, and maximum volumetric speed has a significant impact on printing quality. Please set them carefully.');
  return await openDialog({ title: tr(`${what} Created Successfully`), className: 'vs-dlg-created', body: [icon('create_success', 24), el('div', {}, el('strong', {}, tr(`${what} Created`)), el('p', {}, words))],
    buttons: printer ? [{ id: 'ok', label: tr('Printer Setting') }, 'cancel'] : ['ok'] }).closed === 'ok';
}
