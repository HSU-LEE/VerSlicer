// Cut, copy, paste and clone of models, parts and height ranges (Plater::copy_selection_to_clipboard, ObjectList::copy_to_clipboard).
// Models and parts are kept by the engine, height ranges here.
import { S } from '../state.js';
import { t } from '../i18n.js';
import { chosenLayers, findRange, instanceOf, rangesOf, select, selectLayers, setRanges, staleAll } from './actions.js';
import { on } from './bus.js';
import { EngineError, engine } from './engine.js';
import { arrangeOptions } from './plates.js';
import { GIVE_UP, ask, change } from './queue.js';
import { renumbered } from './slicing.js';

let held = null; // { kind: 'objects' | 'parts', items } or { kind: 'layers', ranges }
let seen = [];   // the objects as they were: after a slice was stopped a new engine gives them other numbers, and has nothing copied any more
on('job', () => {
  const ids = held?.items && seen !== S.objects ? renumbered(seen, S.objects) : new Map(), now = (id) => ids.get(id) ?? id;
  if (ids.size) held.items = held.items.map(({ object, instance, volume }) => ({ object: now(object), instance: now(instance), ...(volume && { volume: now(volume) }) }));
  seen = S.objects;
});

const oneCopy = () => S.selected.length > 0 && S.selected.every((s) => s.object === S.selected[0].object && s.instance === S.selected[0].instance);
const parts = () => S.selected.some((s) => s.volume);
/** What a command means: { kind, items }, or null for a choice that cannot be copied: parts of several models. */
function chosen(items = S.selected) {
  if (!items.length || (parts() && !(items.every((s) => s.volume) && items.every((s) => s.object === items[0].object)))) return null;
  return { kind: items[0].volume ? 'parts' : 'objects', items: items.map(({ object, instance, volume }) => ({ object, instance, ...(volume && { volume }) })) };
}
export const canCopy = () => Boolean(chosenLayers() || chosen());
/** Parts go into the one chosen model, models beside chosen models (Plater::can_paste_from_clipboard); height ranges into a chosen object. */
export const canPaste = () => Boolean(held) && (held.kind === 'parts' ? oneCopy() : held.kind === 'layers' ? S.selected.length > 0 && !parts() : !parts());

export async function copy() {
  const layers = chosenLayers();
  if (layers) {
    const list = rangesOf(layers.object);
    held = { kind: 'layers', ranges: structuredClone(layers.root ? list : layers.ranges.map((r) => list[findRange(list, r)])) };
    return true;
  }
  const what = chosen();
  if (!what) return false;
  try { await ask('copy', { items: what.items }); } catch (e) { if (e.code === 'busy') return false; throw e; }
  held = what;
  return true;
}
/** Selects what was made: copies of models, or parts seen in the chosen copy. */
const show = (made, instance) => select(made.flatMap((m) => (m.volume ? [{ object: m.object, instance, volume: m.volume }] : m.instances.map((i) => ({ object: m.object, instance: i })))));
/** The chosen models or parts so many times more, as objects or parts of their own: copied once and pasted again and again, as in the
 *  program. arrange: puts the plate in order afterwards. step(done) after each; what it answers with true ends it, and nothing stays. */
export async function clone(count, { arrange = false, step } = {}) {
  const what = chosen();
  if (!what || !(count > 0)) return false;
  const [{ object, instance }] = what.items, inside = what.kind === 'parts', made = [];
  const ok = await change('Selection-clone', async () => {
    await engine.call('copy', { items: what.items });
    for (let n = 0; n < count; n++) {
      if (step?.(n)) throw GIVE_UP;
      made.push(...(await engine.call('paste', inside ? { object, instance } : {})).made);
    }
    if (arrange) await engine.call('arrange', { ...arrangeOptions(), all_plates: false });
  }, inside ? staleAll([object]) : { config: false });
  held = what;
  if (ok && arrange) select([]); else if (ok) show(made, instance); // arranging leaves nothing chosen, as in the program
  return ok;
}
export async function paste() {
  if (!canPaste()) return false;
  const [{ object, instance } = {}] = S.selected;
  if (held.kind === 'layers') {
    const list = rangesOf(object), next = [...list, ...held.ranges.filter((r) => findRange(list, [r.from, r.to]) < 0)].sort((a, b) => a.from - b.from);
    if (!await setRanges('Paste From Clipboard', object, next)) return false;
    selectLayers(object);
    return true;
  }
  const { kind, items } = held, put = () => engine.call('paste', kind === 'parts' ? { object, instance } : {});
  const got = await change('Paste From Clipboard', () => put().catch(async (e) => {
    if (e.message !== 'clipboard_empty') throw e;
    if (!items.every(instanceOf)) { held = null; throw new EngineError(t('obGone')); }
    await engine.call('copy', { items }); // a new engine: copied once more, from what is there
    return put();
  }), kind === 'parts' ? staleAll([object]) : { config: false });
  if (!got) return false;
  show(got.made, instance);
  return true;
}
