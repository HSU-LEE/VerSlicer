// The Preview tab: slicing by itself, legend, sliders, windows, plate list, keys, a phone.
//   node test/parts/preview.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
  await page.waitForFunction(async () => (await import('/src/preview/current.js')).now.paths.gcode);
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
  await page.keyboard.press('Escape'); assert.equal(await page.locator('.vs-pv-jump').count(), 0);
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

  await run("await run('plate.add'); await (await load('core/plates.js')).selectPlate(1); await run('shape.cylinder');"); await calm();
  await page.locator('[data-plate="all"]').click(); await page.waitForTimeout(200);
  await page.waitForFunction(() => window.verslicer.state.preview.stats, null, { timeout: 90_000 });
  assert.match(await page.locator('.vs-pv-stats').innerText(), /Total time:[\s\S]*Total cost:/);
  assert.equal(await legend.isVisible(), false);
  await picture('all');
  await page.locator('[data-plate="0"]').click(); await calm();
  assert.equal(await legend.isVisible(), true);
  await run("await (await load('core/options.js')).applyOptions([{ scope: 'print', key: 'wall_loops', to: 4 }])"); await calm();
  assert.equal(await legend.isVisible(), false, 'an old result disappears');
  assert.equal(await page.locator('.vs-pv-unsliced').count(), 2);
  step('plate list, statistics of all plates, old results go');
  await page.context().close();

  const small = await open({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', isMobile: true, hasTouch: true });
  await small.run("await run('tab.toggle')"); await small.calm();
  assert.equal(await small.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await small.page.locator('.vs-pv-legend .vs-pv-tool').first().tap();
  assert.match(await small.page.locator('.vs-pv-legend').innerText(), /외벽/);
  await small.picture('phone');
  step('phone');
  assert.deepEqual(errors, []);
} finally { await browser.close(); await server.close(); }
