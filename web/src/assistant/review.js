// "Apply these changes?": what the assistant is about to do, before it does it (AssistantReviewDialog.cpp).
import { button, el, openDialog } from '../ui/index.js';
import { tr } from '../i18n.js';

const card = (title, lines, muted) => (lines.length ? el('section', { class: `vs-ai-card ${muted ? 'vs-ai-muted' : ''}` }, el('h3', {}, title), el('ul', {}, lines.map((line) => el('li', {}, line)))) : null);

/** { message, important, settings, other, effects: lists of lines; slices } → Promise of true: apply */
export async function open({ message = '', important = [], settings = [], other = [], effects = [], slices = false }) {
  const [first] = message.split('\n');
  const yes = button({ label: slices ? tr('Apply & slice') : tr('Apply'), type: 'choice', style: 'confirm', 'data-button': 'ok', onClick: () => dialog.close('ok') });
  const no = button({ label: tr("Don't apply"), type: 'choice', 'data-button': 'cancel', onClick: () => dialog.close('cancel') });
  const dialog = openDialog({
    title: tr('AI Assistant'), padding: false, resizable: true, className: 'vs-ai-review', focus: yes,
    body: [
      el('header', {}, el('h2', {}, el('span', {}, tr('Apply these changes?'))), first && el('p', {}, first)),
      el('div', { class: 'vs-ai-review-body', tabindex: '0' }, important.map((line) => el('p', { class: 'vs-ai-warning' }, line)), card(tr('Settings to change (%zu)').replace('%zu', settings.length), settings), card(tr('Also'), other), card(tr('Expected effect'), effects, true)),
      el('footer', {}, no, yes),
    ],
  });
  return await dialog.closed === 'ok';
}
