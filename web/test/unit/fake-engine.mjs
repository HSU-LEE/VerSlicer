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
  job = { walls: '2', objects: [], plate: 0, plates: [''], own: [{ locked: false, values: {} }] };
  undo = []; redo = []; // [{ job, name, scope, selection }]
  tool = null;    // the stacks that wait while a tool is open
  sliced = null;
  #next = 1;

  async call(name, args = {}) {
    this.calls.push(name);
    await null;
    if (this.fail[name]) { const code = this.fail[name]; delete this.fail[name]; throw Object.assign(new Error(code), { code }); }
    const j = this.job, own = (n) => (j.own[n] ??= { locked: false, values: {} }), copy = () => structuredClone(this.job), touch = () => { this.sliced = null; };
    switch (name) {
      case 'state': case 'select_printer': case 'set_filament_count': return { printer: { name: 'P 0.4 nozzle', model: 'P', nozzles: [0.4], area: [[0, 0], [100, 0], [100, 100], [0, 100]], excluded: [], height: 100, bbl: true }, print: 'Standard', filament: 'PLA', filaments: ['PLA'], colors: ['#FFFFFF'], bed_type: 'Cool Plate', dirty: { print: { changed: [] }, filament: { changed: [] }, printer: { changed: [] } }, undo: this.undo.length, redo: this.redo.length };
      case 'config': case 'base_config': return args.scope === 'print' ? { wall_loops: name === 'config' ? j.walls : '2' } : {};
      case 'presets': return { print: [], filament: [], printer: [] };
      case 'objects': return { objects: j.objects.map((o) => ({ ...o, volumes: [{ id: o.id + 1000, type: 'part', triangles: 12, painted: {}, matrix: [], config: {} }] })), plate: j.plate, plates: [...j.plates], plate_info: j.plates.map((name, n) => ({ name, gcodes: 0, locked: false, values: {}, ...j.own[n] })), undo: this.undo.length, redo: this.redo.length };
      case 'snapshot': this.undo.push({ job: copy(), name: args.name, scope: args.scope ?? 'all', selection: args.selection ?? null }); this.redo = []; return null;
      case 'undo': case 'redo': {
        const from = this[name], to = name === 'undo' ? this.redo : this.undo;
        if (!from.length) return args.details ? { done: false } : false;
        const s = from.pop();
        to.push({ ...s, job: copy(), selection: args.selection ?? null });
        this.job = s.scope === 'model' ? { ...s.job, walls: j.walls } : s.job; touch();
        return args.details ? { done: true, name: s.name, scope: s.scope, selection: s.selection } : true;
      }
      case 'history': return { undo: this.undo.map((s) => s.name).reverse(), redo: this.redo.map((s) => s.name).reverse(), tool: Boolean(this.tool) };
      case 'begin_tool': if (this.tool) throw new Error('tool_open'); this.tool = { start: { job: copy(), scope: 'model', selection: args.selection ?? null }, undo: this.undo, redo: this.redo }; this.undo = []; this.redo = []; return null;
      case 'end_tool': {
        if (!this.tool) throw new Error('no_tool');
        const { start, undo, redo } = this.tool, changed = this.undo.length > 0;
        Object.assign(this, { undo, redo, tool: null });
        if (changed) { this.undo.push({ ...start, name: args.name }); this.redo = []; }
        return { changed };
      }
      case 'drop_snapshot': this.undo.pop(); return null;
      case 'clear': Object.assign(j, { objects: [], plate: 0, plates: [''] }); touch(); return null;
      case 'drop_redo': this.redo = []; return null;
      case 'set_options': j.walls = args.values.wall_loops; touch(); return null;
      case 'add': { const id = this.#next++, plate = args.plate ?? j.plate; j.objects.push({ id, name: `cube ${id}`, config: {}, instances: [{ id: id + 2000, plate, min: [0, 0, 0], max: [10, 10, 10], matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], printable: true }] }); touch(); return { object: id }; }
      case 'add_plate': j.plates.push(''); j.own.push({ locked: false, values: {} }); j.plate = j.plates.length - 1; touch(); return { plate: j.plate, adopted: [] };
      case 'set_plate': j.plate = args.plate; return null;
      case 'remove_plate': {
        const { plate, keep_objects: keep } = args, last = j.plates.length - 2;
        if (!keep) j.objects = j.objects.filter((o) => o.instances[0].plate !== plate);
        for (const { instances: [i] } of j.objects) { if (i.plate === plate) Object.assign(i, { plate: last, min: [900, 0, 0], max: [910, 10, 10] }); else if (i.plate > plate) i.plate--; } // kept ones stand beside the last plate
        j.plates.splice(plate, 1); j.own.splice(plate, 1); if (j.plate >= plate && j.plate) j.plate--; touch(); return { plate: j.plate, kept: [] };
      }
      case 'move_plate': {
        const { plate, to } = args, order = j.plates.map((_, n) => (n === plate ? to : plate < n && n <= to ? n - 1 : to <= n && n < plate ? n + 1 : n)), put = (list) => list.reduce((out, x, n) => { out[order[n]] = x; return out; }, []);
        for (const o of j.objects) o.instances[0].plate = order[o.instances[0].plate];
        j.plates = put(j.plates); j.own = put(j.plates.map((_, n) => own(n))); j.plate = to;
        return { plate: to, order };
      }
      case 'duplicate_plate': { const from = args.plate ?? j.plate, to = j.plates.push('') - 1; j.own.push({ locked: false, values: {} }); for (const o of [...j.objects]) if (o.instances[0].plate === from) j.objects.push({ ...structuredClone(o), id: this.#next, instances: [{ ...o.instances[0], id: 2000 + this.#next++, plate: to }] }); return { plate: to, made: [] }; }
      case 'lock_plate': own(args.plate).locked = args.locked; return { plate: args.plate, locked: args.locked };
      case 'plate_config': { const { values } = own(args.plate); for (const [k, v] of Object.entries(args.values ?? {})) if (v === null) delete values[k]; else values[k] = Array.isArray(v) ? v.map(String) : String(v); return { plate: args.plate, values, filaments: [1] }; }
      case 'prime_tower': return { plate: args.plate, shown: false };
      case 'arrange': return { left_out: 0, names: [], plates: j.plates.length, plate: j.plate };
      case 'rename_plate': j.plates[args.plate] = args.name; return null;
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
  slice() { return this.call('slice'); }
  /** Like an engine that does not hear: core/ has to take a new one. */
  async stopSlice() { return false; }
  async restart() { this.restarts++; this.tool = null; this.job = { walls: '2', objects: [], plate: 0, plates: [''], own: [{ locked: false, values: {} }] }; this.undo = []; this.redo = []; this.sliced = null; }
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
