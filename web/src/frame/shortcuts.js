// Keys that work on every page (01 §4): MainFrame.cpp:692. The canvas and the lists have their own, while they have the focus.
import { S } from '../state.js';
import { find, pressed, run } from '../core/actions-registry.js';
import { dialogOpen, popupOpen } from '../ui/index.js';
import { preselected } from './slicebar.js';

/** A text field has an undo of its own. */
const ofText = (id, node) => /^edit\.(undo|redo)$/.test(id) && typing(node);
const typing = (node) => node?.matches?.('input:not([type=checkbox], [type=radio], [type=range]), textarea, select, [contenteditable=""], [contenteditable=true]');

export function mount() {
  // Behind a dialog or a menu they do nothing, but the browser must not print, save or reload the page instead.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !(dialogOpen() || popupOpen())) return;
    const id = find(e, ['frame'])?.id;
    if (id && id !== 'search.objects' && !ofText(id, e.target)) e.preventDefault();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || dialogOpen() || popupOpen()) return;
    if (typing(e.target) && !e.ctrlKey && !e.metaKey) return; // "?" is a letter there
    const id = find(e, ['frame'])?.id;
    if (!id || ofText(id, e.target) || (id === 'search.objects' && S.tab !== 'prepare' && S.tab !== 'preview')) return; // the browser may search in the other pages
    if (e.repeat) { e.preventDefault(); return; } // a key held down is one press: no ten files
    if (id === 'print.plate') { e.preventDefault(); run(preselected()); return; } // whatever the printer is printed with
    pressed(e, ['frame']);
  });
}
