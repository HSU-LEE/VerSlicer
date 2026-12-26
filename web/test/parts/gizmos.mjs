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
  assert.deepEqual(f.problems, []);
  step('a phone: one finger paints, two move the view');
} finally { await browser.close(); await server.close(); }
