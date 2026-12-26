// The settings in a real page: node test/parts/settings.mjs [pictures/]   about 40 s
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), out = process.argv[2], server = await serve(), browser = await chromium.launch(CHROMIUM);
const step = (text) => console.log(`ok ${text}`);
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage(), problems = [];
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  const S = (code) => page.evaluate(`((S) => (${code}))(window.verslicer.state)`), idle = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => window.verslicer.state.idle, null, { timeout: 60_000 }); };
  const load = (file, code) => page.evaluate(([f, c]) => import(`/src/${f}`).then((m) => new Function('m', 'S', `return (async () => { ${c} })()`)(m, window.verslicer.state)), [file, code]);
  const picture = (name) => out && page.screenshot({ path: path.join(out, `settings-${name}.png`) });
  await load('core/presets.js', "await m.choosePrinter('BBL', 'Bambu Lab P1S')"); await load('core/actions-registry.js', "await m.run('shape.cube')"); await idle();

  const side = page.locator('.vs-side-pages'), win = page.locator('.vs-set-window'), line = (key, box = side) => box.locator(`.vs-set-line[data-line="${key}"]`), tab = (name, box = side) => box.locator('.vs-tab', { hasText: name }).click();
  const button = (id) => page.locator(`.vs-dialog-layer:last-child [data-button="${id}"]`).click(), type = async (field, text) => { await field.locator('input').fill(text); await page.keyboard.press('Enter'); await page.waitForTimeout(150); };

  assert.deepEqual(await side.locator('.vs-tab').allTextContents(), ['Quality', 'Strength', 'Speed', 'Support', 'Multimaterial', 'Others']);
  await tab('Strength'); await line('wall_loops').locator('.vs-spin-half').first().click(); await idle();
  assert.equal(await S('S.cfg.print.wall_loops'), '3');
  assert.ok(await line('wall_loops').locator('.vs-set-label.vs-changed').isVisible()); assert.ok(await side.locator('.vs-tab.vs-changed', { hasText: 'Strength' }).isVisible());
  await picture('changed');
  await line('wall_loops').locator('.vs-set-reset').click(); await idle();
  assert.equal(await S('S.es.dirty.print.changed.length'), 0);
  step('a value, its colour, its arrow');

  await type(line('sparse_infill_density'), 'abc'); assert.match(await page.locator('.vs-ask-text').textContent(), /Invalid numeric/); await button('ok');
  assert.equal(await line('sparse_infill_density').locator('input').inputValue(), '15');
  await type(line('sparse_infill_density'), '0'); await idle();
  assert.equal(await line('sparse_infill_pattern').isVisible(), false, 'without infill its pattern is hidden');
  await line('alternate_extra_wall').locator('input').click(); await page.locator('.vs-ask').waitFor(); await button('no'); await idle();
  assert.equal(await S('S.cfg.print.alternate_extra_wall'), '0');
  step('wrong text, hidden lines, questions');

  await page.locator('[data-control=preset-print]').click(); await page.locator('.vs-list-row', { hasText: '0.20mm Strength' }).click(); await page.locator('.vs-dlg-changes-row').first().waitFor();
  await picture('unsaved'); await button('transfer'); await idle();
  assert.deepEqual(await S('[S.es.print.startsWith("0.20mm Strength"), S.cfg.print.sparse_infill_density]'), [true, '0%']);
  await page.locator('[data-control=preset-undo]').click(); await idle();
  assert.equal(await S('S.es.dirty.print.changed.length'), 0);
  await line('wall_loops').locator('.vs-spin-half').first().click(); await idle(); await page.locator('[data-control=preset-save]').click();
  const name = page.locator('.vs-dlg-save input[type=text]'); await name.fill('a/b'); assert.ok(await page.locator('.vs-dlg-save [data-button=ok]').isDisabled()); await name.fill('My process'); await button('ok'); await idle();
  assert.equal(await S('S.es.print'), 'My process');
  await page.locator('[data-control=preset-delete]').click(); await button('yes'); await idle();
  assert.match(await S('S.es.print'), /0.20mm Strength/);
  step('transfer, reset, save, delete');

  await page.locator('[data-control=preset-search]').click(); await page.keyboard.type('seam pos'); await page.locator('.vs-set-hit').first().click(); await page.waitForTimeout(100);
  assert.equal(await side.locator('.vs-tab[aria-selected=true]').textContent(), 'Quality'); await line('seam_position').locator('.vs-set-lit').waitFor();
  step('search');

  await load('core/actions.js', 'm.select([{ object: S.objects[0].id, instance: S.objects[0].instances[0].id }]); S.scope = "objects"; (await import("/src/core/bus.js")).emit("state")'); await page.waitForTimeout(100);
  assert.equal(await side.locator('.vs-tab').first().textContent(), 'Frequent');
  await line('enable_support').locator('input').click(); await idle();
  assert.equal(await S('S.objects[0].config.enable_support'), '1'); await picture('object');
  await line('enable_support').locator('.vs-set-reset').click(); await idle(); assert.equal(await S('"enable_support" in S.objects[0].config'), false);
  await load('core/bus.js', 'S.scope = "global"; m.emit("state")');
  step('settings of an object');

  load('settings/window.js', "return m.openWindow('filament')").catch(() => {}); await win.waitFor();
  assert.deepEqual(await win.locator('.vs-tab').allTextContents(), ['Filament', 'Cooling', 'Setting Overrides', 'Advanced', 'Multimaterial', 'Dependencies', 'Notes']);
  await tab('Setting Overrides', win); await line('filament_retraction_length', win).locator('.vs-set-override input').click(); await idle();
  assert.deepEqual(await S('S.cfg.filament.filament_retraction_length'), ['0.8', 'nil'], 'only the nozzle that is chosen'); await picture('overrides');
  await tab('Advanced', win); await win.locator('.vs-set-tools .vs-icon-button:not(.vs-set-reset)').first().click(); await page.locator('.vs-dlg-code-search input').fill('layer_num'); await page.locator('.vs-dlg-code-tree .vs-tree-row', { hasText: 'layer_num' }).last().dblclick(); await picture('gcode'); await button('ok'); await idle();
  assert.match(await S('S.cfg.filament.filament_start_gcode[0]'), /\nlayer_num$/);
  await tab('Multimaterial', win); await line('filament_ramming_parameters', win).locator('.vs-button').click(); await page.locator('.vs-ask').waitFor(); await button('ok'); assert.equal(await page.locator('.vs-dlg-ram-point').count(), 6); await picture('ramming'); await page.keyboard.press('Escape');
  await page.keyboard.press('Escape'); await win.waitFor({ state: 'detached' });
  step('Material settings');

  load('settings/window.js', "return m.openWindow('printer')").catch(() => {}); await win.waitFor(); await line('printable_area', win).locator('.vs-button').click(); await page.locator('.vs-dlg-bed-view').waitFor(); await picture('bed');
  await page.locator('.vs-dlg-bed .vs-dlg-bed-row input').first().fill('200'); await page.keyboard.press('Tab'); await button('ok'); await idle();
  assert.deepEqual(await S('S.cfg.printer.printable_area'), ['0x0', '200x0', '200x256', '0x256']); await page.keyboard.press('Escape'); await win.waitFor({ state: 'detached' });
  load('settings/window.js', "return m.openWindow('printer')").catch(() => {}); await win.waitFor(); await page.keyboard.press('Escape'); await win.waitFor({ state: 'detached' }); // also when nothing in it was clicked
  step('Printer settings');

  await page.locator('[data-control=compare]').click(); await page.locator('.vs-dlg-diff-pair').nth(2).locator('.vs-combo').nth(1).click(); await page.locator('.vs-list-row', { hasText: '0.20mm Standard' }).click();
  assert.ok(await page.locator('.vs-dlg-diff-row[data-id="print/wall_loops"]').isVisible()); await page.locator('.vs-dlg-diff-foot input').check(); await picture('compare');
  await page.locator('.vs-dlg-diff-foot .vs-button').first().click(); await idle();
  assert.deepEqual(await S('[S.es.print.startsWith("0.20mm Standard"), S.cfg.print.wall_loops, S.es.dirty.print.changed.length > 0]'), [true, '6', true]);
  step('compare and transfer');

  // ---- odd orders and other printers
  await page.locator('[data-control=preset-undo]').click(); await idle(); await tab('Quality');
  const thin = line('precise_outer_wall').locator('input'), before = await thin.isChecked(); await thin.dblclick(); await idle();
  assert.deepEqual([await thin.isChecked(), await S('S.es.dirty.print.changed.length')], [before, 0], 'on and off at once');
  await tab('Strength'); const loops = Number(await S('S.cfg.print.wall_loops')), half = async (n) => { const b = await line('wall_loops').locator('.vs-spin-half').nth(n).boundingBox(); return () => page.mouse.click(b.x + 3, b.y + 3); }, up = await half(0), down = await half(1);
  await up(); await up(); await down(); await idle(); assert.equal(Number(await S('S.cfg.print.wall_loops')), loops + 1, 'up, up, down');
  await tab('Others'); const scripts = side.locator('textarea[data-key=post_process]'); await scripts.fill('one\ntwo'); await scripts.blur(); await idle(); assert.deepEqual(await S('S.cfg.print.post_process'), ['one', 'two']);
  await side.locator('.vs-set-block:has([data-key=post_process]) .vs-set-reset').click(); await idle(); assert.deepEqual(await S('S.cfg.print.post_process'), []);
  await scripts.fill('one'); await scripts.blur(); await idle(); await scripts.fill(''); await scripts.blur(); await idle(); assert.deepEqual(await S('S.cfg.print.post_process'), []);
  await page.locator('[data-control=preset-undo]').click(); await idle();
  step('fast clicks count, scripts go back');

  await load('settings/window.js', "m.openWindow('filament'); m.openWindow('printer'); await new Promise((r) => setTimeout(r, 200)); m.openWindow('printer', 'Notes')"); assert.equal(await win.count(), 1); assert.equal(await win.locator('.vs-tab[aria-selected=true]').textContent(), 'Notes');
  await tab('Basic information', win); await type(line('printable_height', win), '200'); await idle(); await line('printable_height', win).locator('.vs-set-reset').click(); await idle(); await page.keyboard.press('Escape'); await win.waitFor({ state: 'detached' });
  step('one window at a time, Esc also after an arrow');

  const wrong = () => load('dialogs/compare.js', `const { places } = await import('/src/dialogs/unsaved.js'), { sameValue } = await import('/src/words.js'), out = [];
    for (const scope of ['printer', 'filament', 'print']) for (const key of Object.keys(places(scope))) { const now = S.base[scope][key]; if (now === undefined || !(key in S.defs) || /^compatible_|^extruder_printable/.test(key)) continue;
      const a = [m.presetValue(scope, scope === 'printer' ? S.es.printer.name : S.es[scope], key)].flat(), b = [now].flat(); if (!Array.from({ length: Math.max(a.length, b.length) }).every((_, i) => sameValue(a[i] ?? a[0], b[i] ?? b[0]))) out.push(key + ': ' + a + ' | ' + b); } return out;`);
  assert.deepEqual(await wrong(), [], 'the profiles say what the engine says');
  await load('core/presets.js', "await m.choosePrinter('BBL', 'Bambu Lab H2D')"); await idle(); assert.deepEqual(await wrong(), []);
  load('settings/window.js', "return m.openWindow('printer', 'Extruder 1')").catch(() => {}); await win.waitFor(); await type(line('nozzle_diameter', win), '0.6'); await button('yes'); await idle(); assert.deepEqual(await S('S.cfg.printer.nozzle_diameter'), ['0.6', '0.6']);
  await line('nozzle_diameter', win).locator('.vs-set-reset').click(); await idle(); assert.deepEqual(await S('S.cfg.printer.nozzle_diameter'), ['0.4', '0.4'], 'nozzles that must be alike go back together'); await page.keyboard.press('Escape'); await win.waitFor({ state: 'detached' });
  await page.locator('[data-control=compare]').click(); await page.locator('.vs-dlg-compare .vs-check').first().click(); await page.locator('.vs-dlg-diff-pair .vs-combo').nth(1).click(); await page.locator('.vs-list-row', { hasText: 'Bambu Lab P1S 0.4 nozzle' }).click(); await page.locator('.vs-dlg-diff-foot input').check();
  await page.locator('.vs-dlg-diff-foot .vs-button').first().click(); await page.waitForTimeout(500); await idle();
  assert.deepEqual(await S('[S.es.printer.model, S.cfg.printer.nozzle_volume.length, S.cfg.printer.extruder_offset.length, S.cfg.printer.printable_area[2]]'), ['Bambu Lab P1S', 2, 1, '350x320'], 'as many values as this printer has nozzles');
  step('compare across printers, nozzles that must be alike');

  await load('core/presets.js', "await m.choosePrinter('Prusa', 'Prusa XL 5T')"); await idle(); assert.deepEqual(await wrong(), []);
  load('settings/window.js', "return m.openWindow('printer', 'Extruder 2')").catch(() => {}); await win.waitFor(); await line('extruder_offset', win).locator('input').first().fill('4'); await page.keyboard.press('Tab'); await idle();
  assert.deepEqual(await S('S.cfg.printer.extruder_offset'), ['0x0', '4x0', '0x0', '0x0', '0x0'], 'only this extruder'); assert.ok(await win.locator('.vs-tab.vs-changed', { hasText: 'Extruder 2' }).isVisible()); assert.equal(await win.locator('.vs-tab.vs-changed', { hasText: 'Extruder 1' }).count(), 0);
  await line('extruder_offset', win).locator('.vs-set-reset').click(); await idle(); assert.deepEqual(await S('S.cfg.printer.extruder_offset'), ['0x0', '0x0', '0x0', '0x0', '0x0']);
  await tab('Basic information', win); await type(line('printable_height', win), '200'); await idle(); assert.deepEqual(await S('S.es.dirty.printer.changed'), ['printable_height'], 'the shaper stays');
  await line('printable_height', win).locator('.vs-set-reset').click(); await idle();
  await line('use_firmware_retraction', win).locator('.vs-check, input').first().click(); await button('yes'); await idle();
  assert.deepEqual(await S('[S.cfg.printer.use_firmware_retraction, ...S.cfg.printer.wipe]'), ['1', '0', '0', '0', '0', '0'], 'without Wipe in every extruder');
  await win.locator('[data-control=preset-undo]').click(); await idle(); await page.waitForTimeout(200); await idle();
  await tab('Extruder 1', win); await tab('Multimaterial', win); await type(line('extruders_count', win), '3'); await idle(); assert.equal(await S('S.es.filaments.length'), 3);
  await type(line('extruders_count', win), '5'); await idle(); assert.deepEqual(await S('[S.es.filaments.length, S.es.dirty.printer.changed]'), [5, []], 'new extruders are like the first');
  await type(line('extruders_count', win), '3'); await idle();
  await win.locator('[data-control=preset-undo]').click(); await idle(); await page.waitForTimeout(200); await idle(); assert.deepEqual(await S('[S.es.printer.nozzles.length, S.es.filaments.length]'), [5, 5], 'a filament for each nozzle'); await page.keyboard.press('Escape'); await win.waitFor({ state: 'detached' });
  step('a printer with five tools');
  assert.deepEqual(problems, []);
} finally { await browser.close(); await server.close(); }
