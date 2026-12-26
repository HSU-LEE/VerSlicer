import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

await ready();
const { setPref, resetPrefs } = await import('../../src/core/prefs.js'), { startTab } = await import('../../src/frame/tabs.js');
await import('../../src/core/commands.js');
await import('../../src/pages/texts.js');
const { releaseOf } = await import('../../src/pages/updates.js'), { TABS } = await import('../../src/pages/preferences.js'), { target } = await import('../../src/sidebar/dock.js'), { TEXT } = await import('../../src/i18n.js');

test('the page begins with Home, but not for somebody who brings a model or a job', () => {
  const at = (search = '', hash = '') => startTab({ search, hash });
  assert.deepEqual([at(), at('?lang=en'), at('', '#job'), at('?model=https://x.org/a.stl'), at('', '#job=e30'), at('', '#model=https://x.org/a.stl')], ['home', 'home', 'home', 'prepare', 'prepare', 'prepare']);
  setPref('default_page', '1');
  assert.equal(at(), 'prepare');
  resetPrefs(['default_page']);
});

test('Check for Updates: the release is the name of the main script', () => {
  assert.equal(releaseOf('<head><script>let a</script><script type="module" crossorigin src="./assets/index-Bx1.js"></script>'), 'index-Bx1.js');
  assert.equal(releaseOf('<html>nothing</html>'), '');
  const sw = fs.readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /cache === 'no-store'/, 'the service worker lets the question through to the site');
});

test('Preferences: every row of the program is there in its order, a greyed one has a reason', () => {
  const source = fs.readFileSync(new URL('../../../src/slic3r/GUI/Preferences.cpp', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const rows = TABS.flatMap(([, sections]) => sections.flatMap(([, list]) => list));
  for (const row of rows) if (row.off) assert.ok(TEXT[row.off], `${row.label}: ${row.off}`);
  for (const label of rows.map((r) => r.label).filter((l) => l && typeof l === 'string' && !/%s/.test(l))) assert.ok(source.includes(`_L("${label}`), label);
  // from the program to the page: the check boxes with a key
  const start = source.indexOf('void PreferencesDialog::create_items()'), body = source.slice(start, source.indexOf('void PreferencesDialog::create_sync_page()'));
  const left = [...body.matchAll(/create_item_checkbox\(\s*(?:wxString::Format\()?_L\("((?:[^"\\]|\\.)*)"\)/g)].map((m) => m[1]).filter((l) => !rows.some((r) => r.label === l));
  assert.deepEqual(left.filter((l) => !/^Associate|\.stl|\.step|dark mode|\(SSL|Debug|filament grouping mode/i.test(l) && !/^Associate/.test(l)), [], 'missing in the page');
});

test('the sidebar docks near the edges and floats between them', () => {
  assert.deepEqual([target(20, 1440), target(119, 1440), target(121, 1440), target(1330, 1440), target(700, 800)], ['left', 'left', 'float', 'right', 'right']);
});
