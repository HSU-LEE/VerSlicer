// The 3D view in a browser: plates and their buttons, toolbar, dragging, keys, cube, notifications, a phone.
//   node test/parts/canvas.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), folder = process.argv[2], server = await serve(), browser = await chromium.launch(CHROMIUM), errors = [];
async function open(options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', ...options })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  const run = (code, arg) => page.evaluate(async ([code, arg]) => {
    const load = (path) => import(`/src/${path}`), { state: S, stage: view } = window.verslicer, { run } = await load('core/actions-registry.js'), calm = async () => { while (!S.idle) await new Promise((r) => setTimeout(r, 30)); };
    const got = await new Function('S', 'run', 'load', 'view', 'calm', 'arg', `return (async () => { ${code} })()`)(S, run, load, view, calm, arg);
    await calm();
    return got;
  }, [code, arg]);
  await run('const k = S.printers.find((p) => p.model === "Bambu Lab P1S"); await (await load("core/presets.js")).choosePrinter(k.vendor, k.model); (await load("core/bus.js")).emit("goto", { tab: "prepare" });');
  const box = await page.locator('#view').boundingBox(), at = async (point) => { const [x, y] = await run('return view.project(arg)', point); return [box.x + x, box.y + y]; };
  const icon = async (plate, name) => at(await run('return (await load("canvas/plates.js")).middleOf(...arg)', [plate, name]));
  const shot = (name) => folder && page.screenshot({ path: `${folder}/canvas-${name}.png` });
  return { page, run, at, icon, shot, box };
}
const step = (name) => console.log(`  ${name}`);

