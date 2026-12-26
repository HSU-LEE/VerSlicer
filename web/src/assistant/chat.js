// What the assistant does with a request: the built-in rules of understand.js first, the visitor's AI connection for the
// rest. Settings are reviewed before they change; what was done can be undone. No drawing here: panel.js draws on 'chat'.
import { S, hasModel } from '../state.js';
import { L, lang, t, tr } from '../i18n.js';
import * as ai from '../ai.js';
import { explain, labelOf, search, show } from '../settings.js';
import { prefs } from '../store.js';
import { SYMPTOMS, understand } from '../understand.js';
import { PURPOSES, purposeNote, sameValue } from '../words.js';
import * as act from '../core/actions.js';
import { emit, on } from '../core/bus.js';
import { KINDS, addFrom } from '../core/files.js';
import { redo, undo } from '../core/history.js';
import { resolveChanges, setOptions } from '../core/options.js';
import { purposeChanges } from '../core/purpose.js';
import { change } from '../core/queue.js';
import { slicePlate } from '../core/slicing.js';
import { SPOT, lookForSpots, openSpots, overhangAngle } from '../core/spots.js';
import { learned } from '../smart/history.js';
import { expectedEffects, summary } from './effects.js';
import { turnFor } from './judge.js';

/** S.chat holds the bubbles: { role: 'user' | 'assistant' | 'system', kind?: 'progress' | 'error', text }. */
export const chat = { quick: [], status: '', busy: false };
const MOST = 200;
const draw = () => emit('chat');
const add = (role, text, kind) => { S.chat.push({ role, text, kind }); if (S.chat.length > MOST) S.chat.splice(1, 1); };
export function status(text) { chat.status = text; draw(); }

const EXAMPLES = {
  change: () => [tr('Will this print well?'), tr('Make it stronger'), tr('Rotate it 45 degrees')],
  tell: () => [tr('What is a brim?'), tr('When do I need supports?'), tr('Why do corners lift?')],
};
const examples = () => { chat.quick = EXAMPLES[S.aiMode]().map((text) => ({ text, run: () => send(text) })); };
const welcome = () => (!ai.connected() ? t('asWelcome') : S.aiMode === 'tell' ? tr('Ask anything about printing. Nothing will be changed.') : tr('Say what you want: rotate it, make it stronger, stop the corners lifting. You see settings before they are applied.'));
/** The first bubble follows the mode and the connection. */
export function greet() { if (S.chat[0]?.role === 'system') S.chat[0].text = welcome(); draw(); }

let review = async () => false, running = null; // the dialog, set by panel.js; the request at work
export const reviewWith = (open) => { review = open; };

/** "New chat" */
export function reset() {
  running?.abort();
  ai.forget();
  S.chat = [];
  add('system', welcome());
  examples();
  status(tr('Ready'));
}
export function setMode(mode) {
  if (chat.busy || S.aiMode === mode) return;
  S.aiMode = mode;
  prefs.set('assistantMode', mode);
  if (!S.chat.some((m) => m.role !== 'system')) examples();
  greet();
}
export function stop() {
  if (!running) return;
  running.abort();
  add('system', tr('Stopped here.'), 'progress');
  status(tr('Cancelled.'));
}

export async function send(raw, answer = turn) {
  const text = raw.trim();
  if (!text || chat.busy) return false;
  chat.quick = [];
  add('user', text);
  const mine = running = new AbortController();
  chat.busy = S.aiBusy = true;
  draw();
  let end = tr('Answer ready');
  try { end = await answer(text, mine.signal) ?? end; } catch (e) { if (!mine.signal.aborted) { console.warn(e); end = reason(e); add('assistant', end, 'error'); } }
  if (running === mine) running = null;
  if (running) return true; // a new chat has begun meanwhile
  chat.busy = S.aiBusy = false;
  if (!mine.signal.aborted) chat.status = end;
  draw();
  return true;
}
/** A quick reply that is no sentence for understand.js. */
const again = (plan, text) => send(text, () => carryOut(plan));
const say = (text) => { if (text) add('assistant', text); };

/** What went wrong with the connection, in words. */
export function reason(e) {
  if (e?.status === 401 || e?.status === 403) return t('asKeyBad');
  if (e?.status === 429) return t('asLimit');
  if (e?.status >= 500) return t('asTrouble');
  if (/timed? ?out/i.test(e?.message ?? '')) return tr('Request timed out. Try again in a moment.');
  if (navigator.onLine && /imported module/i.test(e?.message ?? '')) return t('pageChanged');
  if (!navigator.onLine || /connection|fetch/i.test(e?.message ?? '')) return t('asOffline');
  return e?.message ? String(e.message) : tr('Something went wrong. Try again in a moment.');
}

