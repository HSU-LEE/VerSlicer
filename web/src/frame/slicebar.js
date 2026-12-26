// The two buttons with lists at the right end of the tab strip: Slice and Print (01 §6). A list only changes what the button
// beside it does. What each entry needs before it can be pressed: MainFrame.cpp:2244-2384.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { define, isEnabled, isShown, labelOf, run } from '../core/actions-registry.js';
import { on } from '../core/bus.js';
import { canSlice } from '../core/clearance.js';
import { exportAllSliced, exportSliced } from '../core/files.js';
import { pref, setPref } from '../core/prefs.js';
import { filledPlates, fresh, hasPrintable } from '../core/slicing.js';
import { ask, closePopups, el, focus, icon, popup, single } from '../ui/index.js';
import { show as explain } from '../pages/limits.js';
import { fit } from './tabs.js';
import { isPhone } from './phone.js';

const SLICE = ['slice.all', 'slice.plate'];
const BAMBU = ['print.connect', 'print.plate', 'print.all', 'print.send', 'print.send_all', 'print.multi', 'print.export_sliced', 'print.export_sliced_all', 'print.export_gcode'];
const OTHERS = ['print.host', 'print.export_gcode'];
const isBambu = () => !S.printer || S.printer.vendor === 'BBL';
const host = () => String([S.cfg.printer?.print_host].flat()[0] ?? '');

/** The entries of the Print list for the printer. */
export const printList = () => (isBambu() ? BAMBU.filter(isShown) : OTHERS);
/** What the button does after a printer was chosen (MainFrame.cpp:4244). */
export const preselected = () => (isBambu() ? (pref('print_button_mode') === 'plate' ? 'print.plate' : 'print.connect') : host() ? 'print.host' : 'print.export_gcode');

const free = () => S.engineReady && S.printerReady && S.phase !== 'slicing' && !S.busy;
/** Sliced, true, and nothing outside the plate. */
export const ready = (plate = S.plate) => { const r = fresh(plate); return free() && Boolean(r) && !r.summary.outside && hasPrintable(plate); };
/** The same for the plate on show, while Preview does not show the statistics of all plates. */
const one = () => !S.preview.stats && ready();
/** Every plate with something to print, and at least one (PartPlateList::is_all_slice_result_ready_for_export). */
const allReady = () => { const full = filledPlates(); return full.length > 0 && full.every((n) => ready(n)); };
/** Sliced files are for Bambu Lab's printers (Plater::export_gcode_3mf). */
const exportAll = () => (isBambu() ? exportAllSliced() : ask({ icon: 'error', title: tr('%s error').replace('%s', 'VerSlicer'), text: tr('%s supports Bambu Lab printers only. Please select a Bambu Lab printer profile.').replace('%s', 'VerSlicer') }).then(() => false));

// With Smart Print on, the program slices by itself what is printed.
define({ id: 'print.plate', enabled: () => (pref('bambu_smart_print_enabled') && isBambu() ? free() && !S.preview.stats && S.objects.length > 0 : one()) });
for (const id of ['print.send', 'print.multi', 'print.export_sliced', 'export.sliced']) define({ id, enabled: one });
for (const id of ['print.export_gcode', 'export.gcode']) define({ id, enabled: () => !S.preview.stats && free() && Boolean(fresh()) }); // also when it leaves the plate
for (const id of ['print.all', 'print.send_all']) define({ id, enabled: allReady });
define({ id: 'print.connect', enabled: one, run: async () => { if (await exportSliced()) explain('N17', 'print.connect'); } });
define({ id: 'print.multi', shown: () => pref('enable_multi_machine') });
define({ id: 'print.host', enabled: () => one() && Boolean(host()) });
for (const id of ['print.export_sliced_all', 'export.sliced_all']) define({ id, enabled: allReady, run: exportAll });
define({ id: 'slice.all', enabled: () => free() && !S.project.only }); // also with empty plates or true results, as on the desktop
define({ id: 'slice.plate', enabled: () => free() && canSlice() && !fresh() });

