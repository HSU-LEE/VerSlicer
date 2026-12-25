// Slices a small part with one printer of every vendor, so no bundled brand is broken on the web.
//   node test/vendors.mjs [first] [last]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const engineDir = process.env.VS_ENGINE_DIR ?? path.join(root, 'engine');
const { default: create } = await import(path.join(engineDir, 'verslicer.js'));
const wasmBinary = fs.readFileSync(path.join(engineDir, 'verslicer.wasm'));
const printers = JSON.parse(fs.readFileSync(path.join(root, 'data/printers.json')));
const ids = [...new Set(printers.map((p) => p.vendor))].slice(Number(process.argv[2] ?? 0), Number(process.argv[3] ?? 999));
let bad = 0;
for (const id of ids) {
  const m = await create({ wasmBinary, onProgress() {}, print() {}, printErr() {} });
  const call = (name, args = {}) => { const r = JSON.parse(m.call(name, JSON.stringify(args))); if (!r.ok) throw new Error(`${name}: ${r.error}`); return r.result; };
  for (const v of ['OrcaFilamentLibrary', id]) for (const [n, c] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, `data/profiles/${v}.json`))))) { const p = `/data/system/${n}`; m.FS.mkdirTree(path.dirname(p)); m.FS.writeFile(p, JSON.stringify(c)); }
  const mine = printers.filter((p) => p.vendor === id), p = mine[0], preset = (p.variants.find((v) => v.nozzle === '0.4') ?? p.variants[0]).preset;
  try {
    call('load_profiles');
    const s = call('select_printer', { name: preset });
    call('add_shape', { kind: 'cube', size: 15 });
    const r = call('slice');
    if (!r.done) throw new Error(`${r.error} [${r.key ?? ''}]`);
    if (!(r.time > 30 && r.grams > 0.5)) throw new Error(`implausible: ${r.time}s ${r.grams}g`);
    console.log(`ok   ${id}: ${preset} | ${s.print} | ${s.filaments[0]} | ${Math.round(r.time / 60)} min ${r.grams.toFixed(1)} g${r.warnings.length ? ` | ${r.warnings.map((w) => w.text.slice(0, 60)).join('; ')}` : ''}`);
  } catch (e) { bad++; console.log(`FAIL ${id}: ${preset}: ${e.message}`); }
}
console.log(bad ? `${bad} vendors failed` : 'VENDORS OK');
process.exit(bad ? 1 : 0);
