// Shared state.
import { prefs } from './store.js';

export const isMac = /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform ?? '');

/** Everything the page knows. Who writes which field: spec/PLAN.md 2.5. Drawing reads it, changes go through core/. */
export const S = {
  engineReady: false, engineError: '', download: null, compiling: false, working: 0, // changes waiting in core/queue.js
  printers: [], layout: null, pages: [], options: {}, defs: {}, purposes: {},
  printer: prefs.get('printer', null),     // { vendor, model, preset }
  printerReady: false, busy: '',
  es: null,                                 // the engine's state()
  cfg: { print: {}, filament: {}, printer: {}, project: {} }, base: { print: {}, filament: {}, printer: {} },
  presets: { print: [], filament: [], printer: [] }, installed: null, slot: 0,
  objects: [], plate: 0, plates: [''], plateInfo: [], // plateInfo: what each plate has of its own, { locked, values, gcodes }
  project: { name: '', titled: false, dirty: false, handle: null, only: null }, // titled: named after a model file that was imported; only: 'gcode' while just a G-code file is open
  selected: [], selKind: 'plate',           // [{ object, instance, volume? }]; 'object', 'part' or, without a selection, 'plate'
  layers: null,                             // height ranges chosen in the object list: { object, ranges: [[from, to]], root }; core/actions.js chosenLayers()
  phase: 'idle',                            // idle | slicing | error
  progress: { percent: 0, text: '' }, error: null, wantSlice: false,
  results: {},                              // plate -> { summary, moves, stale, seconds, previous, gcode() }
  tab: 'prepare', tool: 'none', scope: 'global', mode: 'advanced', page: { print: 'Quality' },
  preview: { type: 'FeatureType', range: null, one: false, active: 'high', step: 0, hidden: new Set(), options: new Set(), folded: false },
  aiMode: 'change', chat: [], proposal: null, aiBusy: false,
  purpose: 'plain', purposeKeys: [], spots: null, feedback: null,
  theme: globalThis.document?.documentElement.dataset.theme,

  /** Nothing is running and nothing waits: tests and panels may ask the engine. */
  get idle() { return this.engineReady && !this.working && !this.busy && this.phase !== 'slicing'; },
};

export const hasModel = () => S.objects.some((o) => o.instances.some((i) => i.plate === S.plate));
export const first = (v) => (Array.isArray(v) ? v[0] : v);
export const nozzle = () => S.es?.printer.nozzles?.[0] ?? 0.4;

/** Hands a file to the browser's downloads. */
export function download(bytes, name, type = 'application/octet-stream') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
