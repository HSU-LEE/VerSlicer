// Keys while the 3D view has the focus in Preview (05 §12, GLCanvas3D.cpp:3850).
import { S } from '../state.js';
import { pressed } from '../core/actions-registry.js';
import { dialogOpen, popupOpen } from '../ui/index.js';
import { activeLayer, lastStep, moveActive, setStep, stepBy } from './current.js';

const ARROWS = { ArrowUp: ['layer', 1], ArrowDown: ['layer', -1], ArrowRight: ['step', 1], ArrowLeft: ['step', -1] };
export function mount(canvas) {
  canvas.addEventListener('keydown', (e) => {
    if (S.tab !== 'preview' || e.defaultPrevented || e.isComposing || dialogOpen() || popupOpen()) return;
    const arrow = ARROWS[e.key], by = e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1;
    if (arrow && !e.altKey) { if (arrow[0] === 'layer') moveActive(activeLayer() + arrow[1] * by); else stepBy(arrow[1] * by); } else if (e.key === 'Home') setStep(0); else if (e.key === 'End') setStep(lastStep()); else { pressed(e, ['preview']); return; }
    e.preventDefault();
  });
}
