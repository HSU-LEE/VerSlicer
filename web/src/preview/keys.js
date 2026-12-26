// Keys in Preview (05 §12, GLCanvas3D.cpp:3850): while the 3D view or one of the windows over it has the focus, or nothing has.
import { S } from '../state.js';
import { on } from '../core/bus.js';
import { pressed } from '../core/actions-registry.js';
import { dialogOpen, popupOpen } from '../ui/index.js';
import { activeLayer, lastStep, moveActive, setStep, stepBy } from './current.js';

const ARROWS = { ArrowUp: ['layer', 1], ArrowDown: ['layer', -1], ArrowRight: ['step', 1], ArrowLeft: ['step', -1] }, TYPING = 'input, textarea, select, [contenteditable]';
const meant = (e) => S.tab === 'preview' && !e.defaultPrevented && !e.isComposing && !dialogOpen() && !popupOpen() && !e.target.matches?.(TYPING) && (e.target === document.body || Boolean(e.target.closest?.('#stage')));
export function mount(canvas) {
  document.addEventListener('keydown', (e) => {
    if (!meant(e) || (e.key === 'Tab' && e.target !== canvas)) return; // from a button Tab goes to the next one
    const arrow = ARROWS[e.key], by = e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1;
    if (arrow && !e.altKey) { if (arrow[0] === 'layer') moveActive(activeLayer() + arrow[1] * by); else stepBy(arrow[1] * by); } else if (e.key === 'Home') setStep(0); else if (e.key === 'End') setStep(lastStep()); else { pressed(e, ['preview']); return; }
    e.preventDefault();
  });
  // After a click on Slice the keys belong to what it shows, as with a click on the tab.
  const take = () => { const at = document.activeElement; if (S.tab === 'preview' && at?.closest('#tabs') && !at.matches(':focus-visible')) canvas.focus({ preventScroll: true }); };
  on('tab', take);
  on('slicing', take);
}
