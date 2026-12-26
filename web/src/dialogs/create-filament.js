// Create Filament, Edit Filament and Add Preset (PLAN 10.3; CreateFilamentPresetDialog, EditFilamentPresetDialog, CreatePresetForPrinterDialog).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { fill } from '../core/config-checks.js';
import { createFilament, filamentBases, filamentOf } from '../core/own-presets.js';
import { chooseFilament, deletePreset } from '../core/presets.js';
import { friendly } from '../core/queue.js';
import { heirs } from '../settings/preset-bar.js';
import { openWindow } from '../settings/window.js';
import { button, checkBox, comboBox, el, openDialog, radioGroup } from '../ui/index.js';
import { ask } from './ask.js';
import { created, info, line, nameField, nameText, tickList } from './create-printer.js';

/** CreatePresetsDialog.cpp filament_vendors */
const VENDORS = '3Dgenius|3DJake|3DXTECH|3D BEST-Q|3D Hero|3D-Fuel|Aceaddity|AddNorth|Amazon Basics|AMOLEN|Ankermake|Anycubic|Atomic|AzureFilm|BASF|Bblife|BCN3D|Beyond Plastic|California Filament|Capricorn|CC3D|colorFabb|Comgrow|Cookiecad|Creality|CERPRiSE|Das Filament|DO3D|DOW|DREMC|DSM|Duramic|ELEGOO|Eryone|Essentium|eSUN|Extrudr|Fiberforce|Fiberlogy|FilaCube|Filamentive|Fillamentum|FLASHFORGE|Formfutura|Francofil|FusRock|FilamentOne|Fil X|GEEETECH|Giantarm|Gizmo Dorks|GreenGate3D|HATCHBOX|Hello3D|IC3D|IEMAI|IIID Max|INLAND|iProspect|iSANMATE|Justmaker|Keene Village Plastics|Kexcelled|LDO|MakerBot|MatterHackers|MIKA3D|NinjaTek|Nobufil|Novamaker|OVERTURE|OVVNYXE|Polymaker|Priline|Printed Solid|Protopasta|Prusament|Push Plastic|R3D|re3D|Re-pet3D|Recreus|Regen|RatRig|Sain SMART|SliceWorx|Snapmaker|SnoLabs|Spectrum|SUNLU|TTYT3D|Tianse|UltiMaker|Valment|Verbatim|VO3D|Voxelab|VOXELPLA|YOOPAI|Yousu|Ziro|Zyltech'.split('|').sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
const items = (list) => list.map((v) => ({ value: v, label: v }));
const say = (text) => { info(text); return false; };
/** Makes the presets; asks before it takes the place of others. True when they are there now. */
async function make(wanted) {
  const { exists, alias_exists: alias, name } = await createFilament(wanted, { check: true });
  if (alias && !wanted.filament_id && await info(fill(tr('The Filament name %s you created already exists.\nIf you continue, the preset created will be displayed with its full name. Do you want to continue?'), name), { buttons: ['yes', 'no'] }) !== 'yes') return false;
  if (exists.length && await info(`${tr('Some existing presets have failed to be created, as follows:\n')}${exists.join('\n')}\n${tr('\nDo you want to rewrite it?')}`, { buttons: ['yes', 'no'] }) !== 'yes') return false;
  return (await createFilament(wanted, { overwrite: true })).created;
}
const WRONG = { reserved_vendor: '"Bambu" or "Generic" cannot be used as a Vendor for custom filaments.', vendor_is_number: 'The vendor cannot be a number. Please re-enter.', nothing_chosen: 'You have not selected a printer or preset yet. Please select at least one.', empty_name: 'There may be escape characters in the vendor or serial input of filament. Please delete and re-enter.' };
const tell = (e) => info(WRONG[e.message] ? tr(WRONG[e.message]) : friendly(e));

