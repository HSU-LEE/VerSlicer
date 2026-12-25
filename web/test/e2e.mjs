// The whole path a visitor takes, in a real browser, from the built site served under /VerSlicer/ like GitHub Pages.
//   npm run build && npm run e2e        (needs Playwright with Chromium)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.resolve(here, '../dist'), shots = path.join(here, 'shots');
fs.mkdirSync(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (!url.startsWith('/VerSlicer/')) { res.writeHead(404).end(); return; }
  const file = path.join(dist, url.slice(11) || 'index.html');
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-encoding': 'gzip' });
  fs.createReadStream(file).pipe(zlib.createGzip({ level: 1 })).pipe(res);
}).listen(0);
await new Promise((r) => server.once('listening', r));
const site = `http://127.0.0.1:${server.address().port}/VerSlicer/`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = [], outside = new Set();
async function visit(options = {}, query = '') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', acceptDownloads: true, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('request', (r) => { if (!r.url().startsWith(site) && !/^(data|blob):/.test(r.url())) outside.add(r.url()); });
  await page.goto(site + query);
  return page;
}
const text = (page, s) => page.locator(s).innerText();
const step = (name) => console.log(`✓ ${name}`);
const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
/** The page redraws a moment after its state changes. */
const shows = (page, selector, wanted) => page.locator(selector).filter({ hasText: wanted }).first().waitFor({ timeout: 10_000 }).catch(async () => assert.match(await text(page, selector), wanted));
const idle = (page) => page.waitForFunction(() => window.verslicer.state.printerReady && !window.verslicer.state.busy && window.verslicer.state.phase !== 'slicing' && window.verslicer.state.spots);
const sliced = (page) => page.waitForFunction(() => { const s = window.verslicer.state; return s.phase === 'error' || (s.result && !s.stale && s.phase === 'idle'); });
async function slice(page) {
  await page.locator('#foot [data-slice]').click();
  await sliced(page);
  assert.equal(await page.evaluate(() => window.verslicer.state.error?.message ?? ''), '', 'slicing error');
}

