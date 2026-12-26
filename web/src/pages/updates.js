// Check for Updates (07 §14): asks the page's own site, and nobody else, whether it has another release than the one that is open here.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { BASE } from '../core/engine.js';
import { keepAndReload } from '../core/session.js';
import { ask } from '../ui/index.js';

/** The main script of a start page: its name changes with every release. */
export const releaseOf = (html) => /<script[^>]+type="module"[^>]*\ssrc="([^"]+)"/.exec(html)?.[1].split('/').pop() ?? '';
/** 'newest', 'new' or 'failed' */
export async function check() {
  try {
    const answer = await fetch(BASE, { cache: 'no-store' }); // past the stored copies, the service worker's too
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    const there = releaseOf(await answer.text()), here = releaseOf([...document.scripts].map((s) => s.outerHTML).join(''));
    return !there || there === here ? 'newest' : 'new';
  } catch (e) { console.warn(e); return 'failed'; }
}
let busy = false;
export async function open() {
  if (busy) return;
  busy = true;
  const what = await check();
  busy = false;
  const title = tr('%s information').replace('%s', 'VerSlicer');
  if (what === 'newest') await ask({ title, text: tr('This is the newest version.') });
  else if (what === 'failed') await ask({ title, icon: 'error', text: tr('Could not check for updates. Check your internet connection and try again.') });
  else if (await ask({ title: tr('New version of VerSlicer'), icon: 'info', text: t('pgNewVersion'), buttons: [{ id: 'reload', label: t('pgReload'), style: 'confirm' }, 'cancel'], primary: 'reload' }) === 'reload') await keepAndReload();
}
define({ id: 'help.updates', enabled: () => S.phase !== 'slicing', run: () => { open(); return true; } });