let shown = null;
/** Create Filament */
export async function open() {
  if (shown || !S.printerReady) return null;
  let bases = null;
  try { bases = await filamentBases(''); } catch (e) { tell(e); return null; }
  const vendor = comboBox({ items: items(VENDORS), placeholder: tr('Select Vendor'), label: tr('Vendor'), width: 200 }), ownVendor = nameField(tr('Input Custom Vendor'), 50), typedVendor = el('span', { class: 'vs-dlg-make-one', hidden: true }, ownVendor);
  const other = checkBox({ label: tr("Can't find vendor I want"), onChange: (on) => { vendor.hidden = on; typedVendor.hidden = !on; if (on) ownVendor.input.focus(); } });
  const type = comboBox({ items: items([...bases.types].sort()), placeholder: tr('Select Type'), label: tr('Type'), width: 200, onChange: () => read() }), serial = nameField('', 50);
  serial.input.setAttribute('aria-label', tr('Serial'));
  const how = radioGroup({ label: tr('Filament Preset'), value: 'filament', items: [{ value: 'filament', label: tr('Create Based on Current Filament') }, { value: 'preset', label: tr('Copy Current Filament Preset ').trim() }], onChange: () => draw() });
  const like = comboBox({ items: [], placeholder: tr('Select Filament Preset'), label: tr('Select Filament Preset'), width: 300, onChange: () => draw() });
  how.children[0].after(like);
  const words = el('p', { class: 'vs-dlg-make-words' }), printers = tickList('', { foot: false });
  let rows = []; // for "Copy Current Filament Preset": a box for each printer and the preset it copies
  async function read() {
    const wanted = type.value;
    like.items = []; like.value = undefined; bases = { ...bases, filaments: [], printers: [] }; draw();
    try { const got = await filamentBases(wanted); if (type.value !== wanted) return; bases = got; } catch (e) { tell(e); return; }
    like.items = bases.filaments.map((f) => ({ value: f.filament_id, label: f.name })); like.value = undefined;
    draw();
  }
  function draw() {
    const copy = how.value === 'preset';
    like.hidden = copy; rows = [];
    words.textContent = tr(copy ? 'We would rename the presets as "Vendor Type Serial @printer you selected".\nTo add preset for more printers, please go to printer selection' : 'We could create the filament presets for your following printer:');
    if (copy) {
      rows = (bases.printers ?? []).map((p) => { const box = checkBox({ label: p.printer, title: p.printer }), preset = comboBox({ items: items(p.presets), value: p.presets[0], label: p.printer, width: 200 }); return { box, node: el('div', { class: 'vs-dlg-make-copy' }, box, preset), get: () => ({ printer: p.printer, preset: preset.value }) }; });
      printers.fill([]); printers.grid.replaceChildren(...rows.map((r) => r.node));
    } else printers.fill((bases.filaments ?? []).find((f) => f.filament_id === like.value)?.from.map((f) => f.printer) ?? []);
    printers.grid.classList.toggle('vs-dlg-make-two', copy);
    printers.node.hidden = !printers.grid.children.length;
  }
  async function create() {
    const v = other.checked ? ownVendor.value : vendor.value ?? '';
    if (!v) return say(tr(other.checked ? 'Custom vendor is missing, please input custom vendor.' : 'Vendor is not selected, please reselect vendor.'));
    if (!type.value) return say(tr('Filament type is not selected, please reselect type.'));
    if (!serial.value) return say(tr('Filament serial is not entered, please enter serial.'));
    if (!nameText(v).trim() || !nameText(serial.value).trim()) return say(tr('All inputs in the custom vendor or serial are spaces. Please re-enter.'));
    const from = how.value === 'preset' ? rows.filter((r) => r.box.checked).map((r) => r.get()) : (bases.filaments.find((f) => f.filament_id === like.value)?.from ?? []).filter((f) => printers.picked().includes(f.printer));
    if (!from.length) return say(tr(WRONG.nothing_chosen));
    try {
      if (!await make({ vendor: nameText(v).trim(), type: type.value, serial: nameText(serial.value).trim(), from })) return false;
      dialog.close('done');
      await created('Filament');
    } catch (e) { tell(e); }
    return true;
  }
  let working = false;
  draw();
  const dialog = shown = openDialog({ title: tr('Create Filament'), padding: false, resizable: true, className: 'vs-dlg-making vs-dlg-spool', primary: 'create', focus: vendor,
    buttons: [{ id: 'create', label: tr('Create'), onClick: () => { if (!working) { working = true; create().finally(() => { working = false; }); } return false; } }, 'cancel'],
    body: el('div', { class: 'vs-dlg-make' }, el('h3', {}, tr('Basic Information')), line('Vendor', vendor, typedVendor, other), line('Type', type), line('Serial', el('span', { class: 'vs-dlg-make-one' }, serial), el('span', { class: 'vs-dlg-make-small' }, tr('e.g. Basic, Matte, Silk, Marble'))),
      el('hr'), el('h3', {}, tr('Add Filament Preset under this filament')), line('Filament Preset', how), words, printers.node) });
  await dialog.closed;
  shown = null;
  return null;
}

