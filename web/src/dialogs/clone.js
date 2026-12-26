// Clone: number of copies, arranging afterwards, Fill (CloneDialog.cpp; 06 §13.7).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import * as act from '../core/actions.js';
import { canCopy, clone } from '../core/clipboard.js';
import { pref } from '../core/prefs.js';
import { checkBox, el, openDialog, progressBar, spinInput } from '../ui/index.js';

/** "Fill bed with instances". It can take ten seconds and cannot be stopped in the middle: a box says so when it takes longer than a moment. */
export async function fillBed(item) {
  let box = null;
  const soon = setTimeout(() => { box = openDialog({ title: `${tr('Filling')}...`, width: 376, className: 'vs-obj-filling', body: progressBar({ value: null, width: '100%', height: 6, label: tr('Filling') }), canClose: (result) => result === 'done' }); }, 400);
  try { return await act.fillBed(item); } finally { clearTimeout(soon); box?.close('done'); }
}
export async function open() {
  const [first] = S.selected, count = spinInput({ value: 1, min: 1, max: 1000, width: 120, label: tr('Number of copies:') });
  const arrange = checkBox({ checked: Boolean(pref('auto_arrange')), name: tr('Auto arrange plate after cloning') }), bar = progressBar({ value: 0, height: 8, width: '100%' });
  let working = false, stopped = false;
  bar.hidden = true;
  const start = () => {
    count.input.blur(); // takes what was typed
    working = true;
    count.disabled = arrange.disabled = true;
    bar.hidden = false;
    for (const id of ['fill', 'ok']) dialog.buttons[id].hidden = true;
    dialog.box.focus(); // the button that had it is gone
    clone(Math.round(count.value), { arrange: arrange.checked, step: (n) => { bar.value = Math.floor(n / count.value * 100); return stopped; } }).then((made) => { working = false; dialog.close(made ? 'ok' : 'cancel'); });
    return false;
  };
  const dialog = openDialog({
    title: tr('Clone'), className: 'vs-obj-clone', focus: count.input, left: 1, extra: bar,
    body: el('div', { class: 'vs-obj-clone-rows' }, el('span', {}, tr('Number of copies:')), count, el('span', {}, `${tr('Auto arrange plate after cloning')}:`), arrange),
    buttons: [{ id: 'fill', label: tr('Fill'), title: tr('Fill bed with copies') }, { id: 'ok', label: tr('OK'), onClick: start }, 'cancel'], primary: 'ok',
    canClose: () => { stopped = working; return !working; }, // Cancel ends the copying first, which then closes the box
  });
  count.input.select();
  const answer = await dialog.closed;
  if (answer === 'fill') await fillBed(first);
  return answer !== 'cancel';
}
define({ id: 'edit.clone', enabled: () => S.phase !== 'slicing' && S.printerReady && !S.busy && S.tab === 'prepare' && !S.layers && canCopy(), run: open });
