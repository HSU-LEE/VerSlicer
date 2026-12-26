// Multi-device tab (07 §5): the empty tables of the program; its buttons explain why it stays empty here (N2).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { button, checkBox, el, icon } from '../ui/index.js';
import { sideColumn } from './device.js';
import { show as explain } from './limits.js';

const why = () => explain('N2');
/** columns: [[width, text, sortable]] */
const head = (width, columns, first) => el('div', { class: 'vs-page-tablehead', style: { width } }, first, columns.map(([w, label, sort]) => el('span', { style: { width: w } }, sort ? icon('toolbar_double_directional_arrow', 16) : null, label)));

const devices = () => [el('div', { class: 'vs-page-edit' }, button({ label: tr('Edit Printers'), style: 'confirm', onClick: why })),
  head(900, [[180, tr('Device Name'), true], [180, tr('Task Name')], [320, tr('Device Status'), true], [220, tr('Actions')]]),
  el('h2', {}, tr('Please select the devices you would like to manage here (up to 6 devices)')), button({ label: tr('Add'), style: 'confirm', onClick: why })];
const tasks = (width, empty) => [head(width, [[180, tr('Task Name')], [150, tr('Device Name'), true], [170, tr('Task Status'), true], [width - 900 + 230, tr('Info')], [170, tr('Sent Time'), true], [160, tr('Actions')]], el('span', { style: { width: 40 } }, checkBox({ name: tr('Select All'), disabled: true }))), el('h2', {}, empty)];

export function mount(host) {
  let drawn = '';
  const draw = () => {
    if (S.tab !== 'multi' || drawn === tr('Device')) return;
    drawn = tr('Device');
    const place = el('div', { class: 'vs-page-sheet' }), pages = { devices, sending: () => tasks(900, tr('There are no tasks to be sent!')), sent: () => tasks(1100, tr('No historical tasks!')) };
    const show = (id) => place.replaceChildren(el('div', { class: 'vs-page-multi' }, pages[id]()));
    show('devices');
    host.className = 'vs-page-device';
    host.replaceChildren(sideColumn({ head: false, value: 'devices', label: tr('Multi-device'), onChange: show, tabs: [['devices', tr('Device')], ['sending', tr('Task Sending')], ['sent', tr('Task Sent')]].map(([id, label]) => ({ id, label })) }), place);
  };
  for (const event of ['tab', 'state']) on(event, draw);
}
