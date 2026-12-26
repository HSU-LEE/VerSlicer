// Plate Settings and Edit Plate Name (PlateSettingsDialog.cpp; 04 §10.3, §10.4), what the settings page of a plate reads and writes
// (TabPrintPlate of Tab.cpp), and the actions of the buttons on a plate.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { MAX_PLATES, duplicatePlate, firstOrder, hasPlateTypes, isLocked, lockPlate, movePlateToFront, orderValues, otherOrders, plateValue, removePlate, renamePlate, setPlateValues } from '../core/plates.js';
import { bedItems } from '../core/presets.js';
import { ask, colorField, comboBox, el, focus, icon, iconButton, openDialog, textInput } from '../ui/index.js';
import { sameValue } from '../words.js';
import * as filamentMap from './filament-map.js';

const FIRST = 2, LAST = 2147483646; // MIN_LAYER_VALUE, MAX_LAYER_VALUE: "End"
const inOrder = () => S.es.filaments.map((_, i) => i + 1);
/** An order made before filaments came or went: those that are left, then the new ones. */
const complete = (order) => [...new Set([...order, ...inOrder()])].filter((n) => n <= S.es.filaments.length);
const row = (label, field) => el('label', { class: 'vs-cv-field' }, el('span', {}, label), field);
const nameField = (plate) => textInput({ value: S.plates[plate] ?? '', width: 240, maxlength: 250, 'aria-label': tr('Plate name') });
const saveName = (plate, name) => (name === S.plates[plate] ? true : renamePlate(plate, name));

/** Edit Plate Name; the answer is true when it was changed. */
export async function editName(plate = S.plate) {
  const name = nameField(plate), result = await openDialog({ title: tr('Edit Plate Name'), className: 'vs-cv-platename', body: row(tr('Plate name'), name), buttons: ['ok', 'cancel'] }).closed;
  return result === 'ok' && saveName(plate, name.input.value.trim());
}

// ---- the filaments in a row --------------------------------------------------------------------------

/** Coloured numbers that change places: one is dragged onto another, or goes left and right with the arrow keys (DragCanvas.cpp).
 *  The places stay the same elements, or a finger that lets go of one would find it gone. */
