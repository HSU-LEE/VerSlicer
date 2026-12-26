import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

/** Just enough of IndexedDB for store.js: one table, which a browser can close at any time. */
let closed = false;
const table = new Map(), later = (fn) => queueMicrotask(fn);
const request = (result) => { const r = { result }; later(() => r.onsuccess?.()); return r; };
globalThis.indexedDB = { open() {
  closed = false;
  let gone = false;
  return request({ transaction() {
    if (closed) gone = true;
    if (gone) throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
    const tx = { objectStore: () => ({ get: (k) => request(structuredClone(table.get(k))), put: (v, k) => { table.set(k, structuredClone(v)); return request(k); }, delete: (k) => { table.delete(k); return request(undefined); }, getAllKeys: () => request([...table.keys()]) }) };
    setImmediate(() => tx.oncomplete?.()); // not there when put() refused the value
    return tx;
  } });
} };
let held = [];
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true, platform: '', language: 'en', locks: { request: async (name, how, run) => { if (run) return run({}); held.push({ name }); }, query: async () => ({ held }) } } });

const { ready } = await import('./fake-engine.mjs'), { store } = await import('../../src/store.js'), { answer, on } = await import('../../src/core/bus.js'), { change, revive } = await import('../../src/core/queue.js');
const session = await import('../../src/core/session.js'), { mergeFiles, savePresets } = await import('../../src/core/presets.js'), plates = await import('../../src/core/plates.js'), files = await import('../../src/core/files.js'), history = await import('../../src/core/history.js');
const add = (engine) => change('Import Object', () => engine.call('add'), { config: false });
const kept = () => [...table.keys()].filter((k) => k.startsWith('session')).map((k) => table.get(k)); // the jobs of all tabs
const quiet = async (run) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await run(); } finally { Object.assign(console, { error, warn }); } };

test('a database the browser closed is opened again', async () => {
  await store.set('x', 1);
  closed = true;
  assert.notEqual(await store.set('x', 2), false);
  assert.equal(await store.get('x'), 2);
});

test('two tabs do not take each other’s own presets away', async () => {
  assert.deepEqual(mergeFiles({ a: '1', b: '1', theirs: '1' }, { a: '1', b: '1' }, { b: '2', mine: '1' }), { b: '2', theirs: '1', mine: '1' });
  assert.deepEqual(mergeFiles({}, { a: '1' }, { a: '1' }), {}, 'deleted in the other tab: it stays deleted');
  const { engine } = await ready(), send = engine.send.bind(engine);
  engine.send = async (op, args) => (op === 'userFiles' ? { '/data/user/mine.json': '{}' } : send(op, args));
  await store.set('presets', { '/data/user/theirs.json': '{}' });
  await savePresets({ print: 'mine' });
  assert.deepEqual(Object.keys(await store.get('presets')).sort(), ['/data/user/mine.json', '/data/user/theirs.json']);
});

test('a saved preset is in the kept job', async () => {
  const { S, engine } = await ready(), call = engine.call.bind(engine);
  let print = 'Standard';
  engine.call = async (name, args) => { if (name === 'save_preset') print = args.name; const r = await call(name, args); return name === 'state' ? { ...r, print } : r; };
  await add(engine);
  mock.timers.tick(60_000); await new Promise((r) => setImmediate(() => setImmediate(r)));
  await savePresets({ print: 'My P1S' });
  mock.timers.tick(60_000); await new Promise((r) => setImmediate(() => setImmediate(r)));
  assert.equal(session.lastSession()?.print, 'My P1S');
  await session.forgetSession();
});

test('the kept job of another open tab is neither asked about nor dropped; those of closed tabs come one after the other', async () => {
  const { S, engine } = await ready(), asked = [];
  let off = answer('restore', ({ name }) => { asked.push(name); return false; });
  await session.forgetSession();
  await store.set('session:other', { name: 'theirs', date: 3, tab: 'other' });
  held.push({ name: 'other' });
  await session.offerRestore();
  await files.newProject();
  assert.deepEqual([asked, kept().map((s) => s.name)], [[], ['theirs']]);
  await store.set('session:old', { name: 'older', date: 1, tab: 'old' });
  await store.set('session:saved', { name: 'saved', date: 2, tab: 'saved', dirty: false });
  held = held.filter((l) => l.name !== 'other'); // that tab is gone
  await session.offerRestore();
  assert.deepEqual([asked, kept(), S.recent], [['theirs', 'older'], [], null], 'the newest first; a saved one is only forgotten');
  off();
  await add(engine);
  await store.set('session:gone', { ...await session.saveSession(), name: 'back again', tab: 'gone' });
  await files.newProject();
  off = answer('restore', () => true);
  await session.offerRestore();
  assert.deepEqual([S.project.name, S.project.dirty, kept().map((s) => s.name)], ['back again', true, ['back again']], 'now it is the job of this tab');
  assert.ok(!table.has('session:gone'));
  await session.forgetSession();
  off();
});

