// Printer, nozzle and plate cards with their lists (02 §3-4).
import { S, first } from '../state.js';
import { t, tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { dataUrl } from '../core/engine.js';
import { bedItems, changePrinter, chooseBed, nozzleItems, nozzleNow, nozzlePreset, printerItems, printerValue } from '../core/presets.js';
import * as createPrinter from '../dialogs/create-printer.js';
import { openWindow } from '../settings/window.js';
import { ask, comboBox, el, iconButton, narrow, popup, staticBox, titleBar } from '../ui/index.js';
import { choosePrinters } from './choose.js';

export const PLATES = { 'Cool Plate': 'bed_cool', 'Engineering Plate': 'bed_engineering', 'High Temp Plate': 'bed_high_templ', 'Textured PEI Plate': 'bed_pei', 'Textured Cool Plate': 'bed_pei_cool', 'Supertack Plate': 'bed_cool_supertack' };
const NOZZLES = { hardened_steel: 'Hardened Steel', stainless_steel: 'Stainless Steel', tungsten_carbide: 'Tungsten Carbide', brass: 'Brass' };
export const command = (label, run) => ({ label: `-- ${tr(label)} --`, run });
export const free = () => S.engineReady && !S.busy;

/** A click anywhere on a card is a click on its list. */
function card(name, combo, ...children) {
  const box = staticBox({ radius: 6, className: `vs-side-card vs-side-card-${name}`, 'data-card': name }, ...children);
  box.addEventListener('click', (e) => { if (!e.target.closest('button')) combo.click(); });
  return box;
}

/** "Configuration incompatible": this model has no preset for that nozzle. */
export async function changeNozzle(nozzle) {
  if (nozzle === nozzleNow()) return true;
  const preset = nozzlePreset(nozzle);
  if (!preset) { await ask({ icon: 'warning', title: tr('Warning'), text: tr('Configuration incompatible') }); return false; }
  return changePrinter({ vendor: S.printer.vendor, model: S.printer.model, preset });
}

export function mount(host) {
  // ---- title bar
  const sync = iconButton({ icon: 'printer_sync_not', title: tr('Synchronize nozzle information and the number of AMS'), className: 'vs-side-tool', 'data-control': 'printer-sync', onClick: () => notConnected() });
  const gear = iconButton({ icon: 'settings', name: t('sdPrinters'), className: 'vs-side-tool', 'data-control': 'printers', onClick: () => choosePrinters() });
  host.append(titleBar({ icon: 'printer', title: tr('Printer'), className: 'vs-side-title', onToggle: (open) => host.classList.toggle('vs-side-shut', !open) }, sync, gear));

  // ---- the three cards
  const cover = el('img', { class: 'vs-side-cover', alt: '', draggable: 'false' });
  cover.addEventListener('error', () => { if (!cover.src.endsWith('printer_placeholder.png')) cover.src = 'data/images/printer_placeholder.png'; });
  const printers = comboBox({ label: tr('Printer'), width: '100%', height: 30, maxWidth: 'double', placeholder: t('sdChoose'), className: 'vs-side-plain', title: () => S.printer?.preset ?? '', 'data-control': 'printer',
    items: () => [...printerItems(), command('Select/Remove printers (system presets)', () => choosePrinters()), command('Create printer', () => createPrinter.open())],
    onChange: async (_, item) => { await changePrinter(item.target); again(); } });
  const pencil = iconButton({ icon: 'edit', title: tr('Click to edit preset'), className: 'vs-side-pencil', 'data-control': 'printer-edit', onClick: () => openWindow('printer') });
  const printerCard = card('printer', printers, cover, printers, pencil);

  const nozzles = comboBox({ label: tr('Nozzle'), width: 66, height: 26, items: nozzleItems, className: 'vs-side-plain', 'data-control': 'nozzle', onChange: async (value) => { await changeNozzle(value); again(); } });
  const material = el('span', { class: 'vs-side-small' }), nozzleCard = card('nozzle', nozzles, el('span', { class: 'vs-side-small' }, tr('Nozzle')), nozzles, material);

  const beds = comboBox({ label: tr('Bed type'), width: 24, height: 30, items: bedItems, text: () => '', className: 'vs-side-plain', 'data-control': 'bed', onOpen: () => preview(false), onChange: async (value) => { await chooseBed(value); again(); } });
  const picture = el('img', { class: 'vs-side-plate', alt: '', draggable: 'false' }), bedCard = card('bed', beds, beds, picture);
  host.append(el('div', { class: 'vs-side-cards' }, printerCard, nozzleCard, bedCard));

  // ---- the big picture of the plate, 400 ms after the mouse came
  let big = null, timer = 0;
  function preview(show) {
    clearTimeout(timer);
    if (!show) { big?.close(); big = null; return; }
    timer = setTimeout(() => {
      if (big || beds.getAttribute('aria-expanded') === 'true' || narrow()) return;
      const now = bedItems().find((i) => i.value === beds.value);
      if (now) big = popup(el('div', { class: 'vs-side-bigplate' }, el('strong', {}, now.label), el('img', { src: `data/beds/big_${PLATES[now.value]}.png`, alt: '' })), { right: bedCard, gap: 3, onClose: () => { big = null; } });
    }, 400);
  }
  picture.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') preview(true); });
  picture.addEventListener('pointerleave', () => preview(false));
  bedCard.addEventListener('pointerdown', () => preview(false));

  // ---- drawing
  /** The picture leaves when there is little room for the name (Plater.cpp:1857). */
  function fit() {
    const w = printerCard.offsetWidth, text = printers.querySelector('.vs-combo-text'), need = measure(text) + 95;
    if (!w) return;
    if ((need < 235 && need > w) || (w < 235 && need > 235)) cover.hidden = true;
    else if (w > need || w >= 235) cover.hidden = false;
  }
  new ResizeObserver(fit).observe(printerCard);

  let last = '';
  /** After a choice: the list shows what came of it, also when it was given up and nothing else changed. */
  const again = () => { last = ''; draw(); };
  function draw() {
    const ready = S.printerReady, entry = S.printers.find((p) => p.vendor === S.printer?.vendor && p.model === S.printer?.model), material_ = ready ? NOZZLES[first(S.cfg.printer.nozzle_type)] : null;
    const two = ready && S.es.printer.nozzles.length > 1, plates = ready && S.es.printer.multi_beds, bed = ready ? first(S.cfg.project.curr_bed_type) : null, dirty = ready && S.es.dirty.printer.changed.length > 0;
    const now = JSON.stringify([S.printer, S.installed, material_, two, plates, bed, dirty, free(), nozzleNow()]);
    if (now === last) return;
    last = now;
    printers.value = printerValue(); printers.disabled = !free();
    pencil.disabled = !ready;
    const src = entry?.cover ? dataUrl(`data/${entry.cover}`) : 'data/images/printer_placeholder.png';
    if (cover.getAttribute('src') !== src) cover.src = src;
    nozzleCard.hidden = two || !S.printer; nozzles.value = nozzleNow(); nozzles.disabled = !ready || !free();
    material.textContent = material_ ? tr(material_) : '-'; material.title = material_ ? tr(material_) : '';
    bedCard.hidden = !plates; beds.value = bed; beds.disabled = !free();
    if (PLATES[bed]) picture.src = `data/beds/${PLATES[bed]}.png`;
    fit();
  }
  for (const event of ['state', 'job', 'printer']) on(event, draw);
  on('needPrinter', () => choosePrinters());
  draw();
}
let ruler = null;
function measure(node) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = getComputedStyle(node).font;
  return ruler.measureText(node.textContent).width;
}

/** A browser reaches no printer (N5): the program's own message for that, and why. */
export function notConnected() {
  const [before, after] = tr("VerSlicer can't connect to %s. Please check if the printer is powered on and connected to the network.").split('%s');
  return ask({ icon: 'warning', title: tr('Sync printer information'), text: [`${before}${(S.printer?.model ?? '').replace('Bambu Lab', '').trim()}${after}`, el('br'), el('br'), t('sdSync')] });
}
