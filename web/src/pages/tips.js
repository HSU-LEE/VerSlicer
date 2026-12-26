// Help ▸ Show Tip of the Day: the window "Daily Tips" (DailyTips.cpp). The tips themselves come from canvas/tips.js.
import { t, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { nextTip } from '../canvas/tips.js';
import { el, icon, openDialog } from '../ui/index.js';

let handle = null;
export async function open() {
  if (handle) { handle.box?.focus(); return; }
  handle = {}; // the first tip is being fetched
  const text = el('div', { class: 'vs-page-tip', role: 'status' }), count = el('span', {});
  const show = async (by) => {
    const tip = await nextTip(by), [before, after = ''] = tr('For more information, please check out Wiki').split(tr('Wiki'));
    if (!tip) { text.textContent = ''; return false; }
    text.replaceChildren(el('h2', {}, tip.title), el('p', {}, tip.text), ...(tip.url ? [el('p', {}, before, el('a', { href: tip.url, target: '_blank', rel: 'noopener' }, tr('Wiki')), after)] : []));
    text.scrollTop = 0;
    count.textContent = `${tip.index + 1}/${tip.count}`;
    return true;
  };
  const go = (name, by, label) => el('button', { type: 'button', class: 'vs-page-tipgo', 'aria-label': label, onclick: () => show(by) }, icon(name, 40, { mask: true }));
  if (!await show(0)) { handle = null; return; }
  const next = go('notification_arrow_right', 1, tr('Next')), place = document.getElementById('stage').getClientRects()[0]; // in the middle of the 3D view when it is there
  handle = openDialog({ title: tr('Daily Tips'), modal: false, padding: false, width: 494, height: 532, className: 'vs-page-tips', focus: next, body: [text, el('div', { class: 'vs-page-tipfoot' }, count, go('notification_arrow_left', -1, t('pgBack')), next)], onClose: () => { handle = null; } });
  if (place) handle.element.style.paddingLeft = `${place.left}px`;
}
define({ id: 'help.tip', enabled: () => true, run: () => { open(); return true; } });
