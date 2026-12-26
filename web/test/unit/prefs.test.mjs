import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
const { DEFAULTS, pref, resetPrefs, setPref } = await import('../../src/core/prefs.js'), { answer, emit, on, question } = await import('../../src/core/bus.js');

test('a preference has its default until it is changed, and tells about it', () => {
  const heard = [], off = on('prefs', (e) => heard.push(e));
  assert.equal(pref('show_3d_navigator'), true);
  setPref('show_3d_navigator', false);
  setPref('show_3d_navigator', false);
  off();
  assert.equal(pref('show_3d_navigator'), false, 'false is a value too');
  assert.equal(kept.get('vs.pref.show_3d_navigator'), 'false');
  assert.deepEqual(heard, [{ key: 'show_3d_navigator', value: false }]);
  resetPrefs();
  assert.equal(pref('show_3d_navigator'), true);
  assert.throws(() => pref('no_such_thing'));
});

test('the defaults are those of the program', () => {
  const src = fs.readFileSync(new URL('../../../src/libslic3r/AppConfig.cpp', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''), wrong = [];
  for (const m of src.matchAll(/^\s*set_bool\("(\w+)", (true|false)\)/gm)) if (m[1] in DEFAULTS && DEFAULTS[m[1]] !== (m[2] === 'true')) wrong.push(m[0].trim());
  for (const m of src.matchAll(/^\s*set\("(\w+)", ?"([^"]*)"\)/gm)) if (m[1] in DEFAULTS && String(DEFAULTS[m[1]]) !== m[2] && !(typeof DEFAULTS[m[1]] === 'boolean' && DEFAULTS[m[1]] === (m[2] === '1'))) wrong.push(m[0].trim());
  assert.deepEqual(wrong, []);
});

test('events: everybody hears them, one that fails does not stop the others', async () => {
  const heard = [], { error } = console;
  console.error = () => {};
  const off = [on('tab', () => { throw new Error('mine'); }), on('tab', (e) => heard.push(e.to))];
  emit('tab', { to: 'preview' });
  off.forEach((f) => f());
  emit('tab', { to: 'home' });
  assert.deepEqual(heard, ['preview']);
  assert.equal(await question('sure', {}, 'no'), 'no', 'nobody there to answer');
  const gone = answer('sure', async ({ n }) => n + 1);
  assert.equal(await question('sure', { n: 1 }, 'no'), 2);
  gone();
  console.error = error;
  assert.equal(await question('sure', { n: 1 }, 'no'), 'no');
});