const only = process.argv[2];
const tests = {
  async first() {
    const page = await visit();
    await page.locator('.word[data-word=printer]').waitFor();
    await shot(page, '1-empty');
    const began = Date.now();
    await page.locator('.word[data-word=printer]').click();
    await page.locator('#pq').fill('p1s');
    await page.locator('[data-printer="Bambu Lab P1S"]').click();
    await page.locator('[data-sample]').click();
    await idle(page);
    await shows(page, '#sentence', /Bambu Lab P1S\s*에서/);
    step(`printer and sample ready after ${((Date.now() - began) / 1000).toFixed(1)} s`);
    await page.waitForTimeout(400);
    await shot(page, '2-ready');

    // purpose, weak spot, undo
    await page.locator('[data-word=purpose]').click();
    await page.locator('[data-purpose=functional]').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '4');
    await shows(page, '#sentence', /튼튼하게/);
    await page.locator('#undo').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '2');
    step('purpose changes the settings and undo restores them');

    // words: supports
    await page.locator('[data-word=support]').click();
    await page.locator('[data-choice="support:tree"]').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.enable_support === '1');
    await page.locator('[data-word=support]').click();
    await page.locator('[data-choice="support:none"]').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.enable_support === '0');

    await slice(page);
    await page.waitForTimeout(500);
    await shot(page, '3-preview');
    const r = await page.evaluate(() => { const s = window.verslicer.state; return { time: s.result.time, grams: s.result.grams, layers: s.layers, seconds: s.seconds }; });
    assert.ok(r.time > 1000 && r.grams > 5 && r.layers > 200);
    step(`sliced: ${Math.round(r.time / 60)} min, ${r.grams.toFixed(1)} g, ${r.layers} layers, in ${r.seconds.toFixed(1)} s`);
    await page.locator('#layer').fill('100');
    await page.waitForFunction(() => /G1/.test(document.querySelector('#codeLine').textContent));
    await page.locator('#colorBy').selectOption('feed');
    await page.waitForTimeout(300);
    await shot(page, '4-layer-speed');
    step('layer slider, speed colours and G-code line');

    // export
    await page.locator('#foot [data-export]').click();
    await shot(page, '5-export');
    let [file] = await Promise.all([page.waitForEvent('download'), page.locator('#export [data-save=print]').click()]);
    assert.equal(file.suggestedFilename(), '3DBenchy.gcode.3mf');
    const zip = fs.readFileSync(await file.path()).toString('latin1');
    assert.ok(zip.startsWith('PK') && zip.includes('Metadata/plate_1.gcode') && zip.includes('Metadata/plate_1.png'), 'print file holds G-code and picture');
    [file] = await Promise.all([page.waitForEvent('download'), page.locator('#export [data-save=gcode]').click()]);
    assert.match(file.suggestedFilename(), /\.gcode$/);
    assert.match(fs.readFileSync(await file.path(), 'utf8').slice(0, 3000), /HEADER_BLOCK_START/);
    [file] = await Promise.all([page.waitForEvent('download'), page.locator('#export [data-save=project]').click()]);
    const project = await file.path();
    step('files saved: .gcode.3mf, .gcode, .3mf');
    await page.keyboard.press('Escape');

    // stale result after a change, then the assistant
    await page.locator('[data-view=prepare]').click();
    await page.locator('#askInline').fill('채우기 30%로 해줘');
    await page.keyboard.press('Enter');
    await page.locator('.review').waitFor();
    await page.waitForTimeout(250);
    await shot(page, '6-review');
    assert.notEqual(await page.evaluate(() => window.verslicer.state.cfg.print.sparse_infill_density), '30%', 'nothing changes before the button');
    await page.locator('[data-apply]').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.sparse_infill_density === '30%');
    assert.ok(await page.evaluate(() => window.verslicer.state.stale));
    await page.locator('#askMain').fill('브림이 뭐야?');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.verslicer.state.chat.at(-1).title);
    await page.locator('#askMain').fill('45도 돌려줘');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => Math.abs(Math.abs(window.verslicer.state.objects[0].instances[0].rotation[2]) - Math.PI / 4) < 0.01);
    step('assistant: change with review, explanation, model action');

    // reload: the job comes back
    const changed = await page.evaluate(() => Date.now());
    await page.waitForFunction((t) => window.verslicer.state.kept >= t, changed);
    await page.reload();
    await page.locator('[data-recent]').click();
    await idle(page);
    await page.waitForFunction(() => window.verslicer.state.cfg.print.sparse_infill_density === '30%');
    assert.ok(await page.evaluate(() => Math.abs(Math.abs(window.verslicer.state.objects[0].instances[0].rotation[2]) - Math.PI / 4) < 0.01));
    step('job restored after a reload');

    // project file into a clean visit
    const other = await visit({ locale: 'en-US' });
    await other.locator('.word[data-word=printer]').click();
    await other.locator('#pq').fill('ender-3 v3');
    await other.locator('[data-printer="Creality Ender-3 V3"]').click();
    await other.waitForFunction(() => window.verslicer.state.printerReady && !window.verslicer.state.busy);
    fs.copyFileSync(project, path.join(shots, 'project.3mf'));
    await other.locator('#file').setInputFiles(path.join(shots, 'project.3mf'));
    await other.locator('#infoBody [value=yes]').click();
    await idle(other);
    assert.equal(await other.evaluate(() => window.verslicer.state.printer.model), 'Bambu Lab P1S');
    assert.equal(await other.evaluate(() => window.verslicer.state.cfg.print.sparse_infill_density), await page.evaluate(() => '15%'));
    step('project opens elsewhere with its printer');
    await other.context().close(); await page.context().close();
  },

  async experts() {
    const page = await visit({ locale: 'en-US', colorScheme: 'dark' });
    await page.locator('.word[data-word=printer]').click();
    await page.locator('#pq').fill('mk4s');
    await page.locator('[data-printer="Prusa MK4S"]').click();
    await page.waitForFunction(() => window.verslicer.state.printerReady && !window.verslicer.state.busy);
    await page.keyboard.press('Escape');
    // a STEP-free way to get two parts: shapes from the objects drawer after a first model
    await page.locator('[data-sample]').click();
    await idle(page);
    await page.locator('body').click({ position: { x: 700, y: 20 } });
    await page.keyboard.press('/');
    await page.locator('#q').fill('stringing');
    await page.waitForFunction(() => document.querySelectorAll('.opt').length > 1);
    await page.waitForTimeout(250);
    await shot(page, '7-settings-search-dark');
    await page.locator('#q').fill('wall_loops');
    await page.locator('#o-wall_loops').fill('5');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '5');
    await page.locator('#q').fill('');
    for (const c of ['Quality', 'Strength', 'Speed', 'Support', 'Multimaterial', 'Others', 'filament', 'printer']) {
      await page.locator(`[data-cat="${c}"]`).click();
      assert.ok(await page.locator('.opt').count() > 5, c);
      await page.locator(`[data-cat="${c}"]`).click();
    }
    step('settings: search by symptom, edit, all eight groups');
    // save as preset
    await page.locator('[data-savepreset]').click();
    await page.locator('#presetForm input').first().fill('Five walls');
    await page.locator('#presetForm .btn-yes').click();
    await page.waitForFunction(() => window.verslicer.state.es.print === 'Five walls');
    step('own preset saved');
    // tools
    await page.locator('#settings [data-close]').click();
    await page.locator('[data-tool=scale]').click();
    await page.locator('[data-percent]').fill('50');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => { const i = window.verslicer.state.objects[0].instances[0]; return Math.abs(i.max[2] - i.min[2] - 24) < 0.3; });
    await page.locator('[data-tool=rotate]').click();
    await page.locator('[data-turn="0"]').click();
    await page.waitForFunction(() => { const i = window.verslicer.state.objects[0].instances[0]; return i.max[2] - i.min[2] < 20 && Math.abs(i.min[2]) < 0.01; });
    await page.locator('#undo').click();
    await page.waitForFunction(() => { const i = window.verslicer.state.objects[0].instances[0]; return Math.abs(i.max[2] - i.min[2] - 24) < 0.3; });
    await page.locator('[data-tool=cut]').click();
    await page.locator('[data-act=cut]').click();
    await page.waitForFunction(() => window.verslicer.state.objects.length === 2);
    await page.locator('[data-tool=objects]').click();
    await page.waitForTimeout(300);
    await shot(page, '8-objects-dark');
    await page.locator('[data-shape=cylinder]').click();
    await page.waitForFunction(() => window.verslicer.state.objects.length === 3);
    await page.locator('[data-addplate]').click();
    await page.waitForFunction(() => window.verslicer.state.plates.length === 2);
    await page.locator('[data-plate="0"]').click();
    await page.waitForFunction(() => window.verslicer.state.plate === 0);
    step('tools: scale, turn, undo, cut, shapes, plates');
    // second filament, painting by mouse
    await page.locator('#objects [data-close]').click();
    await page.locator('[data-word=filament]').click();
    await page.locator('[data-addfilament]').click();
    await page.waitForFunction(() => window.verslicer.state.es.filaments.length === 2);
    await page.keyboard.press('Escape');
    await page.locator('[data-tool=paint]').click();
    await page.locator('[data-paintkind=color]').click();
    await page.locator('[data-paintstate="2"]').click();
    const at = await page.evaluate(() => { const v = window.verslicer, o = v.state.objects[2].instances[0]; const [x, y] = v.stage.project([(o.min[0] + o.max[0]) / 2, o.min[1], (o.min[2] + o.max[2]) / 2]); const r = document.querySelector('#view').getBoundingClientRect(); return [x + r.left, y + r.top]; });
    await page.mouse.move(at[0], at[1]); await page.mouse.down(); await page.mouse.move(at[0] + 6, at[1] + 3, { steps: 4 }); await page.mouse.up();
    await page.waitForFunction(() => window.verslicer.state.objects[2].volumes[0].painted.color);
    await page.waitForTimeout(300);
    await shot(page, '9-paint-dark');
    step('painted with a second filament');
    await slice(page);
    await page.waitForTimeout(400);
    await shot(page, '10-preview-dark');
    assert.equal(await text(page, '#foot [data-export]'), 'Save G-code');
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#foot [data-export]').click().then(() => page.locator('#export [data-save=gcode]').click())]);
    assert.match(fs.readFileSync(await file.path(), 'utf8'), /T1/);
    step('two-colour print on a non-Bambu printer');
    await page.context().close();
  },

  async cancel() {
    const page = await visit();
    await page.evaluate(() => { localStorage.setItem('vs.printer', JSON.stringify({ vendor: 'BBL', model: 'Bambu Lab A1 mini', preset: 'Bambu Lab A1 mini 0.4 nozzle' })); });
    await page.reload();
    await page.waitForFunction(() => window.verslicer.state.printerReady && !window.verslicer.state.busy);
    // not a model: a clear message, nothing broken
    fs.writeFileSync(path.join(shots, 'notes.txt'), 'hello'); fs.writeFileSync(path.join(shots, 'broken.stl'), 'solid nothing here');
    await page.locator('#file').setInputFiles(path.join(shots, 'notes.txt'));
    await page.waitForFunction(() => /notes\.txt/.test(document.querySelector('#toast').textContent));
    await page.locator('#file').setInputFiles(path.join(shots, 'broken.stl'));
    await page.waitForFunction(() => !window.verslicer.state.busy && !document.querySelector('#toast').hidden && window.verslicer.state.objects.length === 0);
    await page.locator('[data-sample]').click();
    await idle(page);
    await page.locator('#foot [data-slice]').click();
    await page.waitForFunction(() => window.verslicer.state.progress.percent > 5);
    await shot(page, '11-slicing');
    await page.locator('#foot [data-cancel]').click();
    await page.waitForFunction(() => window.verslicer.state.phase === 'idle' && !window.verslicer.state.busy && window.verslicer.state.objects.length === 1);
    step('cancel stops the engine and keeps the job');
    // too big: the error explains itself and its button repairs it
    await page.locator('#askInline').fill('800%로 키워줘');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.verslicer.state.objects[0].instances[0].max[2] > 300);
    await page.locator('#assistant [data-close]').click();
    await idle(page);
    await page.waitForTimeout(500);
    await shot(page, '12-too-big');
    await page.locator('[data-fix=too_big]').click();
    await page.waitForFunction(() => { const i = window.verslicer.state.objects[0].instances[0]; return i.max[2] - i.min[2] <= 180; });
    step('too large: one press makes it fit');
    await page.context().close();
  },

  async phone() {
    const page = await visit({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await page.locator('.word[data-word=printer]').tap();
    await page.waitForTimeout(200);
    await shot(page, '13-phone-printers');
    await page.locator('[data-printer="Bambu Lab A1 mini"]').tap();
    await page.locator('[data-sample]').tap();
    await idle(page);
    await page.waitForTimeout(400);
    await shot(page, '14-phone-ready');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `page scrolls sideways by ${wide}px`);
    await page.locator('#dock [data-slice]').tap();
    await sliced(page);
    await page.waitForTimeout(400);
    await shot(page, '15-phone-preview');
    await page.locator('#dock [data-open=settings]').tap();
    await page.waitForTimeout(300);
    await shot(page, '16-phone-settings');
    step('phone: choose, slice, preview, settings');
    await page.context().close();
  },
};
let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  if (only && only !== name) continue;
  try { await run(); } catch (e) {
    failed++;
    console.log(`✗ ${name}: ${e.message}`);
    for (const c of browser.contexts()) for (const p of c.pages()) { await p.screenshot({ path: path.join(shots, `failed-${name}.png`) }).catch(() => {}); console.log('  state:', await p.evaluate(() => { const s = window.verslicer?.state; return s && JSON.stringify({ phase: s.phase, busy: s.busy, error: s.error, engineError: s.engineError, ready: s.engineReady, printer: s.printerReady, objects: s.objects.length, toast: document.querySelector('#toast')?.textContent }); }).catch(() => '')); await c.close(); }
  }
}
await browser.close();
server.close();
const real = problems.filter((p) => !/404/.test(p) || !/favicon/.test(p));
if (real.length) console.log(`browser reported:\n  ${[...new Set(real)].slice(0, 12).join('\n  ')}`);
console.log(outside.size ? `requests to other sites: ${[...outside].join(', ')}` : 'no request left the site');
if (failed || outside.size || real.some((p) => p.startsWith('page error'))) { console.log('E2E FAILED'); process.exit(1); }
console.log('E2E OK');
