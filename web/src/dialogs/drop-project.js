// "Drop project file": open a 3MF as a project, or only its models (06 §14.3), and everything else the program asks or
// says while a file is opened or saved, in its words. core/files.js asks; the boxes stand here. Role K.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { select } from '../core/actions.js';
import { define, run } from '../core/actions-registry.js';
import { openingMessage, ownPresets } from '../core/archive.js';
import { answer, emit, on } from '../core/bus.js';
import '../core/commands.js'; // first its entries, then what is completed here
import { engine } from '../core/engine.js';
import { keepHandle, mayLeaveProject, saveProject } from '../core/files.js';
import { pref, setPref } from '../core/prefs.js';
import { checkBox, el, openDialog, progressBar, radioGroup } from '../ui/index.js';
import { ask } from './ask.js';

/** Fills %s, %d and %1% one after the other. */
const put = ([text, ...values]) => values.reduce((s, v) => s.replace(/%(\d+\$)?[sd]|%\d+%/, () => v), tr(text));

/** Answers the question 'openProject' of core/files.js: 'project', 'models' or 'cancel'. */
export async function open({ name }) {
  const how = pref('project_load_behaviour');
  if (how === 'load_geometry_only') return 'models';
  const as = how === 'always_ask' || (how === 'ask_when_relevant' && S.objects.length) ? await choose(name) : 'project';
  return as === 'project' && !await mayLeaveProject() ? 'cancel' : as;
}
async function choose(name) {
  const choice = radioGroup({ items: [{ value: 'project', label: tr('Open as project') }, { value: 'models', label: tr('Import geometry only') }], value: 'models', label: tr('Please select an action') });
  const dialog = openDialog({ title: tr('Drop project file'), className: 'vs-dlg-drop', buttons: ['ok', 'cancel'], body: [el('p', {}, tr('Please select an action')), el('p', { class: 'vs-bold' }, name), choice] });
  dialog.primary.focus(); // Enter opens, as on the desktop
  return await dialog.closed === 'ok' ? choice.value : 'cancel';
}

const yesNo = (title, text, buttons = ['yes', 'no'], icon = 'question') => ask({ icon, title: tr(title), text, buttons });
answer('openForeign', open);
answer('tooSmall', ({ name }) => yesNo('Object too small', put(['The object from file %s is too small, and maybe in meters or inches.\n Do you want to scale to millimeters?', name])));
answer('tooLarge', ({ must }) => yesNo('Object too large', tr('Your object appears to be too large, do you want to scale it down to fit the print bed automatically?'), must ? ['yes'] : ['yes', 'no']));
answer('importFailed', async ({ error, empty }) => {
  await ask({ icon: 'Verslicer_192px_grayscale.png', title: tr('%s error').replace('%s', 'VerSlicer'), text: empty ? tr('Loading of a model file failed.') : error });
  if (empty) await yesNo('Warning', tr('The file does not contain any geometry data.'), ['yes'], 'warning');
  return true;
});
answer('saveFailed', async () => { await yesNo('Save project', tr('Failed to save the project.\nPlease check whether the folder exists online or if other programs open the project file.'), ['ok'], 'warning'); return true; });
answer('projectGone', () => yesNo('Error', tr('The project is no longer available.'), ['ok'], 'error'));

/** Before a 3MF is opened as a project: who made it, and G-code in it that somebody should look at. */
answer('opening', async ({ facts }) => {
  const system = {}, known = (key) => key in S.defs || Object.values(S.cfg).some((c) => key in c) || QUIET.test(key);
  const message = openingMessage(facts, S.version, known);
  if (message) await ask({ icon: 'info', title: `VerSlicer - ${tr(message.title)}`, text: put(message.text) + (message.more ? `\n\n${tr(message.more)}` : '') });
  if (!facts.config || facts.from === 'prusa' || pref('no_warn_when_modified_gcodes')) return true;
  for (const kind of ['printer', 'filament']) system[kind] = new Set(S.presets[kind].filter((p) => !p.user).map((p) => p.name));
  for (const p of S.printers) for (const v of p.variants ?? []) system.printer.add(v.preset);
  // Another brand's filaments are known only when its profiles are loaded; without them nothing can be said.
  const maker = S.printers.find((p) => p.model === facts.config.printer_model)?.vendor;
  const found = maker && engine.vendors.has(maker) ? ownPresets(facts.config, system) : null;
  if (!found) return true;
  const [title, before, after] = found.kind === 'gcodes'
    ? [tr('Modified G-code'), tr('The 3MF has the following modified G-code in filament or printer presets:'), tr('Please confirm that all modified G-code is safe to prevent any damage to the machine!')]
    : [tr('Customized Preset'), tr('The 3MF has the following customized filament or printer presets:'), tr('Please confirm that the G-code within these presets is safe to prevent any damage to the machine!')];
  const again = checkBox({ label: tr("Don't show again") });
  await ask({ icon: 'info', title, text: [`${before}\n${found.names.map((n) => `-${n}\n`).join('')}\n${after}`, el('div', { class: 'vs-dlg-again' }, again)] });
  if (again.checked) setPref('no_warn_when_modified_gcodes', true);
  return true;
});
/** Keys of a project that are no settings: where it comes from and what its presets are called. */
const QUIET = /^(name|from|version|is_custom_defined|inherits|.*_settings_id|filament_ids|print_compatible_printers|.*_group|different_settings_to_system|upward_compatible_.*|.*_self_index|.*_extruder_(id|variant)|extruder_.*|flush_volumes_.*|filament_map.*|filament_colour.*|wipe_tower_[xy]|curr_bed_type|compatible_.*|thumbnail.*|.*host.*|.*notes)$/;

// "Loading…": comes only when it takes a moment. The engine cannot be stopped in the middle of a file, so there is no Cancel.
let box = null, soon = 0;
on('loading', ({ name }) => {
  clearTimeout(soon);
  if (!name) { const old = box; box = null; old?.close('done'); return; }
  soon = setTimeout(() => {
    box = openDialog({ title: `${tr('Loading')}...`, width: 376, className: 'vs-dlg-loading', body: [el('p', {}, put(['Loading file: %s', name])), progressBar({ value: null, width: '100%', height: 6 })], canClose: (result) => result === 'done' });
  }, 400);
});

// What was opened is selected, as on the desktop; not after a project.
on('opened', ({ added, project }) => {
  if (project || !added.length) return;
  select(added);
  for (const o of S.objects) if (added.some((i) => i.object === o.id) && o.volumes.length === 1 && o.triangles > 1_000_000) {
    emit('notice', { level: 'info', text: put(["Processing model '%1%' with more than 1M triangles could be slow. It is highly recommended to simplify the model.", o.name]), link: { text: tr('Simplify model'), run: () => run('object.simplify') } });
  }
});

// A dropped file brings its place on the disk along in Chrome and Edge: "Save Project" can then write it there.
globalThis.document?.addEventListener?.('drop', (e) => {
  for (const item of e.dataTransfer?.items ?? []) if (item.kind === 'file' && item.getAsFileSystemHandle) { const file = item.getAsFile(); if (file) keepHandle(file, item.getAsFileSystemHandle().catch(() => null)); }
}, true);
define({ id: 'file.save_as', enabled: () => S.printerReady && S.phase !== 'slicing' && !S.busy, run: () => saveProject({ as: true }) }); // also without a model
