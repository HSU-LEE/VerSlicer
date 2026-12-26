// "What is it for": the desktop assistant's sets of print settings.
import { S, first, nozzle } from '../state.js';
import { purposeOptions, sameValue } from '../words.js';
import { setOptions } from './options.js';

/** The changes that lead to a purpose, without those of the one before. */
export function purposeChanges(id) {
  const next = id === 'plain' ? {} : purposeOptions(id, S.purposes[id].options, nozzle()), list = [];
  for (const key of S.purposeKeys) if (!(key in next)) list.push({ scope: 'print', key, to: first(S.base.print[key]) });
  for (const [key, to] of Object.entries(next)) list.push({ scope: 'print', key, to: to === 'top' && !S.defs[key]?.values?.includes('top') ? S.defs[key].values[1] : to });
  return { list, keys: Object.keys(next) };
}
/** Inside an action only. */
export async function applyPurpose(id) {
  const { list, keys } = purposeChanges(id);
  await setOptions(list.filter((c) => c.key in S.cfg.print));
  S.purpose = id; S.purposeKeys = keys;
}
export function forgetPurpose() { S.purpose = 'plain'; S.purposeKeys = []; }
/** After undo the settings may no longer be those of the purpose. */
export function checkPurpose() {
  if (S.purpose === 'plain') return;
  const options = S.purposes[S.purpose].options;
  if (!S.purposeKeys.every((k) => !sameValue(S.cfg.print[k], S.base.print[k]) || sameValue(S.cfg.print[k], options[k]))) forgetPurpose();
}
