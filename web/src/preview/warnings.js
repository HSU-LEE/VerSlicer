// What a slice has to complain about, as notifications in Preview (05 §10, GLCanvas3D.cpp:9739). They go when the result does.
import { S } from '../state.js';
import { L, WARNINGS, trMessage, tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { fresh } from '../core/slicing.js';
import { dismiss, notify } from '../canvas/notify.js';

let shown = [], from = null;
/** One of the engine's warnings → { level, text }, or null: the program keeps it to itself. */
export function wordsOf({ text, critical }, { tall = false } = {}) {
  if (text === 'toolpath_outside') return { level: 'error', text: tr(tall ? 'A G-code path goes beyond the max print height.' : 'A G-code path goes beyond the plate boundaries.') };
  if (text in WARNINGS) return WARNINGS[text] && { level: WARNINGS[text].serious ? 'serious' : 'warning', text: L(WARNINGS[text].text) };
  return { level: critical ? 'serious' : 'warning', text: trMessage(text) };
}
function draw() {
  const r = S.tab === 'preview' ? fresh() : from;
  if (r === from && !r?.stale) return;
  for (const id of shown) dismiss(id);
  shown = [];
  from = r?.stale ? null : r;
  if (!from) return;
  const tall = (from.moves.pos ? highest(from.moves) : 0) > (S.es?.printer.height ?? Infinity) + 1e-3;
  for (const w of from.summary.warnings ?? []) { const words = wordsOf(w, { tall }); if (words) shown.push(notify({ ...words, id: `slice:${w.text}`, seconds: 0, tab: 'preview' })); }
}
function highest({ pos, type }) { let z = 0; for (let i = 0; i < type.length; i++) if (type[i] === 10 && pos[3 * i + 2] > z) z = pos[3 * i + 2]; return z; }
export const watch = () => { for (const name of ['result', 'job', 'plate', 'tab', 'state']) on(name, draw); };
