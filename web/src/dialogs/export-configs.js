// Export Preset Bundle (PLAN 10.1, ExportConfigsDialog) and Import Configs (MainFrame::load_config_file).
import { S, download } from '../state.js';
import { lang, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import '../core/commands.js'; // first its entries, then what is completed here
import { zip } from '../core/archive.js';
import { fill } from '../core/config-checks.js';
import { PRESET_FILES, chooseFiles, exportList, exportPresets, importPresets, lookInto } from '../core/own-presets.js';
import { friendly } from '../core/queue.js';
import { el, openDialog, radioGroup } from '../ui/index.js';
import { ask } from './ask.js';
import { info, line, tickList } from './create-printer.js';

/** kind → what the row says, what stands above the names, which names, the file of the program */
const KINDS = {
  printer_bundle: { label: 'Printer config bundle(.orca_printer)', about: 'Printer and all the filament and process presets that belongs to the printer.\nCan be shared with others.', words: 'Only display printer names with changes to printer, filament, and process presets.', names: (l) => l.printers, file: 'orca_printer' },
  filament_bundle: { label: 'Filament bundle(.orca_filament)', about: "User's filament preset set.\nCan be shared with others.", words: 'Only display the filament names with changes to filament presets.', names: (l) => l.filaments, file: 'orca_filament' },
  printers: { label: 'Printer presets(.zip)', words: 'Only printer names with user printer presets will be displayed, and each preset you choose will be exported as a zip.', names: (l) => l.printers.filter((p) => p.user), file: 'Printer presets.zip' },
  filaments: { label: 'Filament presets(.zip)', words: 'Only the filament names with user filament presets will be displayed, \nand all user filament presets in each filament name you select will be exported as a zip.', names: (l) => l.filaments, file: 'Filament presets.zip' },
  processes: { label: 'Process presets(.zip)', words: 'Only printer names with changed process presets will be displayed, \nand all user process presets in each printer name you select will be exported as a zip.', names: (l) => l.printers.filter((p) => !p.user && p.processes.length), file: 'Process presets.zip' },
};
export const namesFor = (kind, list) => KINDS[kind].names(list).map((p) => p.name);

let shown = null;
export async function open() {
  if (shown) return null;
  let list;
  try { list = await exportList(); } catch (e) { info(friendly(e)); return null; }
  const words = el('p', { class: 'vs-dlg-make-words' }), names = tickList('', { foot: false });
  const row = (k) => (KINDS[k].about ? el('span', {}, tr(KINDS[k].label), el('small', {}, tr(KINDS[k].about))) : tr(KINDS[k].label));
  const kind = radioGroup({ label: tr('Presets'), items: Object.keys(KINDS).map((k) => ({ value: k, label: row(k) })), onChange: () => draw() });
  const draw = () => { words.textContent = tr(KINDS[kind.value]?.words ?? 'Please select a type you want to export'); names.fill(kind.value ? namesFor(kind.value, list) : []); names.node.hidden = !names.grid.children.length; };
  /** One file: several bundles come together in a ZIP, a page has no folder to put them into. */
  async function save() {
    const picked = names.picked(), k = kind.value;
    if (!picked.length) { info(tr('Please select at least one printer or filament.')); return; }
    const { file } = KINDS[k], one = /_bundle$/.test(k);
    try {
      if (!one) download(await exportPresets(k, picked), file, 'application/zip');
      else {
        const files = [];
        for (const name of picked) files.push({ name: `${name}.${file}`, bytes: await exportPresets(k, [name]) });
        if (files.length === 1) download(files[0].bytes, files[0].name); else download(zip(files), `${k === 'printer_bundle' ? 'Printer config bundles' : 'Filament bundles'}.zip`, 'application/zip');
      }
      dialog.close('ok');
      info(tr('Export successful'), { icon: 'done' });
    } catch (e) { info(friendly(e), { icon: 'error' }); }
  }
  draw();
  let working = false;
  const dialog = shown = openDialog({ title: tr('Export Preset Bundle'), padding: false, className: 'vs-dlg-making vs-dlg-export', body: el('div', { class: 'vs-dlg-make' }, line('Presets', kind), words, names.node),
    buttons: [{ id: 'ok', onClick: () => { if (!working) { working = true; save().finally(() => { working = false; }); } return false; } }, 'cancel'] });
  await dialog.closed;
  shown = null;
  return null;
}

/** Files with presets, chosen or dropped: asks about names that are there, takes them in and says how many it were. */
export async function importFiles(files) {
  if (!files.length) return 0;
  try {
    const over = [];
    let all = null;
    for (const name of new Set((await lookInto(files)).filter((p) => p.exists && !p.problem).map((p) => p.name))) {
      const answer = all ?? await ask({ icon: 'question', title: tr('Overwrite config'), text: fill(tr('A config exists with the same name: %s, do you want to overwrite it?'), name), buttons: ['yes', 'no', { id: 'all', label: tr('Yes to All') }, { id: 'none', label: tr('No to All') }] });
      if (answer === 'all') all = 'yes'; else if (answer === 'none') all = 'no';
      if ((all ?? answer) === 'yes') over.push(name);
    }
    const { count } = await importPresets(files, over);
    const one = 'There is %d config imported. (Only non-system and compatible configs)', many = 'There are %d configs imported. (Only non-system and compatible configs)';
    await ask({ title: tr('Import result'), text: fill(lang.index && count !== 1 ? many : tr(one), count) + (count ? '' : tr('\nHint: Make sure you have added the corresponding printer before importing the configs.')) });
    return count;
  } catch (e) { await ask({ icon: 'error', title: tr('Error'), text: e.message === 'bad_file' ? fill(tr('Loading of a ZIP archive on path %1% has failed.'), files.map((f) => f.name).join(', ')) : friendly(e) }); return 0; }
}
const ready = () => S.printerReady && S.phase !== 'slicing' && !S.busy;
define({ id: 'export.configs', enabled: ready, run: () => { open(); return true; } });
define({ id: 'file.import_configs', enabled: ready, run: async () => { await importFiles((await chooseFiles('.json,.zip,.orca_printer,.orca_bundle,.orca_filament', true)).filter((f) => PRESET_FILES.test(f.name))); return true; } });
