// What the assistant does with a request: the built-in rules of understand.js first, the visitor's AI connection for the
// rest. Settings are reviewed before they change; what was done can be undone. No drawing here: panel.js draws on 'chat'.
import { S, hasModel } from '../state.js';
import { L, lang, t, tr } from '../i18n.js';
import * as ai from '../ai.js';
import { explain, labelOf, search, show } from '../settings.js';
import { prefs } from '../store.js';
import { SYMPTOMS, understand } from '../understand.js';
import { PURPOSES, purposeNote, ro, sameValue } from '../words.js';
import * as act from '../core/actions.js';
import { emit, on } from '../core/bus.js';
import { KINDS, addFrom } from '../core/files.js';
import { redo, undo } from '../core/history.js';
import { resolveChanges, setOptions } from '../core/options.js';
import { arrangePlate } from '../core/plates.js';
import { purposeChanges } from '../core/purpose.js';
import { change } from '../core/queue.js';
import { slicePlate } from '../core/slicing.js';
import { SPOT, lookForSpots, openSpots, overhangAngle } from '../core/spots.js';
import { learned } from '../smart/history.js';
import { expectedEffects, summary } from './effects.js';
import { turnFor } from './judge.js';
import { within } from './limits.js';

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
  if (e?.status === 404) return t('asModelGone');
  if (e?.status === 429) return t('asLimit');
  if (e?.status >= 500) return t('asTrouble');
  if (/timed? ?out/i.test(e?.message ?? '')) return tr('Request timed out. Try again in a moment.');
  if (navigator.onLine && /imported module/i.test(e?.message ?? '')) return t('pageChanged');
  if (!navigator.onLine || /connection|fetch/i.test(e?.message ?? '')) return t('asOffline');
  if (e?.apiMessage) return String(e.apiMessage); // such as a used-up credit
  return e?.message ? String(e.message) : tr('Something went wrong. Try again in a moment.');
}

// ---- one request --------------------------------------------------------------------------------

