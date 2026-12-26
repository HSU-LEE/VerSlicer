// Message boxes, MsgDialog.cpp: a 64 px picture, the text, the buttons.
import { el, newId } from '../ui/el.js';
import { icon as makeIcon } from '../ui/icons.js';
import { checkBox } from '../ui/toggles.js';
import { openDialog } from '../ui/dialog.js';
import { pref, setPref } from '../core/prefs.js';
import { tr } from '../i18n.js';

const ICONS = { info: 'info', question: 'question', warning: 'exclamation', error: 'exclamation', done: 'completed' };

/** ask({ icon, title, text, buttons, remember, rememberText, primary }) → Promise of the button's id: 'ok', 'yes', 'no', 'cancel' …
 *  icon:     'info' | 'question' | 'warning' | 'error' | 'done'; without one: question when there is a "yes", else info
 *  text:     lines as in the program, or elements
 *  buttons:  ['ok'] by default; known names or { id, label, style }. Esc and the close box give 'cancel', also when there is no such button.
 *  remember: a key of core/prefs.js: adds the box "Remember my choice."; an answer kept there is given at once.
 *  extra:    another element in the place of that box
 *  The dialog itself is the promise's .dialog, for a caller that has to close it. */
export function ask({ icon, title = 'VerSlicer', text = '', buttons = ['ok'], remember, rememberText = tr('Remember my choice.'), extra = null, primary, className = '' } = {}) {
  const ids = buttons.map((b) => b.id ?? b), kept = remember && pref(remember);
  if (kept && ids.includes(kept)) return Promise.resolve(kept);
  const kind = icon ?? (ids.includes('yes') ? 'question' : 'info'), box = remember ? checkBox({ label: rememberText }) : null, id = newId('text');
  const dialog = openDialog({
    title, buttons, primary, className: `vs-ask ${className}`.trim(), role: 'alertdialog', describedBy: id, extra: el('span', { class: 'vs-ask-again' }, box, extra),
    body: [makeIcon(ICONS[kind] ?? kind, 64, { className: kind === 'error' ? 'vs-grey' : '' }), el('div', { class: 'vs-ask-text', id }, text)],
  });
  const answer = dialog.closed.then((result) => { if (box?.checked && result !== 'cancel') setPref(remember, result); return result; });
  return Object.assign(answer, { dialog });
}
/** Asks again: forgets a kept answer. */
export const forget = (key) => setPref(key, '');
