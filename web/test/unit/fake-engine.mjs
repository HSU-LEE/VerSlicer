// A tiny engine for the tests of core/: one print setting, plates, objects as numbers, and the undo of the real one.
import { mock } from 'node:test';

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
mock.timers.enable({ apis: ['setTimeout'] }); // nothing is saved in the background

export class FakeEngine extends EventTarget {
  vendors = new Map([['OrcaFilamentLibrary', {}], ['V', {}]]);
  calls = [];
  fail = {};      // command → error to throw once, or 'crashed' …
  restarts = 0;
  job = { walls: '2', objects: [], plate: 0, plates: [''] };
  undo = []; redo = [];
  sliced = null;
  #next = 1;

  async call(name, args = {}) {
    this.calls.push(name);
    await null;
    if (this.fail[name]) { const code = this.fail[name]; delete this.fail[name]; throw Object.assign(new Error(code), { code }); }
    const j = this.job, copy = () => structuredClone(this.job), touch = () => { this.sliced = null; };
    switch (name) {
      case 'state': case 'select_printer': case 'set_filament_count': return { printer: { name: 'P 0.4 nozzle', model: 'P', nozzles: [0.4], area: [[0, 0], [100, 0], [100, 100], [0, 100]], excluded: [], height: 100, bbl: true }, print: 'Standard', filament: 'PLA', filaments: ['PLA'], colors: ['#FFFFFF'], bed_type: 'Cool Plate', dirty: { print: { changed: [] }, filament: { changed: [] }, printer: { changed: [] } }, undo: this.undo.length, redo: this.redo.length };
      case 'config': case 'base_config': return args.scope === 'print' ? { wall_loops: name === 'config' ? j.walls : '2' } : {};
      case 'presets': return { print: [], filament: [], printer: [] };
      case 'objects': return { objects: j.objects.map((o) => ({ ...o, volumes: [{ id: o.id + 1000, type: 'part', triangles: 12, painted: {}, matrix: [] }] })), plate: j.plate, plates: [...j.plates], undo: this.undo.length, redo: this.redo.length };
      case 'snapshot': this.undo.push(copy()); this.redo = []; return null;
      case 'undo': if (!this.undo.length) return false; this.redo.push(copy()); this.job = this.undo.pop(); touch(); return true;
      case 'redo': if (!this.redo.length) return false; this.undo.push(copy()); this.job = this.redo.pop(); touch(); return true;
      case 'drop_redo': this.redo = []; return null;
      case 'set_options': j.walls = args.values.wall_loops; touch(); return null;
      case 'add': { const id = this.#next++, plate = args.plate ?? j.plate; j.objects.push({ id, name: `cube ${id}`, instances: [{ id: id + 2000, plate, min: [0, 0, 0], max: [10, 10, 10], printable: true }] }); touch(); return { object: id }; }
      case 'add_plate': j.plates.push(''); j.plate = j.plates.length - 1; touch(); return null;
      case 'set_plate': j.plate = args.plate; return null;
      case 'remove_plate':
        j.objects = j.objects.filter((o) => o.instances[0].plate !== args.plate);
        for (const o of j.objects) if (o.instances[0].plate > args.plate) o.instances[0].plate--;
        j.plates.splice(args.plate, 1); j.plate = Math.min(j.plate, j.plates.length - 1); touch(); return null; // like the engine: wrong when an earlier plate goes
      case 'slice': this.sliced = j.plate; return { done: true, gcode: '/work/plate.gcode', time: 60 };
      default: return null;
    }
  }
  async send(op, args) {
    if (op === 'read') return new TextEncoder().encode(`; walls ${this.job.walls}`);
    if (op === 'toolpaths') return { type: new Uint8Array(4) };
    if (op === 'exportFile' && args.args?.gcode) { this.calls.push('export'); if (this.sliced !== this.job.plate) throw Object.assign(new Error('not_sliced'), { code: 'not_sliced' }); return new TextEncoder().encode(`3mf of plate ${this.sliced}`); }
    if (op === 'exportFile') return new Uint8Array([1]);
    return {};
  }
  async restart() { this.restarts++; this.job = { walls: '2', objects: [], plate: 0, plates: [''] }; this.undo = []; this.redo = []; this.sliced = null; }
}

/** core/ on a new fake engine, with a printer chosen. */
export async function ready() {
  const { S } = await import('../../src/state.js'), { useEngine } = await import('../../src/core/engine.js'), { readConfig, readObjects } = await import('../../src/core/queue.js');
  const engine = new FakeEngine();
  useEngine(engine);
  Object.assign(S, { engineReady: true, printerReady: true, printer: { vendor: 'V', model: 'P', preset: 'P 0.4 nozzle' }, printers: [{ vendor: 'V', model: 'P', variants: [{ nozzle: '0.4', preset: 'P 0.4 nozzle' }] }], defs: { wall_loops: { type: 'int', scope: 'print', min: 0, max: 9 } }, results: {}, selected: [], phase: 'idle', error: null });
  await readConfig(); await readObjects();
  return { S, engine };
}
