// Layers of different height in one object: ModelObject::layer_height_profile (GLCanvas3D.cpp, LayersEditing). The engine does the
// work and keeps the profile; it is saved in the project. Answer of all: { profile: [z, height, …], layers: [tops], variable, min, max, layer_height, height }.
import { staleAll } from './actions.js';
import { engine } from './engine.js';
import { ask, change } from './queue.js';

export const readProfile = (object) => ask('layer_profile', { object });
const set = (name, object, values) => change(`Variable layer height - ${name}`, (now) => engine.call('layer_profile', { object: now(object), ...values }), staleAll([object]));
/** quality: 0 fine to 1 fast */
export const adaptLayers = (object, quality) => set('Adaptive', object, { adaptive: quality });
export const smoothLayers = (object, { radius, keepMin }) => set('Smooth all', object, { smooth: { radius, keep_min: keepMin } });
export const resetLayers = (object) => set('Reset', object, { reset: true });
/** One step of undo for as long as the mouse is held. next() → the next { z, action, band }, null at the end; show(answer) after each. */
export const editLayers = (object, next, show) => change('Variable layer height - Manual edit', async (now) => {
  let last = null;
  for (let edit = await next(); edit; edit = await next()) show(last = await engine.call('layer_profile', { object: now(object), edit }));
  return last;
}, staleAll([object]));
