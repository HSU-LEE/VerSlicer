// Save preset with the live check of the name (03 §11.2, SavePresetDialog.cpp).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { fill } from '../core/config-checks.js';
import { checkBox, el, openDialog, radioGroup, textInput } from '../ui/index.js';

const WHAT = { print: 'Process', filament: 'Filament', printer: 'Machine' }, BAD = '<>[]:/\\|?*"', DEFAULTS = ['Default Setting', 'Default Filament', 'Default Printer'];

/** Whether a preset can have this name. list: the presets of the scope [{ name, alias, user, compatible }]; now: the edited one.
 *  { ok, text, exists } */
export function checkName(name, list, now) {
  const old = list.find((p) => p.name === name), no = (...text) => ({ ok: false, text: text.join('\n'), exists: Boolean(old) });
  if ([...name].some((c) => BAD.includes(c))) return no(tr('Name is invalid;'), `${tr('illegal characters:')} ${BAD}`);
  if (DEFAULTS.includes(name)) return no(tr('Name is unavailable.'));
  if (old && !old.user) return no(tr('Overwriting a system profile is not allowed.'));
  if (!name) return no(tr('The name is not allowed to be empty.'));
  if (name.startsWith(' ')) return no(tr('The name is not allowed to start with space character.'));
  if (name.endsWith(' ')) return no(tr('The name is not allowed to end with space character.'));
  if (old && name !== now) return { ok: true, exists: true, text: `${fill(tr(old.compatible === false ? 'Preset "%1%" already exists and is incompatible with the current printer.' : 'Preset "%1%" already exists.'), name)}\n${tr('Please note that saving will overwrite this preset.')}` };
  if (!old && list.some((p) => p.alias === name && p.alias !== p.name)) return no(tr('The name cannot be the same as a preset alias name.'));
  return { ok: true, text: '', exists: Boolean(old) };
}
/** "0.20mm Standard - Copy" for a preset of the program, the own name for an own one, without that of its bundle. */
export const suggested = (preset) => (preset?.user ? preset.alias ?? preset.name : `${preset?.name ?? 'Untitled'} - ${tr('Copy', 'PresetName')}`);

/** scopes: ['print'], or several at once when a project is left. Answers { print: { name, project, detach }, … } for savePresets(), or null. */
export async function open(scopes) {
  const names = {}, state = {}, rows = scopes.map((scope) => {
    const list = S.presets[scope], now = scope === 'printer' ? S.es.printer.name : S.es[scope], edited = list.find((p) => p.name === now), first = suggested(edited ?? { name: now });
    const note = el('div', { class: 'vs-dlg-note', role: 'alert' });
    let inside = Boolean(edited?.project); // where a new one goes; one that is there stays where it is
    const place = radioGroup({ label: fill(tr('Save %s as'), tr(WHAT[scope])), items: [{ value: 'user', label: tr('User Preset') }, { value: 'project', label: tr('Preset Inside Project') }], value: 'user', onChange: (v) => { inside = v === 'project'; look(names[scope].name); } });
    const detach = S.mode === 'develop' ? checkBox({ label: tr('Detach from parent'), onChange: (on) => { names[scope].detach = on; } }) : null;
    const look = (name) => {
      const found = checkName(name, list, now), old = list.find((p) => p.name === name), project = old ? Boolean(old.project) : inside;
      names[scope] = { name, project, detach: detach?.checked ?? false }; state[scope] = found.ok; note.textContent = found.text; place.disabled = Boolean(old); place.value = project ? 'project' : 'user';
      if (dialog) dialog.buttons.ok.disabled = !scopes.every((s) => state[s]);
    };
    const field = textInput({ value: first, width: '100%', height: 24, label: fill(tr('Save %s as'), tr(WHAT[scope])), onInput: look });
    return { look, first, node: el('div', { class: 'vs-dlg-save-row' }, el('div', { class: 'vs-dlg-save-label' }, fill(tr('Save %s as'), tr(WHAT[scope]))), field, note, place, detach) };
  });
  let dialog = null;
  dialog = openDialog({ title: tr('Save preset'), body: rows.map((r) => r.node), buttons: ['ok', 'cancel'], width: 400, className: 'vs-dlg-save' });
  for (const r of rows) r.look(r.first);
  return await dialog.closed === 'ok' ? Object.fromEntries(scopes.map((s) => [s, { ...names[s], name: names[s].name.trim() }])) : null;
}
