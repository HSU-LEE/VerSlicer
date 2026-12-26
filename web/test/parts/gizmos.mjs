// The tools of the 3D view with a real mouse, a real engine and real fingers: node test/parts/gizmos.mjs [--shots dir]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), step = (name) => console.log(`✓ ${name}`), shots = process.argv.includes('--shots') ? process.argv.at(-1) : '';
const server = await serve(), browser = await chromium.launch(CHROMIUM), near = (a, b, by = 0.02) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
async function open(options) {
  const context = await browser.newContext({ locale: 'en-US', ...options }), page = await context.newPage(), problems = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  await page.evaluate(async () => {
    const load = (p) => import(`/src/${p}`), { state: S, stage } = window.verslicer, { run } = await load('core/actions-registry.js'), act = await load('core/actions.js'), k = S.printers.find((p) => p.model === 'Bambu Lab P1S');
    window.T = { S, stage, load, run, act, calm: async () => { while (!S.idle) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); } };
    await (await load('core/presets.js')).choosePrinter(k.vendor, k.model);
    await act.addShape('cube', 'Cube', 20); await window.T.calm();
    window.T.item = { object: S.objects[0].id, instance: S.objects[0].instances[0].id };
    act.select([window.T.item]);
    stage.cam.zoom = 9; stage.cam.target.set(128, 128, 10); stage.cam.face(stage.cam.back.set(-0.3, -0.7, 0.65)); stage.request();
  });
  const p = {
    page, problems, ev: (f, x) => page.evaluate(f, x), calm: () => page.evaluate(() => window.T.calm()),
    /** Where a point of the scene is on the page. */
    at: async (x, y, z) => { return page.evaluate((q) => { const [a, b] = window.T.stage.project(q), r = window.T.stage.canvas.getBoundingClientRect(); return [a + r.left, b + r.top]; }, [x, y, z]); },
    tool: async (id) => { await page.evaluate(async (i) => { await window.T.run(`tool.${i}`); await window.T.calm(); }, id); },
    copy: () => page.evaluate(() => { const o = window.T.S.objects[0], i = o.instances[0]; return { offset: i.offset, rotation: i.rotation, scale: i.scale, min: i.min, max: i.max, parts: o.volumes.map((v) => v.matrix), painted: o.volumes[0].painted, undo: window.T.S.es.undo }; }),
    drag: async (from, to, { keys = [], button = 'left', steps = 6, up = true } = {}) => { for (const k of keys) await page.keyboard.down(k); await page.mouse.move(...from); await page.mouse.move(from[0] + 1, from[1]); await page.mouse.down({ button }); for (let i = 1; i <= steps; i++) await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps); if (up) await page.mouse.up({ button }); for (const k of keys) await page.keyboard.up(k); await page.evaluate(() => window.T.calm()); },
    field: async (name, value) => { await page.locator(`#gizmo-panel .vs-im-number[aria-label="${name}"]`).fill(String(value)); await page.keyboard.press('Enter'); await page.evaluate(() => window.T.calm()); },
    value: (name) => page.locator(`#gizmo-panel .vs-im-number[aria-label="${name}"]`).inputValue(),
    tip: () => page.evaluate(() => document.querySelector('.vs-giz-tip')?.textContent ?? ''),
    shot: async (name) => { if (shots) await page.screenshot({ path: `${shots}/gizmo-${name}.png` }); },
  };
  return p;
}
try {
  const g = await open({ viewport: { width: 1440, height: 900 } }), { page, at, copy, drag, tool, field, value, ev, calm } = g, px = 1 / 9;

  // ---- Move
  await tool('move');
  assert.equal(await value('Position X'), '128.00');
  const tipX = await at(128 + 10 + 20 * px + 1, 128, 10);
  await page.mouse.move(...tipX);
  assert.equal(await g.tip(), 'X: 128.00');
  await drag(tipX, [tipX[0] + 100, tipX[1]], { keys: ['Shift'] });
  let c = await copy();
  near(c.offset[0] % 1, 0); assert.ok(c.offset[0] > 130); near(c.offset[1], 128);
  await field('Position X', 100);
  near((await copy()).offset[0], 100);
  await page.locator('#gizmo-panel [role=combobox]').click(); await page.locator('.vs-im-list .vs-list-row').nth(1).click();
  await field('Translate(Relative) Y', 5);
  near((await copy()).offset[1], 133);
  assert.equal(await value('Translate(Relative) Y'), '0.00');
  await ev(async () => { await window.T.run('edit.undo'); await window.T.run('edit.undo'); await window.T.run('edit.undo'); await window.T.calm(); });
  near((await copy()).offset[0], 128); near((await copy()).offset[1], 128);
  await g.shot('move');
  step('Move: handle, 1 mm steps, numbers, both coordinate systems, undo');

  // ---- Rotate
  await tool('rotate');
  const far = (Math.sqrt(300) + 5) * 1.15, z0 = await at(128 + far, 128, 10);
  await page.mouse.move(...z0);
  assert.equal(await g.tip(), 'Z: 0.00');
  await drag(z0, await at(128 + 8 * Math.cos(0.7), 128 + 8 * Math.sin(0.7), 10));
  near((await copy()).rotation[2], Math.PI / 4, 1e-3); // between a third and two thirds of the ring it snaps to 45 degrees
  assert.equal(await value('Rotate (absolute) Z'), '45.00');
  assert.ok(await page.locator('.vs-giz-reset .vs-im-icon').nth(1).isVisible());
  await page.locator('.vs-giz-reset .vs-im-icon').nth(1).click(); await calm();
  near((await copy()).rotation[2], 0, 1e-6);
  await field('Rotate (relative) X', 90);
  assert.equal(await value('Rotate (relative) X'), '0.00');
  near((await copy()).min[2], 0);
  const steps = (await copy()).undo;
  await page.locator('#view').focus(); await calm();
  assert.equal((await copy()).undo, steps, 'leaving the field does not turn it again');
  await field('Rotate (absolute) X', 0);
  await g.shot('rotate');
  step('Rotate: ring, snapping, relative and absolute numbers, back to zero');

  // ---- Scale
  await tool('scale');
  await field('Scale X', 150);
  c = await copy(); near(c.max[0] - c.min[0], 30); near(c.max[2] - c.min[2], 30); near(c.min[2], 0);
  await page.locator('#gizmo-panel .vs-im-check', { hasText: 'Uniform scale' }).click();
  await field('Size Y', 10);
  c = await copy(); near(c.max[1] - c.min[1], 10); near(c.max[0] - c.min[0], 30);
  await page.locator('.vs-giz-reset .vs-im-icon').first().click(); await calm();
  c = await copy(); near(c.max[1] - c.min[1], 20); near(c.max[0] - c.min[0], 20);
  const side = await at(c.max[0], (c.min[1] + c.max[1]) / 2, 0), left = c.min[0];
  await drag(side, [side[0] + 90, side[1]], { keys: ['Control'] });
  c = await copy(); near(c.min[0], left); assert.ok(c.max[0] - left > 25, 'one side only'); near(c.max[1] - c.min[1], 20);
  const corner = await at(c.max[0], c.min[1], 0);
  await drag(corner, [corner[0] + 40, corner[1] + 30]);
  assert.ok((await copy()).max[2] > 21, 'a corner makes all sides longer');
  await page.locator('.vs-giz-reset .vs-im-icon').first().click(); await calm();
  await g.shot('scale');
  step('Scale: percent, size, uniform or not, one side with Ctrl, corners');

  // ---- a part, and other copies of the same object
  await ev(async () => { const { T } = window; await T.act.addPart(T.item.object, 'modifier', 'm'); await T.calm(); await T.act.addInstances(1, T.item); await T.calm(); T.act.select([{ ...T.item, volume: T.S.objects[0].volumes[1].id }]); });
  await tool('move');
  const before = await copy();
  await field('Position X', 7);
  c = await copy(); near(c.parts[1][12], 7); assert.deepEqual(c.offset, before.offset); assert.deepEqual(c.parts[0], before.parts[0]);
  await tool('scale');
  assert.ok((await page.locator('#gizmo-panel [role=combobox]').textContent()).includes('Part coordinates'));
  await ev(() => window.T.act.select([window.T.item]));
  await tool('rotate');
  await field('Rotate (relative) X', 90);
  const copies = await ev(() => window.T.S.objects[0].instances.map((i) => i.matrix.slice(0, 11).map((v) => Math.round(v * 1000) / 1000 + 0)));
  assert.deepEqual(copies[1], copies[0]);
  await ev(async () => { const { T } = window; for (let i = 0; i < 4; i++) await T.run('edit.undo'); await T.calm(); T.act.select([T.item]); });
  step('parts move and grow in their object; copies turn along');

  // ---- Lay on face
  await tool('flatten');
  c = await copy();
  await page.mouse.click(...await at(128, c.min[1], 10)); await calm();
  const m = await ev(() => window.T.S.objects[0].instances[0].matrix);
  near(Math.abs(m[6]), 1, 1e-3); // its y looks up or down now
  assert.equal(await ev(() => window.T.S.tool), 'flatten');
  await ev(async () => { await window.T.run('edit.undo'); await window.T.calm(); });
  step('Lay on face: a click on a side, the tool stays open');

  // ---- several copies: each one stands on the plate after everything
  const kept = (await copy()).undo, stands = (heights, what) => { for (const [min, max] of heights) { near(min, 0, 1e-3); near(max, heights[0][1], 1e-3); } assert.ok(heights.length > 1, what); };
  const heights = (o = 0) => ev((n) => window.T.S.objects[n].instances.map((i) => [i.min[2], i.max[2]]), o), choose = (...n) => ev((k) => { const o = window.T.S.objects[0]; window.T.act.select(k.map((i) => ({ object: o.id, instance: o.instances[i].id }))); }, n);
  await ev(async () => { const { T } = window; await T.act.scaleBy(1, 1, 1.5); await T.act.addInstances(2, T.item); await T.act.moveBy(0, 50, 0, [{ ...T.item, instance: T.S.objects[0].instances[1].id }]); await T.calm(); });
  await tool('rotate');
  await choose(0); await field('Rotate (relative) X', 30); stands(await heights(), 'one turned');
  await choose(0, 1); await field('Rotate (relative) X', 30); stands(await heights(), 'two turned around their middle');
  await tool('move'); await choose(1); await field('Position Z', 40); stands(await heights(), 'one lifted');
  // the same from a menu or the assistant
  const before3 = await ev(() => window.T.S.es.undo), byAct = (code) => ev(async (c) => { const { T } = window, o = T.S.objects[0]; await new Function('act', 'copies', `return ${c}`)(T.act, o.instances.map((i) => ({ object: o.id, instance: i.id }))); await T.calm(); }, code);
  for (const code of ['act.scaleBy(1, 1, 2, copies.slice(0, 2))', 'act.rotateBy(0, 30, copies.slice(1, 2))', 'act.mirror(2, copies.slice(0, 1))', 'act.moveTo(2, 50, copies.slice(2))']) { await byAct(code); stands(await heights(), code); }
  assert.equal(await ev(() => new Set(window.T.S.objects[0].instances.map((i) => { const m = i.matrix; return Math.sign(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5])); })).size), 1, 'all mirrored');
  await ev(async (n) => { const { T } = window; while (T.S.es.undo > n) await T.run('edit.undo'); await T.calm(); }, before3);
  await tool('flatten'); await choose(0);
  await ev(async () => { const { T } = window; T.stage.cam.face(T.stage.cam.back.set(-0.3, -0.7, 0.65)); T.stage.request(); await T.calm(); });
  const tall = (await heights())[0][1], spotOn = await ev(async () => { // the middle of a side that looks at the viewer
    const { T } = window, { standingPlanes } = await T.load('gizmos/planes.js'), { chosen } = await T.load('gizmos/selection.js'), back = T.stage.cam.back, p = standingPlanes(chosen().items[0].parts).filter((q) => q.normal.dot(back) > 0.5)[0], r = T.stage.canvas.getBoundingClientRect(), m = p.points.reduce((s, q) => s.add(q), p.points[0].clone().set(0, 0, 0)).divideScalar(p.points.length), [x, y] = T.stage.project(m.toArray());
    return [x + r.left, y + r.top];
  });
  await page.mouse.move(...spotOn); await page.mouse.click(...spotOn); await calm();
  stands(await heights(), 'laid on a face: the others too'); assert.notEqual(tall.toFixed(2), (await heights())[0][1].toFixed(2), 'it lies differently now');
  await ev(async (n) => { const { T } = window; while (T.S.es.undo > n) await T.run('edit.undo'); await T.act.addInstances(1, T.item); await T.act.rotateBy(2, 40, [{ ...T.item, instance: T.S.objects[0].instances[1].id }]); await T.calm(); }, kept);
  await choose(0); await tool('cut');
  await page.locator('#gizmo-panel [aria-label="Lower part: Flip"]').click({ force: true });
  await page.locator('#gizmo-panel button', { hasText: 'Perform cut' }).click(); await calm();
  for (const o of [0, 1]) stands(await heights(o), 'halves of two copies');
  const own = await ev(() => window.T.S.objects[1].instances.map((i) => Math.atan2(i.matrix[1], i.matrix[0]) * 180 / Math.PI));
  near(own[0], 0); near(own[1], 40);
  await ev(async (n) => { const { T } = window; while (T.S.es.undo > n) await T.run('edit.undo'); await T.calm(); T.act.select([T.item]); }, kept);
  step('several copies: turned, lifted, laid on a face and cut, each stands on the plate and keeps its own turn');

  await ev(async () => { const { T } = window, { change } = await T.load('core/queue.js'), { engine } = await T.load('core/engine.js'), i = T.S.objects[0].instances[0]; await change('Sink', () => engine.call('transform', { ...T.item, offset: [i.offset[0], i.offset[1], i.offset[2] - 6], drop: false }), { config: false }); await T.calm(); });
  await tool('rotate'); await field('Rotate (relative) Z', 30); near((await copy()).min[2], -6, 1e-3);
  await ev(async () => { const { T } = window, [i] = T.S.objects[0].instances, matrix = [...i.matrix]; matrix[12] += 20; await (await T.load('core/plates.js')).dropCopies('Move Object', [{ ...T.item, plate: i.plate, matrix }]); await T.calm(); }); near((await copy()).min[2], -6, 1e-3);
  await ev(async (n) => { const { T } = window; while (T.S.es.undo > n) await T.run('edit.undo'); await T.calm(); }, kept);
  step('a model a project has sunk into the plate stays sunk');

  // ---- a number and right away the handle
  await tool('move');
  await page.locator('#gizmo-panel .vs-im-number').first().click(); await page.waitForTimeout(60); await page.keyboard.type('135.5');
  const looksAt = await ev(() => JSON.stringify(window.T.stage.cam.back.toArray())), { min: m0, max: m1 } = await copy(), arrow = await at(m1[0] + 20 / await ev(() => window.T.stage.cam.zoom) + 0.5, (m0[1] + m1[1]) / 2, m1[2] / 2);
  await drag(arrow, [arrow[0] + 60, arrow[1]]);
  const put = (await copy()).offset;
  assert.ok(put[0] > 137 && Math.abs(put[1] - (m0[1] + m1[1]) / 2) < 0.01, `the number counts and the arrow goes on from there: ${put}`); assert.equal(await ev(() => JSON.stringify(window.T.stage.cam.back.toArray())), looksAt, 'the camera did not turn');
  await ev(async (n) => { const { T } = window; while (T.S.es.undo > n) await T.run('edit.undo'); await T.calm(); }, kept);
  step('a handle pressed while the engine works is not lost');

  // ---- painting
  await tool('support');
  assert.equal(await value('Brush size'), '1.00');
  const a = await at(120, 118, 6), b = await at(136, 118, 14);
  await drag(a, b, { up: false });
  await g.shot('support');
  await page.mouse.up(); await calm();
  assert.equal((await copy()).painted.support, true);
  const areas = () => ev(async () => Object.fromEntries((await window.T.load('canvas/meshes.js')).meshes.get(window.T.S.objects[0].volumes[0].id).paint.map((l) => [`${l.kind}${l.state}`, l.arrays.indices.length])));
  let now = await areas();
  assert.ok(now.support1 > 0 && !now.support2);
  await drag(await at(120, 118, 14), await at(136, 118, 14), { button: 'right' });
  assert.ok((await areas()).support2 > 0, 'the right button blocks');
  await page.locator('#gizmo-panel [aria-label="Brush size"].vs-im-number').fill('8'); await page.keyboard.press('Enter');
  await drag(a, b, { keys: ['Shift'], steps: 12 });
  now = await areas();
  assert.ok(!now.support1, 'Shift erases');
  await page.locator('#view').focus();
  await page.keyboard.press('f'); await page.mouse.move(...await at(128, 118, 10)); await page.mouse.move(...await at(129, 118, 10));
  await page.mouse.down(); await page.mouse.up(); await calm();
  assert.equal((await areas()).support1, 6, 'the bucket fills one side of a cube: two triangles');
  await page.locator('#gizmo-panel button', { hasText: 'Erase all painting' }).click(); await calm();
  assert.equal((await copy()).painted.support, false);
  await page.keyboard.press('c'); await page.locator('#gizmo-panel [aria-label="Brush size"].vs-im-number').fill('0.6'); await page.keyboard.press('Enter'); await page.locator('#view').focus();
  const [x0, y0] = (await copy()).min, [low, lowEnd] = [await at(x0 + 3, y0, 5), await at(x0 + 16, y0, 5)], halfway = [(low[0] + lowEnd[0]) / 2, (low[1] + lowEnd[1]) / 2];
  await page.mouse.move(...low); await page.mouse.down(); await page.mouse.move(...halfway, { steps: 4 });
  await page.keyboard.down('Control'); for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -100); await page.waitForTimeout(100); await page.keyboard.up('Control');
  await page.mouse.move(...lowEnd, { steps: 4 }); await page.mouse.up(); await calm();
  const high = await ev(async () => { const { positions: p, indices: t } = (await window.T.load('canvas/meshes.js')).meshes.get(window.T.S.objects[0].volumes[0].id).paint.find((l) => l.state === 1).arrays, xs = [...t].map((i) => [p[3 * i], p[3 * i + 2]]), x0 = Math.min(...xs.map((v) => v[0])), of = (list) => { const z = list.map((v) => v[1]); return Math.max(...z) - Math.min(...z); }; return [of(xs.filter((v) => v[0] < x0 + 1)), of(xs)]; });
  assert.ok(high[0] < 2 && high[1] > 4, `what was painted before the wheel keeps its width: ${high}`);
  await page.locator('#gizmo-panel button', { hasText: 'Erase all painting' }).click(); await calm();
  await page.keyboard.press('c');
  await page.locator('#view').focus(); await page.mouse.move(...a);
  const size = Number(await value('Brush size'));
  await page.keyboard.down('Control'); await page.mouse.wheel(0, 100); await page.keyboard.up('Control');
  await page.waitForFunction((s) => Number(document.querySelector('#gizmo-panel .vs-giz-size .vs-im-number').value) < s, size);
  await page.keyboard.down('Alt'); await page.mouse.wheel(0, -100); await page.keyboard.up('Alt');
  await page.waitForFunction(() => document.querySelector('#gizmo-panel').textContent.includes('Reset direction'));
  await page.keyboard.press('Escape');
  assert.equal(await ev(() => window.T.S.tool), 'none');
  await tool('fuzzy');
  await page.locator('.vs-giz-warning button').click(); await calm();
  assert.equal(await ev(() => window.T.S.objects[0].config.fuzzy_skin), 'none');
  await page.locator('.vs-giz-warning').waitFor({ state: 'detached' });
  await drag(a, b);
  assert.equal((await copy()).painted.fuzzy, true);
  await tool('seam');
  await page.locator('#gizmo-panel .vs-im-check', { hasText: 'Vertical' }).click();
  await drag(a, b);
  assert.equal((await copy()).painted.seam, true);
  await ev(async () => { const { T } = window; await (await T.load('core/presets.js')).addFilament(); await T.calm(); T.act.select([T.item]); });
  await tool('color');
  await page.locator('#view').focus(); await page.keyboard.press('2');
  assert.equal(await page.locator('.vs-giz-ink[aria-pressed=true]').textContent(), '2');
  await drag(a, b);
  assert.ok((await areas()).color2 > 0);
  await g.shot('color');
  step('painting: enforce, block, erase, fill, erase all, wheel, section view, fuzzy skin, seam, colours');

  // ---- Cut
  await tool('cut');
  assert.equal(await page.locator('#gizmo-panel .vs-im-number').inputValue(), '10.00');
  await page.locator('#view').focus(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('#gizmo-panel .vs-im-number').inputValue(), '12.00');
  await page.locator('#gizmo-panel .vs-im-number').fill('99'); await page.keyboard.press('Enter');
  assert.equal(await page.locator('#gizmo-panel .vs-im-number').inputValue(), '12.00', 'the plane stays at the model, and the field says so');
  await page.locator('#view').focus();
  const R = Math.sqrt(300), where = (await copy()).offset, ball = await at(where[0], where[1], 12 + R / 2);
  await drag(ball, [ball[0], ball[1] + 25], { up: false });
  assert.match(await g.tip(), /mm \(Object A\)\n.*mm \(Object B\)/);
  await page.mouse.up();
  await page.locator('#gizmo-panel button', { hasText: 'Reset cut' }).click();
  for (const name of ['Upper part: Keep', 'Lower part: Keep']) await page.locator(`#gizmo-panel [aria-label="${name}"]`).click({ force: true });
  assert.ok(await page.locator('.vs-giz-warnings').textContent() === 'Warning: Select at least one object to keep after cutting.');
  assert.ok(await page.locator('#gizmo-panel button', { hasText: 'Perform cut' }).isDisabled());
  for (const name of ['Upper part: Keep', 'Lower part: Keep']) await page.locator(`#gizmo-panel [aria-label="${name}"]`).click({ force: true });
  assert.ok(await page.locator('#gizmo-panel button', { hasText: 'Add connectors' }).isDisabled());
  await g.shot('cut');
  await page.locator('#gizmo-panel button', { hasText: 'Perform cut' }).click(); await calm();
  const halves = await ev(() => window.T.S.objects.map((o) => [o.instances[0].min, o.instances[0].max]));
  assert.equal(halves.length, 2);
  for (const [min, max] of halves) { near(min[2], 0); near(max[2], 10); }
  assert.ok(halves[1][0][0] >= halves[0][1][0], 'side by side');
  assert.equal(await ev(() => window.T.S.tool), 'none');
  step('Cut: arrows, handle, reset, what is kept, two halves beside each other');
  assert.deepEqual(g.problems, []);
  await page.context().close();

  // ---- fingers
  const f = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), touch = await f.page.context().newCDPSession(f.page);
  const send = (type, points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await f.tool('support');
  await f.ev(async () => { window.T.stage.cam.target.z = -12; window.T.stage.request(); await window.T.calm(); }); // above the sheet with the panel
  const s = await f.at(122, 118, 8), e = await f.at(134, 118, 12);
  await send('touchStart', [s]); for (let i = 1; i < 6; i++) await send('touchMove', [[s[0] + ((e[0] - s[0]) * i) / 5, s[1] + ((e[1] - s[1]) * i) / 5]]); await send('touchEnd', []); await f.calm();
  assert.equal((await f.copy()).painted.support, true, 'one finger paints');
  const undo = (await f.copy()).undo;
  await send('touchStart', [s]); await send('touchStart', [s, [s[0] + 60, s[1]]]); await send('touchMove', [s, [s[0] + 90, s[1]]]); await send('touchEnd', []); await f.calm();
  assert.equal((await f.copy()).undo, undo, 'two fingers do not');
  await f.shot('phone');
  for (const t of ['move', 'rotate', 'scale']) { await f.tool(t); assert.ok(await f.ev(() => { const h = document.getElementById('gizmo-panel'); return h.scrollWidth <= h.clientWidth && [...h.querySelectorAll('.vs-giz-unit, .vs-im-number')].every((n) => n.getBoundingClientRect().right <= innerWidth); }), `${t}: units and numbers fit`); }
  assert.deepEqual(f.problems, []);
  step('a phone: one finger paints, two move the view');
} finally { await browser.close(); await server.close(); }
