// The row with undo, preset list, save, delete and search (02 §10, 03 §2).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { bundleName, changePrinter, chooseFilament, chooseProcess, deletePreset, filamentColour, filamentsOffered, offered, ownPrinters, savePresets, setFilamentCount } from '../core/presets.js';
import { fill } from '../core/config-checks.js';
import { isOn } from '../core/config-rules.js';
import { friendly } from '../core/queue.js';
import { resetOptions } from '../core/options.js';
import * as savePreset from '../dialogs/save-preset.js';
import { ask, comboBox, el, iconButton, modeSwitch } from '../ui/index.js';
import { tellError } from './commit.js';
import { keepFocus } from './field.js';
import { setMode } from './pages.js';
import { openSearch } from './search.js';
import { mayLeaveFilament } from './temperature.js';

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** The preset that is being edited: its name in the lists. */
export const editedName = (scope) => (scope === 'printer' ? S.es?.printer.name : S.es?.[scope]) ?? '';
const entry = (scope, name = editedName(scope)) => S.presets[scope].find((p) => p.name === name);
/** Own presets that hold on to this one. */
export const heirs = (scope, name) => S.presets[scope].filter((p) => p.user && p.name !== name && p.inherits === name).map((p) => p.alias);
const colourOf = (name) => { const c = filamentColour(name); return c ? () => el('span', { class: 'vs-set-dot', style: { background: c } }) : undefined; };

/** TabPresetComboBox::update: those inside the project, the own ones, a second list for each bundle, then the program's; those that fit, and
 *  the one in use. */
export function presetItems(scope) {
  const now = editedName(scope), wanted = scope === 'filament' ? filamentsOffered() : null, dirty = S.es?.dirty[scope].changed.length > 0;
  const installed = scope === 'printer' ? new Set(offered().flatMap((p) => { const ticked = S.installed?.[`${p.vendor}/${p.model}`]; return ticked ? p.variants.filter((v) => ticked.includes(v.nozzle)).map((v) => v.preset) : []; })) : null;
  const fits = (p) => p.name === now || (p.compatible !== false && (p.user || (wanted ? wanted.get(p.alias) !== false : installed ? installed.has(p.name) : true)));
  const row = (name, user, shown = name, title) => ({ value: name, label: dirty && name === now && scope !== 'print' ? `* ${shown}` : shown, icon: scope === 'filament' ? colourOf(name) : undefined, user, title }); // the program stars filaments and printers, not processes
  const own = S.presets[scope].filter((p) => p.user && fits(p)), system = new Map(S.presets[scope].filter((p) => !p.user && fits(p)).map((p) => [p.name, row(p.name, false, p.name, p.description)])), bundles = new Map();
  for (const p of own) if (p.bundle) bundles.set(p.bundle, [...bundles.get(p.bundle) ?? [], row(p.name, true, p.alias)]);
  for (const name of installed ?? []) if (!system.has(name)) system.set(name, row(name)); // of vendors that are not loaded
  const group = (label, rows) => (rows.length ? [{ split: true, label: tr(label) }, ...rows.sort((a, b) => byName(a.value, b.value))] : []);
  return [...group('Project-inside presets', own.filter((p) => p.project).map((p) => row(p.name, true))), ...group('User presets', own.filter((p) => !p.project && !p.bundle).map((p) => row(p.name, true))),
    ...(bundles.size ? [{ split: true, label: tr('Bundle presets') }, ...[...bundles].map(([id, items]) => ({ label: bundleName(id), items }))] : []), ...group('System presets', [...system.values()])];
}
function choose(scope, name) {
  if (scope === 'print') return chooseProcess(name);
  if (scope === 'filament') return chooseFilament(S.slot, name);
  const p = offered().find((x) => x.variants.some((v) => v.preset === name)) ?? ownPrinters().find((x) => x.name === name);
  return p && changePrinter({ vendor: p.vendor, model: p.model, preset: name });
}