/** Edit Filament. id: the filament_id of one of the visitor's. "Edit Preset" goes to the Material settings and comes back here, as in the program. */
export async function edit(id) {
  if (shown || !filamentOf(id)) return null;
  const facts = el('div', {}), tree = el('div', { class: 'vs-dlg-own-tree', role: 'list' }), note = el('p', { class: 'vs-dlg-make-words' }, tr('Note: If the only preset under this filament is deleted, the filament will be deleted after exiting the dialog.'));
  const small = (label, style, onClick) => button({ label: tr(label), type: 'compact', style, onClick });
  function draw() {
    const f = filamentOf(id);
    if (!f) { dialog?.close('done'); return; }
    const short = f.serial.length > 40 ? `${f.serial.slice(0, 20)}...` : f.serial;
    facts.replaceChildren(...[['Vendor', f.vendor], ['Type', f.type], ['Serial', el('span', { title: f.serial }, short)]].map(([label, value]) => line(label, value)));
    tree.replaceChildren(...[...f.printers].flatMap(([printer, presets]) => [el('div', { class: 'vs-dlg-own-printer', role: 'listitem' }, printer), ...presets.map((p) => el('div', { class: 'vs-dlg-own-preset', role: 'listitem', data: { preset: p.name } }, el('span', { title: p.name }, p.name), small('Edit Preset', 'regular', () => change(p)), small('Delete Preset', 'alert', () => drop(p))))]));
    note.hidden = !(f.printers.size === 1 && [...f.printers.values()][0].length === 1);
  }
  async function change(p) {
    dialog.close('edit');
    if (await chooseFilament(S.slot, p.name)) await openWindow('filament', undefined, { locked: true });
    edit(id);
  }
  async function drop(p) {
    const children = heirs('filament', p.name);
    if (children.length) { await ask({ icon: 'error', title: tr('Delete Preset'), text: `${tr('Presets inherited by other presets cannot be deleted')}\n${tr('The following presets inherit this preset.')}\n${children.map((n) => ` - ${n}`).join('\n')}` }); return; }
    const text = p.inherits ? tr('Are you sure to delete the selected preset?') : tr('Are you sure to delete the selected preset?\nIf the preset corresponds to a filament currently in use on your printer, please reset the filament information for that slot.');
    if (await ask({ icon: 'question', title: tr('Delete preset'), text, buttons: ['yes', 'no'] }) === 'yes') { await deletePreset('filament', p.name); draw(); }
  }
  /** Those with a parent first, then the parents. */
  async function dropAll() {
    if (await ask({ icon: 'warning', title: tr('Delete filament'), text: tr('All the filament presets belong to this filament would be deleted.\nIf you are using this filament on your printer, please reset the filament information for that slot.'), buttons: ['yes', 'cancel'] }) !== 'yes') return;
    for (const p of [...filamentOf(id)?.presets ?? []].sort((a, b) => Boolean(b.inherits) - Boolean(a.inherits))) await deletePreset('filament', p.name);
    dialog.close('done');
  }
  draw();
  const dialog = shown = openDialog({ title: tr('Edit Filament'), padding: false, className: 'vs-dlg-making vs-dlg-spool', left: 1, primary: 'ok', buttons: [{ id: 'delete', label: tr('Delete'), style: 'alert', onClick: () => { dropAll(); return false; } }, 'ok'],
    body: el('div', { class: 'vs-dlg-make' }, el('h3', {}, tr('Basic Information')), facts, el('hr'), el('h3', {}, tr('Filament presets under this filament')), el('div', { class: 'vs-dlg-own-add' }, button({ label: tr('+ Add Preset'), type: 'window', onClick: async () => { if (await addPreset(filamentOf(id), id)) draw(); } })), tree, note), onClose: () => { shown = null; } });
  await dialog.closed;
  return null;
}

/** Add Preset: the filament for another printer, like one that is there. */
async function addPreset(filament, id) {
  let bases;
  try { bases = await filamentBases(filament.type); } catch (e) { tell(e); return false; }
  const like = comboBox({ items: [], label: tr('Copy preset from filament'), width: 280 }), printer = comboBox({ items: items(bases.printers.map((p) => p.printer)), label: tr('Printer'), width: 280, onChange: (v) => { const { presets } = bases.printers.find((p) => p.printer === v); like.items = items(presets); like.value = presets[0]; } });
  const dialog = openDialog({ title: tr('Add Preset'), padding: false, className: 'vs-dlg-making', focus: printer,
    buttons: [{ id: 'ok', onClick: () => { add(); return false; } }, 'cancel'], body: el('div', { class: 'vs-dlg-make vs-dlg-make-add' }, el('h3', {}, tr('Add preset for new printer')), el('label', {}, tr('Printer')), printer, el('label', {}, tr('Copy preset from filament')), like) });
  async function add() {
    if (!printer.value || !like.value) { say(tr('The filament choice not find filament preset, please reselect it')); return; }
    try { if (await make({ vendor: filament.vendor, type: filament.type, name: filament.name, filament_id: id, from: [{ printer: printer.value, preset: like.value }] })) dialog.close('added'); } catch (e) { tell(e); }
  }
  return await dialog.closed === 'added';
}
