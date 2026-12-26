// "Drop project file": open a 3MF as a project, or only its models (06 §14.3), and everything else the program asks or
// says while a file is opened or saved, in its words. core/files.js asks; the boxes stand here. Role K.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { select } from '../core/actions.js';
import { run } from '../core/actions-registry.js';
import { openingMessage } from '../core/archive.js';
import { answer, emit, on } from '../core/bus.js';
import '../core/commands.js'; // first its entries, then what is completed here
import { keepHandle, mayLeaveProject } from '../core/files.js';
import { pref, setPref } from '../core/prefs.js';
import { labelOf } from '../settings.js';
import { save } from '../settings/preset-bar.js';
import { checkBox, dialogOpen, el, openDialog, progressBar, radioGroup } from '../ui/index.js';
import { ask } from './ask.js';
import { changeTable } from './unsaved.js';

/** Fills %s, %d and %1% one after the other. */
const put = ([text, ...values]) => values.reduce((s, v) => s.replace(/%(\d+\$)?[sd]|%\d+%/, () => v), tr(text));

/** Answers the question 'openProject' of core/files.js: 'project', 'models' or 'cancel'. */
export async function open({ name }) {
  const how = pref('project_load_behaviour');
  const as = how === 'load_geometry_only' ? 'models' : how === 'always_ask' || (how === 'ask_when_relevant' && S.objects.length) ? await choose(name) : 'project';
  return as === 'project' && !await mayLeaveProject() ? 'cancel' : as;
}
answer('projectOrModels', ({ name }) => choose(name));
async function choose(name) {
  const choice = radioGroup({ items: [{ value: 'project', label: tr('Open as project') }, { value: 'models', label: tr('Import geometry only') }], value: 'models', label: tr('Please select an action') });
  const dialog = openDialog({ title: tr('Drop project file'), className: 'vs-dlg-drop', buttons: ['ok', 'cancel'], body: [el('p', {}, tr('Please select an action')), el('p', { class: 'vs-bold' }, name), choice] });
  dialog.primary.focus(); // Enter opens, as on the desktop
  return await dialog.closed === 'ok' ? choice.value : 'cancel';
}

const yesNo = (title, text, buttons = ['yes', 'no'], icon = 'question') => ask({ icon, title: tr(title), text, buttons });
answer('zeroVolume', () => yesNo('The volume of the object is zero', tr('Objects with zero volume removed'), ['ok'], 'info'));
answer('tooSmall', ({ name }) => yesNo('Object too small', put(['The object from file %s is too small, and maybe in meters or inches.\n Do you want to scale to millimeters?', name])));
answer('multipart', () => yesNo('Multi-part object detected', tr('This file contains several objects positioned at multiple heights.\nInstead of considering them as multiple objects, should \nthe file be loaded as a single object having multiple parts?'), ['yes', 'no'], 'warning'));
answer('tooLarge', ({ must }) => yesNo('Object too large', tr('Your object appears to be too large, do you want to scale it down to fit the print bed automatically?'), must ? ['yes'] : ['yes', 'no']));
/** Several model files at once: { one: as parts of one object, drop: each falls onto the plate by itself } */
answer('severalFiles', async () => {
  const drop = checkBox({ label: tr('Auto-Drop'), checked: true });
  return { one: await ask({ title: tr('Object with multiple parts was detected'), text: tr('Load these files as a single object with multiple parts?\n').trim(), buttons: ['yes', 'no'], extra: drop }) === 'yes', drop: drop.checked };
});
answer('gcodeAlone', ({ models }) => ask({ icon: 'info', title: tr('G-code loading'), text: tr(models ? 'G-code files cannot be loaded with models together!' : 'Only one G-code file can be opened at the same time.') }));
answer('previewOnly', () => ask({ icon: 'info', title: tr('Add Models'), text: tr('Cannot add models when in preview mode!') }));
answer('noGcode', async ({ name, error }) => { await ask({ icon: 'warning', title: `VerSlicer - ${tr('Error occurs while loading G-code file')}`, text: error || `${tr('The selected file')}:\n${name}\n${tr('does not contain valid G-code.')}`, buttons: ['close'] }); return true; });
answer('importFailed', async ({ error, empty }) => {
  await ask({ icon: 'Verslicer_192px_grayscale.png', title: tr('%s error').replace('%s', 'VerSlicer'), text: empty ? tr('Loading of a model file failed.') : error });
  if (empty) await yesNo('Warning', tr('The file does not contain any geometry data.'), ['yes'], 'warning');
  return true;
});
answer('saveFailed', async () => { await yesNo('Save project', tr('Failed to save the project.\nPlease check whether the folder exists online or if other programs open the project file.'), ['ok'], 'warning'); return true; });