// ---- one request --------------------------------------------------------------------------------

/** The answer is the text for the status line, if it is not "Answer ready". */
async function turn(text, signal) {
  const link = /https:\/\/\S+/.exec(text)?.[0];
  if (link && text.length - link.length < 25 && KINDS.test(new URL(link).pathname)) return openLink(link, text);
  if (/makerworld|메이커\s*월드/i.test(text)) {
    const words = text.replace(/https?:\/\/\S+|makerworld|메이커\s*월드|에서|찾아\s*줘?|검색해?\s*줘?|\b(?:from|on|find|search|for|me|a|an|the|in)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    say(t('asMakerWorld', { u: link ?? `https://makerworld.com/search/models${words ? `?keyword=${encodeURIComponent(words)}` : ''}` }));
    return;
  }
  const judged = turnFor(text, S.aiMode === 'change'), { apply } = judged, plan = understand(text), known = knows(text);
  const looks = plan.kind === 'plan' && !plan.changes.length && !plan.purpose && plan.actions.every((a) => a.type === 'check'); // changes nothing, so it may in either mode
  const offer = judged.offer || (S.aiMode === 'tell' && plan.kind === 'plan' && !known && !looks);
  if (looks && !ai.connected()) return carryOut(plan);
  if (S.aiMode === 'change' && !apply) { add('system', tr('This only needs an answer. Nothing will be changed.'), 'progress'); draw(); }
  if (apply && plan.kind === 'plan') {
    if (plan.actions[0]?.type === 'undo') return await goBack() ? tr('Done') : undefined;
    return carryOut(plan);
  }
  if (known && !ai.connected()) say(known);
  else if (ai.connected()) await cloud(text, signal, apply);
  else if (plan.kind === 'plan' && offer) say(`${t('asWould')}\n${wanted(plan).map(line).join('\n') || tr('Settings were already at the requested values — nothing changed.')}`);
  else {
    const about = plan.kind === 'question' ? plan.about : text, named = /\(([a-z0-9_]+)\)/.exec(text)?.[1], e = S.engineReady && (named in S.defs ? explain(named) : plan.kind === 'question' ? explain(about) ?? close(about) : text.length < 24 ? close(text) : null);
    if (!e) { add('system', t('asUnknown')); examples(); return; }
    say(`${e.label}\n${e.text ? `${e.text}\n` : ''}${t('asNow', { v: e.value })}`);
  }
  if (offer && !signal.aborted) {
    add('system', tr('Explain is selected, so nothing was changed. Choose Change to have it done.'));
    chat.quick = [{ text: tr('Make this change'), run: () => { setMode('change'); return send(text); } }];
  }
}
/** The questions that no setting's explanation answers. */
function knows(text) {
  const asks = /\?|뭐|왜|언제|어떻게|필요|설명|알려|what|why|when|how|need|explain/i.test(text);
  if (!asks || /잘\s*(뽑|나올|될)|print well/i.test(text)) return '';
  const found = [[/모서리|휘|뒤틀|corner|warp|curl/i, 'asCorners'], [/거미줄|실이|string/i, 'asStrings'], [/첫\s*층|first layer/i, 'asFirstLayer'], ...(text.length < 28 ? [[/브림|\bbrim/i, 'asBrim'], [/서포트|지지대|support/i, 'asSupport']] : [])].find(([re]) => re.test(text))?.[1]; // longer: about one certain setting
  return found ? t(found, { a: S.cfg.print.support_threshold_angle ? overhangAngle() : 30 }) : '';
}
/** The setting whose name has the longest of the words: "what does the wall generator thing do". */
function close(about) {
  for (const w of about.toLowerCase().split(' ').filter((x) => x.length > 1).sort((a, b) => b.length - a.length)) if (search(w, 1)[0]?.label.toLowerCase().includes(w)) return explain(w);
  return null;
}

// ---- changing -----------------------------------------------------------------------------------

const wanted = (plan) => resolveChanges([...(plan.purpose ? purposeChanges(plan.purpose).list : []), ...plan.changes]).map((c) => ({ ...c, from: [S.cfg[c.scope][c.key]].flat()[0] }));
const word = (v) => (v === true ? '1' : v === false ? '0' : String(v));
const line = (c) => `${labelOf(c.key)}: ${show(c.key, c.from)} → ${show(c.key, word(c.to))}`;
const put = (text, ...values) => values.reduce((s, v) => s.replace(/%(\d+\$)?[sdg]|%\d+%/, () => v), text);

const axis = (a) => ({ x: 0, y: 1, z: 2 }[a.axis] ?? 2);
const ACTIONS = {
  rotate: (a) => act.rotateBy(axis(a), a.degrees),
  scale: (a) => act.scaleBy(a.factor),
  height(a) { const b = act.boxOf(act.targets()), i = axis(a); return b ? act.resize(i, a.by ? b.max[i] - b.min[i] + a.by * a.mm : a.mm) : false; },
  fit: () => act.scaleToFit(), center: () => act.center(), mirror: (a) => act.mirror(axis({ axis: 'x', ...a })),
  orient: () => act.orient(), arrange: () => act.arrange(), copies: (a) => act.addInstances(a.add),
  delete: () => act.remove(), repair: () => act.repair(),
  cut() {
    const [item] = act.targets(), b = item && act.boxOf([item]);
    return b ? act.cut(item, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...b.max.map((m, i) => (m + b.min[i]) / 2), 1]) : false;
  },
};
/** What the review says about an action. */
function describe(a) {
  const turn = ['x', 'y', 'z'].map((k) => (k === (a.axis ?? 'z') ? a.degrees : 0));
  return { rotate: () => put(tr('rotate selection (deg %s, %s, %s)'), ...turn), scale: () => put(tr('scale selection (factor %s)'), a.factor), copies: () => tr('copy (duplicate) selection'), arrange: () => tr('auto-arrange objects on plate'),
    repair: () => tr('repair mesh'), mirror: () => tr('mirror model'), slice: () => tr('slice current plate') }[a.type]?.() ?? '';
}
const moves = (a) => !['check', 'undo', 'slice'].includes(a.type);
/** With several models and none chosen, these would not know which one is meant. */
const needsPick = (list) => !act.targets().length && list.some((a) => ['rotate', 'scale', 'height', 'delete', 'cut', 'mirror', 'copies'].includes(a.type));

