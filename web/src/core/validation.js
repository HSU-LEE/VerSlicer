// What would stop a slice of the plate on show, and what the program warns of before slicing: asked anew after every change, as
// Plater::priv::update_background_process does. The engine answers from the settings and the models, nothing is sliced for it.
import { S } from '../state.js';
import { emit, on } from './bus.js';
import { pref } from './prefs.js';
import { engine } from './engine.js';
import { inTurn } from './queue.js';
import { fresh, hasPrintable } from './slicing.js';

let known = { job: [], plates: new Map() }, timer = 0;
const job = () => [S.objects, S.cfg, S.plateInfo, pref('enable_high_low_temp_mixed_printing')], same = (a, b) => a.every((v, n) => v === b[n]);
/** { error, warning } of a plate, each null or { text, key, objects: [{ object, instance?, name }] }; null: not known yet. */
export const verdict = (plate = S.plate) => (same(job(), known.job) ? known.plates.get(plate) ?? null : null);

async function look() {
  const plate = S.plate, now = job();
  if (S.phase === 'slicing' || S.project.only || !S.printerReady || !S.es || verdict(plate) || fresh(plate)) return; // a true result: it could be sliced
  try {
    const found = await inTurn(() => (same(now, job()) && hasPrintable(plate) ? engine.call('validate', { plate, mixed_temperatures: now[3] }) : { error: null, warning: null })); // by the time it is its turn the plate can be gone
    if (!same(now, job())) return; // the change that came between asks again
    if (!same(now, known.job)) known = { job: now, plates: new Map() };
    known.plates.set(plate, found);
    emit('state');
  } catch (e) { if (e.code !== 'busy' && e.code !== 'canceled') console.warn('validate', e); }
}
const later = () => { clearTimeout(timer); timer = setTimeout(look, 120); };
for (const name of ['job', 'plate', 'started']) on(name, later);
on('prefs', ({ key }) => { if (key === 'enable_high_low_temp_mixed_printing') later(); });
let slicing = false;
on('state', () => { const now = S.phase === 'slicing'; if (slicing && !now) later(); slicing = now; }); // stopped, or it failed