function chips(order, label) {
  const list = [...order], places = list.map(() => { const color = colorField({ colors: ['#FFFFFF'] }); return Object.assign(el('button', { type: 'button', class: 'vs-cv-chip', 'aria-keyshortcuts': 'ArrowLeft ArrowRight' }, color), { color }); });
  let held = null; // { from, x, y } while one is dragged
  const under = (e) => places.findIndex((c, n) => { const r = c.getBoundingClientRect(); return n !== held.from && e.clientX >= r.left - 10 && e.clientX < r.right + 10 && e.clientY >= r.top - 3 && e.clientY < r.bottom + 3; });
  const draw = () => places.forEach((chip, n) => {
    chip.color.colors = [S.es.colors[list[n] - 1] ?? '#FFFFFF']; chip.color.text = String(list[n]);
    chip.setAttribute('aria-label', `${n + 1}. ${tr('Filament')} ${list[n]}`);
    chip.style.transform = ''; chip.classList.remove('vs-cv-held', 'vs-cv-slot');
  });
  const swap = (a, b) => { [list[a], list[b]] = [list[b], list[a]]; draw(); };
  places.forEach((chip, n) => {
    chip.addEventListener('keydown', (e) => { const to = n + ({ ArrowLeft: -1, ArrowRight: 1 }[e.key] ?? 0); if (to === n) return; e.preventDefault(); if (places[to]) { swap(n, to); focus(places[to]); } });
    chip.addEventListener('pointerdown', (e) => { if (e.button) return; chip.setPointerCapture(e.pointerId); held = { from: n, x: e.clientX, y: e.clientY }; chip.classList.add('vs-cv-held'); });
    chip.addEventListener('pointermove', (e) => { if (!held) return; chip.style.transform = `translate(${e.clientX - held.x}px, ${e.clientY - held.y}px)`; const to = under(e); places.forEach((c, k) => c.classList.toggle('vs-cv-slot', k === to)); });
    chip.addEventListener('pointerup', (e) => { if (!held) return; const to = under(e); held = null; if (to >= 0) swap(n, to); else draw(); });
    chip.addEventListener('pointercancel', () => { held = null; draw(); });
    chip.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false }); // no fling: the browser would swallow the next tap to stop it
  });
  draw();
  const node = el('div', { class: 'vs-cv-chips', role: 'group', 'aria-label': label }, places.map((c, n) => (n ? [icon('plate_settings_arrow', 16), c] : c)));
  Object.defineProperty(node, 'order', { get: () => [...list] });
  return node;
}
const autoOrOwn = (on, label, onChange) => comboBox({ items: [{ value: false, label: tr('Auto') }, { value: true, label: tr('Customize') }], value: on, width: 240, label, onChange });
/** Rows sorted by their first layer, those without one last (LayerSeqInfo::operator<). */
export const sortRows = (rows) => [...rows].sort((a, b) => (a.from < FIRST) - (b.from < FIRST) || (a.from < FIRST ? 0 : a.from - b.from || (a.to < FIRST) - (b.to < FIRST) || a.to - b.to));
/** What a number typed into a row makes of it (LayerNumberTextInput). side: 'from' or 'to'; NaN: emptied. */
export function typeLayer(range, side, number) {
  if (Number.isNaN(number)) return { ...range, [side]: -1 };
  const n = Math.max(FIRST, Math.min(LAST, number));
  if (side === 'from') return { ...range, from: n, ...(range.to >= FIRST && n > range.to && { to: n }) };
  return n >= range.from ? { ...range, to: n } : range.to >= FIRST ? { ...range } : { ...range, to: range.from };
}
/** "Other layer filament sequence": one order for every range of layers. */
function layerOrders(given) {
  let rows = (given ?? [{ from: FIRST, to: LAST, order: inOrder() }]).map((r) => ({ from: r.from, to: Math.min(LAST, r.to), chips: chips(complete(r.order), tr('Other layer filament sequence')) }));
  const body = el('div', { class: 'vs-cv-orders' }), tools = el('div', { class: 'vs-cv-ordertools' },
    iconButton({ icon: 'add_filament', title: () => tr('Add'), name: tr('Add'), onClick: () => { rows.push({ from: -1, to: LAST, chips: chips(inOrder(), tr('Other layer filament sequence')) }); draw(); } }),
    iconButton({ icon: 'delete_filament', title: () => tr('Delete'), name: tr('Delete'), onClick: () => { if (rows.length > 1) { rows.pop(); draw(); } } }));
  function field(range, side) {
    const value = range[side] === LAST ? 'end' : range[side] < FIRST ? '' : String(range[side]);
    const node = comboBox({ items: [{ value: 'end', label: tr('End') }, { value: 'own', label: tr('Customize') }], value, width: 100, editable: true, label: `${tr('Layer')}${side === 'to' ? ` ${tr('to')}` : ''}`, onChange: (v) => {
      const at = rows.indexOf(range), next = v === 'end' ? { ...range, [side]: LAST } : typeLayer(range, side, v === 'own' ? Number.NaN : Number.parseInt(v, 10));
      rows[at] = next;
      rows = sortRows(rows);
      draw();
      if (v === 'own') focus(body.children[rows.indexOf(next)].querySelectorAll('input')[side === 'to' ? 1 : 0]);
    } });
    node.input.inputMode = 'numeric';
    return node;
  }
  const draw = () => body.replaceChildren(...rows.map((r) => el('div', { class: 'vs-cv-orderrow' }, el('span', {}, tr('Layer')), field(r, 'from'), el('span', {}, tr('to')), field(r, 'to'), r.chips)));
  draw();
  const node = el('div', {}, tools, body);
  Object.assign(node, { complete: () => rows.every((r) => r.from >= FIRST && r.to >= FIRST), orders: () => rows.map((r) => ({ from: r.from, to: r.to, order: r.chips.order })) });
  return node;
}