/** Before a 3MF is opened as a project: who made it. */
answer('opening', async ({ facts }) => {
  const message = openingMessage(facts, S.version, (key) => key in S.defs || Object.values(S.cfg).some((c) => key in c) || QUIET.test(key));
  if (message) await ask({ icon: 'info', title: `VerSlicer - ${tr(message.title)}`, text: put(message.text) + (message.more ? `\n\n${tr(message.more)}` : '') });
  return true;
});
/** Keys of a project that are no settings: where it comes from and what its presets are called. */
const QUIET = /^(name|from|version|is_custom_defined|inherits|.*_settings_id|filament_ids|print_compatible_printers|.*_group|different_settings_to_system|upward_compatible_.*|.*_self_index|.*_extruder_(id|variant)|extruder_.*|flush_volumes_.*|filament_map.*|filament_colour.*|wipe_tower_[xy]|curr_bed_type|compatible_.*|thumbnail.*|.*host.*|.*notes)$/;

/** What the engine found in a project, in the order of Plater::load_files: settings that do not fit together, impossible and unknown values,
 *  G-code that somebody should look at. Answers { values: { print: { key: value } } } when something is to be mended. */
answer('loadedProject', async ({ file, info, facts }) => {
  let values = null;
  if (facts.version === '2.3.1-alpha' && facts.config.sparse_infill_rotate_template && !/^(rectilinear|line|zigzag|crosszag|lockedzag)$/.test(facts.config.sparse_infill_pattern)
    && await ask({ icon: 'warning', title: 'VerSlicer', text: `${tr('This project was created with an VerSlicer 2.3.1-alpha and uses infill rotation template settings that may not work properly with your current infill pattern. This could result in weak support or print quality issues.')}\n\n${tr('Would you like VerSlicer to automatically fix this by clearing the rotation template settings?')}`, buttons: ['yes', 'no'] }) === 'yes') values = { print: { sparse_infill_rotate_template: '' } };
  if (info.invalid?.length) emit('notice', { level: 'warning', text: `${tr('Invalid values found in the 3MF:')}\n${info.invalid.map(({ key, text }) => `-${key}: ${text}\n`).join('')}\n${tr('Please correct them in the param tabs')}` });
  if (info.config_error) await ask({ icon: 'error', title: put(['%s error', 'VerSlicer']), text: `${put(['Failed loading file "%1%". An invalid configuration was found.', file.name])}\n\n${info.config_error}` });
  if (info.replaced?.length) await replacedValues(file.name, info.replaced);
  const kind = info.own_presets?.length ? 'presets' : info.changed_gcode?.length ? 'gcodes' : '';
  if (!kind || pref('no_warn_when_modified_gcodes')) return { values };
  const [title, before, names, after] = kind === 'gcodes'
    ? [tr('Modified G-code'), tr('The 3MF has the following modified G-code in filament or printer presets:'), info.changed_gcode, tr('Please confirm that all modified G-code is safe to prevent any damage to the machine!')]
    : [tr('Customized Preset'), tr('The 3MF has the following customized filament or printer presets:'), info.own_presets, tr('Please confirm that the G-code within these presets is safe to prevent any damage to the machine!')];
  const again = checkBox({ label: tr("Don't show again") });
  await ask({ icon: 'info', title, text: `${before}\n${names.map((n) => `-${n}\n`).join('')}\n${after}`, extra: again });
  if (again.checked) setPref('no_warn_when_modified_gcodes', true);
  return { values };
});
/** show_substitutions_info() of GUI.cpp. */
const replacedValues = (name, rows) => ask({ icon: 'info', className: 'vs-dlg-replaced', title: put(['%s information', 'VerSlicer']), text: [
  el('p', { class: 'vs-bold' }, put(['Configuration file "%1%" was loaded, but some values were not recognized.', name])),
  el('p', {}, `${tr('The configuration may be generated by a newer version of VerSlicer.')} ${tr('Some values have been replaced. Please check them:')}`),
  rows.map(({ key, from, to }) => el('p', {}, el('b', {}, `"${key}" (${labelOf(key)})`), `: ${put(['%1% was replaced with %2%', `"${from}"`, `"${to}"`])}`))] });

