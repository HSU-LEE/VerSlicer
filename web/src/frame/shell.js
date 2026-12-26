// Lays out the parts of the page: title 34, tabs 36, page; below 760 x 490 the phone frame (01 §1). The places are in frame.css.
import { S } from '../state.js';
import { lang } from '../i18n.js';
import { on } from '../core/bus.js';

const PAGES = { prepare: 'page-editor', preview: 'page-editor', home: 'page-home', device: 'page-device', multi: 'page-multi', calibration: 'page-calibration', smart: 'page-smart' };

export function mount(host) {
  document.documentElement.lang = lang.index ? 'en' : 'ko'; // fonts and line heights of tokens.css depend on it, screen readers too
  const mark = () => { host.dataset.tab = S.tab; };
  mark();
  on('tab', mark);
}
/** Shows the page of a tab; tabs.js calls it. */
export function showPage(tab) { for (const id of new Set(Object.values(PAGES))) document.getElementById(id).hidden = id !== PAGES[tab]; }