async function carryOut({ purpose, changes, actions, symptom }) {
  const plan = { purpose, changes }, slices = actions.some((a) => a.type === 'slice'), work = actions.filter(moves);
  if (!S.printerReady) { say(t('needPrinter')); return; }
  if ((work.length || slices || actions.length) && !hasModel()) { say(tr('Nothing was applied. Put a model on the plate and try again.')); return; }
  if (needsPick(work)) { say(t('pickFirst')); return; }
  if (actions.some((a) => a.type === 'check')) {
    say(await spots());
    const [often] = learned(); // the usual problem of this printer: its remedy is one press away
    if (often && resolveChanges(often.changes).length) chat.quick = [{ text: often.label, run: () => again({ changes: often.changes, actions: [], symptom: often.id }, often.label) }];
    if (actions.length === 1 && !changes.length && !purpose) return;
  }
  const rows = wanted(plan), gone = work.filter((a) => a.type === 'delete');
  if (rows.length || gone.length) {
    const message = purpose ? `${L(PURPOSES[purpose].name)}. ${purposeNote(S.purposes[purpose].options, lang.index)}` : symptom ? SYMPTOMS.find((s) => s.id === symptom).changes.map((c) => L(c.why)).join('. ') : '';
    const names = [...new Set(act.targets().map((i) => act.objectOf(i.object)?.name))].join(', ');
    if (!await review({ message, slices, important: gone.map(() => put(tr('Delete from the plate: %s'), names)), settings: rows.map(line), other: actions.map(describe).filter(Boolean), effects: expectedEffects(rows) })) return cancelled();
  } else if ((changes.length || purpose) && !work.length && !slices) { say(tr('Settings were already at the requested values — nothing changed.')); return; }
  const done = await apply(rows, purpose, work);
  if (!done) { say(t('aiFailed')); return t('aiFailed'); }
  if (rows.length || work.length) say(summary(rows, work.map((a) => a.type)));
  if (slices) { say(tr('Started slicing the current plate.')); emit('goto', { tab: 'preview' }); emit('chatDone'); slicePlate(); }
  offerUndo();
  return tr('Done');
}
function cancelled() { say(tr('Cancelled — nothing was changed.')); return tr('Cancelled.'); }

/** Makes the changes and remembers them for "Undo last AI change". False: something failed; what was done before it stays and can be undone. */
async function apply(rows, purpose, work) {
  const old = { purpose: S.purpose, purposeKeys: S.purposeKeys };
  let steps = 0, ok = true;
  if (rows.length) {
    ok = await change('Change settings', async () => {
      await setOptions(rows);
      if (purpose) { S.purpose = purpose; S.purposeKeys = rows.map((r) => r.key).filter((k) => k in S.purposes[purpose].options); }
    }, { objects: false }) !== false;
    if (ok) steps++;
  }
  for (const a of ok ? work : []) { ok = await ACTIONS[a.type]?.(a) !== false; if (!ok) break; steps++; }
  if (steps) last = { rows: rows.length ? rows : [], old, steps, at: jobs };
  return ok;
}

