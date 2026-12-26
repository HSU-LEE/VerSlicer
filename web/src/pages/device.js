// Device tab (07 §4). Bambu printers: the program's page in its "No printer" state, and over the camera why it stays that way
// here (N2). Other printers: "Printer Connection", or a button to their own web page (N3).
import { S } from '../state.js';
import { lang, t, tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { button, el, icon, link, popup, sideTabs } from '../ui/index.js';
import { printerPage, show as explain, text, words } from './limits.js';

const EXTRUDER = 'monitor_extruder_empty_load.png'; // in quotes alone, or the build does not find it
const WIKI = 'https://wiki.bambulab.com/en/software/bambu-studio/failed-to-connect-printer';

/** The left column of the Device and Calibration pages: the head with the printer, below it tabs. */
export function sideColumn({ tabs, value, label, onChange, head = true }) {
  let list = null;
  const top = head ? el('button', { type: 'button', class: 'vs-page-noprinter', 'aria-haspopup': 'dialog', onclick: () => { if (list) list.close({ focus: true }); else { list = popup(printers(), { below: top, sheet: false, onClose: () => { list = null; } }); list.element.style.left = `${top.getBoundingClientRect().left}px`; } } },
    icon('tab_monitor_active', 20), icon('monitor_none_arrow', 14), el('span', {}, tr('No printer')), icon('monitor_none_add', 14)) : null;
  const bind = (words) => el('button', { type: 'button', class: 'vs-page-bind', onclick: () => { list?.close(); explain('N5'); } }, el('span', { 'aria-hidden': 'true' }, '+'), words);
  const title = (words) => el('div', { class: 'vs-page-devices-title' }, words);
  const printers = () => el('div', { class: 'vs-page-devices', role: 'dialog', 'aria-label': tr('My Device') }, title(tr('My Device')), bind(tr('Bind with Pin Code')), bind(tr('Bind with Access Code')), title(tr('Other Device')),
    link({ label: tr("Can't find my devices?"), href: WIKI, bold: false }));
  const wide = lang.index > 0; // 22 em: an em is 10 px with the Korean font and 11 px with the other one
  return el('aside', { class: 'vs-page-side' }, top, sideTabs({ tabs, value, label, width: wide ? 242 : 220, rowHeight: wide ? 50 : 46, arrow: false, onChange }));
}

// ---- Status --------------------------------------------------------------------------------------

const box = (title, className, extra, ...content) => el('section', { class: `vs-page-panel ${className}` }, el('header', {}, el('h2', {}, title), extra), ...content);
const temperature = (picture, name) => el('div', { class: 'vs-page-temp', role: 'img', 'aria-label': `${name}: N/A` }, icon(picture, 16), el('b', {}, '_'), el('span', {}, '/'), el('span', {}, '℃'));

function wheel() {
  const at = (r, deg) => { const a = (deg * Math.PI) / 180; return `${(105.5 + r * Math.cos(a)).toFixed(2)} ${(105.5 + r * Math.sin(a)).toFixed(2)}`; };
  const ring = (from, to, colour) => [45, 135, 225, 315].map((a) => { const gap = (r) => (Math.asin(3.7 / r) * 180) / Math.PI; return `<path fill="var(${colour})" d="M${at(to, a + gap(to))}A${to} ${to} 0 0 1 ${at(to, a + 90 - gap(to))}L${at(from, a + 90 - gap(from))}A${from} ${from} 0 0 0 ${at(from, a + gap(from))}Z"/>`; }).join('');
  const label = (x, y, words, turn) => `<text x="${x}" y="${y}"${turn ? ` transform="rotate(45 ${x} ${y})"` : ''}>${words}</text>`;
  const node = el('div', { class: 'vs-page-wheel', 'aria-hidden': 'true' });
  node.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="211" height="211" viewBox="0 0 211 211">${ring(58.5, 105.5, '--vs-page-outer')}${ring(23.5, 58.5, '--vs-page-inner')}<circle cx="105.5" cy="105.5" r="23.5" fill="var(--vs-page-outer)"/>${label(105.5, 24, 'Y')}${label(105.5, 187, '-Y')}${label(23.5, 106, '-X')}${label(186.5, 106, 'X')}${label(174.5, 60, '+10', 1)}${label(143, 86, '+1', 1)}${label(84, 144, '-1', 1)}${label(59, 175, '-10', 1)}</svg>`;
  node.append(icon('monitor_axis_home', 32));
  return node;
}
const bed = (picture, words, strong) => el('span', { class: `vs-page-bedkey ${strong ? 'vs-page-strongkey' : ''}`.trim() }, icon(picture, 18, { state: 'disabled' }), words);

function status() {
  const options = [tr('Printer Parts'), tr('Print Options'), tr('Safety Options'), tr('Calibration')].map((label) => button({ label, disabled: true }));
  const card = el('div', { class: 'vs-page-why' });
  const node = el('div', { class: 'vs-page-status' },
    el('div', { class: 'vs-page-column' },
      box(tr('Camera'), 'vs-page-camera', icon('camera_setting', 20), el('div', { class: 'vs-page-video' }, card), el('div', { class: 'vs-page-media' }, icon('media_play', 20))),
      box(tr('Printing Progress'), 'vs-page-progress', null, el('div', { class: 'vs-page-job' }, el('span', { class: 'vs-page-task' }, tr('N/A')), el('b', {}, tr('N/A')), el('span', { class: 'vs-page-layer' }, tr('Layer: N/A')), el('span', { class: 'vs-page-left' }, tr('N/A')),
        el('span', { class: 'vs-page-track' }), el('span', { class: 'vs-page-left' }, tr('N/A')), el('i', { class: 'vs-page-pause' }), el('i', { class: 'vs-page-stop' })))),
    box(tr('Control'), 'vs-page-control', options, el('div', { class: 'vs-page-machine' },
      el('div', { class: 'vs-page-temps' }, temperature('monitor_nozzle_temp', tr('Nozzle')), temperature('monitor_bed_temp', tr('Bed')), temperature('monitor_frame_temp', tr('Chamber')),
        el('div', { class: 'vs-page-fan' }, icon('monitor_fan_off', 22), el('b', {}, tr('Fan'))), el('div', { class: 'vs-page-knobs' }, el('span', {}, icon('monitor_speed', 24), '100%'), el('span', {}, icon('monitor_lamp_off', 24), tr('Lamp')))),
      el('div', { class: 'vs-page-axes' }, wheel(), el('div', { class: 'vs-page-bed' }, bed('monitor_bed_up', '10'), bed('monitor_bed_up', '1', true), el('span', {}, tr('Bed')), bed('monitor_bed_down', '1', true), bed('monitor_bed_down', '10'))),
      el('div', { class: 'vs-page-extruder' }, el('span', { class: 'vs-page-bedkey' }, icon('monitor_extruder_up', 24, { state: 'disabled' })), el('img', { src: `data/images/${EXTRUDER}`, alt: '' }), el('span', { class: 'vs-page-bedkey' }, icon('monitor_extrduer_down', 24, { state: 'disabled' })), el('span', {}, tr('Extruder'))))));
  return { node, card };
}

// ---- the other tabs ------------------------------------------------------------------------------

function storage() {
  const pill = el('div', { class: 'vs-page-pill' }, el('span', { class: 'vs-page-on' }, tr('Timelapse')), el('span', {}, tr('Model')));
  return el('div', { class: 'vs-page-storage' }, el('div', { class: 'vs-page-groups' }, el('span', {}, tr('Year')), el('span', {}, tr('Month')), el('b', {}, tr('All Files'))), pill,
    el('div', { class: 'vs-page-tools' }, button({ label: tr('Refresh'), disabled: true }), button({ label: tr('Select'), disabled: true })), el('div', { class: 'vs-page-nofiles' }, icon('media_failed', 160, { width: 240 }), tr('No printers.')));
}
const connection = () => {
  const node = el('div', { class: 'vs-page-connection' }), draw = () => {
    const page = printerPage();
    node.replaceChildren(el('h1', {}, t('pgConnection')), ...(page ? [...words(text('N3')), button({ label: t('pgHostOpen'), type: 'choice', style: 'confirm', onClick: () => window.open(page, '_blank', 'noopener') }), el('p', { class: 'vs-page-address' }, page)] : [el('p', {}, t('pgSetUp'))]));
  };
  return { node, draw };
};

export function mount(host) {
  let drawn = '', refresh = null;
  const draw = () => {
    if (S.tab !== 'device') return;
    const kind = `${!S.printer || S.printer.vendor === 'BBL'}|${tr('Camera')}`;
    if (kind !== drawn) {
      drawn = kind;
      host.className = 'vs-page-device';
      if (kind.startsWith('true')) {
        const { node, card } = status(), pages = { status: node, storage: storage(), update: el('div', {}), hms: el('div', {}) }, place = el('div', { class: 'vs-page-place' }, node);
        host.replaceChildren(sideColumn({ value: 'status', label: tr('Device'), onChange: (id) => place.replaceChildren(pages[id]), tabs: [['status', tr('Status')], ['storage', tr('Storage')], ['update', tr('Update', 'Firmware')], ['hms', tr('Assistant(HMS)')]].map(([id, label]) => ({ id, label })) }), place);
        let last = '';
        refresh = () => {
          const { title, buttons, ...about } = text('N2'), now = JSON.stringify([title, about, buttons]);
          if (now === last) return;
          last = now;
          card.replaceChildren(el('h3', {}, title), ...words(about), el('div', { class: 'vs-page-row' }, buttons.map((b, i) => button({ label: b.label, disabled: b.disabled, style: i ? 'regular' : 'confirm', onClick: b.run }))));
        };
      } else { const { node, draw: again } = connection(); host.replaceChildren(node); refresh = again; }
    }
    refresh();
  };
  for (const event of ['tab', 'state', 'printer', 'job', 'result']) on(event, draw);
}