try {
  const { page, run, at, icon, shot } = await open();
  const middle = (n = 0) => run('const i = S.objects[arg].instances[0], [x, y] = view.plateOrigin(i.plate); return [x + (i.min[0] + i.max[0]) / 2, y + (i.min[1] + i.max[1]) / 2, i.max[2]];', n);

  step('the first view is the one of the program');
  const [left, right] = [await at([0, 256, 0]), await at([256, 0, 0])];
  assert.ok(Math.abs(right[0] - left[0] - 508) < 5, `plate ${right[0] - left[0]} px wide`); // from the front, as after File > New Project; the iso view is only for a file named on the command line

  step('toolbar: what is possible, tooltips with keys, arrange panel');
  const tool = (id) => page.locator(`.vs-cv-strip [data-action="${id}"]`), off = async (id) => await tool(id).getAttribute('aria-disabled') === 'true';
  assert.deepEqual([await off('add.models'), await off('arrange.panel'), await off('object.add_instance'), await off('tool.move')], [false, true, true, true]);
  await run('await (await load("core/actions.js")).addShape("cube", "Cube", 20); await calm(); await run("edit.select_all")');
  assert.deepEqual([await off('arrange.panel'), await off('object.add_instance'), await off('object.remove_instance'), await off('object.split_objects'), await off('tool.move')], [false, false, true, true, false]);
  await tool('add.models').hover();
  await page.locator('.vs-tooltip-canvas', { hasText: 'Add [Ctrl+I]' }).waitFor();
  await tool('arrange.panel').click();
  assert.equal(await page.locator('#arrange-panel').getByRole('checkbox', { name: 'Allow multiple materials on same plate' }).isChecked(), true);
  assert.equal(await off('plate.add'), true, 'the panel has the toolbar for itself');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#arrange-panel').count(), 0);

  step('selecting, moving, undo, one step each');
  await run('await run("view.default"); await run("edit.deselect")');
  let p = await at(await middle());
  await page.mouse.click(...p);
  assert.equal(await run('return S.selected.length'), 1);
  assert.match(await page.locator('[data-id="object-info"]').innerText(), /^Object name: Cube\nSize: /);
  const was = await run('return [S.objects[0].instances[0].min, S.es.undo]');
  await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] + 40, p[1], { steps: 4 }); await page.mouse.move(p[0] + 120, p[1], { steps: 4 }); await page.mouse.up();
  await run('');
  const now = await run('return [S.objects[0].instances[0].min, S.es.undo]');
  assert.ok(now[0][0] > was[0][0] + 30 && Math.abs(now[0][1] - was[0][1]) < 1 && Math.abs(now[0][2]) < 0.01, JSON.stringify([was, now]));
  assert.equal(now[1], was[1] + 1);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Shift+ArrowUp');
  await page.waitForTimeout(500); await run('');
  const keyed = await run('return [S.objects[0].instances[0].min, S.es.undo]');
  assert.ok(Math.abs(keyed[0][0] - now[0][0] + 10) < 0.01 && Math.abs(keyed[0][1] - now[0][1] - 1) < 0.01 && keyed[1] === now[1] + 1, JSON.stringify([now, keyed]));
  await page.keyboard.press('Control+z'); await run('');
  assert.ok(Math.abs(await run('return S.objects[0].instances[0].min[0]') - now[0][0]) < 0.01);

  step('over the edge: a message that goes away again');
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(500); await run('');
  assert.match(await page.locator('[data-id="outside"]').innerText(), /Following objects are laid over the boundary[\s\S]*Cube/);
  await shot('outside');
  await run('await run("object.center")');
  assert.equal(await page.locator('[data-id="outside"]').count(), 0);

  step('plates: button, icons, names, lock');
  await tool('plate.add').click(); await run('');
  assert.deepEqual(await run('return [S.plates.length, S.plate]'), [2, 1]);
  await page.waitForTimeout(100);
  p = await icon(0, 'lock');
  await page.mouse.move(p[0] - 3, p[1]); await page.mouse.move(...p);
  assert.equal(await page.locator('.vs-cv-icontip').innerText(), 'Lock current plate');
  await page.mouse.click(...p); await run('');
  assert.deepEqual(await run('return [(await load("core/plates.js")).isLocked(0), S.plate]'), [true, 1], 'locking does not change the plate');
  await page.keyboard.press('Shift+A'); await run('');
  await page.mouse.click(...p); await run('');
  await page.mouse.click(...await icon(0, 'rename'));
  await page.getByRole('dialog', { name: 'Edit Plate Name' }).getByRole('textbox').fill('Boats');
  await page.keyboard.press('Enter'); await run('');
  assert.deepEqual(await run('return [S.plates, S.plate]'), [['Boats', ''], 0]);
  await shot('plates');

  step('a drag to another plate changes the plate');
  await run('await run("edit.deselect"); (await load("canvas/camera.js")).look("top"); (await load("canvas/camera.js")).fitPlates()');
  p = await at(await middle());
  const to = await at(await run('const [x, y] = view.plateOrigin(1); return [x + 128, y + 128, S.objects[0].instances[0].max[2]]'));
  await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] + 30, p[1], { steps: 3 }); await page.mouse.move(...to, { steps: 5 }); await page.mouse.up(); await run('');
  assert.deepEqual(await run('const i = S.objects[0].instances[0]; return [i.plate, Math.abs(i.min[0] + i.max[0] - 256) < 6]'), [1, true]);
  await page.mouse.click(...await icon(1, 'front')); await run('');
  assert.deepEqual(await run('return [S.objects[0].instances[0].plate, S.plates, S.plate]'), [0, ['', 'Boats'], 0]);

  step('arrange over all plates: new ones when they are needed, empty ones go');
  await run('for (let i = 0; i < 5; i++) await (await load("core/actions.js")).addShape("cube", "Cube", 20); await calm(); const act = await load("core/actions.js"); act.select(S.objects.map((o) => ({ object: o.id, instance: o.instances[0].id }))); await act.scaleBy(5, 5, 1); await calm(); await run("arrange.all")');
  const spread = await run('const { placeOf } = await load("core/plates.js"); return [S.plates.length, S.objects.map((o) => o.instances[0].plate), S.objects.every((o) => placeOf(o.instances[0]) === "in")]');
  assert.ok(spread[0] >= 2 && spread[2] && new Set(spread[1]).size === spread[0], JSON.stringify(spread));
  await run('await (await load("canvas/camera.js")).fitPlates()'); await shot('arranged');
  await run('const act = await load("core/actions.js"); act.select(S.objects.slice(1).map((o) => ({ object: o.id, instance: o.instances[0].id }))); await act.remove(S.selected); await calm(); await run("arrange.all")');
  assert.deepEqual(await run('return [S.plates.length, S.objects.length]'), [1, 1]);

  step('something else right after the arrows, and in the middle of a drag');
  const stand = () => run('const i = S.objects[0].instances[0]; return [i.min[0], S.es.undo]'), calmed = async () => { await page.waitForTimeout(450); await run(''); };
  await run('await run("view.default"); await run("edit.select_all")');
  let from = await stand();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Control+z'); await calmed();
  assert.deepEqual(await stand(), from, 'Undo takes the arrow back, not the step before');
  await page.evaluate(async () => { const { engine } = await import('/src/core/engine.js'); window.quick = engine.call; engine.call = async (...a) => { await new Promise((r) => setTimeout(r, 60)); return window.quick.apply(engine, a); }; });
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight']) { await page.keyboard.press(key); await page.waitForTimeout(380); }
  await calmed();
  assert.ok(Math.abs((await stand())[0] - from[0] - 30) < 0.01, 'none is lost while the engine is slow');
  await page.evaluate(async () => { (await import('/src/core/engine.js')).engine.call = window.quick; });
  await run('await run("object.center")'); from = await stand();
  for (const key of ['Escape', 'Delete', 'Tab']) {
    p = await at(await middle());
    await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] + 60, p[1], { steps: 4 }); await page.keyboard.press(key); await page.waitForTimeout(100); await page.mouse.move(p[0] + 90, p[1]); await page.mouse.up(); await run('');
    if (key === 'Delete') { assert.equal(await run('return S.objects.length'), 0); await run('await run("edit.undo")'); }
    if (key === 'Tab') await run('(await load("core/bus.js")).emit("goto", { tab: "prepare" })');
    assert.deepEqual(await stand(), from, `${key}: the drag counts for nothing`);
    await run('await run("edit.select_all")');
  }

  step('outline and copies stay with the model, a closed message stays closed');
  await run('(await load("core/prefs.js")).setPref("show_outline", true); await (await load("core/actions.js")).addInstances(1); await calm(); (await load("core/actions.js")).select([{ object: S.objects[0].id, instance: S.objects[0].instances[0].id }])');
  p = await at(await middle());
  await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] - 60, p[1], { steps: 4 });
  assert.equal(await run('const o = S.objects[0], m = view.instance(o.id, o.instances[0].id).children[0].matrixWorld.elements; return view.layer("overlay").children.length > 0 && view.layer("overlay").children.every((l) => Math.abs(l.matrixWorld.elements[12] - m[12]) < 0.001)'), true, 'the outline goes along');
  await page.mouse.up(); await run('(await load("core/prefs.js")).setPref("show_outline", false); await run("view.front"); await run("view.fit"); await run("view.front")'); await page.waitForTimeout(100);
  p = await at(await run('const i = S.objects[0].instances[0]; return [(i.min[0] + i.max[0]) / 2, i.min[1], 10]'));
  await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] + 5, p[1] - 80, { steps: 4 }); await page.mouse.up(); await run('');
  assert.ok((await run('return S.objects[0].instances.map((i) => i.min[2])')).every((z) => Math.abs(z) < 0.001), 'lifting one does not sink the other');
  await run('await run("edit.undo"); await run("edit.undo"); await run("edit.undo"); await run("view.default"); await run("edit.select_all"); await (await load("core/actions.js")).moveBy(120, 0)');
  await page.locator('[data-id="outside"] .vs-cv-x').click();
  await run('await run("edit.deselect"); await run("edit.select_all")'); await page.waitForTimeout(100);
  assert.equal(await page.locator('[data-id="outside"]').count(), 0);
  await run('await run("edit.undo")');

  step('modifiers and parts: a click takes them, drag and arrows move them in their object');
  await run('await run("edit.deselect")'); p = await at(await middle());
  await page.keyboard.down('Alt'); await page.mouse.click(...p); await page.keyboard.up('Alt');
  assert.deepEqual(await run('return [S.selected.length, S.selected[0]?.volume]'), [1, undefined], 'the only part is the object');
  await run('const act = await load("core/actions.js"); await act.addPart(S.objects[0].id, "modifier", "m"); await calm(); await run("edit.deselect")');
  const partAt = async () => at(await run('const o = S.objects[0], m = view.part(o.id, o.instances[0].id, o.volumes[1].id); m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld); return [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z]')), matrices = () => run('const o = S.objects[0]; return [o.instances[0].matrix[12], ...o.volumes.map((v) => v.matrix[12] * o.instances[0].matrix[0])]');
  p = await partAt(); await page.mouse.click(...p);
  assert.deepEqual(await run('return S.selected.map((s) => s.volume === S.objects[0].volumes[1].id)'), [true]);
  let had = await matrices();
  await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] + 40, p[1], { steps: 4 }); await page.mouse.up(); await run('');
  let has = await matrices();
  assert.ok(has[0] === had[0] && has[1] === had[1] && has[2] > had[2] + 5, JSON.stringify([had, has]));
  await page.keyboard.press('ArrowLeft'); await calmed(); had = has; has = await matrices();
  assert.ok(has[0] === had[0] && Math.abs(has[2] - had[2] + 10) < 0.01, JSON.stringify([had, has]));
  await run('await run("edit.undo"); await run("edit.undo"); await run("edit.undo"); await run("edit.select_all")');

  step('rectangle, Ctrl, empty space');
  await run('await (await load("core/actions.js")).addShape("sphere", "Sphere", 20); await run("view.top"); await run("edit.deselect"); (await load("canvas/camera.js")).fitBed()');
  const a = await at([-10, -10, 0]), b = await at([266, 266, 0]);
  await page.keyboard.down('Shift'); await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps: 4 });
  assert.equal(await page.locator('.vs-cv-rectangle').isVisible(), true);
  await page.mouse.up(); await page.keyboard.up('Shift');
  assert.equal(await run('return S.selected.length'), 2, await run('return JSON.stringify([S.selected, S.objects.map((o) => [o.id, o.instances[0].min, o.instances[0].max])])'));
  await page.keyboard.down('Control'); await page.mouse.click(...await at(await middle())); await page.keyboard.up('Control');
  assert.equal(await run('return S.selected.length'), 1);
  await page.mouse.click(...await at([-40, 128, 0]));
  assert.equal(await run('return S.selected.length'), 0);

  step('cube and wheel');
  await page.locator('.vs-cv-cube').click({ position: { x: 64, y: 64 } }); await page.waitForTimeout(100);
  const zoom = await run('return view.cam.zoom');
  await page.mouse.move(900, 400); await page.mouse.wheel(0, -100); await page.waitForTimeout(100);
  assert.ok(Math.abs(await run('return view.cam.zoom') / zoom - 1 / 0.9) < 0.001);
  await page.locator('.vs-cv-cube').press('ArrowUp');
  await run('await run("view.fit")');

  step('menu of the canvas');
  await page.locator('[data-action="canvas.menu"]').click();
  await page.getByRole('menuitemcheckbox', { name: 'Labels' }).click();
  assert.equal(await page.locator('.vs-cv-label').count(), 2);
  await page.getByRole('menuitemcheckbox', { name: 'Overhangs' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Outline' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Zoom button' }).click();
  assert.equal(await page.locator('[data-action="view.fit"]').isVisible(), false);
  await run('await run("edit.select_all")'); await shot('menu');

  step('assembly view: opens on the objects, takes them apart, comes back');
  const place = await run('return [...view.cam.target.toArray(), view.cam.zoom]');
  await tool('view.assembly').click();
  assert.equal(await tool('plate.add').isVisible(), false);
  await page.getByRole('slider', { name: 'Explosion Ratio' }).fill('2');
  assert.match(await page.locator('.vs-cv-assinfo').innerText(), /Assembly Info[\s\S]*Volume:[\s\S]*Size:/);
  await shot('assembly');
  await run('await run("edit.deselect")');
  await page.mouse.click(...await at(await middle()), { button: 'right' });
  assert.deepEqual((await page.locator('.vs-menu-item .vs-menu-text, .vs-menu-item').first().innerText()).split('\n')[0], 'Hide');
  await page.locator('.vs-menu-item', { hasText: 'Hide' }).click();
  const colour = () => run('const m = view.part(S.objects[0].id, S.objects[0].instances[0].id, S.objects[0].volumes[0].id); return m.material.uniforms.color.value.toArray()');
  assert.deepEqual(await colour(), [0, 0, 0, 0.3], 'black glass');
  await page.mouse.click(...await at(await middle()), { button: 'right' });
  await page.locator('.vs-menu-item', { hasText: 'Show' }).click();
  assert.equal((await colour())[3], 1);
  await page.getByRole('button', { name: 'Return' }).click();
  assert.equal(await tool('plate.add').isVisible(), true);
  assert.deepEqual(await run('return [...view.cam.target.toArray(), view.cam.zoom]'), place);

  step('picture for the file, slicing messages');
  const picture = await run('const t = view.thumbnail(0, 64); let n = 0; for (let i = 3; i < t.pixels.length; i += 4) n += t.pixels[i] > 0; return [t.width, n > 200 && n < 4000, view.thumbnail(7) === null]');
  assert.deepEqual(picture, [64, true, true]);
  await run('run("slice.plate"); while (S.phase !== "slicing") await new Promise((r) => setTimeout(r, 5));  (await load("core/slicing.js")).progress({ percent: 42, text: "Generating G-code" })').catch(() => {});
  await page.getByText('Slice complete').waitFor({ timeout: 60_000 });
  await shot('sliced');
  const said = await run(`const { notify, dismiss } = await load('canvas/notify.js'), count = () => [...document.querySelectorAll('.vs-cv-note')].filter((n) => /Twice the same/.test(n.innerText));
    notify({ id: 'one', level: 'warning', text: 'Twice the same', link: { text: 'Jump', run() {} } }); notify({ level: 'warning', text: 'Twice the same ' });
    const now = [count().length, /Jump/.test(count()[0].innerText)]; dismiss('one'); return now;`);
  assert.deepEqual(said, [1, true], 'the same words once, with the link');
  const links = await run(`const { notify, dismiss } = await load('canvas/notify.js'), links = [];
    for (const name of ['one', 'two']) notify({ id: 'link', level: 'warning', text: 'The same', link: { text: name, run() { links.push(name); } } });
    document.querySelector('[data-id="link"] .vs-cv-link').click(); dismiss('link');
    notify({ id: 'long', level: 'error', text: Array.from({ length: 60 }, (_, i) => 'Line ' + i).join('\\n') }); document.querySelector('[data-id="long"] .vs-cv-more').click();
    const top = document.querySelector('[data-id="long"]').getBoundingClientRect().top - document.querySelector('.vs-cv-notes').getBoundingClientRect().top; dismiss('long');
    return [links, Math.abs(top) < 2];`);
  assert.deepEqual(links, [['two'], true], 'the link of the newer one; a long message shows its beginning and its cross');
  await page.close();

  step('phone: one finger turns, two pinch, a finger moves what is selected');
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), cdp = await phone.page.context().newCDPSession(phone.page);
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await phone.run('await run("shape.cube"); await run("edit.deselect")');
  const back = await phone.run('return view.cam.back.toArray()');
  await touch('touchStart', [100, 300]); await touch('touchMove', [130, 300]); await touch('touchMove', [170, 310]); await touch('touchEnd');
  assert.notDeepEqual(await phone.run('return view.cam.back.toArray()'), back);
  const before = await phone.run('return view.cam.zoom');
  await touch('touchStart', [150, 300], [250, 300]); await touch('touchMove', [120, 300], [280, 300]); await touch('touchMove', [100, 300], [300, 300]); await touch('touchEnd');
  assert.ok(await phone.run('return view.cam.zoom') > before * 1.5);
  await phone.run('await run("view.default")');
  const cube = await phone.at(await phone.run('const i = S.objects[0].instances[0]; return [(i.min[0] + i.max[0]) / 2, (i.min[1] + i.max[1]) / 2, i.max[2]]')), x0 = await phone.run('return S.objects[0].instances[0].min[0]');
  await touch('touchStart', cube); await touch('touchEnd');
  assert.equal(await phone.run('return S.selected.length'), 1);
  await touch('touchStart', cube); await touch('touchMove', [cube[0] + 15, cube[1]]); await touch('touchMove', [cube[0] + 30, cube[1]]); await touch('touchEnd'); await phone.page.waitForTimeout(100);
  assert.ok(await phone.run('return S.objects[0].instances[0].min[0]') > x0 + 10);
  assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.shot('phone');
  assert.deepEqual(errors, []);
  console.log('canvas: ok');
} finally { await browser.close(); await server.close(); }
