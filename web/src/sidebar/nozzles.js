// Left and right nozzle groups of two-nozzle printers (02 §4.4).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { prefs } from '../store.js';
import { on } from '../core/bus.js';
import { nozzleItems, nozzleNow } from '../core/presets.js';
import { ask, comboBox, el, icon, iconButton, popup, spinInput } from '../ui/index.js';
import { changeNozzle, free } from './printer.js';

/** DevPrinterConfigUtil::get_toolhead_display_name: the X2D calls them by their job. */
const names = () => (S.printer?.model === 'Bambu Lab X2D' ? ['Auxiliary Nozzle', 'Main Nozzle'] : ['Left Nozzle', 'Right Nozzle']);
const HALVES = 4; // of an AMS with 4 slots fit beside each other: two of them, or four with 1 slot

/** The AMS of both nozzles, [[with 4 slots, with 1 slot], …], kept for each printer. */
export const amsCounts = () => prefs.get(`ams.${S.printer?.preset}`, null) ?? [[0, 0], [0, 0]];
/** Which pictures a page shows: 4 or 1 for each AMS. */
export function amsPage([four, one], page) {
  const all = [...Array(four).fill(4), ...Array(one).fill(1)], pages = [[]];
  let left = HALVES;
  for (const size of all) { const need = size === 4 ? 2 : 1; if (left < need) { pages.push([]); left = HALVES; } pages.at(-1).push(size); left -= need; }
  return { shown: pages[Math.min(page, pages.length - 1)], pages: pages.length };
}

export function mount(host) {
  const sides = [0, 1].map((side) => {
    const title = el('legend', {}), units = el('span', { class: 'vs-side-units' });
    const edit = iconButton({ icon: 'edit', name: tr('Set the number of AMS installed on the nozzle.'), className: 'vs-side-ams-edit', 'data-control': `ams-${side}`, onClick: () => count(side) });
    const diameter = comboBox({ label: tr('Diameter'), width: '100%', items: nozzleItems, 'data-control': `nozzle-${side}`, onChange: (value) => change(side, value) });
    const box = el('fieldset', { class: 'vs-side-group' }, title, el('div', { class: 'vs-side-ams' }, el('span', {}, 'AMS'), edit, units), el('div', { class: 'vs-side-diameter' }, el('span', {}, tr('Diameter')), diameter));
    return { title, units, diameter, box, page: 0 };
  });
  host.append(...sides.map((s) => s.box));

  async function change(side, value) {
    const other = nozzleNow();
    if (value === other) return;
    // Only one diameter in a print: which nozzle counts?
    const values = side ? [other, value] : [value, other], label = (i) => ({ id: i ? 'right' : 'left', label: `${tr(names()[i])}: ${values[i]}mm`, style: i ? 'regular' : 'confirm' });
    const pick = await ask({ icon: 'question', title: tr('Switch diameter'), primary: 'left', buttons: [label(0), label(1)],
      text: tr('The software does not support using different diameter of nozzles for one print. If the left and right nozzles are inconsistent, we can only proceed with single-head printing. Please confirm which nozzle you would like to use for this project.') });
    if (pick !== 'cancel') await changeNozzle(values[pick === 'left' ? 0 : 1]);
    last = ''; draw();
  }
  function count(side) {
    const counts = amsCounts(), other = counts[1 - side];
    const set = (kind) => (n) => { counts[side][kind] = n; prefs.set(`ams.${S.printer.preset}`, counts); last = ''; draw(); };
    const row = (picture, label, kind, max) => el('div', { class: 'vs-side-count' }, icon(picture, 44), el('span', {}, label), spinInput({ value: counts[side][kind], min: 0, max, width: 60, label, onChange: set(kind) }));
    popup(el('div', { class: 'vs-side-amscount', role: 'dialog', 'aria-label': 'AMS' }, el('p', {}, tr('Set the number of AMS installed on the nozzle.')), el('div', {}, row('ams_4_tray', tr('AMS(4 slots)'), 0, 4 - other[0]), row('ams_1_tray', tr('AMS(1 slot)'), 1, 8 - other[1]))), { below: sides[side].box, gap: 30 });
  }

  let last = '';
  function draw() {
    const two = S.printerReady && S.es.printer.nozzles.length === 2 && S.es.printer.bbl, counts = amsCounts(), now = JSON.stringify([two, S.printer, counts, nozzleNow(), free()]);
    if (now === last) return;
    last = now;
    host.hidden = !two;
    if (!two) return;
    for (const [side, s] of sides.entries()) {
      s.title.textContent = tr(names()[side]);
      s.diameter.value = nozzleNow(); s.diameter.disabled = !free();
      const { shown, pages } = amsPage(counts[side], s.page), turn = (name, by) => iconButton({ icon: name, size: 14, name: String(s.page + 1 + by), onClick: () => { s.page += by; last = ''; draw(); } });
      s.page = Math.min(s.page, pages - 1);
      s.units.classList.toggle('vs-side-none', !shown.length);
      s.units.replaceChildren(...(shown.length ? shown.map((n) => (n === 4 ? icon('four_slot_ams_item', 32, { width: 52 }) : icon('single_slot_ams_item', 32, { width: 28 }))) : [tr('Not installed')]),
        ...(pages > 1 ? [el('span', { class: 'vs-side-turn' }, s.page > 0 ? turn('page_up', -1) : null, s.page < pages - 1 ? turn('page_down', 1) : null)] : []));
    }
  }
  for (const event of ['state', 'job', 'printer']) on(event, draw);
  draw();
}
