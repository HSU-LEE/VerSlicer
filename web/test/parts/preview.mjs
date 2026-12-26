// The Preview tab: slicing by itself, legend, sliders, windows, plate list, keys, a phone.
//   node test/parts/preview.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { entries } from '../../src/core/archive.js';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), folder = process.argv[2], server = await serve(), browser = await chromium.launch(CHROMIUM), errors = [];
const step = (name) => console.log(`✓ ${name}`);
async function open(options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', ...options })).newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  const run = (code, arg) => page.evaluate(async ([code, arg]) => {
    const load = (path) => import(`/src/${path}`), { state: S } = window.verslicer, { run } = await load('core/actions-registry.js'), { now } = await load('preview/current.js');
    return new Function('S', 'run', 'load', 'now', 'arg', `return (async () => { ${code} })()`)(S, run, load, now, arg);
  }, [code, arg]);
  await run("const p = S.printers.find((x) => x.model === 'Bambu Lab P1S'); await (await load('core/presets.js')).choosePrinter(p.vendor, p.model); await run('shape.cube');");
  const calm = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => window.verslicer.state.idle, null, { timeout: 90_000 }); await page.waitForTimeout(150); };
  await calm();
  return { page, run, calm, picture: (name) => folder && page.screenshot({ path: `${folder}/preview-${name}.png` }) };
}
try {
  const { page, run, calm, picture } = await open(), legend = page.locator('.vs-pv-legend'), layers = () => run('return [S.preview.low, S.preview.high]'), at = () => run('return S.preview.step');
  await run("await run('tab.toggle')"); await calm();
  assert.ok(await run('return Boolean(now.paths)'), 'opening the tab slices');
  await run("while (!now.paths.gcode) await new Promise((r) => setTimeout(r, 50))");
  assert.equal(await legend.isVisible(), true);
  assert.match(await legend.innerText(), /Slicing results[\s\S]*Outer wall[\s\S]*Total time:/);
  step('opening Preview slices and shows the legend');

  await page.locator('.vs-pv-combo').click();
  assert.equal(await page.locator('.vs-pv-list [role=option]').count(), 16);
  await page.getByRole('option', { name: 'Speed', exact: true }).click();
  assert.match(await legend.innerText(), /Speed \(mm\/s\)[\s\S]*Travel[\s\S]*Time Estimation/);
  for (const type of await run("return (await load('preview/data.js')).TYPES.map((t) => t.id)")) { await run("(await load('preview/current.js')).setType(arg)", type); assert.ok(await legend.locator('.vs-pv-title').count(), type); }
  await run("(await load('preview/current.js')).setType('FeatureType')");
  await legend.locator('[data-row="2"]').click();
  assert.equal(await legend.locator('[data-row="2"]').getAttribute('aria-checked'), 'false');
  await legend.locator('[data-row="2"]').click();
  await legend.locator('[data-row="travel"]').click();
  assert.equal(await run("return S.preview.options.has('travel')"), true);
  await legend.locator('[data-row="travel"]').click();
  step('16 view types; eyes hide and show');

  const [, top] = await layers(), last = await run('return now.zs.length - 1');
  assert.equal(top, last);
  const box = await page.locator('.vs-pv-layers').boundingBox(), x = box.x + box.width - 20;
  await page.mouse.click(x, box.y + box.height / 2);
  const [, middle] = await layers();
  assert.ok(Math.abs(middle - last / 2) < last * 0.05, `${middle} of ${last}`);
  await page.locator('.vs-pv-low').focus(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Shift+ArrowUp');
  assert.deepEqual(await layers(), [6, middle]);
  await page.locator('.vs-pv-one').click();
  assert.deepEqual(await layers(), [middle, middle]);
  await page.locator('.vs-pv-one').click();
  assert.deepEqual(await layers(), [0, last]);
  await page.locator('#view').focus(); await page.keyboard.press('Shift+G');
  await page.keyboard.type('9999'); assert.equal(await page.locator('.vs-pv-ok').isDisabled(), true);
  await page.keyboard.press('Escape'); assert.equal(await page.locator('.vs-pv-ask').count(), 0);
  await page.keyboard.press('Shift+G'); await page.keyboard.type('5'); await page.keyboard.press('Enter');
  assert.deepEqual(await layers(), [4, last], 'the thumb used last is the active one');
  step('layers: both thumbs, one layer, Jump to layer');

  await page.locator('#view').focus();
  await page.keyboard.press('Home'); assert.equal(await at(), 0);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowRight'); assert.equal(await at(), 6);
  await page.locator('.vs-pv-position').waitFor();
  await page.keyboard.press('c'); await page.locator('.vs-pv-code .vs-pv-now').waitFor();
  assert.equal(await page.locator('.vs-pv-now span').first().innerText(), String(await run('return now.paths.moves.line[now.steps.ends[S.preview.step]]')));
  await page.locator('.vs-pv-position .vs-pv-tool').click();
  assert.equal(await page.locator('.vs-pv-properties dt').count(), 13);
  await page.keyboard.press('Tab'); await page.locator('.vs-pv-speed button').click(); await page.locator('.vs-pv-profile svg').waitFor();
  await picture('windows');
  await page.locator('#view').focus(); await page.keyboard.press('End'); assert.equal(await at(), await run('return now.steps.ends.length - 1'));
  step('moves: keys, position, speed profile, G-code');

  // The mouse takes no keys away from the view: after an eye, the list of types, a slider and a button they do the same.
  await run("(await load('preview/current.js')).setLayers(0, 50)"); await legend.locator('[data-row="2"]').click(); await legend.locator('[data-row="2"]').click(); await run("(await load('preview/current.js')).setActive('high')");
  await page.keyboard.press('ArrowUp'); assert.deepEqual(await layers(), [0, 51]);
  await page.locator('.vs-pv-combo').click(); await page.getByRole('option', { name: 'Line Type', exact: true }).click(); await page.keyboard.press('ArrowUp');
  assert.deepEqual([await layers(), await page.locator('.vs-pv-list').count()], [[0, 52], 0]);
  await page.locator('.vs-pv-moves').click({ position: { x: 100, y: 18 } }); await page.keyboard.press('ArrowUp'); assert.deepEqual(await layers(), [0, 53]);
  await page.locator('.vs-pv-one').click(); await page.keyboard.press('l'); assert.equal(await run('return S.preview.one'), false);
  step('keys work after the mouse was used');

  // What happens at a layer: menu on the plus, ticks, bands, the old result stays on show, and the new G-code has it.
  const setTop = (n) => run("(await load('preview/current.js')).setLayers(0, arg - 1)", n), ticks = () => run("return now.ticks.map((t) => [t.layer + 1, t.type, t.extruder, t.extra])");
  const menu = async () => { const b = await page.locator('.vs-pv-high i').first().boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' }); await page.locator('.vs-pv-menu').first().waitFor(); };
  const offered = () => page.getByRole('menuitem').allInnerTexts();
  await setTop(60); await menu();
  assert.deepEqual(await offered(), ['Add Pause', 'Add Custom G-code', 'Jump to layer']);
  await page.getByRole('menuitem', { name: 'Add Pause' }).click(); await calm();
  assert.deepEqual([await ticks(), await run('return S.results[0].stale'), await legend.isVisible(), await page.locator('.vs-pv-unsliced').count()], [[[60, 'pause', 1, '']], true, true, 1], 'the paths stay, but have to be sliced again');
  assert.match(await legend.innerText(), /Custom G-code\s+Layer\s+Time\s+Pause\s+60\s+\d+m\d+s/);
  assert.equal(await page.locator('.vs-pv-tick b').innerText(), 'Pause');
  await setTop(40); await menu(); await page.getByRole('menuitem', { name: 'Add Custom G-code' }).click();
  assert.equal(await page.locator('.vs-pv-ok').isDisabled(), true);
  await page.keyboard.type('M117 one'); await page.keyboard.press('Enter'); await page.keyboard.type('M118 two'); await page.locator('.vs-pv-ok').click(); await calm();
  await menu(); assert.deepEqual(await offered(), ['Edit Custom G-code', 'Delete Custom G-code']);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.equal(await page.locator('.vs-pv-ask textarea').inputValue(), 'M117 one\nM118 two');
  await page.keyboard.press('End'); await page.keyboard.type('!'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await calm();
  assert.deepEqual(await ticks(), [[40, 'custom', 1, 'M117 one\nM118 two!'], [60, 'pause', 1, '']]);
  step('pause and own G-code at a layer, edited');

  await run("await (await load('core/presets.js')).setFilamentCount(2)"); await calm();
  assert.equal(await legend.isVisible(), false, 'another change takes the old paths away');
  await run("await run('slice.plate')"); await calm(); await run("while (!now.ticks.length) await new Promise((r) => setTimeout(r, 50))");
  assert.equal((await ticks()).length, 2);
  await setTop(20); await menu(); await page.getByRole('menuitem', { name: 'Change Filament' }).hover(); await page.getByRole('menuitem', { name: 'Filament 2' }).click(); await calm();
  assert.equal(await page.locator('.vs-pv-band').count(), 2);
  await picture('ticks');
  await run("await run('slice.plate')"); await calm();
  const found = await run("const text = new TextDecoder().decode(await S.results[0].gcode()).split('EXECUTABLE_BLOCK_START')[1].split('\\n'), at = {}; let z = 0; for (const l of text) { z = Number(/^; Z_HEIGHT: ([\\d.]+)/.exec(l)?.[1] ?? z); if (z > 1 && l === 'T1') at.tool ??= z; if (l === 'M118 two!') at.own ??= z; if (l.startsWith('M400 U1')) at.pause ??= z; } return at");
  assert.deepEqual(Object.fromEntries(Object.entries(found).map(([k, z]) => [k, Math.round(z / 0.2)])), { tool: 20, own: 40, pause: 60 }, 'each at the start of its layer');
  assert.equal(await run('return S.preview.type'), 'ColorPrint');
  assert.match(await legend.innerText(), /Filament\s+Model\s+Flushed\s+Tower\s+Total[\s\S]*Tool Change\s+20/);
  step('filament change, bands, and all of it in the new G-code');

  const kept = await ticks(), line = await page.locator('.vs-pv-tick[data-layer="59"]').boundingBox();
  await page.mouse.move(line.x + 12, line.y); assert.match(await page.locator('.vs-pv-tip').innerText(), /Pause: "/);
  await page.mouse.click(line.x + 12, line.y); assert.deepEqual(await layers(), [0, 59], 'a click on a tick goes there');
  await page.mouse.click(line.x + 14, line.y); await calm(); // now the picture there deletes it
  assert.equal((await ticks()).length, 2);
  await run("await (await load('core/history.js')).undo()"); await calm(); await run("await run('slice.plate')"); await calm(); await run("while (!now.ticks.length) await new Promise((r) => setTimeout(r, 50))");
  assert.deepEqual(await ticks(), kept, 'Undo brings it back');
  const file = await run("return Array.from(await (await load('core/engine.js')).engine.send('exportFile', { command: 'export_3mf', path: '/work/t.3mf', args: { gcode: false } }))");
  await run("(await load('core/history.js')).clean(); await (await load('core/files.js')).openProject(new File([new Uint8Array(arg)], 'ticks.3mf'))", file); await calm();
  await run("await run('slice.plate')"); await calm(); await run("while (!now.ticks.length) await new Promise((r) => setTimeout(r, 50))");
  assert.deepEqual((await ticks()).map((x) => x.slice(0, 3)), kept.map((x) => x.slice(0, 3)), 'the project keeps them');
  await run("await (await load('core/options.js')).applyOptions([{ scope: 'print', key: 'print_sequence', to: 'by object' }]); await run('slice.plate')"); await calm();
  assert.deepEqual([await ticks(), await run('return S.plateInfo[0].gcodes')], [[], 0], 'one model after the other: no common layers');
  await menu(); assert.equal(await page.getByRole('menuitem', { name: 'Add Pause' }).getAttribute('aria-disabled'), 'true'); await page.keyboard.press('Escape');
  await run("await (await load('core/options.js')).applyOptions([{ scope: 'print', key: 'print_sequence', to: 'by layer' }]); await (await load('core/presets.js')).setFilamentCount(1); await run('slice.plate')"); await calm();
  step('ticks: hover, jump, delete, undo, project, by object');

  await setTop(3);
  assert.equal(await run("return (await load('core/actions-registry.js')).isEnabled('export.toolpaths')"), true);
  const [packed] = await Promise.all([page.waitForEvent('download'), run("await run('export.toolpaths')")]), inside = entries(readFileSync(await packed.path()));
  const [obj, mtl] = await Promise.all(inside.map(async (f) => new TextDecoder().decode(await f.read())));
  assert.deepEqual([packed.suggestedFilename().split('.').pop(), inside.map((f) => f.name.split('.').pop())], ['zip', ['obj', 'mtl']]);
  const v = [...obj.matchAll(/^v (\S+) (\S+) (\S+)$/gm)].map((m) => m.slice(1).map(Number)), faces = [...obj.matchAll(/^f (\d+)\/\/\d+ (\d+)\/\/\d+ (\d+)\/\/\d+$/gm)].map((m) => m.slice(1).map((n) => v[n - 1]));
  const volume = faces.reduce((n, [a, b, c]) => n + (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
  const wanted = await run("const s = now.paths.segments; let n = 0; for (let k = 0; k < s.count && s.move[k] < now.paths.start[3]; k++) n += Math.hypot(s.b[3 * k] - s.a[3 * k], s.b[3 * k + 1] - s.a[3 * k + 1], s.b[3 * k + 2] - s.a[3 * k + 2]) * s.size[2 * k] * s.size[2 * k + 1] / 2; return n");
  assert.ok(Math.abs(volume / wanted - 1) < 0.05, `closed beads that face outwards: ${volume} of ${wanted} mm³`);
  assert.ok((mtl.match(/^newmtl/gm) ?? []).length > 1 && obj.includes(`mtllib ./${inside[1].name}`));
  step('toolpaths as OBJ');

  await run("await run('plate.add'); await (await load('core/plates.js')).selectPlate(1); await run('shape.cylinder');"); await calm();
  await run("run('slice.all')"); await page.waitForFunction(() => window.verslicer.state.preview.stats, null, { timeout: 90_000 }); // the button at the top ends with the statistics as well
  await page.locator('[data-plate="0"]').click(); await calm();
  await run("await (await load('core/options.js')).applyOptions([{ scope: 'printer', key: 'time_cost', to: '3600' }])"); await calm();
  await page.locator('[data-plate="all"]').click(); await page.waitForTimeout(200);
  await page.waitForFunction(() => window.verslicer.state.preview.stats, null, { timeout: 90_000 });
  assert.match(await page.locator('.vs-pv-stats').innerText(), /Total time:[\s\S]*Total cost:/);
  const [paid, seconds] = await run('return [\'cost\', \'time\'].map((k) => Object.values(S.results).reduce((n, { summary: r }) => n + r[k], 0))');
  assert.ok(paid > seconds && (await page.locator('.vs-pv-stats').innerText()).includes(paid.toFixed(2)), 'the time of the printer costs, too');
  assert.equal(await legend.isVisible(), false);
  await picture('all');
  await page.locator('[data-plate="0"]').click(); await calm();
  assert.equal(await legend.isVisible(), true);
  await run("await (await load('core/options.js')).applyOptions([{ scope: 'print', key: 'wall_loops', to: 4 }])"); await calm();
  assert.equal(await legend.isVisible(), false, 'an old result disappears');
  assert.equal(await page.locator('.vs-pv-unsliced').count(), 2);
  step('plate list, statistics of all plates, old results go');
  await page.context().close();

  // Variable layer height: the bar at the right edge of Prepare, and the layers of the G-code.
  const tool = await open(), { page: q } = tool, profile = () => tool.run("const p = await (await load('core/layer-profile.js')).readProfile(S.objects[0].id); return { ...p, count: p.layers.length }"), steps = () => tool.run('return S.es.undo');
  await tool.run("const a = await load('core/actions.js'); a.select(a.everything())");
  await q.locator('.vs-cv-tool[data-action="tool.layer_height"]').click(); await tool.calm();
  assert.equal(await q.locator('.vs-cv-tool[data-action="add.models"]').getAttribute('aria-disabled'), 'true', 'the rest of the strip waits');
  const strip = await q.locator('.vs-giz-layers').boundingBox(), view = await q.locator('#view').boundingBox(), usual = await profile(), before = await steps();
  assert.deepEqual([strip.width, strip.height, Math.round(strip.x + strip.width)], [70, view.height, Math.round(view.x + view.width)]);
  await q.mouse.click(view.x + 60, view.y + 300); assert.equal(await tool.run('return S.tool'), 'layer_height', 'a click beside the model does not close it');
  assert.equal(await tool.run("return (await load('core/actions-registry.js')).isEnabled('tool.cut')"), false, 'no Cut meanwhile');
  const atHalf = [strip.x + 30, strip.y + strip.height / 2], half = usual.height / 2, heightAt = async (z) => tool.run("return (await load('gizmos/layer-height.js')).heightAt(arg[0], arg[1])", [z, (await profile()).profile]);
  await q.mouse.move(...atHalf); assert.equal(await q.locator('.vs-tooltip-canvas').innerText(), '0.200');
  await q.mouse.down(); await q.waitForTimeout(900); await q.mouse.up(); await tool.calm();
  const thin = await heightAt(half);
  assert.ok(thin < 0.19 && await steps() === before + 1, `thinner while it is held, one step of undo: ${thin}`);
  assert.ok(Math.abs(await heightAt(half - 5) - 0.2) < 1e-3, 'only around the pointer');
  assert.equal(await tool.run('return S.objects[0].variable_height'), true);
  await q.mouse.down({ button: 'right' }); await q.waitForTimeout(1500); await q.mouse.up({ button: 'right' }); await tool.calm();
  assert.ok(await heightAt(half) > thin, 'the right button makes it thicker');
  await q.mouse.wheel(0, -100); await q.mouse.wheel(0, -100); await q.waitForTimeout(100);
  await tool.picture('layer-height');
  await q.locator('.vs-giz-layers').focus(); await q.keyboard.press('ArrowUp'); await q.keyboard.down('Enter'); await q.waitForTimeout(500); await q.keyboard.up('Enter'); await tool.calm();
  assert.equal(await steps(), before + 3, 'the keyboard does it, too');
  await tool.run("await (await load('core/history.js')).undo()"); await tool.run("await (await load('core/history.js')).undo()"); await tool.calm();
  assert.ok(Math.abs(await heightAt(half) - thin) < 1e-6 && await tool.run('return S.tool') === 'layer_height', 'Undo, with the tool open');
  await q.locator('.vs-giz-heights').getByRole('button', { name: 'Smooth', exact: true }).click(); await tool.calm(); assert.ok(await heightAt(half) > thin);
  await q.locator('.vs-giz-heights').getByRole('button', { name: 'Reset', exact: true }).click(); await tool.calm(); assert.equal((await profile()).variable, false);
  await tool.run("await run('handy.benchy')"); await tool.calm(); await tool.run("const a = await load('core/actions.js'); a.select([{ object: S.objects[1].id, instance: S.objects[1].instances[0].id }])"); await tool.calm();
  await q.locator('.vs-giz-heights').getByRole('button', { name: 'Adaptive', exact: true }).click(); await tool.calm();
  const fine = await tool.run("const p = await (await load('core/layer-profile.js')).readProfile(S.objects[1].id); return p.layers.length");
  assert.ok(fine > 260, `${fine} layers instead of 240`);
  await q.locator('.vs-cv-tool[data-action="tool.layer_height"]').click(); assert.equal(await q.locator('.vs-giz-layers').count(), 0);
  await tool.run("const a = await load('core/actions.js'); await a.remove([{ object: S.objects[0].id, instance: S.objects[0].instances[0].id }]); await run('slice.plate')"); await tool.calm();
  assert.ok(await tool.run('return new Set((S.results[0].summary, [...now.zs].map((z, k, all) => (z - (all[k - 1] ?? 0)).toFixed(2)))).size') > 5, 'layers of different height in the G-code');
  step('variable layer height');

  // A G-code file that is only looked at: what it says about itself, no menu, no plates.
  const sliced = await tool.run('return new TextDecoder().decode(await S.results[0].gcode())');
  await tool.run("(await load('core/history.js')).clean(); await (await load('core/files.js')).addFiles([new File([arg], 'x.gcode')])", sliced); await tool.calm();
  await q.locator('.vs-pv-legend').waitFor();
  assert.match(await q.locator('.vs-pv-legend').innerText(), /Settings\s+Printer:\s+Bambu Lab P1S 0\.4 nozzle\s+Print settings:/);
  assert.equal(await q.locator('.vs-pv-plates').isVisible(), false);
  const knob = await q.locator('.vs-pv-high i').first().boundingBox();
  await q.mouse.click(knob.x + 7, knob.y + 7, { button: 'right' }); await q.waitForTimeout(100); assert.equal(await q.locator('.vs-pv-menu').count(), 0);
  step('a G-code file');
  await q.context().close();

  const small = await open({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', isMobile: true, hasTouch: true });
  await small.run("await run('tab.toggle')"); await small.calm();
  assert.equal(await small.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await small.page.locator('.vs-pv-legend .vs-pv-tool').first().tap();
  assert.match(await small.page.locator('.vs-pv-legend').innerText(), /외벽/);
  await small.picture('phone');
  await small.page.locator('.vs-pv-legend .vs-pv-tool').nth(1).tap(); // the G-code takes the place of the sheet and leaves the bar free
  await small.page.locator('.vs-pv-code .vs-pv-now').waitFor();
  const [code, bar] = [await small.page.locator('.vs-pv-code').boundingBox(), await small.page.locator('.vs-pv-legend').boundingBox()];
  assert.ok(code.y + code.height <= bar.y, `G-code to ${code.y + code.height}, bar from ${bar.y}`);
  await small.page.locator('.vs-pv-legend .vs-pv-tool').nth(1).tap();
  await small.page.locator('.vs-pv-code').waitFor({ state: 'hidden' });
  await small.run("const c = await load('preview/current.js'); c.setStep(3); c.unfold('unfolded')");
  assert.equal(await small.page.locator('.vs-pv-position dl').isVisible(), true);
  assert.equal(await small.page.locator('.vs-pv-speed button').isVisible(), false, 'no button for a window there is no room for');
  const finger = await small.page.context().newCDPSession(small.page), touch = (type, x, y) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const ball = await small.page.locator('.vs-pv-high i').first().boundingBox(), hold = async (x, y, ms) => { await touch('touchStart', x, y); await small.page.waitForTimeout(ms); await touch('touchEnd'); };
  await small.run("(await load('preview/current.js')).unfold('unfolded')"); // out of the way
  await hold(ball.x + 7, ball.y + 7, 700);
  const rows = small.page.getByRole('menuitem'); await rows.first().waitFor();
  assert.ok((await rows.first().boundingBox()).height >= 44);
  await rows.first().tap(); await small.calm();
  assert.deepEqual(await small.run('return now.ticks.map((t) => t.type)'), ['pause'], 'a long press opens the menu');
  const sheet = await small.page.locator('.vs-pv-legend').boundingBox();
  assert.ok(sheet.x >= 0 && sheet.x + sheet.width <= 390);
  await hold(ball.x + 7 + 14, ball.y + 7, 40); await small.calm();
  assert.equal(await small.run('return now.ticks.length'), 0, 'the picture beside the thumb deletes it');
  await small.run("await run('tab.toggle'); const a = await load('core/actions.js'); a.select(a.everything()); await run('tool.layer_height')"); await small.calm();
  const edge = await small.page.locator('.vs-giz-layers').boundingBox(), sheetTop = (await small.page.locator('#gizmo-panel').boundingBox()).y;
  assert.ok(edge.height > 150 && edge.y + edge.height <= sheetTop + 1, 'the bar ends above the sheet');
  await small.page.locator('.vs-giz-heights .vs-im-tool').nth(1).tap(); // Remove detail
  await hold(edge.x + 35, edge.y + edge.height / 2, 700); await small.calm();
  assert.ok(await small.run("const p = (await (await load('core/layer-profile.js')).readProfile(S.objects[0].id)).profile; return Math.max(...p.filter((_, k) => k % 2))") > 0.205, 'a finger edits with what was chosen');
  await small.picture('phone-layers');
  await small.run("await run('tool.layer_height'); await run('tab.toggle')"); await small.calm();
  await small.page.setViewportSize({ width: 844, height: 390 }); await small.page.waitForTimeout(200);
  const [a, b] = [await small.page.locator('.vs-pv-high i').boundingBox(), await small.page.locator('.vs-pv-low i').boundingBox()];
  assert.ok(b.y - a.y > 80, `the layer slider is ${b.y - a.y} px high on a phone on its side`);
  step('phone');
  assert.deepEqual(errors, []);
} finally { await browser.close(); await server.close(); }
