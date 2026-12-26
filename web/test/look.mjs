// A picture of the page as it is in src/ now, without a build:
//   node test/look.mjs out.png [--en] [--dark] [--size 1440x900] [--printer "Bambu Lab P1S"] [--model benchy|cube|none] [--slice] [--do "js"] [--page widgets.html]
//   node test/look.mjs serve [port]      only the server, for a browser
// --do runs in the page after everything else, as the body of an async function with S, run(id, ctx) of the action registry and
// load(path under src/): --do "await run('tab.toggle'); (await load('core/actions.js')).select([])"
// What it returns, console errors and page errors are printed. Several can run at the same time.
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from './server.mjs';

const args = process.argv.slice(2), flag = (name) => args.includes(`--${name}`), value = (name, otherwise) => (flag(name) ? args[args.indexOf(`--${name}`) + 1] : otherwise);
if (args[0] === 'serve') { const { url } = await serve(Number(args[1] ?? 5180)); console.log(url); } else {
  const out = args[0] && !args[0].startsWith('--') ? args[0] : 'look.png', [width, height] = value('size', '1440x900').split('x').map(Number), touch = width < 760 || height < 490;
  const { chromium } = createRequire(import.meta.url)('playwright'), server = await serve(), browser = await chromium.launch(CHROMIUM);
  try {
    const context = await browser.newContext({ viewport: { width, height }, locale: flag('en') ? 'en-US' : 'ko-KR', colorScheme: flag('dark') ? 'dark' : 'light', ...(touch && { isMobile: true, hasTouch: true }) });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('page error:', e.message));
    page.on('console', (m) => { if (/error|warning/.test(m.type()) && !/GL Driver/.test(m.text())) console.log(`${m.type()}:`, m.text()); });
    await page.goto(server.url + value('page', ''));
    await page.waitForFunction(() => window.verslicer?.state.engineReady || window.verslicer?.state.engineError, null, { timeout: 60_000 });
    const got = await page.evaluate(async ({ printer, model, slice, code }) => {
      const load = (path) => import(`/src/${path}`), { state: S } = window.verslicer, { run } = await load('core/actions-registry.js');
      const calm = async () => { while (!S.idle) await new Promise((r) => setTimeout(r, 50)); };
      const known = S.printers.find((p) => p.model === printer);
      if (known) await (await load('core/presets.js')).choosePrinter(known.vendor, known.model);
      if (model !== 'none') await run(model === 'cube' ? 'shape.cube' : `handy.${model}`);
      await calm();
      if (slice) { await run('slice.plate'); await calm(); if (S.error) return `not sliced: ${S.error.message}`; }
      return code ? await new Function('S', 'run', 'load', `return (async () => { ${code} })()`)(S, run, load) : undefined;
    }, { printer: value('printer', 'Bambu Lab P1S'), model: value('model', 'benchy'), slice: flag('slice'), code: value('do', '') });
    if (got !== undefined) console.log(got);
    await page.waitForTimeout(500);
    await page.screenshot({ path: out });
    console.log(out);
  } finally { await browser.close(); await server.close(); }
}