test('models that were deleted do not come back with the next start or engine', async () => {
  const { S, engine } = await ready();
  await add(engine);
  await session.keep(await session.saveSession());
  assert.equal(kept().length, 1);
  await change('Delete All Objects', async () => { engine.job.objects = []; }, { config: false });
  await session.saveNow();
  assert.deepEqual([S.objects.length, kept(), session.lastSession()], [0, [], null]);
});

test('without a kept job a new engine still gets the changed settings', async () => {
  const { S, engine } = await ready(), set = [], call = engine.call.bind(engine);
  await session.forgetSession();
  S.es.dirty.print.changed = ['wall_loops']; S.cfg.print.wall_loops = '6';
  engine.call = (name, args) => { if (name === 'set_options') set.push(args.values); return call(name, args); };
  await store.set('session:x', { name: 'of another tab', printer: {} });
  await quiet(() => revive());
  assert.deepEqual(set.filter((v) => v.wall_loops), [{ wall_loops: '6' }]);
  assert.equal(S.project.name === 'of another tab', false);
  await store.remove('session:x');
});

test('the name of a plate and its lock are kept, and a name is a change of the project', async () => {
  const { S, engine } = await ready(), send = engine.send.bind(engine); let file; // names and locks are in the 3MF
  engine.send = async (op, args) => { const { plates: names, own } = engine.job; if (op === 'exportFile') file = structuredClone({ names, own }); if (op === 'load') Object.assign(engine.job, { plates: file.names, own: file.own }); return send(op, args); };
  await add(engine);
  history.clean();
  await plates.renamePlate(0, 'One');
  assert.equal(S.project.dirty, true);
  await plates.lockPlate(0, true);
  const kept = await session.saveSession();
  engine.job.plates = ['']; await plates.lockPlate(0, false);
  await session.restoreSession(kept);
  assert.deepEqual([S.plates, plates.isLocked(0)], [['One'], true]);
});

test('a job whose printer cannot be loaded waits, and files do not wait for ever', async () => {
  const { S, engine } = await ready(), heard = [], off = on('needPrinter', () => heard.push(1));
  await add(engine);
  await session.keep(await session.saveSession());
  Object.assign(S, { objects: [], printerReady: false }); engine.job.objects = [];
  engine.fail.select_printer = 'no_profiles';
  await quiet(() => session.openSession(session.lastSession()));
  assert.equal(S.wantRecent, true);
  await files.addFiles([new File(['x'], 'a.stl')]);
  assert.deepEqual([heard.length, S.pending.length], [1, 1], 'asks for a printer');
  const { choosePrinter } = await import('../../src/core/presets.js');
  S.pending = null;
  await choosePrinter('V', 'P');
  assert.deepEqual([S.printerReady, S.wantRecent], [true, false]);
  off();
});

test('loading the page again for another language leaves a saved project saved', async () => {
  const { S, engine } = await ready(), memory = new Map(), send = engine.send.bind(engine); let file;
  engine.send = async (op, args) => { if (op === 'exportFile') file = structuredClone(engine.job.objects); if (op === 'load') engine.job.objects = structuredClone(file); return send(op, args); };
  globalThis.sessionStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };
  await add(engine);
  for (const saved of [true, false]) {
    if (saved) history.clean(); else history.touched();
    await store.set('session:before', { ...await session.saveSession(), tab: 'before' });
    await files.newProject();
    memory.set('vs.goOn', 'session:before');
    await session.offerRestore();
    await add(engine); await history.undo(); // each change looks again whether it is as in the file
    assert.deepEqual([S.objects.length, S.project.dirty, history.modelsChanged()], [1, !saved, !saved]);
  }
  delete globalThis.sessionStorage;
  await session.forgetSession();
});

test('a change made while the file is written is not saved', async () => {
  const { S, engine } = await ready();
  await add(engine);
  let write;
  const handle = { name: 'p.3mf', requestPermission: async () => 'granted', createWritable: async () => ({ write: () => new Promise((r) => { write = r; }), close: async () => {} }) };
  S.project.handle = handle;
  const saved = files.saveProject();
  while (!write) await new Promise((r) => setImmediate(r));
  await add(engine);
  write();
  assert.equal(await saved, true);
  assert.equal(S.project.dirty, true);
  await history.undo();
  assert.equal(S.project.dirty, false, 'as in the file');
  S.project.handle = null;
});
