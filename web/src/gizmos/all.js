// Every tool, in the order of the bar.
import move from './move.js';
import rotate from './rotate.js';
import scale from './scale.js';
import flatten from './flatten.js';
import cut from './cut.js';
import boolean from './boolean.js';
import { color, fuzzy, seam, support } from './paint.js';
import text from './emboss.js';
import measure from './measure.js';
import assemble from './assemble.js';
import brimEars from './brim-ears.js';
import svg from './svg.js';
import simplify from './simplify.js';
import layerHeight from './layer-height.js';

export const TOOLS = [move, rotate, scale, flatten, cut, boolean, support, seam, fuzzy, color, text, measure, assemble, brimEars, svg, simplify, layerHeight];
export const tool = (id) => TOOLS.find((t) => t.id === id);
