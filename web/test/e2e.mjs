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
let release = 1, asked = []; // release 2: the same site as if published again, without the files of release 1
const build = fs.readFileSync(path.join(dist, 'index.html'), 'utf8').match(/index-[\w-]+\.js/)[0], worker = fs.readdirSync(path.join(dist, 'assets')).find((f) => /^worker-/.test(f));
const code = fs.readFileSync(path.join(dist, 'assets', build), 'utf8'), version = code.match(/[`"']([0-9a-f]{12})[`"']/)[1];
function republished(url) {
  if (url === '/VerSlicer/') return fs.readFileSync(path.join(dist, 'index.html'), 'utf8').replaceAll(build, 'index-new.js');
  if (url.endsWith('/index-new.js')) return code.replaceAll(version, 'newrelease00').replaceAll(worker, 'worker-new.js');
  if (url.endsWith('/worker-new.js')) return fs.readFileSync(path.join(dist, 'assets', worker), 'utf8');
  if (url.endsWith('/sw.js')) return fs.readFileSync(path.join(dist, 'sw.js'), 'utf8').replace(/VERSION = '\w+'/, "VERSION = 'two'");
  return url.endsWith(build) || url.endsWith(worker) ? 404 : null;
}
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  asked.push(req.url);
  const again = release === 2 ? republished(url) : null;
  if (again === 404) { res.writeHead(404).end(); return; }
  if (again) { res.writeHead(200, { 'content-type': url.endsWith('.js') ? 'text/javascript' : 'text/html', 'cache-control': 'max-age=600' }).end(again); return; }
  if (!url.startsWith('/VerSlicer/')) { res.writeHead(404).end(); return; }
  const file = path.join(dist, url.slice(11) || 'index.html');
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-encoding': 'gzip', 'cache-control': 'max-age=600' }); // as GitHub Pages does
  fs.createReadStream(file).pipe(zlib.createGzip({ level: 1 })).pipe(res);
}).listen(0);
await new Promise((r) => server.once('listening', r));
const site = `http://127.0.0.1:${server.address().port}/VerSlicer/`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = [], outside = new Set();
async function visit(options = {}, query = '') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', acceptDownloads: true, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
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

