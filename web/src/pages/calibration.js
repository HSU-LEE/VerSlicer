// Calibration tab: the two start pages (CalibrationWizardStartPage.cpp). What they start runs on a connected printer (N14).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { button, el, icon, link, showTooltip, tooltip } from '../ui/index.js';
import { sideColumn } from './device.js';
import { show as explain } from './limits.js';
import { AUTO_FLOW, FLOW_DYNAMICS } from './texts.js';

const WIKI = 'https://wiki.bambulab.com/en/software/bambu-studio/calibration_', why = () => explain('N14');
const DIAGRAM = 'cali_fdc_editing_diagram.png'; // in quotes alone, or the build does not find it
const picture = (name) => el('img', { src: `data/images/${name}`, alt: '', height: 350, loading: 'lazy' });
const block = (title, words) => el('section', {}, title ? el('h3', {}, title) : null, el('p', {}, words));
const page = (title, wiki, ...content) => [el('header', {}, el('h2', {}, title), link({ label: tr('Wiki Guide'), href: WIKI + wiki })), ...content];
const actions = (...labels) => el('div', { class: 'vs-page-actions' }, labels.map((label) => button({ label, onClick: why })));

function dynamics() {
  const help = el('button', { type: 'button', class: 'vs-page-help', 'aria-label': tr('How to use calibration result?'), onclick: () => showTooltip(help) }, icon('cali_page_caption_help', 24));
  tooltip(help, () => el('img', { src: `data/images/${DIAGRAM}`, alt: '', height: 206 }), { delay: 0 });
  return page(tr('Flow Dynamics Calibration'), 'pa',
    block(tr('When do you need Flow Dynamics Calibration'), tr('We now have added the auto-calibration for different filaments, which is fully automated and the result will be saved into the printer for future use. You only need to do the calibration in the following limited cases:\n1. If you introduce a new filament of different brands/models or the filament is damp;\n2. If the nozzle is worn out or replaced with a new one;\n3. If the max volumetric speed or print temperature is changed in the filament setting.')),
    el('div', { class: 'vs-page-pictures' }, picture('cali_page_before_pa.png'), picture('cali_page_after_pa.png')),
    el('section', {}, el('h3', {}, tr('How to use calibration result?')), el('p', { class: 'vs-page-helpline' }, tr('You could change the Flow Dynamics Calibration Factor in material editing'), help)),
    block(tr('About this calibration'), tr(FLOW_DYNAMICS)),
    actions(tr('Manage Result'), tr('Manual Calibration'), tr('Auto-Calibration')));
}
const flow = () => page(tr('Flow Rate Calibration'), 'flow_rate',
  block(tr('When to use Flow Rate Calibration'), tr("After using Flow Dynamics Calibration, there might still be some extrusion issues, such as:\n1. Over-Extrusion: Excess material on your printed object, forming blobs or zits, or the layers seem thicker than expected and not uniform\n2. Under-Extrusion: Very thin layers, weak infill strength, or gaps in the top layer of the model, even when printing slowly\n3. Poor Surface Quality: The surface of your prints seems rough or uneven\n4. Weak Structural Integrity: Prints break easily or don't seem as sturdy as they should be")),
  el('div', { class: 'vs-page-pictures vs-page-close' }, picture('cali_page_flow_introduction.png')),
  block('', tr('In addition, Flow Rate Calibration is crucial for foaming materials like LW-PLA used in RC planes. These materials expand greatly when heated, and calibration provides a useful reference flow rate.')),
  block(tr('About this calibration'), tr("Flow Rate Calibration measures the ratio of expected to actual extrusion volumes. The default setting works well in Bambu Lab printers and official filaments as they were pre-calibrated and fine-tuned. For a regular filament, you usually won't need to perform a Flow Rate Calibration unless you still see the listed defects after you have done other calibrations. For more details, please check out the wiki article.")),
  block(tr('Auto-Calibration'), tr(AUTO_FLOW)),
  actions(tr('Manual Calibration'), tr('Auto-Calibration')));

export function mount(host) {
  let drawn = '';
  const draw = () => {
    if (S.tab !== 'calibration' || drawn === tr('Flow ratio')) return;
    drawn = tr('Flow ratio');
    const place = el('div', { class: 'vs-page-sheet vs-page-calibration', tabindex: '0' }), pages = { dynamics, flow };
    const show = (id) => { place.replaceChildren(...pages[id]()); place.scrollTop = 0; };
    show('dynamics');
    host.className = 'vs-page-device';
    host.replaceChildren(sideColumn({ value: 'dynamics', label: tr('Calibration'), onChange: show, tabs: [['dynamics', tr('Flow Dynamics')], ['flow', tr('Flow ratio')]].map(([id, label]) => ({ id, label })) }), place);
  };
  for (const event of ['tab', 'state']) on(event, draw);
}
