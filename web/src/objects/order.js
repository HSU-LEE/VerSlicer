// Where rows of the object list can be dragged to (ObjectList::can_drop, OnDrop; 06 §13.14). Rows as read() of tree.js gives them.
import { homeOf } from './tree.js';

const at = (list, id) => list.findIndex((x) => x.id === id);
/** An object can take the place of another one of its plate, a part that of one of its object and its type. */
export function canDrop(objects, from, onto) {
  if (from.kind !== onto.kind || (from.kind === 'o' ? from.object === onto.object : from.object !== onto.object || from.volume === onto.volume)) return false;
  const a = objects[at(objects, from.object)], b = objects[at(objects, onto.object)];
  if (!a || !b) return false;
  if (from.kind === 'o') return homeOf(a.instances[0]) >= 0 && homeOf(a.instances[0]) === homeOf(b.instances[0]);
  return from.kind === 'v' && a.volumes[at(a.volumes, from.volume)]?.type === a.volumes[at(a.volumes, onto.volume)]?.type;
}
/** The new place in the list the engine keeps, -1 when it cannot go there. */
export function placeFor(objects, from, onto) {
  if (!canDrop(objects, from, onto)) return -1;
  return from.kind === 'o' ? at(objects, onto.object) : at(objects[at(objects, from.object)].volumes, onto.volume);
}
