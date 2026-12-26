// What a slice has to complain about, as notifications in Preview (05 §10, GLCanvas3D.cpp:9739). They go when the result does.
import { S } from '../state.js';
import { L, WARNINGS, tr, trLines } from '../i18n.js';
import { select } from '../core/actions.js';
import { emit, on } from '../core/bus.js';
import { fresh } from '../core/slicing.js';
import { dismiss, notify } from '../canvas/notify.js';

const FILAMENTS = 'https://wiki.bambulab.com/en/general/filament-guide-material-table';
let shown = [], from = null;
const fill = (text, ...values) => { let k = 0; return tr(text).replace(/%[.\d]*l*[sdf]/g, () => values[k++]); };
/** The number of the layer that lies on a height, as on the layer slider. The program looks it up the wrong way round and names the last one or none. */
export function layerOn({ type, role, layer, pos }, height) {
  for (let i = 0; i < type.length; i++) if (type[i] === 10 && role[i] !== 18 && pos[3 * i + 2] > height + 1e-3) return layer[i] + 1;
  return 1;
}
/** Two models whose paths cross; the link leads to the second one in Prepare. */
function conflict({ objects, height, layer }) {
  const [one, two] = objects, to = [two, one].find((o) => S.objects.some((x) => x.id === o?.object));
  return { level: 'serious', text: fill('Conflicts of G-code paths have been found at layer %d, Z = %.2lfmm. Please separate the conflicted objects farther (%s <-> %s).', layer, height.toFixed(2), one.name, two.name),
    link: to && { text: `${tr('Jump to')} [${to.name}]`, run: () => { emit('goto', { tab: 'prepare' }); select([{ object: to.object, instance: to.instance }]); return false; } } };
}
/** On a printer with two nozzles: which filaments leave the reach of theirs. */
function reach(nozzles, tall) {
  const name = (n) => (S.es.printer.bbl !== false ? tr(n ? 'right nozzle' : 'left nozzle') : fill('Tool %d', n + 1));
  const lines = nozzles.map(({ nozzle, filaments }) => {
    const list = filaments.map((f) => f + 1).join(', '), one = filaments.length === 1;
    if (tall) return fill(one ? 'Filament %s is placed in the %s, but the generated G-code path exceeds the printable height of the %s.' : 'Filaments %s are placed in the %s, but the generated G-code path exceeds the printable height of the %s.', list, name(nozzle), name(nozzle));
    return fill(one ? 'Filament %s is placed in the %s, but the generated G-code path exceeds the printable range of the %s.' : 'Filaments %s are placed in the %s, but the generated G-code path exceeds the printable range of the %s.', list, name(nozzle), name(nozzle));
  });
  return { level: 'error', text: [...lines, ...(tall ? [tr('Open wiki for more information.')] : [])].join('\n') };
}
/** One of the engine's warnings → [{ level, text, link }]; none: the program keeps it to itself. */
export function wordsOf(w, { tall = false } = {}) {
  const { text, critical } = w;
  if (w.kind === 'conflict' && w.objects?.length > 1) return [conflict(w)];
  if (w.nozzles?.length) return [false, true].map((high) => [w.nozzles.filter((n) => n.too_high === high), high]).filter(([list]) => list.length).map(([list, high]) => reach(list, high));
  if (text === 'toolpath_outside') return [{ level: 'error', text: tr(tall ? 'A G-code path goes beyond the max print height.' : 'A G-code path goes beyond the plate boundaries.') }];
  if (text === 'filament_not_for_plate' && w.filaments) return [{ level: 'error', text: fill('Filaments %s cannot be printed directly on the surface of this plate.', w.filaments.map((f) => f + 1).join(' ')), link: { text: 'Click for more.', run: () => { globalThis.open(FILAMENTS, '_blank', 'noopener'); return false; } } }];
  if (text in WARNINGS) return WARNINGS[text] ? [{ level: WARNINGS[text].serious ? 'serious' : 'warning', text: L(WARNINGS[text].text) }] : [];
  return [{ level: critical ? 'serious' : 'warning', text: trLines(text) }];
}
/** The models a nozzle cannot get to; their shells are red. */
export const unreachable = (summary) => new Set((summary?.warnings ?? []).flatMap((w) => w.nozzles ?? []).flatMap((n) => n.objects.map((o) => o.object)));
function draw() {
  const r = S.tab === 'preview' ? fresh() : from;
  if (r === from && !r?.stale) return;
  for (const id of shown) dismiss(id);
  shown = [];
  from = r?.stale ? null : r;
  if (!from) return;
  const tall = (from.moves.pos ? highest(from.moves) : 0) > (S.es?.printer.height ?? Infinity) + 1e-3;
  for (const w of from.summary.warnings ?? []) wordsOf(w.kind === 'conflict' && from.moves.type ? { ...w, layer: layerOn(from.moves, w.height) } : w, { tall }).forEach((words, n) => shown.push(notify({ ...words, id: `slice:${w.text}:${n}`, seconds: 0, tab: 'preview' })));
}
function highest({ pos, type }) { let z = 0; for (let i = 0; i < type.length; i++) if (type[i] === 10 && pos[3 * i + 2] > z) z = pos[3 * i + 2]; return z; }
export const watch = () => { for (const name of ['result', 'job', 'plate', 'tab', 'state']) on(name, draw); };
