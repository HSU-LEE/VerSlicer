// Keys that work on every page (01 §4): MainFrame.cpp:692. The canvas and the lists have their own, while they have the focus.
import { S } from '../state.js';
import { find, pressed, run } from '../core/actions-registry.js';
import { dialogOpen, popupOpen } from '../ui/index.js';
import { preselected } from './slicebar.js';

const typing = (node) => node?.matches?.('input:not([type=checkbox], [type=radio], [type=range]), textarea, select, [contenteditable=""], [contenteditable=true]');

export function mount() {
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || dialogOpen() || popupOpen()) return;
    if (typing(e.target) && !e.ctrlKey && !e.metaKey) return; // "?" is a letter there
    const id = find(e, ['frame'])?.id;
    if (!id || (id === 'search.objects' && S.tab !== 'prepare' && S.tab !== 'preview')) return; // the browser may search in the other pages
    if (id === 'print.plate') { e.preventDefault(); run(preselected()); return; } // whatever the printer is printed with
    pressed(e, ['frame']);
  });
}
