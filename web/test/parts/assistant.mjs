// The assistant, and what is asked while files are opened and saved: node test/parts/assistant.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), step = (name) => console.log(`✓ ${name}`);
const server = await serve(), browser = await chromium.launch(CHROMIUM);
/** An STL cube of a size in mm. */
function cube(size) {
  const v = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i >> 2, (i >> 1) & 1, i & 1].map((x) => x * size)), quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]], out = Buffer.alloc(84 + 12 * 50);
  out.writeUInt32LE(12, 80);
  quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]).forEach((t, n) => t.flatMap((i) => v[i]).forEach((x, k) => out.writeFloatLE(x, 84 + n * 50 + 12 + k * 4)));
  return out;
}
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', acceptDownloads: true }), page = await context.newPage();
  const problems = [];
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => problems.push(e.message));
  const start = async () => {
    await page.goto(server.url);
    await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
    await page.evaluate(async () => { const { state: S } = window.verslicer, p = S.printers.find((x) => x.model === 'Bambu Lab P1S'); if (!S.printerReady) await (await import('/src/core/presets.js')).choosePrinter(p.vendor, p.model); });
  };
  const run = (id) => page.evaluate(async (name) => { const { run: go } = await import('/src/core/actions-registry.js'); go(name); }, id); // not waited for: it may ask something
  const add = (name, bytes) => page.evaluate(async ([n, b]) => { const { addFiles } = await import('/src/core/files.js'); addFiles([new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], n)]); }, [name, bytes.toString('base64')]);
  const press = (id) => page.locator(`.vs-dialog [data-button=${id}]`).click(), title = (text) => page.locator('.vs-dialog-title', { hasText: text }).waitFor();
  const idle = () => page.waitForFunction(() => window.verslicer.state.idle), job = (code) => page.evaluate(new Function(`const S = window.verslicer.state; return ${code}`));
  const last = page.locator('.vs-ai-bubble').last(), tell = async (text) => { await page.locator('.vs-ai-ask input').fill(text); await page.keyboard.press('Enter'); await page.waitForFunction(() => !window.verslicer.state.aiBusy || document.querySelector('.vs-ai-review')); };

  await start();
  await add('tiny.stl', cube(1));
  await title('Object too small'); await press('yes'); await idle();
  assert.ok(Math.abs(await job('S.objects[0].instances[0].max[2]') - 25.4) < 0.01);
  await add('huge.stl', cube(3000));
  await title('Object too large'); await press('yes'); await idle();
  assert.ok(await job('S.objects[1].instances[0].max[2]') < 256);
  assert.equal(await job('S.es.undo'), 2, 'the answers belong to the step of the import');
  await add('empty.stl', Buffer.alloc(0));
  await title('VerSlicer error'); await press('ok'); await title('Warning'); await press('yes'); await idle();
  assert.deepEqual(await job('[S.objects.length, S.es.undo, S.selected.length]'), [2, 2, 1]);
  step('import: too small, too large, nothing in it');

  await run('edit.delete'); await idle();
  await run('assistant.toggle');
  const box = await page.locator('#assistant').boundingBox();
  assert.deepEqual([box.x, box.width], [1095, 345]);
  await tell('4 walls');
  await page.getByText('Settings to change (1)').waitFor(); await press('ok');
  await last.getByText('Adjusted infill and walls').waitFor();
  assert.equal(await job('S.cfg.print.wall_loops'), '4');
  await page.locator('.vs-ai-quick button').click(); await last.getByText('Put the last settings back.').waitFor();
  assert.equal(await job('S.cfg.print.wall_loops'), '2');
  await tell('rotate it 45 degrees'); await last.getByText('Rotated the selected model.').waitFor();
  await page.locator('[data-mode=tell]').click();
  await tell('What is a brim?'); await last.getByText('thin rim').waitFor();
  await tell('turn on supports'); await page.getByRole('button', { name: 'Make this change' }).click(); await page.locator('.vs-ai-review').waitFor(); await page.keyboard.press('Escape');
  await last.getByText('nothing was changed').waitFor();
  await page.locator('.vs-ai-close').click();
  assert.equal(await page.locator('#assistant').isVisible(), false);
  step('assistant: review, undo, Explain, Make this change');

  // What the visitor sees and keeps: the example, the focus, long chats, a narrower window.
  await page.locator('[data-action="assistant.toggle"]').click();
  await page.locator('[data-mode=change]').click();
  await page.locator('.vs-ai-modes button', { hasText: 'New chat' }).click();
  await page.locator('.vs-ai-quick button', { hasText: 'Will this print well?' }).click(); await last.getByText('weak spots').waitFor();
  assert.ok(await page.locator('.vs-ai-ask input').evaluate((n) => n === document.activeElement), 'the next words go into the field, not to the plate');
  await page.evaluate(async () => { const { state: S } = window.verslicer; while (S.chat.length < 200) S.chat.push({ role: 'user', text: 'old' }); (await import('/src/core/bus.js')).emit('chat'); });
  await tell('What is a brim?'); await last.getByText('thin rim').waitFor();
  assert.equal(await page.locator('.vs-ai-bubble').count(), 200);
  await page.locator('.vs-ai-sash').focus(); for (let i = 0; i < 50; i++) await page.keyboard.press('ArrowLeft');
  await page.setViewportSize({ width: 1024, height: 700 });
  assert.ok((await page.locator('#stage').boundingBox()).width > 200, 'the plate keeps room');
  await page.setViewportSize({ width: 1440, height: 900 }); await page.locator('.vs-ai-sash').dblclick();
  step('assistant: example, focus, long chat, narrower window');

  // With a connection. The API is a stand-in here: nothing leaves the machine.
  const replies = [], sent = [], use = (id, name, input) => ({ type: 'tool_use', id, name, input }), words = (text) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
  await context.route('https://api.anthropic.com/**', (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }, req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (req.url().includes('/models')) return route.fulfill({ headers, body: JSON.stringify({ data: [{ id: 'claude-opus-test', display_name: 'Test', type: 'model' }], has_more: false }) });
    sent.push(req.postDataJSON());
    const { status = 200, ...reply } = replies.shift();
    return route.fulfill({ status, headers, body: JSON.stringify(status === 200 ? { id: 'm', type: 'message', role: 'assistant', usage: { input_tokens: 1, output_tokens: 1 }, ...reply } : { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit is used up.' } }) });
  });
  await page.locator('.vs-ai-sign').click(); await press('yes');
  await page.locator('.vs-ai-key input').fill('열쇠'); await press('ok'); await page.locator('.vs-ai-wrong', { hasText: 'not accepted' }).waitFor();
  await page.locator('.vs-ai-key input').fill('sk-test'); await press('ok'); await page.getByText('Anthropic API connected').waitFor();
  const size = () => job('JSON.stringify(S.objects[0].instances[0].max.map((m, i) => Math.round(m - S.objects[0].instances[0].min[i])))'), size0 = await size(), walls = await job('S.cfg.print.wall_loops');
  replies.push({ stop_reason: 'tool_use', content: [use('a', 'model_action', { type: 'scale', factor: 0.5 })] }, { stop_reason: 'tool_use', content: [use('b', 'propose_changes', { changes: [{ key: 'wall_loops', value: '5', why: '' }] })] }, { status: 400 });
  await tell('please do your best with my little thing'); await page.locator('.vs-ai-review').waitFor(); await press('ok');
  await last.getByText('Your credit is used up.').waitFor();
  assert.notEqual(await size(), size0);
  await page.locator('.vs-ai-quick button', { hasText: 'Undo' }).click(); await last.getByText('Put the last settings back.').waitFor();
  assert.deepEqual([await size(), await job('S.cfg.print.wall_loops')], [size0, walls], 'one Undo for all that was done, also when it ended in an error');
  replies.push({ stop_reason: 'tool_use', content: [use('c', 'model_action', { type: 'rotate' }), use('d', 'model_action', { type: 'delete' }), use('e', 'propose_changes', { changes: [{ key: 'machine_start_gcode', value: 'M104 S400', why: '' }] })] }, words('Sorry.'));
  await tell('please do your worst with my little thing'); await last.getByText('Sorry.').waitFor();
  assert.deepEqual(sent.at(-1).messages.at(-1).content.map((c) => /missing|Unknown|not open/.test(c.content)), [true, true, true]);
  assert.equal(await job('S.objects.length'), 1);
  assert.ok(!sent.some((body) => JSON.stringify(body).includes('sk-test')));
  await page.locator('.vs-ai-sign').click(); await press('yes'); await page.getByText('Signed out.').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('vs.claudeKey')), '""');
  await page.locator('.vs-ai-close').click();
  step('assistant with a connection: key, one Undo, refused actions, errors');

  const [file] = await Promise.all([page.waitForEvent('download'), run('file.save')]);
  assert.equal(file.suggestedFilename(), 'tiny.3mf');
  await page.waitForFunction(() => !window.verslicer.state.project.dirty);
  const project = fs.readFileSync(await file.path());
  await add('mine.3mf', project);
  await title('Drop project file');
  assert.equal(await page.locator('.vs-dlg-drop input:checked').getAttribute('value'), 'models');
  await press('ok'); await idle();
  assert.equal(await job('S.objects.length'), 2);
  await run('file.new'); await title('VerSlicer - Save'); await press('no');
  await page.waitForFunction(() => !window.verslicer.state.objects.length && window.verslicer.state.idle);
  await add('mine.3mf', project); // on empty plates it opens without a question
  await page.waitForFunction(() => window.verslicer.state.project.name === 'mine.3mf' && window.verslicer.state.idle);
  assert.equal(await job('S.project.dirty'), false);
  step('project: saved, only its models, opened');

  // A browser that writes files in place: the first Save asks for the file, the next ones do not. The browser's private folder stands for the disk.
  await page.evaluate(() => { Object.defineProperty(navigator, 'webdriver', { get: () => false }); window.asked = 0; window.showSaveFilePicker = async ({ suggestedName }) => { window.asked++; return (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true }); }; });
  await run('file.save_as'); await page.waitForFunction(() => window.verslicer.state.project.handle);
  await run('shape.cube'); await idle(); await run('file.save');
  await page.waitForFunction(() => !window.verslicer.state.project.dirty && window.verslicer.state.idle);
  assert.deepEqual(await page.evaluate(async () => [window.asked, (await window.verslicer.state.project.handle.getFile()).size > 1000]), [1, true]);
  step('Save writes into its file');

  await page.evaluate(() => { window.webkitSpeechRecognition = class { start() { setTimeout(() => { this.onresult({ results: [[{ transcript: 'make it stronger' }]] }); }, 50); } stop() { this.onend(); } }; delete window.SpeechRecognition; });
  await run('assistant.voice'); await page.waitForTimeout(200); await run('assistant.voice');
  await page.locator('#assistant').waitFor();
  assert.equal(await page.locator('.vs-ai-ask input').inputValue(), 'make it stronger');
  await page.locator('.vs-ai-close').click();
  step('voice goes into the field');

  await run('shape.cube'); await idle();
  await page.evaluate(async () => (await import('/src/core/session.js')).saveNow());
  await start();
  await title('VerSlicer - Restore'); await press('yes');
  await page.waitForFunction(() => window.verslicer.state.objects.length === 3 && window.verslicer.state.idle);
  assert.equal(await job('S.project.dirty'), true);
  assert.deepEqual((await page.evaluate(async () => (await import('/src/core/recent.js')).recentFiles())).map((r) => r.name).sort(), ['mine.3mf', 'tiny.3mf']);
  step('restore question, recent files');

  await page.setViewportSize({ width: 390, height: 844 });
  await run('assistant.toggle');
  const sheet = await page.locator('#assistant').boundingBox();
  assert.deepEqual([sheet.x, sheet.y, sheet.width, sheet.height], [0, 0, 390, 844]);
  assert.ok((await page.locator('.vs-ai-send').boundingBox()).height >= 44);
  step('phone: the pane is a sheet');
  assert.deepEqual(problems, []);
} finally { await browser.close(); await server.close(); }
process.exit(0);