// ---- Plate Settings ----------------------------------------------------------------------------------

/** What the program tells before a plate becomes a vase (ConfigManipulation::show_spiral_mode_settings_dialog); true: go on. */
export const askSpiral = async () => await ask({ icon: 'warning', title: tr('%s info').replace('%s', 'VerSlicer'), buttons: ['yes', 'no'],
  text: `${tr('Spiral mode only works when wall loops is 1, support is disabled, clumping detection by probing is disabled, top shell layers is 0, sparse infill density is 0 and timelapse type is traditional.')}${[S.cfg.printer.printer_structure].flat()[0] === 'i3' ? tr(' But machines with I3 structure will not generate timelapse videos.') : ''}\n\n${tr('Change these settings automatically?\nYes - Change these settings and enable spiral mode automatically\nNo  - Give up using spiral mode this time')}` }) === 'yes';
const SAME = 'same';
/** Plate Settings. onlyOrders: just the two orders of the filaments, as the settings page of a plate opens it. */
export async function open(plate = S.plate, { onlyOrders = false } = {}) {
  const own = (key) => plateValue(key, plate) ?? SAME, first = firstOrder(plate), others = otherOrders(plate), spiral = own('spiral_mode');
  const list = (key, label, items) => comboBox({ items: [{ value: SAME, label: tr(label) }, ...items], value: own(key), width: 240, label: tr(key === 'curr_bed_type' ? 'Bed type' : 'Print sequence') });
  const name = nameField(plate), bed = list('curr_bed_type', 'Same as Global Plate Type', bedItems()), order = list('print_sequence', 'Same as Global Print Sequence', [{ value: 'by layer', label: tr('By Layer') }, { value: 'by object', label: tr('By Object') }]);
  const vase = comboBox({ items: [{ value: SAME, label: tr('Same as Global') }, { value: '1', label: tr('Enable') }, { value: '0', label: tr('Disable') }], value: spiral, width: 240, label: tr('Spiral vase') });
  bed.disabled = !hasPlateTypes();
  const firstChips = chips(complete(first ?? inOrder()), tr('First layer filament sequence')), rows = layerOrders(others);
  const firstMode = autoOrOwn(Boolean(first), tr('First layer filament sequence'), (on) => { firstChips.hidden = !on; }), othersMode = autoOrOwn(Boolean(others), tr('Other layer filament sequence'), (on) => { rows.hidden = !on; });
  firstChips.hidden = !first; rows.hidden = !others;
  const dialog = openDialog({ title: tr('Plate Settings'), className: 'vs-cv-plateset', width: 650, buttons: ['ok', 'cancel'], focus: onlyOrders ? firstMode : undefined,
    body: el('div', { class: 'vs-cv-fields' }, onlyOrders ? null : [row(tr('Plate name'), name), row(tr('Bed type'), bed), row(tr('Print sequence'), order), row(tr('Spiral vase'), vase)],
      row(tr('First layer filament sequence'), firstMode), firstChips, row(tr('Other layer filament sequence'), othersMode), rows),
    canClose: (result) => {
      if (result !== 'ok' || !othersMode.value || rows.complete()) return true;
      ask({ icon: 'warning', text: tr('Please input layer value (>= 2).') });
      return false;
    } });
  if (await dialog.closed !== 'ok') return false;
  const values = orderValues(firstMode.value ? firstChips.order : null, othersMode.value ? rows.orders() : null), was = orderValues(first, others);
  if (!onlyOrders) for (const [key, field] of [['curr_bed_type', bed], ['print_sequence', order], ['spiral_mode', vase]]) { values[key] = field.value === SAME ? null : field.value; was[key] = own(key) === SAME ? null : own(key); }
  if (values.spiral_mode === '1' && was.spiral_mode !== '1' && !await askSpiral()) values.spiral_mode = was.spiral_mode;
  for (const key of Object.keys(values)) if (JSON.stringify(values[key]) === JSON.stringify(was[key])) delete values[key];
  const ok = !Object.keys(values).length || await setPlateValues(plate, values);
  return ok && (onlyOrders || saveName(plate, name.input.value.trim()));
}