let sliceId = 'slice.plate', printId = 'print.connect', printer = null, side = null;

function group(kind, ids, choose) {
  const label = el('button', { type: 'button', class: 'vs-frame-do', onclick: kind === 'print' ? single(() => run(label.dataset.action)) : () => run(label.dataset.action) });
  const arrow = el('button', { type: 'button', class: 'vs-frame-chevron', 'aria-label': t(kind === 'slice' ? 'frSliceList' : 'frPrintList'), 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: (e) => list(e.detail === 0) }, icon('sidebutton_dropdown', 14));
  let open = null;
  function list(keyboard) {
    if (open) { open.close({ focus: true }); return; }
    const box = el('div', { class: 'vs-frame-list', role: 'menu', 'aria-label': arrow.getAttribute('aria-label'), style: { minWidth: `${label.offsetWidth}px` } },
      ids().map((id) => el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(id === label.dataset.action), tabindex: '-1', data: { choose: id }, onclick: () => { open.close({ focus: true }); choose(id); draw(); } }, labelOf(id))));
    box.addEventListener('keydown', (e) => {
      const all = [...box.children], i = all.indexOf(document.activeElement), to = { ArrowDown: (i + 1) % all.length, ArrowUp: i < 0 ? -1 : i - 1, Home: 0, End: -1 }[e.key];
      e.stopPropagation();
      if (e.key === 'Tab') { e.preventDefault(); open.close({ focus: true }); }
      if (to !== undefined) { e.preventDefault(); all.at(to).focus(); }
    });
    arrow.setAttribute('aria-expanded', 'true');
    open = popup(box, { [isPhone() ? 'above' : 'below']: label, gap: 6, keep: arrow, sheet: false, onClose: () => { open = null; arrow.setAttribute('aria-expanded', 'false'); } });
    // Up to the edge of the window, unlike other popups.
    const place = () => { box.style.left = `${Math.max(0, Math.min(label.getBoundingClientRect().left, innerWidth - box.offsetWidth))}px`; };
    place();
    if (keyboard) focus(box.querySelector('[aria-checked="true"]') ?? box.firstChild); else box.querySelector('[aria-checked="true"]')?.focus({ focusVisible: false });
  }
  return { node: el('div', { class: `vs-frame-pair vs-frame-pair-${kind}` }, arrow, label), label };
}
const sliceGroup = () => group('slice', () => SLICE, (id) => { sliceId = id; });
const printGroup = () => group('print', printList, (id) => {
  printId = id;
  if (id === 'print.plate' || id === 'print.connect') setPref('print_button_mode', id === 'print.plate' ? 'plate' : 'bambu_connect');
});

let pairs = [];
function draw() {
  const now = `${S.printer?.preset}|${host()}`;
  if (now !== printer) { printer = now; printId = preselected(); closePopups(); }
  if (!printList().includes(printId)) printId = preselected();
  let changed = false;
  for (const [pair, id] of [[pairs[0], sliceId], [pairs[1], printId]]) {
    const words = labelOf(id), off = !isEnabled(id);
    if (pair.label.disabled !== off) pair.label.disabled = off;
    if (pair.label.dataset.action !== id) pair.label.dataset.action = id;
    if (pair.label.textContent !== words) { pair.label.textContent = words; changed = true; }
  }
  const hidden = S.tab !== 'prepare' && S.tab !== 'preview';
  if (side.hidden !== hidden) { side.hidden = hidden; changed = true; }
  if (changed) fit();
}
export function mount(strip) {
  pairs = [sliceGroup(), printGroup()];
  side = el('div', { class: 'vs-frame-side', role: 'group' }, pairs.map((p) => p.node));
  strip.append(side);
  for (const event of ['state', 'job', 'plate', 'result', 'slicing', 'tab', 'printer', 'prefs', 'preview']) on(event, draw);
  draw();
}
