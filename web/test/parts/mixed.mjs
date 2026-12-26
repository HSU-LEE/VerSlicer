// Long mixed sessions: commands of all kinds in a random order, often faster than the engine. After each round the page and the engine
// have to mean the same job, undo has to lead all the way back and redo forth, and a file and the kept job have to hold everything.
//   node test/parts/mixed.mjs [seed]      a failure names its seed and the commands
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), server = await serve(), browser = await chromium.launch(CHROMIUM), problems = [], only = Number(process.argv[2]) || 0;

/** Runs in the page. */
async function session([seed, saves]) {
  const load = (path) => import(`/src/${path}`), { state: S, engine } = window.verslicer;
  const [act, plates, presets, options, clip, history, gcodes, layers, bus, slicing, kept, files, queue, bar] = await Promise.all(['core/actions.js', 'core/plates.js', 'core/presets.js', 'core/options.js', 'core/clipboard.js', 'core/history.js', 'core/plate-gcode.js', 'core/layer-profile.js', 'core/bus.js', 'core/slicing.js', 'core/session.js', 'core/files.js', 'core/queue.js', 'canvas/gizmobar.js'].map(load));
  let state = seed * 7919 + 13;
  const random = (n) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return Math.floor((state / 0x7fffffff) * n) % n; }, pick = (list) => list[random(list.length)];
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }), calm = async () => { for (let quiet = 0; quiet < 4; quiet = S.idle ? quiet + 1 : 0) await sleep(40); };
  const model = () => pick(S.objects), copy = () => { const o = model(); return o && { object: o.id, instance: pick(o.instances).id }; }, plate = () => random(S.plates.length), withOne = (run) => () => { const o = model(); return o && run(o); };
  const commands = {
    shape: () => act.addShape(pick(['cube', 'cylinder', 'sphere', 'cone']), `S${random(99)}`, 10 + random(25)), select: () => { const c = copy(); if (c) act.select([c]); }, selectAll: () => act.select(act.everything()), remove: () => S.selected.length && act.remove(),
    addPlate: () => S.plates.length < 5 && plates.addPlate(), duplicate: () => S.plates.length < 4 && plates.duplicatePlate(plate()), removePlate: () => S.plates.length > 1 && plates.removePlate(plate()), front: () => plates.movePlateToFront(plate()), choosePlate: () => plates.selectPlate(plate()),
    lock: () => plates.lockPlate(plate()), sequence: () => plates.setPlateValues(plate(), { print_sequence: pick(['by object', 'by layer', null]) }), arrangeAll: () => plates.arrangeAll(), arrange: () => plates.arrangePlate(), orient: () => S.objects.length && plates.orientAll(),
    copy: () => clip.copy(), paste: () => clip.paste(), clone: () => S.selected.length && S.objects.length < 14 && clip.clone(1 + random(2), { arrange: random(2) === 1 }), instance: () => { const c = copy(); return c && plates.addCopy(c); },
    ranges: withOne((o) => act.setRanges('Edit Height Range', o.id, [{ from: 0, to: 2 + random(5), config: { layer_height: '0.12' } }])), part: withOne((o) => act.addPart(o.id, pick(['modifier', 'negative', 'part']), 'M', 'cube')), adaptive: withOne((o) => layers.adaptLayers(o.id, 0.5)), order: () => S.objects.length > 1 && act.reorder(model().id, random(S.objects.length)),
    autoDrop: () => { const c = copy(); return c && act.setAutoDrop([c], random(2) === 1); }, split: () => { const o = S.objects.find((x) => x.volumes.length > 1); return o && act.split(o.id, 'objects'); }, separate: () => { const o = S.objects.find((x) => x.instances.length > 1); return o && act.separate(o.instances.slice(1).map((i) => ({ object: o.id, instance: i.id }))); },
    filament: withOne((o) => act.setFilament([{ object: o.id }], 1 + random(S.es.filaments.length))), addFilament: () => S.es.filaments.length < 4 && presets.addFilament(), removeFilament: () => presets.removeFilament(random(S.es.filaments.length)), walls: () => options.applyOptions([{ scope: 'print', key: 'wall_loops', to: 1 + random(5) }]),
    undo: () => history.undo(), undoTwice: () => { history.undo(); return history.undo(); }, redo: () => history.redo(), pause: () => gcodes.setGcodes('Add Pause', [{ z: 2 + random(5), type: 'pause', extra: '' }]),
    slice: () => { slicing.slicePlate(); }, cancel: () => slicing.cancelSlice(), tab: () => bus.emit('goto', { tab: pick(['prepare', 'preview', 'prepare']) }), tool: () => bar.selectTool(pick(['move', 'support', 'scale', 'layer_height', 'cut'])),
  };
  const names = Object.keys(commands), log = [], wrong = [], running = [], known = /^What was copied/; // it went with an engine that had to be replaced
  const off = bus.on('notice', (n) => { if (n.level === 'error' && !known.test(n.text)) wrong.push(`said: ${n.text}`); });
  for (let k = 0; k < 30; k++) {
    const name = pick(names);
    log.push(name);
    const one = Promise.resolve(commands[name]()).catch((e) => wrong.push(`${name}: ${e?.message}`));
    running.push(one);
    if (random(3)) await one;
    if (!random(4)) await sleep(random(120));
  }
  await Promise.all(running); await calm();
  bar.selectTool('none'); await calm();

  const round = (list) => list.map((v) => Math.round(v * 1000) / 1000 + 0), shape = (objects) => JSON.stringify(objects.map((o) => [o.id, o.name, o.config, o.instances.map((i) => [i.id, i.plate, round(i.matrix), i.auto_drop, i.printable]), o.volumes.map((v) => [v.id, v.type, v.config, v.triangles, v.painted]), o.variable_height, o.height_ranges]));
  const now = await engine.call('objects'), es = await engine.call('state'), steps = await engine.call('history'), same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) { const x = JSON.stringify(a), y = JSON.stringify(b); let k = 0; while (x[k] === y[k]) k++; wrong.push(`${what}: ${x.slice(Math.max(0, k - 80), k + 60)} / ${y.slice(Math.max(0, k - 80), k + 60)}`); } };
  same('models', shape(now.objects), shape(S.objects));
  same('plates', [now.plates, now.plate, now.plate_info], [S.plates, S.plate, S.plateInfo]);
  same('filaments and steps', [es.filaments, steps.undo.length, steps.redo.length], [S.es.filaments, S.es.undo, S.es.redo]);
  if (S.selected.some((s) => !S.objects.some((o) => o.id === s.object && o.instances.some((i) => i.id === s.instance)))) wrong.push('something is selected that is gone');
  if (Object.keys(S.results).some((n) => n >= S.plates.length)) wrong.push('a result without a plate');

  if (!saves) {
    const before = shape(S.objects), there = steps.undo.length;
    let back = 0, forth = 0;
    while (history.canUndo() && back < 60) { await history.undo(); back++; }
    while (history.canRedo() && forth < 60) { await history.redo(); forth++; }
    await calm();
    same('steps back and forth', [back, forth], [there, there + steps.redo.length]);
    if (!steps.redo.length) same('after all undo and redo', shape(S.objects), before);
  } else if (S.objects.length) {
    await plates.selectPlate(0); await calm();
    const facts = () => ({ objects: S.objects.map((o) => [o.name, Object.entries(o.config).sort(), o.instances.map((i) => [i.plate, i.matrix.map((v) => Math.round(v * 100) / 100 + 0), i.auto_drop, i.printable, i.sinking]), o.volumes.map((v) => [v.name, v.type, Object.entries(v.config).sort(), v.triangles, v.extruder]), o.ranges.map((r) => [r.from, r.to, Object.entries(r.config).sort()]), o.variable_height]), plates: S.plateInfo.map((p) => [p.locked, p.values, p.gcodes]), towers: S.plateInfo.map((p) => p.tower), filaments: S.es.filaments, colors: S.es.colors, walls: S.cfg.print.wall_loops });
    const before = facts(), job = await queue.inTurn(kept.saveSession), bytes = await queue.inTurn(() => engine.send('exportFile', { command: 'export_3mf', path: '/work/mixed.3mf', args: { gcode: false } }));
    await queue.queued(() => queue.revive(job)); await calm();
    same('the kept job', facts(), before);
    await files.newProject({ silent: true }); await calm();
    await files.addFiles([Object.assign(new File([bytes], 'mixed.3mf'), { as: 'project' })]); await calm();
    delete before.towers; // a file does not say that a tower was put there by hand
    const after = facts(); delete after.towers;
    same('the file', after, before);
  }
  off();
  await files.newProject({ silent: true }); await calm();
  return { wrong, log: log.join(' ') };
}

const SESSIONS = [['Bambu Lab P1S', {}, [101, 102, 103, 1104]], ['Prusa MK4S', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, [201, 202, 1204]], ['Bambu Lab H2D', {}, [2204, 301]]];
try {
  for (const [printer, options, seeds] of SESSIONS) {
    const wanted = only ? seeds.filter((s) => s === only) : seeds;
    if (!wanted.length) continue;
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', ...options })).newPage();
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(server.url);
    await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
    await page.evaluate(async (model) => { const p = window.verslicer.state.printers.find((x) => x.model === model); await (await import('/src/core/presets.js')).choosePrinter(p.vendor, p.model); }, printer);
    for (const seed of wanted) for (const saves of [false, true]) {
      const { wrong, log } = await page.evaluate(session, [seed, saves]);
      assert.deepEqual(wrong, [], `seed ${seed}, ${printer}${saves ? ', saved' : ''}: ${log}`);
    }
    await page.context().close();
    console.log(`  ${printer}: ${wanted.length} sessions, back and forth, through a file and a new engine`);
  }
  assert.deepEqual(problems, []);
  console.log('mixed: ok');
} finally { await browser.close(); await server.close(); }
