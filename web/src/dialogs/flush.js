// Flushing volumes for filament change (02 §7): resources/web/flush/WipingDialog.html with the widgets of the page.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { flushDefaults, setFlush } from '../core/presets.js';
import { button, comboBox, el, luminance, openDialog } from '../ui/index.js';

const MOST = 20000, TOP = 3; // g_max_flush_volume; the largest multiplier
/** Shown volumes are the raw ones times the multiplier. */
export const shown = (raw, factor) => Math.max(0, Math.min(MOST, Math.round(raw * factor)));
export const raw = (value, factor) => (factor === 0 ? 0 : Math.round(value / factor));

const MEASURED = [26, 60, 90]; // the smallest value in each file of resources/flush, by nozzle_flush_dataset
/** The lower end of the range: what was measured, or what is in the nozzle if that is less. */
export const leastOf = ({ least }, dataset, nozzle) => Math.min(MEASURED[Number([dataset ?? 0].flat()[nozzle] ?? [dataset].flat()[0])] ?? Infinity, ...least);

export async function open() {
  if (!S.printerReady || S.es.filaments.length < 2 || S.phase === 'slicing') return null;
  const known = await flushDefaults();
  if (!known) return null;
  const n = S.es.filaments.length, size = n * n, project = S.cfg.project, tables = Math.max(1, Math.round(project.flush_volumes_matrix.length / size));
  const volumes = project.flush_volumes_matrix.map(Number), factors = Array.from({ length: tables }, (_, i) => Number(project.flush_multiplier[i] ?? project.flush_multiplier[0] ?? 0.3)), least = factors.map((_, i) => leastOf(known.nozzles[i] ?? known.nozzles[0], S.cfg.printer.nozzle_flush_dataset, i));
  let usual = known.nozzles.flatMap((n) => n.matrix), nozzle = 0;
  const fields = [], at = (from, to) => nozzle * size + from * n + to;

  const square = (slot) => el('span', { class: 'vs-side-spool', style: { background: S.es.colors[slot], color: luminance(S.es.colors[slot]) > 0.5 ? '#000000' : '#FFFFFF' } }, slot + 1);
  const cell = (from, to) => {
    const input = el('input', { type: 'text', inputmode: 'numeric', 'aria-label': `${from + 1} → ${to + 1}`, readonly: from === to, 'data-enter': false });
    input.addEventListener('input', () => { const v = Math.min(MOST, Number(input.value.replace(/\D/g, '')) || 0); input.value = v; volumes[at(from, to)] = raw(v, factors[nozzle]); marks(); });
    input.addEventListener('focus', () => input.select());
    fields.push({ input, from, to });
    return el('td', {}, input);
  };
  const names = S.es.colors.map((_, i) => i), table = el('table', { class: 'vs-side-flushtable' }, el('thead', {}, el('tr', {}, el('th', {}, 'from/to'), names.map((i) => el('th', { scope: 'col' }, square(i))))), el('tbody', {}, names.map((from) => el('tr', {}, el('th', { scope: 'row' }, square(from)), names.map((to) => cell(from, to))))));
  const range = el('p', {}), factor = el('input', { type: 'number', min: 0, max: TOP, step: 0.1, id: 'vs-side-factor' });
  function marks() { // red: outside the range; orange: not what the program calculates
    let bad = false;
    for (const { input, from, to } of fields) if (from !== to) {
      const v = Number(input.value), wrong = v < least[nozzle] || v > MOST;
      bad ||= wrong;
      input.style.color = wrong ? 'red' : v !== shown(usual[at(from, to)], factors[nozzle]) ? 'orange' : '';
    }
    range.classList.toggle('vs-side-bad', bad);
    factor.style.color = factors[nozzle] === 1 ? '' : 'orange';
  }
  function draw() {
    for (const { input, from, to } of fields) input.value = from === to ? 0 : shown(volumes[at(from, to)], factors[nozzle]);
    range.textContent = tr('Suggestion: Flushing Volume in range [%d, %d]').replace(/\[.*\]/, `[${least[nozzle]}, 900]`);
    factor.value = factors[nozzle];
    marks();
  }
  factor.addEventListener('input', () => { const v = Number(factor.value); factors[nozzle] = Number.isFinite(v) && factor.value !== '' ? Math.max(0, Math.min(TOP, v)) : 1; if (v < 0 || v > TOP) factor.value = factors[nozzle]; const text = factor.value; draw(); factor.value = text; });
  const again = button({ label: tr('Re-calculate'), style: 'confirm', className: 'vs-side-again', onClick: async () => {
    usual = (await flushDefaults())?.nozzles.flatMap((n) => n.matrix) ?? usual;
    for (let i = 0; i < size; i++) volumes[nozzle * size + i] = usual[nozzle * size + i];
    draw();
  } });
  const sides = tables > 1 ? comboBox({ label: tr('Nozzle'), width: 140, height: 24, value: 0, items: [{ value: 0, label: tr('Left extruder') }, { value: 1, label: tr('Right extruder') }], onChange: (v) => { nozzle = v; draw(); } }) : null;
  draw();
  const dialog = openDialog({ title: tr('Flushing volumes for filament change'), resizable: true, padding: false, className: 'vs-side-flushdialog', buttons: ['ok', 'cancel'], focus: again, body: el('div', { class: 'vs-side-flushbody', style: { width: `min(${Math.max(278, (n + 1) * 60 + 100)}px, 1040px)` } },
    el('p', { class: 'vs-side-tip' }, tr('VerSlicer would re-calculate your flushing volumes everytime the filaments color changed or filaments changed. You could disable the auto-calculate in VerSlicer > Preferences')),
    el('div', { class: 'vs-side-againrow' }, again, sides), el('div', { class: 'vs-side-flushscroll' }, table),
    el('p', {}, tr('Flushing volume (mm³) for each filament pair.')), range, el('div', { class: 'vs-side-factorrow' }, el('label', { for: 'vs-side-factor' }, tr('Multiplier')), factor),
    el('p', { class: 'vs-side-faint' }, tr('The multiplier should be in range [%.2f, %.2f].').replace(/\[.*\]/, `[0, ${TOP}]`))) });
  if (await dialog.closed !== 'ok') return null;
  return setFlush(volumes, factors);
}