const pathOf = (link) => { try { return new URL(link).pathname; } catch { return ''; } };
/** The answer is the text for the status line, if it is not "Answer ready". */
async function turn(text, signal) {
  const link = /https:\/\/\S+/.exec(text)?.[0];
  if (link && text.length - link.length < 25 && KINDS.test(pathOf(link))) return openLink(link, text);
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
  else if (!ai.connected() && FAILED.test(text) && !plan.changes?.length && !plan.actions?.length) { say(tr('How did the print come out?')); chat.quick = remedies(); return; }
  else if (ai.connected()) await cloud(text, signal, apply);
  else if (plan.kind === 'plan' && offer && !S.printerReady) { say(t('needPrinter')); return; }
  else if (plan.kind === 'plan' && offer) say(`${t('asWould')}\n${wanted(plan).map(line).join('\n') || tr('Settings were already at the requested values — nothing changed.')}`);
  else {
    const about = plan.kind === 'question' ? plan.about : text, named = /\(([a-z0-9_]+)\)/.exec(text)?.[1], e = S.engineReady && (Object.hasOwn(S.defs, named ?? '') ? explain(named) : plan.kind === 'question' || text.length < 24 ? meant(text) ?? close(about) : null);
    if (!e) { add('system', t('asUnknown')); examples(); return; }
    say(`${e.label}\n${e.text ? `${e.text}\n` : ''}${S.printerReady ? t('asNow', { v: e.value }) : ''}`.trim());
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
const FAILED = /실패|망했|망쳤|잘못\s*(나|뽑)|이상하게\s*(나|뽑)|\bfail(s|ed|ing|ure)?\b|went wrong|came out (bad|wrong)/i;
/** "The print failed": what can have happened, each one press away from its remedy. */
const remedies = () => [['lift', 'The first layer came loose'], ['warp', 'Corners lifted or warped'], ['string', 'Strings or blobs between parts'], ['shift', 'Layers shifted sideways'], ['rough', 'Rough or wavy walls']].map(([id, name]) => {
  const text = tr(name), { changes } = SYMPTOMS.find((s) => s.id === id);
  return { text, run: () => (S.aiMode === 'tell' ? send(text) : again({ changes, actions: [], symptom: id }, text)) };
});
/** What people call a setting, when its own name is another or several begin alike. */
const NAMES = [[/리트랙션|retract/i, 'retraction_length'], [/벽|\bwalls?\b|perimeter/i, 'wall_loops'], [/첫\s*층\s*높이|first layer height/i, 'initial_layer_print_height'], [/채우기|인필|infill/i, 'sparse_infill_density'], [/래프트|\braft/i, 'raft_layers'],
  [/스커트|\bskirt/i, 'skirt_loops'], [/노즐\s*온도|nozzle temp/i, 'nozzle_temperature'], [/프라임\s*타워|prime tower/i, 'enable_prime_tower'], [/z[- ]?hop|z\s*홉/i, 'z_hop'], [/재봉선|이음새|\bseam/i, 'seam_position'], [/서포트|지지대|\bsupports?\b/i, 'enable_support']];
function meant(text) {
  const plate = S.es?.bed_type && /베드\s*온도|(bed|plate) temp|temp\w* .*\bbed/i.test(text) && resolveChanges([{ scope: 'filament', key: 'bed', to: -1 }])[0]?.key;
  if (plate) return explain(plate);
  const whole = close(text, true), [re, key] = NAMES.find(([x, k]) => x.test(text) && k in S.defs) ?? [];
  return key && !(whole?.label.length > re.exec(text)[0].length) ? explain(key) : whole;
}
/** The setting whose name has one of the words, the longest first: "what does the wall generator thing do". all: the name says it in full. */
const SMALL = /^(what|does|this|that|with|will|would|have|from|when|your|there|print|prints|printed|printing|make|long|take|much|many|good|best|well|more|than|between|difference|temperature|enough|should|thing|today|뭐야|출력|프린트|필요|온도|차이|얼마나|좋아|설명|오늘)/;
function close(about, all = false) {
  const words = about.toLowerCase().split(/[\s?!.,]+/).filter((x) => x.length > 1);
  if (all) {
    const text = ` ${words.join(' ')} `, hit = Object.keys(S.defs).map((k) => [k, labelOf(k).toLowerCase()]).filter(([, l]) => l.length > 5 && l.includes(' ') && text.includes(l)).sort((a, b) => b[1].length - a[1].length)[0];
    return hit ? explain(hit[0]) : null;
  }
  for (const w of words.filter((x) => (/[가-힣]/.test(x) ? x.length > 1 : x.length > 3) && !SMALL.test(x)).sort((a, b) => b.length - a.length)) for (const part of /[가-힣]{3,}$/.test(w) ? [w, w.slice(0, -1)] : [w]) {
    const hit = search(part, 1)[0];
    if (hit?.label.toLowerCase().split(/[\s,()/]+/).some((l) => l.startsWith(part))) return explain(hit.key);
  }
  return null;
}

// ---- changing -----------------------------------------------------------------------------------

const now = (c) => [S.cfg[c.scope][c.key]].flat()[0];
const beyond = (key, v) => { const [low, high] = ['low', 'high'].map((k) => Number([S.cfg.filament[`nozzle_temperature_range_${k}`]].flat()[0])); return /^nozzle_temperature/.test(key) && high > 0 && (Number(v) < low ? low : Number(v) > high ? high : 0); };
/** The changes of a plan: worked out, inside the limits of the printer, without what is so already. */
function wanted(plan) {
  const list = resolveChanges([...(plan.purpose ? purposeChanges(plan.purpose).list.filter((p) => !plan.changes.some((c) => c.key === p.key)) : []), ...plan.changes]).map((c) => {
    let to = within(c.key, c.to);
    if (c.why && beyond(c.key, to)) to = Math.min(Math.max(to, Math.min(beyond(c.key, to), now(c))), Math.max(beyond(c.key, to), now(c))); // a remedy given again and again stays in the range of the filament
    return { ...c, to, from: now(c), asked: c.to };
  });
  return list.filter((c) => !sameValue(c.from, word(c.to)));
}
/** What to know before pressing Apply. */
function warnings(rows) {
  const cut = rows.filter((r) => !sameValue(word(r.asked), word(r.to))).map((r) => { const v = show(r.key, word(r.to)); return t('asCut', { n: labelOf(r.key), v, r: ro(v) }); });
  return [...cut, ...(rows.some((r) => !r.why && beyond(r.key, r.to)) ? [tr('Nozzle may be blocked when the temperature is out of recommended range.\nPlease make sure whether to use the temperature to print.\n\n').trim()] : [])];
}
const word = (v) => (v === true ? '1' : v === false ? '0' : String(v));
const line = (c) => `${labelOf(c.key)}: ${show(c.key, c.from)} → ${show(c.key, word(c.to))}${c.scope === 'filament' && S.es.filaments?.length > 1 ? ` (${S.es.filament})` : ''}`;
const put = (text, ...values) => values.reduce((s, v) => s.replace(/%(\d+\$)?[sdg]|%\d+%/, () => v), text);

const axis = (a) => ({ x: 0, y: 1, z: 2 }[a.axis] ?? 2);
const ACTIONS = {
  rotate: (a) => act.rotateBy(axis(a), a.degrees),
  scale: (a) => act.scaleBy(a.factor),
  height(a) { const b = act.boxOf(act.targets()), i = axis(a); if (!b) return false; const old = b.max[i] - b.min[i], mm = a.by ? old + a.by * a.mm : a.mm; return mm / old > 0.005 && mm / old <= 100 ? act.resize(i, mm) : false; },
  fit: () => act.scaleToFit(), center: () => act.center(), mirror: (a) => act.mirror(axis({ axis: 'x', ...a })),
  orient: () => act.orient(), arrange: () => arrangePlate(), copies: (a) => act.addInstances(a.add),
  delete: (a) => (a.all ? act.removeAll() : act.remove()), repair: () => act.repair(),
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
const needsPick = (list) => !act.targets().length && list.some((a) => !a.all && ['rotate', 'scale', 'height', 'delete', 'cut', 'mirror', 'copies'].includes(a.type));

async function carryOut({ purpose, changes, actions, symptom }) {
  const plan = { purpose, changes }, slices = actions.some((a) => a.type === 'slice'), work = actions.filter(moves);
  if (!S.printerReady) { say(t('needPrinter')); return; }
  if ((work.length || slices || actions.length) && !hasModel()) { say(tr('Nothing was applied. Put a model on the plate and try again.')); return; }
  if (needsPick(work)) { say(t('pickFirst')); return; }
  if (actions.some((a) => a.type === 'check')) {
    say(await spots());
    const [often] = learned(); // the usual problem of this printer: its remedy is one press away
    if (often && wanted(often).length) chat.quick = [{ text: often.label, run: () => again({ changes: often.changes, actions: [], symptom: often.id }, often.label) }];
    if (actions.length === 1 && !changes.length && !purpose) return;
  }
  const rows = wanted(plan), gone = work.filter((a) => a.type === 'delete');
  if (rows.length || gone.length) {
    const message = purpose && purpose !== 'plain' ? `${L(PURPOSES[purpose].name)}. ${purposeNote(S.purposes[purpose]?.options ?? {}, lang.index)}` : symptom ? [...new Set(rows.filter((r) => r.why).map((r) => L(r.why)))].join('. ') : '';
    const names = [...new Set((gone.some((a) => a.all) ? act.everything() : act.targets()).map((i) => act.objectOf(i.object)?.name))].join(', ');
    if (!await review({ message, slices, important: [...gone.map(() => put(tr('Delete from the plate: %s'), names)), ...warnings(rows)], settings: rows.map(line), other: actions.map(describe).filter(Boolean), effects: expectedEffects(rows) })) return cancelled();
  } else if ((changes.length || purpose) && !work.length && !slices) { say(tr('Settings were already at the requested values — nothing changed.')); return; }
  const { ok, did } = await apply(rows, purpose, work);
  if (!ok) {
    if (did === null) { say(t('aiFailed')); return t('aiFailed'); }
    say(`${summary(did.rows, did.work)}\n${t('asRest')}`);
    offerUndo();
    return t('asRest');
  }
  if (rows.length || work.length) say(summary(rows, work.map((a) => a.type)));
  if (slices) { say(tr('Started slicing the current plate.')); emit('goto', { tab: 'preview' }); emit('chatDone'); slicePlate(); }
  offerUndo();
  return tr('Done');
}
function cancelled() { say(tr('Cancelled — nothing was changed.')); return tr('Cancelled.'); }

/** Makes the changes and remembers them for "Undo last AI change". The answer: { ok, did: { rows, work } }; not ok: something failed, what
 *  was done before it stays and can be undone, did is null when that is nothing. Several calls for one request are undone together. */
async function apply(rows, purpose, work) {
  const joins = last && last.request === running && last.at === jobs;
  const old = { purpose: S.purpose, purposeKeys: S.purposeKeys }, did = { rows: [], work: [] };
  let ok = true;
  if (rows.length) {
    ok = await change('Change settings', async () => {
      await setOptions(rows);
      if (purpose) { S.purpose = purpose; S.purposeKeys = rows.map((r) => r.key).filter((k) => k in (S.purposes[purpose]?.options ?? {})); }
    }, { objects: false }) !== false;
    if (ok) did.rows = rows;
  }
  for (const a of ok ? work : []) { ok = Boolean(await ACTIONS[a.type]?.(a)); if (!ok) break; did.work.push(a.type); } // undefined: there was nothing to do, so there is no step to undo
  const steps = did.work.length; // settings are no step of undo: their old values are put back
  if ((steps || did.rows.length) && joins) { last.rows = [...last.rows.map((r) => ({ ...r, to: did.rows.find((x) => x.key === r.key)?.to ?? r.to })), ...did.rows.filter((r) => !last.rows.some((x) => x.key === r.key))]; last.steps += steps; last.at = jobs; }
  else if (steps || did.rows.length) last = { rows: did.rows, old, steps, at: jobs, request: running };
  return { ok, did: steps || did.rows.length ? did : null };
}

let last = null, jobs = 0; // jobs: changes of any kind until now
const undoes = (list) => list.length === 1 && list[0].run === undoLast;
on('job', () => { jobs++; if (!chat.busy && undoes(chat.quick) && !canUndoLast()) { chat.quick = []; draw(); } });
export const canUndoLast = () => Boolean(last) && !chat.busy && (jobs === last.at || last.rows.length > 0);
const offerUndo = () => { if (last) chat.quick = [{ text: tr('Undo'), run: undoLast }]; };
/** "Undo last AI change": the steps themselves when nothing came after them, and the settings that are still as the assistant left them. */
export async function undoLast() { return canUndoLast() && takeBack(); }
async function takeBack() {
  const { rows, old, steps, at } = last;
  let ok = true;
  last = null;
  chat.quick = [];
  const back = rows.filter((r) => r.key in S.cfg[r.scope] && sameValue(now(r), word(r.to))).map((r) => ({ scope: r.scope, key: r.key, to: r.from }));
  if (jobs === at) for (let i = 0; i < steps; i++) ok = await undo() && ok; else ok = back.length > 0;
  if (back.length) ok = await change('Undo last AI change', async () => { await setOptions(back); Object.assign(S, old); }, { objects: false }) !== false && ok;
  say(ok ? tr('Put the last settings back.') : t('asNoUndo'));
  draw();
  return ok;
}
/** Somebody writes "undo". */
async function goBack() {
  const mine = last && jobs === last.at ? last : { steps: 1, rows: [] }, then = { purpose: S.purpose, purposeKeys: S.purposeKeys };
  if (mine === last) { if (!await takeBack()) return false; } else {
    last = null;
    if (!await undo()) { say(t('aiFailed')); return false; }
    say(tr('Put the last settings back.'));
  }
  chat.quick = [{ text: tr('Redo'), run: async () => {
    chat.quick = [];
    if (mine.rows.length) await change('Change settings', async () => { await setOptions(mine.rows); Object.assign(S, then); }, { objects: false });
    for (let i = 0; i < mine.steps; i++) await redo();
    draw();
  } }];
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
  let changed = false, r;
  await look(); // the model is told what is weak
  const failed = (did) => { changed ||= Boolean(did); return did ? 'Only a part of it was done.' : 'It failed and nothing was changed.'; };
  try {
    r = await ai.ask(text, {
      async propose(list) {
        if (!may) return 'The user only wants an answer. Nothing can be changed.';
        const rows = wanted({ changes: list.map(({ scope, key, to }) => ({ scope, key, to })) });
        if (!rows.length) return 'All of these already have that value.';
        if (!await review({ important: warnings(rows), settings: rows.map(line), effects: expectedEffects(rows) })) return 'The user declined. Nothing was changed.';
        const { ok, did } = await apply(rows, null, []);
        if (!ok) return failed(did);
        changed = true;
        return `The user approved and the changes were applied: ${rows.map((c) => `${c.key} = ${word(c.to)}`).join(', ')}`;
      },
      async act(a) {
        if (!may) return 'The user only wants an answer. Nothing can be changed.';
        if (!hasModel()) return 'There is no model on the plate.';
        if (a.type === 'check') return spots();
        if (a.type === 'slice') { emit('goto', { tab: 'preview' }); emit('chatDone'); slicePlate(); return 'Slicing has started.'; }
        if (a.type === 'rotate' && !Number.isFinite(a.degrees)) return 'degrees is missing.';
        if (a.type === 'scale' && !(a.factor > 0.005 && a.factor < 100)) return 'factor is out of range';
        if (a.type === 'height' && !(a.mm > 0)) return 'mm is missing.';
        if (a.type === 'copies' && !(Number.isInteger(a.add) && a.add > 0 && a.add <= 200)) return 'add must be 1 to 200.';
        if (needsPick([a])) return 'Nothing was done: there are several models. Ask the user to select one first.';
        const { ok, did } = await apply([], null, [a]);
        if (!ok) return failed(did);
        changed = true;
        return 'Done.';
      },
    }, { signal });
  } finally { if (changed) offerUndo(); } // also when it was stopped or failed later
  if (signal.aborted) return;
  say(r.refused ? t('asNoAnswer') : r.text?.replace(/\*\*/g, '') || (r.cut ? tr("Couldn't finish that. Try saying what you want a bit more specifically.") : changed ? tr('Print settings updated.') : tr('OK.')));
}
