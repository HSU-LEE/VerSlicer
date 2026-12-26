// Pauses, filament changes and other G-code at a height of one plate: what the layer slider of Preview makes
// (IMSlider.cpp; Plater.cpp EVT_CUSTOMEVT_TICKSCHANGED). An item: { z, type, extruder, color, extra }, type 'pause' | 'custom' |
// 'template' | 'tool_change' | 'color_change', extruder from 1. Kept in the project.
import { S } from '../state.js';
import { engine } from './engine.js';
import { ask, change } from './queue.js';

const own = (key, plate) => S.plateInfo?.[plate]?.values?.[key] ?? S.cfg.print[key];
/** Plates that print one model after the other have no common layers: nothing can be put between them. */
export const isSequential = (plate = S.plate) => own('print_sequence', plate) === 'by object';
export const isVase = (plate = S.plate) => String(own('spiral_mode', plate)) === '1';
const partsOn = (plate) => S.objects.filter((o) => o.instances.some((i) => i.plate === plate && i.printable !== false)).flatMap((o) => o.volumes.filter((v) => v.type === 'part' || v.type === 'modifier').map((v) => ({ filament: v.extruder || o.extruder || 1, painted: v.painted?.color })));
/** The filament a plate begins with, from 1. */
export const firstFilament = (plate = S.plate) => Math.min(...partsOn(plate).map((v) => v.filament), S.es.filaments.length);
/** Only where one filament makes all the models (Preview::update_layers_slider_mode). */
export function canChangeFilament(plate = S.plate) {
  const parts = partsOn(plate);
  return S.es.filaments.length > 1 && !isVase(plate) && !isSequential(plate) && parts.every((v) => v.filament === parts[0].filament && !v.painted);
}

export const readGcodes = async (plate = S.plate) => (await ask('plate_gcode', { plate })).items;
/** Replaces all of a plate; its result is not true any more. Answers { items } or false. begun(): it is the turn of this change. */
export const setGcodes = (name, items, plate = S.plate, begun = () => {}) => change(name, () => { begun(); return engine.call('plate_gcode', { plate, items }); }, { config: false, plates: [plate] });

let vase = null; // the setting of the job at the last slice
/** Before slicing: what cannot be there any more goes. All of it when vase mode was switched or the plate prints by object,
 *  filament changes when the models need several filaments (IMSlider::SetTicksValues). */
export async function tidyGcodes(plate) {
  const now = String(S.cfg.print.spiral_mode) === '1', all = isSequential(plate) || (vase !== null && vase !== now);
  vase = now;
  if (!S.plateInfo?.[plate]?.gcodes) return;
  const items = await readGcodes(plate), left = all ? [] : items.filter((i) => i.type !== 'tool_change' || canChangeFilament(plate));
  if (left.length < items.length) await change('Custom G-code', () => engine.call('plate_gcode', { plate, items: left }), { config: false, plates: [plate], undo: false });
}
