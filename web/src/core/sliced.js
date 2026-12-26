// G-code files, and sliced 3MF files without models: they are only looked at, in Preview (Plater::load_gcode, load_gcode_files).
// S.project.only is 'gcode' or 'sliced' meanwhile; the next new or opened project ends it.
import { S } from '../state.js';
import { emit, on, question } from './bus.js';
import { engine } from './engine.js';
import { change, friendly, inTurn } from './queue.js';
import { readMoves, tooMuch } from './slicing.js';

/** Reads one G-code; the answer is a result like that of a slice. Inside an action or inTurn() only. */
async function read({ name, bytes, plate }) {
  const path = `/work/opened${/\.3mf$/i.test(name) ? '.3mf' : '.gcode'}`, copy = bytes.slice(0);
  await engine.send('write', { path, bytes: copy }, [copy]);
  try {
    const r = await engine.call('load_gcode', { path, name, ...(plate !== undefined && { plate }), to: '/work/opened.gcode' }), moves = await readMoves(), code = new Blob([await engine.send('read', { path: '/work/opened.gcode' })]);
    return { summary: { ...r, plate: plate ?? 0 }, moves, stale: false, seconds: 0, at: Date.now(), previous: null, again: { name, bytes, plate }, gcode: async () => new Uint8Array(await code.arrayBuffer()), sliced3mf: async () => new Uint8Array(bytes) };
  } finally { await engine.send('remove', { paths: [path, '/work/opened.gcode'] }).catch(() => {}); }
}
const busy = (name) => { S.busy = name ? name : ''; emit('loading', { name: name || null }); emit('state'); };

/** A G-code file. The project was given up before. */
export async function openGcode(file) {
  busy(file.name);
  let problem = null;
  try {
    const bytes = await file.arrayBuffer(), r = await inTurn(() => read({ name: file.name, bytes }));
    if (r.summary.bed_type && S.es.printer.multi_beds) await change('Change plate type', () => engine.call('set_options', { scope: 'project', values: { curr_bed_type: r.summary.bed_type } }), { objects: false });
    S.results = { 0: r };
  } catch (e) { problem = e; }
  Object.assign(S.project, problem ? { name: '', only: null } : { name: file.name, only: 'gcode', handle: null });
  busy('');
  emit('goto', { tab: 'preview' });
  if (problem) { console.warn(problem); await question('noGcode', { name: file.name, error: /no_gcode|bad_file/.test(problem.message) ? '' : friendly(problem) }); return false; }
  emit('result', { plate: 0 });
  emit('state');
  return true;
}
/** The plates of a sliced 3MF whose project is in the engine already; gcodes: those that have some. Inside an action only. */
export async function readPlates(name, bytes, gcodes) {
  const results = {};
  for (const plate of gcodes) { results[plate] = await read({ name, bytes, plate }); tooMuch(results, plate); }
  return results;
}
// The toolpaths of a plate that were too much for the memory are read again when it is looked at.
on('plate', async ({ plate }) => {
  const r = S.results[plate];
  if (!r?.again || r.moves.type) return;
  busy(S.project.name);
  try { const made = await inTurn(() => read(r.again)); if (S.results[plate] === r) { S.results[plate] = made; tooMuch(S.results, plate); emit('result', { plate }); } } catch (e) { emit('notice', { level: 'error', text: friendly(e) }); }
  busy('');
});