/** Opens Save preset and saves. true when it was saved. */
export async function save(scope) {
  if (scope === 'filament' && !await mayLeaveFilament()) return false;
  const names = await savePreset.open([scope]);
  if (!names) return false;
  try { await savePresets(names); return true; } catch (e) { await tellError(friendly(e)); return false; }
}
/** All of a preset back to what is saved. On a printer with several tools the filaments follow the number of nozzles (TabPrinter::on_preset_loaded). */
async function resetAll(scope) {
  const nozzles = (from) => [from.printer.nozzle_diameter].flat().length, others = scope === 'printer' && nozzles(S.cfg) !== nozzles(S.base);
  if (await resetOptions(scope) && others && !isOn(S.cfg.printer.single_extruder_multi_material) && S.es.filaments.length !== nozzles(S.cfg)) await setFilamentCount(nozzles(S.cfg));
}
/** Tab::delete_preset */
export async function remove(scope) {
  const name = editedName(scope), children = heirs(scope, name), title = fill(tr('%1% Preset'), tr('Delete'));
  if (children.length) { await ask({ icon: 'warning', title, text: `${tr('Presets inherited by other presets cannot be deleted!')}\n${tr('The following presets inherit this preset.')}\n${children.map((n) => ` - ${n}`).join('\n')}` }); return false; }
  const text = scope === 'filament' ? tr('Are you sure to delete the selected preset?\nIf the preset corresponds to a filament currently in use on your printer, please reset the filament information for that slot.') : fill(tr('Are you sure to %1% the selected preset?'), tr('Delete'));
  return await ask({ icon: 'question', title, text, buttons: ['yes', 'no'] }) === 'yes' && deletePreset(scope, name);
}

/** scope: 'print', 'filament' or 'printer'; locked: the preset cannot be changed here (quick edit of a filament). Answers { update, close } */
export function mountPresetBar(host, scope, { locked = false } = {}) {
  let unclick = false;
  const undo = iconButton({ icon: 'undo', title: () => tr('Click to reset all settings to the last saved preset.'), className: 'vs-set-undo', 'data-control': 'preset-undo', onClick: () => resetAll(scope) });
  const what = { print: 'Process', filament: 'Filament', printer: 'Machine' }[scope];
  const combo = comboBox({ items: () => (S.es ? presetItems(scope) : []), width: 'auto', label: tr(what), className: 'vs-set-preset', 'data-control': `preset-${scope}`, onChange: async (name) => { if (unclick) return; unclick = true; try { await choose(scope, name); } finally { unclick = false; update(); } } });
  const keep = iconButton({ icon: 'save', title: () => fill(tr('Save current %s'), tr(what)), className: 'vs-set-save', 'data-control': 'preset-save', onClick: () => save(scope) });
  const drop = iconButton({ icon: 'cross', title: () => tr('Delete this preset'), className: 'vs-set-delete', 'data-control': 'preset-delete', onClick: () => remove(scope) });
  const find = iconButton({ icon: 'search', title: () => tr('Search in preset'), className: 'vs-set-find', 'data-control': 'preset-search', onClick: () => openSearch(row, scope) });
  const modes = scope === 'print' ? [] : [iconButton({ icon: 'advanced', title: () => tr('Cycle settings visibility'), className: 'vs-set-cycle', onClick: () => slider.next() })];
  const slider = modes.length ? modeSwitch({ value: S.mode, onChange: setMode }) : null;
  const row = el('div', { class: `vs-set-bar vs-set-bar-${scope}` }, undo, combo, keep, drop, find, ...modes, slider);
  host.append(row);

  function update() {
    row.hidden = !S.printerReady || !S.es;
    if (row.hidden) return;
    const dirty = S.es.dirty[scope].changed.length > 0, busy = S.phase === 'slicing', names = { undo: 'Click to reset all settings to the last saved preset.', keep: 'Save current %s', drop: 'Delete this preset', find: 'Search in preset' };
    for (const [node, text] of [[undo, tr(names.undo)], [keep, fill(tr(names.keep), tr(what))], [drop, tr(names.drop)], [find, tr(names.find)]]) node.setAttribute('aria-label', text);
    if (!dirty) keepFocus(undo, combo);
    undo.classList.toggle('vs-set-on', dirty); undo.tabIndex = dirty ? 0 : -1;
    if (!unclick) { combo.items = () => presetItems(scope); combo.value = editedName(scope); }
    combo.disabled = locked || busy;
    keep.disabled = busy;
    if (!entry(scope)?.user) keepFocus(drop, combo);
    drop.hidden = !entry(scope)?.user; drop.disabled = locked || busy;
    if (slider) { slider.disabled = modes[0].disabled = S.mode === 'develop'; if (S.mode !== 'develop') slider.value = S.mode; }
  }
  const offs = ['job', 'state', 'printer', 'mode'].map((name) => on(name, (data) => { if (!data?.download) update(); }));
  update();
  return { row, update, close: () => { for (const off of offs) off(); row.remove(); } };
}
