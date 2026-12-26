// The start picture with its status line (GUI_App.cpp:296, 01 §1.3). It stands in place of the window until the engine runs:
// S.download, S.compiling, S.engineError of core/start.js.
import { S } from '../state.js';
import { t } from '../i18n.js';
import { on } from '../core/bus.js';
import { pref } from '../core/prefs.js';
import { queued, revive } from '../core/queue.js';
import { startEngine } from '../core/start.js';
import { button, el, isDark } from '../ui/index.js';

let box = null, status = null, logo = null, again = null;
const mb = (bytes) => (bytes / 1e6).toFixed(1);

/** What the status line says now. */
export function statusText({ engineError, compiling, download } = S) {
  if (engineError) return engineError;
  if (compiling) return t('frWindow');
  return download?.total ? t('engine', { a: mb(download.got), b: mb(download.total) }) : t('frConfig');
}
/** Home needs no engine: there the picture goes as soon as the words are here, and the page itself says how far the engine is. */
const over = () => !S.engineError && (S.engineReady || (S.tab === 'home' && Boolean(S.layout)));
function draw() {
  if (over()) { box.remove(); return; }
  if (!box.isConnected && (S.engineError || pref('show_splash_screen'))) document.getElementById('layers').prepend(box); // also without a start picture, and when the engine is lost later
  const words = statusText();
  if (status.textContent !== words) status.textContent = words;
  box.classList.toggle('vs-frame-failed', Boolean(S.engineError));
  again.hidden = !S.engineError;
}
const paint = () => { logo.src = `data/images/${isDark() ? 'splash_logo_dark.png' : 'splash_logo.png'}`; };

export function mount(host) {
  logo = el('img', { class: 'vs-frame-splash-logo', alt: '', draggable: 'false' });
  paint();
  status = el('div', { class: 'vs-frame-splash-status', role: 'status' });
  again = button({ label: t('retry'), style: 'confirm', onClick: () => { if (!S.printerReady) return startEngine(); S.engineError = ''; return queued(() => revive()); } });
  box = el('div', { class: 'vs-frame-splash' }, el('div', { class: 'vs-frame-splash-window' }, logo, el('div', { class: 'vs-frame-splash-name' }, 'VerSlicer'), status, again));
  if (S.tab === 'home') box.classList.add('vs-frame-soon'); // mostly the words are here before anybody sees it
  if (pref('show_splash_screen')) host.prepend(box);
  on('state', draw);
  on('tab', () => { box.classList.remove('vs-frame-soon'); draw(); });
  on('theme', paint);
  draw();
}
