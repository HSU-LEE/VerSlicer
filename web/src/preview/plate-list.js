// The plates at the left of the preview with pictures and states, "Slice all", and the statistics of all plates (05 §9, GLCanvas3D.cpp:8238).
import { S } from '../state.js';
import { emit, on } from '../core/bus.js';
import { define } from '../core/actions-registry.js';
import { entries } from '../core/archive.js';
import { canSlice } from '../core/clearance.js';
import { selectPlate } from '../core/plates.js';
import { pref } from '../core/prefs.js';
import { filledPlates, fresh, hasPrintable, slicePreview, sliceAll } from '../core/slicing.js';
import { t, tr } from '../i18n.js';
import { view } from '../canvas/viewport.js';
import { el, icon } from '../ui/index.js';
import { shortTime, sumByFilament, sum, usageOf } from './data.js';
import { cost, filamentTable, line, title } from './legend.js';

const P = S.preview, SIZE = 200;
let box, stats, pictures = new Map(), old = true, asked = false, going = false; // asked: "All Plates" is chosen; going: it slices for it

/** unsliced | slicing | sliced | failed */
export function stateOf(plate) {
  if (S.phase === 'slicing' && S.plate === plate) return 'slicing';
  const r = fresh(plate);
  if (r) return r.summary.outside ? 'failed' : 'sliced';
  return (S.phase === 'error' && S.error?.plate === plate) || (hasPrintable(plate) && !canSlice(plate)) ? 'failed' : 'unsliced';
}
function picture(plate) {
  const made = view.thumbnail(plate, SIZE), node = el('canvas', { width: SIZE, height: SIZE });
  if (!made) return node;
  const { width: w, height: h, pixels } = made, context = node.getContext('2d'), image = context.createImageData(w, h);
  for (let y = 0; y < h; y++) image.data.set(pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4); // the engine wants them from below
  context.putImageData(image, 0, 0);
  return node;
}
const filled = () => (S.project.only ? Object.keys(S.results).map(Number) : filledPlates()); // a sliced file has no models
/** The pictures of a sliced file come with it: there are no models to draw. */
async function filePictures() {
  const bytes = Object.values(S.results).find((r) => r.again)?.again.bytes, name = S.project.name;
  if (!bytes) return;
  for (const f of entries(bytes)) {
    const n = Number(/^Metadata\/plate_(\d+)\.png$/.exec(f.name)?.[1]) - 1, pen = pictures.get(n)?.getContext('2d');
    if (!pen) continue;
    const image = await createImageBitmap(new Blob([await f.read()], { type: 'image/png' }));
    if (S.project.name === name) pen.drawImage(image, 0, 0, SIZE, SIZE);
    image.close();
  }
}
const chooseStats = (on) => { if (P.stats !== on) { P.stats = on; view.layer('beds').visible = !on; emit('preview', { what: 'stats' }); } };

