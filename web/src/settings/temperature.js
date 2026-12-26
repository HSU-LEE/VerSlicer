// The temperature safety check before a changed filament is saved or its window is closed (Tab.cpp:7172).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { temperaturePairs } from '../core/config-checks.js';
import { checkBox, el, icon, openDialog } from '../ui/index.js';

const quiet = new Set(); // presets that shall not be asked about again, until the page is reloaded
/** false: the visitor wants to go back and correct the values. */
export async function mayLeaveFilament() {
  const name = S.es?.filament, text = S.es?.dirty.filament.changed.length && !quiet.has(name) ? temperaturePairs() : null;
  if (!text) return true;
  const again = checkBox({ label: tr("Don't warn again for this preset") });
  const answer = await openDialog({ title: tr('Temperature Safety Check'), role: 'alertdialog', className: 'vs-ask', body: [icon('exclamation', 64), el('div', { class: 'vs-ask-text' }, text)], extra: el('span', { class: 'vs-ask-again' }, again),
    buttons: [{ id: 'yes', label: tr('Continue'), style: 'confirm' }, { id: 'no', label: tr('Back') }], primary: 'yes' }).closed;
  if (again.checked) quiet.add(name);
  return answer === 'yes';
}