/** Changed presets when another project comes: 'keep', 'discard' or 'cancel' (UnsavedChangesDialog with KEEP or SAVE). save: they can be saved. */
answer('keepChanges', async ({ to, save: canSave }) => {
  const kept = pref('save_preset_choise'), fresh = to === 'new', ids = [...(fresh ? ['keep'] : []), 'discard', ...(canSave ? ['save'] : [])];
  if (ids.includes(kept) && kept !== 'save') return kept;
  const scopes = ['print', 'filament', 'printer'].filter((scope) => S.es.dirty[scope].changed.length);
  const header = tr('You have previously modified your settings.') + tr(fresh ? '\nYou can discard the preset values you have modified, or choose to transfer the modified values to the new project' : '\nYou can save or discard the preset values you have modified.');
  const [table, ...others] = scopes.map((scope) => changeTable(scope, S.es.dirty[scope].changed));
  for (const o of others) table.lastElementChild.append(...o.lastElementChild.childNodes); // one table for all
  const label = { keep: 'Transfer', discard: 'Discard', save: 'Save' }, again = checkBox({ label: tr('Remember my choice.') });
  const saveAll = async () => { for (const scope of scopes) if (!await save(scope)) return; dialog.close('save'); };
  const dialog = openDialog({
    title: `${tr(fresh ? 'Creating a new project' : 'Load project')}: ${tr('Unsaved Changes')}`, width: 530, className: 'vs-dlg-unsaved', primary: ids[0], focus: undefined, extra: again,
    buttons: ids.map((id) => ({ id, label: tr(label[id]), style: id === ids[0] ? 'confirm' : 'regular', ...(id === 'save' && { onClick: () => { saveAll(); return false; } }) })),
    body: [el('p', { class: 'vs-dlg-unsaved-text' }, header), table],
  });
  dialog.buttons[ids[0]].focus();
  const result = await dialog.closed;
  if (again.checked && result !== 'cancel') setPref('save_preset_choise', result);
  return result === 'save' ? 'discard' : result;
});

// "Loading…": comes only when it takes a moment. Cancel: nothing is added; the engine finishes the file it is reading before that.
let box = null, soon = 0;
on('loading', ({ name, cancel }) => {
  clearTimeout(soon);
  if (!name) { const old = box; box = null; old?.close('done'); return; }
  const text = put(['Loading file: %s', name]);
  if (box) { box.body.querySelector('p').textContent = text; return; } // the next one of several files
  const show = () => {
    if (dialogOpen()) { soon = setTimeout(show, 400); return; } // never over a question
    box = openDialog({ title: `${tr('Loading')}...`, width: 376, className: 'vs-dlg-loading', body: [el('p', {}, text), progressBar({ value: null, width: '100%', height: 6 })], buttons: cancel ? [{ id: 'cancel', label: tr('Cancel'), style: 'regular' }] : [],
      canClose: (result) => { if (result !== 'done' && cancel) { for (const b of Object.values(box.buttons)) b.disabled = true; cancel(); } return result === 'done'; } });
  };
  soon = setTimeout(show, 400);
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