async function choose(plate) {
  if (S.phase === 'slicing') return;
  asked = false;
  chooseStats(false);
  if (plate !== S.plate && !await selectPlate(plate)) return;
  view.cam?.look?.('topfront');
  view.fit();
  slicePreview();
}
async function all() {
  if (S.phase === 'slicing') return;
  asked = going = true;
  draw();
  try { return await sliceAll(); } finally { going = false; draw(); }
}
function allButton() {
  const plates = filled(), states = plates.map(stateOf), done = states.filter((s) => s === 'sliced').length, slicing = S.phase === 'slicing', failed = states.includes('failed'), ready = done === plates.length;
  const part = (done + (slicing && plates.includes(S.plate) ? S.progress.percent / 100 : 0)) / plates.length, name = failed ? 'im_all_plates_failed' : ready ? 'im_all_plates_stats' : slicing ? 'im_all_plates_slicing' : 'im_all_plates_idle';
  if (failed || !(ready || going)) asked = false;
  const lines = failed ? [tr('Failed'), `${done} / ${plates.length}`] : ready ? [tr('All Plates'), tr('Stats')] : slicing ? [`${tr('Slicing')}: ${plates.indexOf(S.plate) + 1}`, `${done} / ${plates.length}`] : [tr('Slice all'), `${done} / ${plates.length}`];
  return el('button', { type: 'button', class: `vs-pv-plate vs-pv-all${asked ? ' vs-pv-chosen' : ''}${failed ? ' vs-pv-bad' : ''}`, 'aria-disabled': String(failed || slicing), 'aria-pressed': String(asked), data: { plate: 'all' }, onclick: () => { if (!failed) all(); } },
    el('span', {}, icon(name, 100), el('b', {}, lines[0], el('br'), lines[1]), !ready && el('i', {}, el('i', { style: { width: `${failed ? 100 : part * 100}%` } }))));
}
function draw() {
  box.hidden = S.tab !== 'preview' || !S.plates.length || S.project.only === 'gcode' || (S.project.only === 'sliced' && filled().length < 2); // Plater.cpp:9311
  if (box.hidden) { chooseStats(false); asked = false; stats.hidden = true; return; }
  if (old) { old = false; pictures = new Map(S.plates.map((_, n) => [n, picture(n)])); if (S.project.only === 'sliced') filePictures().catch((e) => console.warn('pictures', e)); }
  const many = filled().length > 1 && !S.project.only, ready = many && filled().every((n) => stateOf(n) === 'sliced'), first = many && allButton();
  if (!many) asked = false;
  chooseStats(asked && ready && !going);
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.plate : null, top = box.scrollTop;
  box.replaceChildren(...[first, ...S.plates.map((name, n) => {
    const state = stateOf(n), chosen = n === S.plate && !asked, busy = S.phase === 'slicing';
    return el('button', { type: 'button', class: `vs-pv-plate vs-pv-${state}${chosen ? ' vs-pv-chosen' : ''}`, 'aria-pressed': String(chosen), 'aria-disabled': String(busy), 'aria-label': `${t('pvPlate', { n: n + 1 })}${name ? ` ${name}` : ''}`, data: { plate: n }, onclick: () => choose(n) },
      el('span', {}, pictures.get(n), el('i', { style: state === 'slicing' ? { top: `${S.progress.percent}%` } : {} }), el('b', {}, String(n + 1))));
  })].filter(Boolean));
  box.style.setProperty('--top', `${pref('layout.sidebar_side') === 'left' ? 30 : 0}px`);
  box.style.setProperty('--below', `${pref('show_3d_navigator') ? 133 : 101}px`);
  box.scrollTop = top;
  if (focused !== null) box.querySelector(`[data-plate="${focused}"]`)?.focus({ preventScroll: true });
  stats.hidden = !P.stats;
  if (P.stats) drawStats();
}
/** "Statistics of All Plates", in the place of everything else. */
function drawStats() {
  const results = filled().map((n) => fresh(n)), usages = results.map((r) => usageOf(r.summary)), rows = sumByFilament(usages);
  const time = results.reduce((n, r) => n + r.summary.time, 0);
  stats.replaceChildren(filamentTable(rows, sum(rows), S.es.colors.map((c) => c.slice(0, 7)), false), title(tr('Total Estimation'), 'vs-pv-when'), line(`${tr('Total time')}:`, shortTime(time)), line(`${tr('Total cost')}:`, cost(...results.map((r) => r.summary))));
}
export function mount(host) {
  box = el('div', { class: 'vs-pv-plates', role: 'group', 'aria-label': tr('Select Plate'), hidden: true });
  stats = el('section', { class: 'vs-pv-dark vs-pv-stats', 'aria-label': tr('Statistics of All Plates'), hidden: true });
  host.append(box, stats);
  define({ id: 'slice.all', run: () => { emit('goto', { tab: 'preview' }); return all(); } }); // it ends with the statistics, too (Plater.cpp on_action_slice_all)
  for (const name of ['job', 'printer']) on(name, () => { old = true; draw(); });
  for (const name of ['tab', 'plate', 'slicing', 'progress', 'result', 'state', 'prefs']) on(name, draw);
}
