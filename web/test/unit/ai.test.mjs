import assert from 'node:assert/strict';
import test from 'node:test';

// The optional Claude connection against a pretend API: which model is asked, tools, refusals, failed turns.
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
globalThis.document ??= { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const replies = [], sent = [];
globalThis.fetch = async (url, init) => {
  const path = new URL(String(url?.url ?? url)).pathname, json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/v1/models') return json({ data: ['claude-other-9', 'claude-opus-new', 'claude-opus-old'].map((id) => ({ id, type: 'model' })), has_more: false, first_id: 'a', last_id: 'b' });
  sent.push(JSON.parse(init.body));
  const next = replies.shift();
  return next.status ? json({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }, next.status) : json({ id: 'msg', type: 'message', role: 'assistant', usage: { input_tokens: 1, output_tokens: 1 }, ...next });
};
const { S } = await import('../../src/state.js');
const ai = await import('../../src/ai.js');
Object.assign(S, { objects: [], plate: 0, aiMode: 'change', cfg: { print: {}, filament: {}, printer: {} }, spots: [], result: null });
const text = (t) => ({ type: 'text', text: t });

test('asks the newest Opus the key offers and keeps the conversation append-only', async () => {
  ai.connect('key');
  replies.push({ stop_reason: 'end_turn', content: [text('안녕하세요')] }, { stop_reason: 'end_turn', content: [text('네')] });
  assert.equal((await ai.ask('안녕', {})).text, '안녕하세요');
  assert.equal(sent[0].model, 'claude-opus-new');
  await ai.ask('고마워', {});
  assert.deepEqual(sent[1].messages.slice(0, 2).map((m) => m.role), ['user', 'assistant']);
  assert.deepEqual(sent[1].messages[0], sent[0].messages[0]);
});

test('model actions run and report back', async () => {
  const done = [];
  replies.push({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'model_action', input: { type: 'rotate', degrees: 45 } }] }, { stop_reason: 'end_turn', content: [text('돌렸습니다')] });
  assert.equal((await ai.ask('돌려줘', { act: async (a) => { done.push(a.type); return 'ok'; } })).text, '돌렸습니다');
  assert.deepEqual(done, ['rotate']);
  assert.equal(sent.at(-1).messages.at(-1).content[0].tool_use_id, 't1');
});

test('explain mode offers no tool that changes anything', async () => {
  S.aiMode = 'tell';
  replies.push({ stop_reason: 'end_turn', content: [text('설명')] });
  await ai.ask('이게 뭐야', {});
  assert.deepEqual(sent.at(-1).tools.map((t) => t.name), ['find_settings']);
  S.aiMode = 'change';
});

test('a refusal or a failed turn leaves no trace in the conversation', async () => {
  const before = sent.at(-1).messages.length + 1; // with the last answer
  replies.push({ stop_reason: 'refusal', content: [] });
  assert.ok((await ai.ask('?', {})).refused);
  replies.push({ status: 400 });
  await assert.rejects(ai.ask('!', {}));
  replies.push({ stop_reason: 'end_turn', content: [text('ok')] });
  await ai.ask('다시', {});
  assert.equal(sent.at(-1).messages.length, before + 1);
});

test('switches reach the engine as switches', async () => {
  S.defs = { enable_support: { scope: 'print', type: 'bool' }, wall_loops: { scope: 'print', type: 'int' } };
  let got;
  replies.push({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'propose_changes', input: { changes: [{ key: 'enable_support', value: 'true', why: '' }, { key: 'wall_loops', value: '4', why: '' }] } }] }, { stop_reason: 'end_turn', content: [text('ok')] });
  await ai.ask('서포트', { propose: (list) => { got = list.map((c) => c.to); return 'shown'; } });
  assert.deepEqual(got, [true, '4']);
});
