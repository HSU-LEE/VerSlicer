// Slices a small part with every printer variant of every vendor, so that no bundled profile is broken on the web:
// it slices, stays on the plate, heats nozzle and bed before the first line, and the preview shows every layer.
//   node test/vendors.mjs [first] [last] [name]     counts vendors
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSegments } from '../src/toolpaths.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const engineDir = process.env.VS_ENGINE_DIR ?? path.join(root, 'engine');
const { default: create } = await import(path.join(engineDir, 'verslicer.js'));
const wasmBinary = fs.readFileSync(path.join(engineDir, 'verslicer.wasm'));
const printers = JSON.parse(fs.readFileSync(path.join(root, 'data/printers.json')));
const [from = 0, to = 999, only = ''] = process.argv.slice(2);
const ids = [...new Set(printers.map((p) => p.vendor))].slice(Number(from), Number(to));
const profiles = (v) => Object.entries(JSON.parse(fs.readFileSync(path.join(root, `data/profiles/${v}.json`))));
let bad = 0, good = 0;
for (const id of ids) {
  const variants = printers.filter((p) => p.vendor === id).flatMap((p) => p.variants.map((v) => v.preset)).filter((p) => p.includes(only));
  if (!variants.length) continue;
  let m, call;
  const boot = async () => {
    m = await create({ wasmBinary, onProgress() {}, print() {}, printErr() {} });
    call = (name, args = {}) => { const r = JSON.parse(m.call(name, JSON.stringify(args))); if (!r.ok) throw new Error(`${name}: ${r.error}`); return r.result; };
    for (const v of ['OrcaFilamentLibrary', id]) for (const [n, c] of profiles(v)) { const p = `/data/system/${n}`; m.FS.mkdirTree(path.dirname(p)); m.FS.writeFile(p, JSON.stringify(c)); }
    call('load_profiles');
  };
  await boot();
  for (const preset of variants) {
    try {
      const s = call('select_printer', { name: preset });
      call('clear');
      call('add_shape', { kind: 'cube', size: 6 });
      const r = call('slice');
      if (!r.done) throw new Error(`${r.error} [${r.key ?? ''}]`);
      if (!(r.time > 10 && r.grams > 0.02)) throw new Error(`implausible: ${r.time}s ${r.grams}g`);
      if (r.outside) throw new Error(`not offered: ${r.warnings.map((w) => w.text).join()}`);
      const gcode = m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' }), head = (k) => new RegExp(`^; ${k} = (.*)$`, 'm').exec(gcode)?.[1].split(',').map(Number)[0];
      const begin = gcode.slice(0, gcode.search(/^;\s*(LAYER_CHANGE|CHANGE_LAYER|LAYER:)/m)).replace(/^;.*$/gm, '');
      if (process.env.VS_SHOW) console.log(begin.slice(0, 1500));
      const text = (k) => new RegExp(`^; ${k} = (.*)$`, 'm').exec(gcode)?.[1];
      const plate = { 'Cool Plate': 'cool', 'Engineering Plate': 'eng', 'High Temp Plate': 'hot', 'Textured PEI Plate': 'textured', 'Textured Cool Plate': 'textured_cool', 'Supertack Plate': 'supertack' }[text('curr_bed_type')];
      const nozzle = head('nozzle_temperature_initial_layer'), bed = head(`${plate}_plate_temp_initial_layer`);
      // As a command of its own, or as a value for the printer's own start macro. Pellet printers heat zone by zone.
      if (!new RegExp(`(?<![\\d.])${nozzle}(?![\\d.])`).test(begin) && !/^M109 /m.test(begin)) throw new Error(`the nozzle is not heated to ${nozzle}`);
      if (bed && !/M1[49]0\b|BED|START/i.test(begin)) throw new Error('the bed is not heated');
      if (s.printer.nozzles.length > 1 && !s.printer.bbl && !/START/i.test(begin)) { // the tool that prints is the one that was heated
        let tool = 0, hot = new Set();
        for (const line of gcode.split('\n')) {
          const t = /^T(\d)\b/.exec(line), h = /^M10[49]\b(?=.*[SR](\d+))(?:.*T(\d))?/.exec(line);
          if (t) tool = Number(t[1]);
          else if (h) hot[Number(h[1]) > 150 ? 'add' : 'delete'](Number(h[2] ?? tool));
          else if (/^G1 X.*E\d*\.?\d+/.test(line) && !hot.has(tool)) throw new Error(`prints with tool ${tool}, which is cold`);
        }
      }
      const shown = buildSegments(m.toolpaths()).zs.length, layers = Number(/^; total layer number: (\d+)/m.exec(gcode)[1]);
      if (shown !== layers) throw new Error(`the preview shows ${shown} of ${layers} layers`);
      if (s.print === 'Default Setting') throw new Error('no print profile fits this nozzle: see NO_PROFILE in scripts/build-data.mjs');
      good++;
    } catch (e) {
      bad++;
      console.log(`FAIL ${id}: ${preset}: ${String(e.message).trim().slice(0, 220)}`);
      if (!/^\w+: /.test(e.message) || /memory|unreachable/.test(e.message)) await boot(); // the engine may have stopped
    }
  }
}
console.log(bad ? `${bad} of ${good + bad} variants failed` : `VENDORS OK (${good} variants)`);
process.exit(bad ? 1 : 0);
