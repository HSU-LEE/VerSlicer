// Optional: the assistant answers through Claude with the visitor's own API key.
// The model can look things up and propose; only the visitor's click applies a proposal.
import { S } from './state.js';
import { lang } from './i18n.js';
import { labelOf, search, show } from './settings.js';
import { prefs } from './store.js';

let client = null;
let model = null;
let history = [];

export const connected = () => Boolean(prefs.get('claudeKey', ''));
export function connect(key) { prefs.set('claudeKey', key.trim()); client = model = null; history = []; }
export function disconnect() { prefs.set('claudeKey', ''); client = model = null; history = []; }
export const forget = () => { history = []; };

const TOOLS = [
  { name: 'find_settings', description: 'Search the slicer settings by name, symptom or key. Returns keys with label, current value, allowed values, limits and explanation. Always look a key up before proposing it.', input_schema: { type: 'object', properties: { query: { type: 'string', description: 'One or a few words, e.g. "seam position"' } }, required: ['query'], additionalProperties: false } },
  { name: 'propose_changes', description: 'Show the user a review card with setting changes. Nothing changes until they press Apply. Use at most once per answer.', input_schema: { type: 'object', properties: { changes: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, value: { type: 'string', description: 'New value as text: "4", "30%", "true", "gyroid"' }, why: { type: 'string', description: 'Short reason in the user\'s language, under 60 characters' } }, required: ['key', 'value', 'why'], additionalProperties: false } } }, required: ['changes'], additionalProperties: false } },
  { name: 'model_action', description: 'Do something with the models on the plate. It is applied at once and can be undone.', input_schema: { type: 'object', properties: { type: { type: 'string', enum: ['rotate', 'scale', 'height', 'orient', 'arrange', 'center', 'copies', 'repair', 'check', 'slice'] }, axis: { type: 'string', enum: ['x', 'y', 'z'] }, degrees: { type: 'number' }, factor: { type: 'number', description: '0.5 is half, 2 is double' }, mm: { type: 'number' }, add: { type: 'integer', description: 'How many extra copies' } }, required: ['type'], additionalProperties: false } },
];

function system() {
  return [
    'You are the assistant inside VerSlicer, a 3D-print slicer that runs in the browser (OrcaSlicer engine).',
    `Answer in ${lang.index ? 'English' : 'Korean'}, in two to four short sentences, for someone who may be new to 3D printing. Do not show raw setting keys.`,
    S.aiMode === 'tell' ? 'The user chose "Explain": only explain. You cannot change anything.' : 'The user chose "Change": propose setting changes with propose_changes; they review them. Change only what the request needs.',
    'You cannot send jobs to a printer or create geometry. Never claim a change was made: a proposal waits for the user.',
  ].join('\n');
}

function context() {
  const objects = S.objects.flatMap((o) => o.instances.filter((i) => i.plate === S.plate).map((i) => ({ name: o.name, size_mm: i.max.map((m, k) => Number((m - i.min[k]).toFixed(1))) })));
  const keys = ['layer_height', 'wall_loops', 'sparse_infill_density', 'sparse_infill_pattern', 'enable_support', 'support_type', 'brim_type', 'brim_width', 'top_shell_layers', 'outer_wall_speed'];
  return JSON.stringify({
    printer: S.es?.printer.name, nozzle: S.es?.printer.nozzles, filament: S.es?.filaments, process: S.es?.print, objects,
    settings: Object.fromEntries(keys.map((k) => [k, S.cfg.print[k]])), nozzle_temperature: S.cfg.filament.nozzle_temperature,
    weak_spots: (S.spots ?? []).map((s) => s.id), last_slice: S.result && !S.stale ? { minutes: Math.round(S.result.time / 60), grams: Math.round(S.result.grams) } : null,
  });
}

/** The newest Opus this key may use. The list starts with the newest model. */
async function pickModel() {
  for await (const m of client.models.list()) if (m.id.startsWith('claude-opus')) return m.id;
  throw new Error(lang.index ? 'This key has no suitable model.' : '이 키로 쓸 수 있는 모델이 없습니다.');
}

/** handlers: { propose(changes) -> text, act(action) -> Promise<text> }. Returns the answer's text. */
export async function ask(text, handlers) {
  if (!client) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    client = new Anthropic({ apiKey: prefs.get('claudeKey', ''), dangerouslyAllowBrowser: true });
  }
  model ??= await pickModel();
  const turn = history.length;
  history.push({ role: 'user', content: `<state>${context()}</state>\n${text}` });
  const said = [];
  try {
    for (let step = 0; step < 8; step++) {
      const reply = await client.beta.messages.create({
        model, max_tokens: 16000, system: system(), messages: history, output_config: { effort: 'medium' },
        tools: S.aiMode === 'tell' ? TOOLS.slice(0, 1) : TOOLS,
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      });
      history.push({ role: 'assistant', content: reply.content });
      for (const b of reply.content) if (b.type === 'text' && b.text.trim()) said.push(b.text.trim());
      if (reply.stop_reason === 'refusal') { history.length = turn; return { refused: true }; }
      if (reply.stop_reason !== 'tool_use') break;
      const results = [];
      for (const b of reply.content) {
        if (b.type !== 'tool_use') continue;
        let content, is_error = false;
        try { content = await run(b.name, b.input, handlers); } catch (e) { content = String(e?.message ?? e); is_error = true; }
        results.push({ type: 'tool_result', tool_use_id: b.id, content, is_error });
      }
      history.push({ role: 'user', content: results });
    }
  } catch (e) {
    history.length = turn; // a failed turn must not poison the next one
    throw e;
  }
  return { text: said.join('\n\n') };
}

async function run(name, input, handlers) {
  if (name === 'find_settings') {
    return JSON.stringify(search(String(input.query ?? ''), 8).map((r) => {
      const d = S.defs[r.key];
      return { key: r.key, label: r.label, current: show(r.key, S.cfg[r.scope][r.key]), type: d.type, values: d.values, min: d.min, max: d.max, unit: d.unit, explanation: (d.tooltip ?? '').slice(0, 400) };
    }));
  }
  if (name === 'propose_changes') {
    const list = (Array.isArray(input.changes) ? input.changes : []).filter((c) => c && typeof c.key === 'string');
    const unknown = list.filter((c) => !S.defs[c.key]).map((c) => c.key);
    if (unknown.length) throw new Error(`Unknown setting keys: ${unknown.join(', ')}. Use find_settings first.`);
    const value = (c) => {
      if (!S.defs[c.key].type.startsWith('bool')) return String(c.value);
      const on = /^(true|on|yes|1)$/i.test(c.value), off = /^(false|off|no|0)$/i.test(c.value);
      if (!on && !off) throw new Error(`${c.key} is a switch: use "true" or "false".`);
      return on;
    };
    return handlers.propose(list.map((c) => ({ scope: S.defs[c.key].scope, key: c.key, to: value(c), why: [String(c.why ?? ''), String(c.why ?? '')] })));
  }
  if (name === 'model_action') return handlers.act(input);
  throw new Error(`Unknown tool: ${name}`);
}
export { labelOf };