/** The settings page of the plate on show: a source of settings/commit.js. What is not set there is the value of the job. */
export function plateSource() {
  const CHOICE = { first_layer_sequence_choice: firstOrder, other_layers_sequence_choice: otherOrders }, KEYS = ['curr_bed_type', 'skirt_start_angle', 'print_sequence', 'spiral_mode', ...Object.keys(CHOICE)];
  const above = () => ({ ...S.cfg.print, curr_bed_type: S.es?.bed_type, first_layer_sequence_choice: 'Auto', other_layers_sequence_choice: 'Auto' });
  const own = () => Object.fromEntries(KEYS.map((key) => [key, CHOICE[key] ? (CHOICE[key]() ? 'Customize' : undefined) : plateValue(key)]).filter(([, v]) => v !== undefined));
  const cfg = () => ({ ...above(), ...own() });
  async function apply(changes) {
    const values = {}, open1 = changes.some((c) => c.to === 'Customize');
    for (const { key, to } of changes) {
      if (key === 'first_layer_sequence_choice') values.first_layer_print_sequence = to === 'Customize' ? firstOrder() ?? inOrder() : null;
      else if (key === 'other_layers_sequence_choice') { const { first_layer_print_sequence: _, ...rest } = orderValues(null, to === 'Customize' ? otherOrders() ?? [{ from: FIRST, to: LAST, order: inOrder() }] : null); Object.assign(values, rest); }
      else if (KEYS.includes(key) && !(key === 'spiral_mode' && !(key in own()) && sameValue(to, above()[key]))) values[key] = to; // "No" to the question about the vase
    }
    const ok = !Object.keys(values).length || await setPlateValues(S.plate, values, `Change Option ${changes[0].key}`);
    if (ok && open1) open(S.plate, { onlyOrders: true });
    return ok;
  }
  return {
    tab: 'plate', scope: 'print', preset: false, places: () => [`plate ${S.plate}`], cfg, saved: above, has: (key) => KEYS.includes(key), enabled: (key) => key !== 'curr_bed_type' || hasPlateTypes(),
    value: (key) => String([cfg()[key]].flat()[0] ?? ''), mixed: () => false, own: (key) => key in own(), changed: (key) => { const mine = own()[key]; return mine !== undefined && !sameValue(mine, above()[key]); },
    apply, reset: (key) => apply([{ key, to: CHOICE[key] ? 'Auto' : null }]),
  };
}

// ---- actions ------------------------------------------------------------------------------------------

const idle = () => S.phase !== 'slicing' && S.printerReady && !S.busy && S.tab === 'prepare', of = (ctx) => ctx?.plate ?? S.plate;
define({ id: 'plate.rename', enabled: idle, run: (ctx) => editName(of(ctx)) });
define({ id: 'plate.settings', enabled: idle, run: (ctx) => open(of(ctx)) });
define({ id: 'plate.lock', enabled: (ctx) => idle() && !isLocked(of(ctx)), run: (ctx) => lockPlate(of(ctx), true) });
define({ id: 'plate.unlock', enabled: (ctx) => idle() && isLocked(of(ctx)), run: (ctx) => lockPlate(of(ctx), false) });
define({ id: 'plate.front', enabled: (ctx) => idle() && of(ctx) > 0 && S.plates.length <= MAX_PLATES, run: (ctx) => movePlateToFront(of(ctx)) });
define({ id: 'plate.delete', enabled: () => idle() && S.plates.length > 1, run: (ctx) => removePlate(of(ctx)) });
define({ id: 'plate.duplicate', enabled: () => idle() && S.plates.length < MAX_PLATES, run: (ctx) => duplicatePlate(of(ctx)) });
export const groupFilaments = () => filamentMap.open();