/** A cube as a binary STL file. */
function cube(name, size = 20) {
  const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const buffer = Buffer.alloc(84 + 50 * faces.length);
  buffer.writeUInt32LE(faces.length, 80);
  faces.forEach((f, i) => f.forEach((c, k) => corners[c].forEach((v, j) => buffer.writeFloatLE(v * size, 84 + 50 * i + 12 + 12 * k + 4 * j))));
  return { name, mimeType: 'model/stl', buffer };
}
const state = (page, read) => page.evaluate(read);
const calm = (page) => page.waitForFunction(() => window.verslicer.state.printerReady && !window.verslicer.state.busy && window.verslicer.state.phase !== 'slicing');
async function choose(page, printer) {
  await page.locator('.word[data-word=printer]').click();
  await page.locator('#pq').fill(printer);
  await page.locator(`[data-printer="${printer}"]`).click();
  await calm(page);
}
async function add(page, ...files) {
  const before = await state(page, () => window.verslicer.state.objects.length);
  await page.locator('#file').setInputFiles(files);
  await page.waitForFunction((n) => window.verslicer.state.objects.length >= n && !window.verslicer.state.busy, before + files.length);
  await page.keyboard.press('Escape');
}
async function pick(page, word, button) { await page.locator(`.word[data-word=${word}]`).click(); await page.locator(button).click(); }
async function tell(page, words) { const n = await state(page, () => window.verslicer.state.chat.length); await page.evaluate((w) => { const i = [...document.querySelectorAll('[data-ask] input')].find((x) => x.offsetParent); i.value = w; i.form.requestSubmit(); }, words); await page.waitForFunction((k) => window.verslicer.state.chat.length > k + 1 || window.verslicer.state.proposal, n); }
const kept = async (page) => { const now = await state(page, () => Date.now()); await page.waitForFunction((t) => window.verslicer.state.kept >= t, now); };
/** The page and the engine must always mean the same printer. */
const samePrinter = async (page, name) => assert.deepEqual(await state(page, async () => [window.verslicer.state.printer.preset, (await window.verslicer.engine.call('state')).printer.name]), [name, name]);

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

  // What a review found: each step used to lose or mix up something.
  async jobs() {
    const page = await visit({ locale: 'en-US', serviceWorkers: 'block' }); // it would answer before the blocked requests below
    await choose(page, 'Bambu Lab P1S');
    await add(page, cube('one.stl'));
    await choose(page, 'Bambu Lab A1 mini');
    await samePrinter(page, 'Bambu Lab A1 mini 0.4 nozzle');
    await page.keyboard.press('Control+z');
    await shows(page, '#sentence', /P1S/);
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');
    assert.equal(await state(page, () => window.verslicer.state.objects.length), 1);
    step('undo of a printer change keeps page and engine together');

    await page.route('**/profiles/Prusa.json*', (r) => r.abort());
    await choose(page, 'Prusa MK4S');
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');
    await page.unroute('**/profiles/Prusa.json*');
    step('a printer that cannot be loaded is not shown as chosen');

    await page.locator('.word[data-word=filament]').click();
    await page.locator('[data-addfilament]').click();
    await page.waitForFunction(() => window.verslicer.state.es.filaments.length === 2);
    await page.locator('#pop [data-slot="1"]').click();
    await page.waitForFunction(() => window.verslicer.state.slot === 1);
    await page.locator('#pop [data-slot="1"][aria-pressed=true]').waitFor();
    await page.locator('#fq').fill('petg hf');
    await page.locator('#popList [data-filament^="Bambu PETG HF"]').first().click();
    await page.waitForFunction(() => /PETG/.test(window.verslicer.state.es.filament));
    await page.keyboard.press('/');
    await page.locator('#q').fill('nozzle_temperature');
    await page.locator('#o-nozzle_temperature').fill('251');
    await page.locator('#o-nozzle_temperature').press('Enter');
    await page.waitForFunction(() => String([window.verslicer.state.cfg.filament.nozzle_temperature].flat()[0]) === '251');
    await page.keyboard.press('Escape');
    await page.locator('.word[data-word=filament]').click();
    await page.locator('#pop [data-slot="0"]').click();
    await page.locator('#infoBody [value=no]').click();
    assert.equal(await state(page, () => String([window.verslicer.state.cfg.filament.nozzle_temperature].flat()[0])), '251');
    await page.keyboard.press('Escape');
    step('looking at another spool asks before unsaved changes go');

    const look = () => state(page, async () => { const s = window.verslicer.state, e = await window.verslicer.engine.call('state'); return { slot: s.slot, filament: e.filament, spools: e.filaments, temperature: String([(await window.verslicer.engine.call('config', { scope: 'filament' })).nozzle_temperature].flat()[0]), walls: s.cfg.print.wall_loops, supports: s.cfg.print.enable_support, objects: s.objects.map((o) => o.instances.map((i) => [i.plate, ...i.offset.map(Math.round)])) }; });
    await page.locator('[data-tool=objects]').click();
    await page.locator('[data-addplate]').click();
    await page.waitForFunction(() => window.verslicer.state.plates.length === 2);
    await add(page, cube('two.stl', 25));
    await pick(page, 'support', '[data-choice="support:tree"]');
    await page.waitForFunction(() => window.verslicer.state.cfg.print.enable_support === '1');
    const before = await look();
    assert.deepEqual(before.objects.map((o) => o[0][0]), [0, 1]);
    await page.locator('#foot [data-slice]').click();
    await page.waitForFunction(() => window.verslicer.state.progress.percent > 0 || window.verslicer.state.phase !== 'slicing');
    if (await page.locator('#foot [data-cancel]').count()) await page.locator('#foot [data-cancel]').click();
    await idle(page);
    assert.deepEqual(await look(), before);
    step('cancel brings back both plates and the edited spool');

    await kept(page).catch(() => {});
    await page.reload();
    await page.locator('[data-recent]').click();
    await idle(page);
    assert.deepEqual(await look(), before);
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');
    step('so does opening the last job');

    await slice(page);
    await pick(page, 'purpose', '[data-purpose=functional]');
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '4');
    const undo = await state(page, () => window.verslicer.state.es.undo);
    await state(page, () => { document.querySelector('#foot [data-slice]').click(); return new Promise((r) => { const wait = () => { const b = document.querySelector('#foot [data-cancel]'); if (b) { b.click(); r(); } else setTimeout(wait, 1); }; wait(); }); });
    await idle(page);
    assert.equal(await state(page, () => window.verslicer.state.cfg.print.wall_loops), '4');
    assert.equal(await state(page, () => window.verslicer.state.es.undo), undo);
    step('cancel at once loses nothing, not even undo');

    await page.locator('[data-view=prepare]').click();
    await page.locator('[data-tool=objects]').click();
    await state(page, () => { window.verslicer.stage.select([], true); window.verslicer.state.selected = []; });
    await page.keyboard.press('0');
    const [x, y] = await state(page, () => { const i = window.verslicer.state.objects[1].instances[0], [a, b] = window.verslicer.stage.project([(i.min[0] + i.max[0]) / 2, (i.min[1] + i.max[1]) / 2, i.max[2]]), r = document.querySelector('#view').getBoundingClientRect(); return [r.left + a, r.top + b]; });
    await page.mouse.click(x, y);
    await page.waitForFunction(() => window.verslicer.state.selected.length === 1, undefined, { timeout: 5000 });
    step('models can still be picked after slicing');

    await page.locator('.word[data-word=layer]').click();
    const other = await state(page, () => [...document.querySelectorAll('#pop [data-process]')].find((b) => b.getAttribute('aria-pressed') !== 'true').dataset.process);
    await page.locator(`#pop [data-process="${other}"]`).click();
    await page.waitForFunction((n) => window.verslicer.state.es.print === n, other);
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '4' && window.verslicer.state.cfg.print.enable_support === '1', undefined, { timeout: 10_000 }).catch(() => {}); // the preset comes first, then what was changed by hand
    assert.deepEqual(await state(page, () => [window.verslicer.state.cfg.print.enable_support, window.verslicer.state.cfg.print.wall_loops]), ['1', '4']);
    step('another layer height keeps the other settings');
    await page.context().close();
  },

  async words() {
    const page = await visit({ locale: 'en-US' });
    await choose(page, 'Bambu Lab P1S');
    await add(page, cube('one.stl'), cube('two.stl', 30));
    const sizes = () => state(page, () => window.verslicer.state.objects.map((o) => Math.round(o.instances[0].max[2] - o.instances[0].min[2])));
    await tell(page, 'scale 200%');
    await shows(page, '#panel, body', /several models/);
    assert.deepEqual(await sizes(), [20, 30]);
    await tell(page, "don't delete the model");
    assert.equal((await sizes()).length, 2);
    step('nothing happens to an unnamed or a refused model');

    await add(page, cube('1.stl', 1));
    await page.locator('#toast button').click();
    await page.waitForFunction(() => window.verslicer.state.objects.length === 3 && window.verslicer.state.objects[2].instances[0].max[2] > 25);
    assert.deepEqual(await sizes(), [20, 30, 25]);
    step('inches: only the new model grows');

    // a file without a model, and one that stops the engine
    await page.locator('#file').setInputFiles({ name: 'broken.stl', mimeType: 'model/stl', buffer: Buffer.from('not a model') });
    await shows(page, '#toast', /empty or damaged/);
    await kept(page).catch(() => {});
    await state(page, () => { const e = window.verslicer.engine, call = e.call.bind(e); e.call = (name, args) => (name === 'arrange' ? Promise.reject(Object.assign(new Error('Aborted()'), { code: 'crashed' })) : call(name, args)); window.restarts = 0; const restart = e.restart.bind(e); e.restart = () => { window.restarts++; delete e.call; return restart(); }; });
    await page.locator('[data-tool=arrange]').click();
    await page.waitForFunction(() => window.restarts === 1 && !window.verslicer.state.busy && window.verslicer.state.objects.length === 3);
    await page.locator('[data-tool=arrange]').click();
    await page.waitForFunction(() => window.verslicer.state.es.undo > 0);
    step('a stopped engine is replaced and works on');
    await page.context().close();

    // links
    const job = (o) => `#job=${Buffer.from(JSON.stringify(o)).toString('base64url')}`;
    for (const query of [job(null), job({ p: 'constructor', s: 5 }), job([1])]) {
      const p = await visit({ locale: 'en-US' }, query);
      await p.waitForFunction(() => window.verslicer.state.engineReady);
      await p.context().close();
    }
    const asked = await visit({ locale: 'en-US' }, '?model=https://models.example/100%25%.stl');
    await shows(asked, '#infoBody', /models\.example/);
    await asked.locator('#infoBody [value=no]').click();
    await asked.context().close();
    step('odd links are harmless, and a download names its site');

    // the page data fails once
    const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' }), slow = await context.newPage();
    let first = true;
    await slow.route('**/printers.json*', (r) => { if (first) { first = false; return r.abort(); } return r.continue(); });
    await slow.goto(site);
    await slow.locator('[data-retry]').waitFor();
    for (const width of [360, 720, 721, 900, 1100, 1101, 1280, 1440]) {
      await slow.setViewportSize({ width, height: 720 });
      const free = await slow.evaluate(() => {
        const box = (e) => e.getBoundingClientRect(), b = document.querySelector('[data-retry]'), n = box(document.querySelector('#note')), r = box(b), v = box(document.querySelector('.view-tools'));
        const apart = !v.width || n.right <= v.left || n.left >= v.right || n.bottom <= v.top || n.top >= v.bottom;
        return apart && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
      });
      assert.ok(free, `"Try again" is covered at ${width} px`);
    }
    await slow.locator('[data-retry]').click();
    await slow.waitForFunction(() => window.verslicer.state.engineReady, undefined, { timeout: 60_000 });
    await context.close();
    step('"Try again" works after a lost connection');
  },

  async projects() {
    // two spools on another printer of the same brand, and of a brand this page has not loaded yet
    for (const [printer, brand, spool] of [['Bambu Lab A1', 'BBL', 'Bambu PETG HF'], ['Prusa MK4S', 'Prusa', 'Prusa Generic PETG']]) {
      const maker = await visit({ locale: 'en-US' });
      await choose(maker, printer);
      await add(maker, cube('one.stl'), cube('two.stl', 25));
      const made = await maker.evaluate(async (alias) => {
        const { engine, state } = window.verslicer, name = state.presets.filament.find((f) => f.compatible && f.alias.startsWith(alias)).name;
        await engine.call('set_filament_count', { count: 2 });
        await engine.call('select_filament', { slot: 1, name });
        await engine.call('set_color', { slot: 1, color: '#123456' });
        await engine.call('set_options', { scope: 'print', values: { wall_loops: 6 } });
        await engine.call('set_object_options', { object: state.objects[1].id, values: { extruder: 2 } });
        const bytes = await engine.send('exportFile', { command: 'export_3mf', path: '/work/x.3mf', args: { gcode: false } }), now = await engine.call('state');
        return { bytes: [...bytes], filaments: now.filaments, colors: now.colors, print: now.print };
      }, spool);
      await maker.context().close();
      const reader = await visit({ locale: 'en-US' });
      await choose(reader, 'Bambu Lab P1S');
      await reader.locator('#file').setInputFiles({ name: 'x.3mf', mimeType: 'model/3mf', buffer: Buffer.from(made.bytes) });
      await reader.locator('#infoBody [value=yes]').click();
      await idle(reader);
      await samePrinter(reader, `${printer} 0.4 nozzle`);
      const got = await reader.evaluate(async () => { const s = await window.verslicer.engine.call('state'); return { filaments: s.filaments, colors: s.colors, walls: window.verslicer.state.cfg.print.wall_loops, print: s.print }; });
      assert.deepEqual(got, { filaments: made.filaments, colors: made.colors, walls: '6', print: made.print }, brand);
      await reader.context().close();
    }
    step('projects bring their printer, every spool and their settings');
  },

  async release() {
    const old = await visit({ locale: 'en-US' });
    await choose(old, 'Bambu Lab P1S');
    await add(old, cube('one.stl'));
    await old.waitForFunction(() => window.verslicer.state.offline);
    release = 2; asked = [];
    const fresh = await old.context().newPage();
    fresh.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    await fresh.goto(site);
    await fresh.waitForFunction(() => window.verslicer.state.engineReady);
    assert.ok(asked.some((u) => u.includes('verslicer.wasm?v=newrelease00')), 'the new page loads the new engine');
    assert.ok(asked.some((u) => u.includes('printers.json?v=newrelease00')), 'and the new profiles');
    step('a new release never runs on old files');
    await old.bringToFront();
    await old.locator('#foot [data-slice]').click();
    await old.waitForFunction(() => window.verslicer.state.progress.percent > 0 || window.verslicer.state.phase !== 'slicing');
    await old.evaluate(() => window.verslicer.engine.restart());
    assert.ok(await old.evaluate(() => window.verslicer.engine.call('version')));
    step('a tab from before the release can still restart its engine');
    release = 1;
    await old.context().close();
  },

  // What a second review found.
  async again() {
    const page = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(page, 'Bambu Lab A1 mini');
    // a project with its own filament survives cancel, and its unknown printer does not take over
    const project = await page.evaluate(async () => {
      const { engine, state } = window.verslicer, pick = (a) => state.presets.filament.find((f) => f.compatible && f.alias === a).name;
      await engine.call('snapshot');
      await engine.call('set_filament_count', { count: 2 });
      await engine.call('select_filament', { slot: 1, name: pick('Bambu PETG HF') });
      await engine.call('set_options', { scope: 'filament', values: { nozzle_temperature: 262 }, index: 0 });
      await engine.call('save_preset', { scope: 'filament', name: 'Only here', slot: 1 });
      const { object } = await engine.call('add_shape', { kind: 'cube', size: 20 });
      await engine.call('set_object_options', { object, values: { extruder: 2 } });
      const known = [...await engine.send('exportFile', { command: 'export_3mf', path: '/work/x.3mf', args: { gcode: false } })];
      await engine.call('set_options', { scope: 'printer', values: { printer_model: 'Workshop CoreXY' } });
      const foreign = [...await engine.send('exportFile', { command: 'export_3mf', path: '/work/x.3mf', args: { gcode: false } })];
      return { known, foreign };
    });
    await page.context().close();
    const reader = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(reader, 'Bambu Lab A1 mini');
    const open = async (bytes) => { await reader.locator('#file').setInputFiles({ name: 'theirs.3mf', mimeType: 'model/3mf', buffer: Buffer.from(bytes) }); await reader.locator('#infoBody [value=yes]').click(); await idle(reader); };
    await open(project.known);
    const spools = () => reader.evaluate(async () => (await window.verslicer.engine.call('state')).filaments);
    const theirs = await spools();
    assert.match(theirs[1], /^Only here/);
    await reader.locator('#foot [data-slice]').click();
    await reader.waitForFunction(() => window.verslicer.state.progress.percent > 0 || window.verslicer.state.phase !== 'slicing');
    await reader.evaluate(() => document.querySelector('#foot [data-cancel]')?.click());
    await idle(reader);
    assert.deepEqual(await spools(), theirs);
    await kept(reader).catch(() => {});
    await reader.reload();
    await reader.locator('[data-recent]').click();
    await idle(reader);
    assert.deepEqual(await spools(), theirs);
    step('a project’s own filament survives cancel and reload');
    await open(project.foreign);
    await shows(reader, '#toast', /printer is not known/);
    await samePrinter(reader, 'Bambu Lab A1 mini 0.4 nozzle');
    step('a project for an unknown printer brings only its models');
    await reader.context().close();

    // files: placed models stay, what does not fit is said
    const p = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(p, 'Bambu Lab A1 mini');
    await add(p, cube('mine.stl'));
    await p.evaluate(async () => { const o = window.verslicer.state.objects[0]; await window.verslicer.engine.call('transform', { object: o.id, instance: o.instances[0].id, offset: [30, 140, 10] }); });
    await p.locator('#file').setInputFiles([cube('a.stl', 100), cube('b.stl', 100)]);
    await p.waitForFunction(() => window.verslicer.state.objects.length === 3 && !window.verslicer.state.busy);
    await shows(p, '#toast', /beside the plate/);
    assert.deepEqual(await state(p, () => window.verslicer.state.objects[0].instances[0].offset.map(Math.round)), [30, 140, 10]);
    await p.keyboard.press('Escape');
    step('new files leave placed models alone and never hide each other');

    // typing from field to field
    await p.keyboard.press('/');
    await p.locator('#q').fill('wall_speed');
    await p.locator('#o-outer_wall_speed').click();
    await p.keyboard.press('Control+a');
    await p.keyboard.type('110');
    await p.locator('#o-inner_wall_speed').click();
    await p.keyboard.press('Control+a');
    await p.keyboard.type('123', { delay: 130 });
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => String([window.verslicer.state.cfg.print.inner_wall_speed].flat()[0]) === '123');
    assert.equal(await state(p, () => String([window.verslicer.state.cfg.print.outer_wall_speed].flat()[0])), '110');
    await p.keyboard.press('Escape');
    await state(p, () => { const o = window.verslicer.state.objects[0]; window.verslicer.state.selected = [{ object: o.id, instance: o.instances[0].id }]; window.verslicer.stage.select(window.verslicer.state.selected, true); });
    await p.locator('body').click({ position: { x: 700, y: 20 } });
    await p.locator('[data-tool=scale]').click();
    await p.locator('#keepRatio').uncheck();
    await p.locator('[data-size="0"]').click();
    await p.keyboard.press('Control+a');
    await p.keyboard.type('30');
    await p.keyboard.press('Tab');
    await p.waitForTimeout(600);
    await p.keyboard.press('Backspace');
    await p.keyboard.type('25');
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => { const i = window.verslicer.state.objects[0].instances[0]; return Math.round(i.max[0] - i.min[0]) === 30 && Math.round(i.max[1] - i.min[1]) === 25; });
    assert.equal(await state(p, () => window.verslicer.state.objects.length), 3);
    step('numbers can be typed from field to field');

    // engine lost while offline, then "Try again"
    await kept(p).catch(() => {});
    await p.route('**/engine/verslicer.js*', (r) => r.abort());
    await p.locator('#toast').evaluate((e) => { e.hidden = true; });
    await state(p, () => { const e = window.verslicer.engine, call = e.call.bind(e); e.call = (name, args) => (name === 'arrange' ? Promise.reject(Object.assign(new Error('Aborted()'), { code: 'crashed' })) : call(name, args)); });
    await p.locator('[data-tool=arrange]').click();
    await p.locator('[data-retry]').waitFor();
    await state(p, () => { delete window.verslicer.engine.call; });
    await p.unroute('**/engine/verslicer.js*');
    await p.locator('[data-retry]').click();
    await p.waitForFunction(() => !window.verslicer.state.busy && !window.verslicer.state.engineError);
    assert.equal((await p.evaluate(() => window.verslicer.engine.call('objects'))).objects.length, 3);
    step('"Try again" brings the job back into the new engine');
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');
    await p.evaluate(() => document.activeElement.blur());
    await p.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ㄱ', code: 'KeyR', bubbles: true })));
    assert.equal(await state(p, () => window.verslicer.state.tool), 'rotate');
    step('shortcuts work with the Korean input source');
    await p.context().close();
  },

  // What a third review found.
  async third() {
    const page = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(page, 'Bambu Lab P1S');
    await add(page, cube('one.stl'));
    // a switch that has the focus follows undo
    await page.keyboard.press('/');
    await page.locator('#q').fill('enable_support');
    await page.locator('#o-enable_support').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.enable_support === '1');
    await page.locator('#undo').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.enable_support === '0');
    await page.locator('#o-enable_support').focus();
    await page.locator('#o-enable_support').press('Space');
    await page.waitForFunction(() => window.verslicer.state.cfg.print.enable_support === '1');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => window.verslicer.state.cfg.print.enable_support === '0');
    await page.waitForFunction(() => !document.querySelector('#o-enable_support').checked, undefined, { timeout: 5000 });
    step('switches show what is set, also after undo');
    // printer G-code: line by line, kept over cancel and reload
    await page.locator('#q').fill('machine_start_gcode');
    const box = page.locator('#o-machine_start_gcode');
    const code = await box.inputValue();
    assert.ok(code.split('\n').length > 20);
    await box.fill(`${code}\nM106 P3 S50 ; mine`);
    await box.blur();
    await page.waitForFunction(() => /mine/.test(window.verslicer.state.cfg.printer.machine_start_gcode));
    await kept(page);
    await page.reload();
    await page.locator('[data-recent]').click();
    await idle(page);
    const now = await state(page, () => window.verslicer.state.cfg.printer.machine_start_gcode);
    assert.equal(now.trim(), `${code}\nM106 P3 S50 ; mine`.trim());
    await slice(page);
    assert.match(await page.evaluate(async () => new TextDecoder().decode(await window.verslicer.engine.send('read', { path: window.verslicer.state.result.gcode }))), /^G28[\s\S]*^M106 P3 S50 ; mine$/m);
    step('start G-code can be edited and survives a reload');
    // a failed slice on one plate and the result of another
    await page.locator('[data-view=prepare]').click();
    await page.locator('[data-tool=objects]').click();
    await page.locator('[data-addplate]').click();
    await page.waitForFunction(() => window.verslicer.state.plate === 1);
    await add(page, cube('huge.stl', 300));
    await page.locator('#foot [data-slice]').click();
    await page.waitForFunction(() => window.verslicer.state.phase === 'error');
    await page.locator('#plates [data-plate="0"]').click();
    await page.waitForFunction(() => window.verslicer.state.plate === 0 && window.verslicer.state.phase === 'idle');
    assert.equal(await page.locator('#foot [role=alert]').count(), 0);
    await slice(page);
    assert.equal(await page.locator('#foot [data-export]').isEnabled(), true);
    step('a failed plate does not spoil the others');
    // to another plate: beside what is there
    await page.locator('[data-view=prepare]').click();
    if (!await page.locator('#objList').isVisible()) await page.locator('[data-tool=objects]').click();
    if (!await page.locator('#objList [data-toplate]').isVisible()) await page.locator('#objList [data-pickobj]').first().click();
    await page.locator('#objList [data-toplate]').selectOption({ value: '1' });
    await page.waitForFunction(() => window.verslicer.state.objects.every((o) => o.instances[0].plate === 1));
    const apart = () => page.evaluate(() => { const [a, b] = window.verslicer.state.objects.map((o) => o.instances[0]); return a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[1] <= b.min[1] || b.max[1] <= a.min[1]; });
    assert.ok(await apart());
    step('a model moved to another plate finds a free place');
    // an own printer preset stays the choice
    const model = await page.evaluate(() => window.verslicer.state.printer.model);
    await page.keyboard.press('Escape');
    await page.keyboard.press('/');
    await page.locator('#q').fill('retraction_length');
    await page.locator('#o-retraction_length').fill('1.1');
    await page.locator('#o-retraction_length').press('Enter');
    await page.waitForFunction(() => window.verslicer.state.es.dirty.printer.changed.includes('retraction_length'));
    await page.locator('[data-savepreset]').click();
    await page.locator('#presetForm [name=printer]').fill('My P1S');
    await page.locator('#presetForm .btn-yes').click();
    await page.waitForFunction(() => window.verslicer.state.printer.preset === 'My P1S');
    await page.reload();
    await calm(page);
    assert.deepEqual(await page.evaluate(async () => [window.verslicer.state.printer.model, (await window.verslicer.engine.call('state')).printer.name, String([window.verslicer.state.cfg.printer.retraction_length].flat()[0])]), [model, 'My P1S', '1.1']);
    await page.locator('.word[data-word=printer]').click();
    await page.locator('#pop [data-variant="Bambu Lab P1S 0.4 nozzle"]').click();
    await calm(page);
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');
    step('an own printer preset can be saved, kept and left');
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
    await page.locator('#settings [data-close]').first().tap();
    for (const width of [360, 375, 412]) for (const language of ['ko', 'en']) {
      await page.setViewportSize({ width, height: 780 });
      if (await page.evaluate(() => document.documentElement.lang) !== language) await page.locator('#lang').tap();
      await page.waitForTimeout(100);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px, ${language}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#dock [data-view=prepare], [data-view=prepare]').first().tap();
    await page.locator('[data-tool=paint]').tap();
    await page.waitForTimeout(300);
    await shot(page, '17-phone-paint');
    const [x, y] = await page.evaluate(() => { const i = window.verslicer.state.objects[0].instances[0], [a, b] = window.verslicer.stage.project([(i.min[0] + i.max[0]) / 2, (i.min[1] + i.max[1]) / 2, i.max[2] * 0.6]), r = document.querySelector('#view').getBoundingClientRect(); return [r.left + a, r.top + b]; });
    assert.equal(await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.id, [x, y]), 'view', 'the model is not covered');
    // two fingers zoom, one paints
    const touch = await page.context().newCDPSession(page), at = (n) => [{ x: x - n, y, id: 1 }, { x: x + n, y, id: 2 }];
    const far = () => page.evaluate(() => { const s = window.verslicer.stage; return s.camera.position.distanceTo(s.orbit.target); });
    const before = await far();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(10).slice(0, 1) });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(10) });
    for (const n of [20, 40, 60]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(n) });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(500);
    assert.ok(await far() < before * 0.8, 'pinching zooms');
    assert.ok(!await page.evaluate(() => window.verslicer.state.objects[0].volumes[0].painted.support), 'pinching does not paint');
    await page.touchscreen.tap(x, y);
    await page.waitForFunction(() => window.verslicer.state.objects[0].volumes[0].painted.support);
    step('phone: fits narrow screens, paints with one finger, zooms with two');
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