let last = null, jobs = 0; // jobs: changes of any kind until now
on('job', () => { jobs++; });
export const canUndoLast = () => Boolean(last) && !chat.busy && S.phase !== 'slicing' && (jobs === last.at || last.rows.length > 0);
const offerUndo = () => { if (last) chat.quick = [{ text: tr('Undo'), run: undoLast }]; };
/** "Undo last AI change": the steps themselves when nothing came after them, else the settings that are still as the assistant left them. */
export async function undoLast() {
  if (!canUndoLast()) return false;
  const { rows, old, steps, at } = last;
  let ok = true;
  if (jobs === at) for (let i = 0; i < steps; i++) ok = await undo() && ok;
  else {
    const back = rows.filter((r) => r.key in S.cfg[r.scope] && sameValue([S.cfg[r.scope][r.key]].flat()[0], word(r.to))).map((r) => ({ scope: r.scope, key: r.key, to: r.from }));
    ok = back.length > 0 && await change('Undo last AI change', async () => { await setOptions(back); Object.assign(S, old); }, { objects: false }) !== false;
  }
  last = null;
  chat.quick = [];
  if (ok) say(tr('Put the last settings back.'));
  draw();
  return ok;
}
async function goBack() {
  if (last && jobs === last.at) { const { steps } = last; last = null; for (let i = 0; i < steps; i++) if (!await undo()) return false; } else if (!await undo()) { say(t('aiFailed')); return false; }
  say(tr('Put the last settings back.'));
  chat.quick = [{ text: tr('Redo'), run: async () => { chat.quick = []; await redo(); draw(); } }];
  return true;
}

/** Looks at the plate as it is now; the answer is in openSpots(). */
async function look() {
  if (hasModel() && S.phase !== 'slicing') await new Promise((done) => { const off = on('spots', () => { off(); clearTimeout(late); done(); }), late = setTimeout(() => { off(); done(); }, 15_000); lookForSpots(); });
}
/** "Will this print well?" */
async function spots() {
  await look();
  const open = openSpots().filter((s) => !s.done);
  if (!open.length) return t('asNoSpots');
  return [t('asSpots'), ...open.map((s) => `• ${open.length > 1 && S.objects.length > 1 ? `${s.name}: ` : ''}${L(SPOT[s.id].text)}`)].join('\n');
}

async function openLink(link, text) {
  if (S.aiMode === 'tell') {
    add('system', tr('Explain is selected, so the model was not loaded. Choose Change to load it.'));
    chat.quick = [{ text: tr('Make this change'), run: () => { setMode('change'); return send(text); } }];
    return;
  }
  if (!await addFrom(link)) return cancelled();
  return tr('Done');
}

async function cloud(text, signal, may) {
  let changed = false;
  await look(); // the model is told what is weak
  const r = await ai.ask(text, {
    async propose(list) {
      if (!may) return 'The user only wants an answer. Nothing can be changed.';
      const rows = wanted({ changes: list });
      if (!rows.length) return 'All of these already have that value.';
      if (!await review({ settings: rows.map(line), effects: expectedEffects(rows) })) return 'The user declined. Nothing was changed.';
      if (!await apply(rows, null, [])) return 'It failed and nothing was changed.';
      changed = true;
      return 'The user approved and the changes were applied.';
    },
    async act(a) {
      if (!may) return 'The user only wants an answer. Nothing can be changed.';
      if (a.type === 'check') return hasModel() ? spots() : 'There is no model on the plate.';
      if (a.type === 'slice') { if (!hasModel()) return 'There is no model on the plate.'; emit('goto', { tab: 'preview' }); emit('chatDone'); slicePlate(); return 'Slicing has started.'; }
      if (!ACTIONS[a.type]) return 'Unknown action';
      if (!hasModel()) return 'There is no model on the plate.';
      if (a.type === 'scale' && !(a.factor > 0.005 && a.factor < 100)) return 'factor is out of range';
      if (needsPick([a])) return 'Nothing was done: there are several models. Ask the user to select one first.';
      if (!await apply([], null, [a])) return 'It failed and nothing was changed.';
      changed = true;
      return 'Done.';
    },
  }, { signal });
  if (signal.aborted) return;
  say(r.refused ? t('asNoAnswer') : r.text?.replace(/\*\*/g, '') || (changed ? tr('Print settings updated.') : tr('OK.')));
  if (changed) offerUndo();
}
