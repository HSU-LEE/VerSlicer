// The assistant at the right edge of the editor, 340 wide (Assistant/AssistantChatPanel.cpp). chat.js does the thinking.
import { S } from '../state.js';
import { lang, t, tr } from '../i18n.js';
import * as ai from '../ai.js';
import { prefs } from '../store.js';
import { define } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { ask, button, comboBox, dialogOpen, el, link, narrow, openDialog, textInput, tooltip } from '../ui/index.js';
import { canUndoLast, chat, greet, reason, reset, reviewWith, send, setMode, status, stop, undoLast } from './chat.js';
import { open as review } from './review.js';
import { hush, listen, listening } from './voice.js';

const NARROWEST = 300, USUAL = 340;
let host, ui = null, timer = 0, dots = 0, latin = true;

export function mount(node) {
  host = node;
  host.setAttribute('role', 'complementary');
  S.aiMode = prefs.get('assistantMode', 'change') === 'tell' ? 'tell' : 'change';
  reviewWith(review);
  on('chat', draw);
  on('state', () => { if (ui && latin && Object.keys(lang.engine).length) { build(); if (S.chat.length < 2) reset(); else draw(); } }); // the Korean words have come
  on('chatDone', () => { if (narrow()) toggle(false); });
}
/** Opens or closes the pane; without an answer to "which", the other way round. */
export function toggle(on = host.hidden) {
  if (on && !ui) { build(); reset(); if (ai.connected()) loadModels(); }
  host.hidden = !on;
  if (!on) return;
  if (S.tab !== 'preview') emit('goto', { tab: 'prepare' });
  draw();
  ui.field.input.focus({ preventScroll: true });
}
/** Opens the pane and asks. */
export function say(text) { toggle(true); return send(text); }
/** Opens the pane with a text to look over before it is sent. */
export function prefill(text) { toggle(true); ui.field.value = text; ui.field.input.focus(); }

// ---- the pane -----------------------------------------------------------------------------------

function build() {
  latin = !Object.keys(lang.engine).length;
  const mode = (id, label, tip) => button({ label, title: tip, type: 'parameter', className: 'vs-ai-mode', 'data-mode': id, 'aria-pressed': 'false', onClick: () => setMode(id) });
  const old = ui?.field.value ?? '';
  ui = {
    account: el('span', { class: 'vs-ai-account' }),
    sign: button({ label: '', type: 'choice', style: 'confirm', className: 'vs-ai-sign', onClick: () => (ai.connected() ? signOut() : signIn()) }),
    tell: mode('tell', tr('Explain'), tr('Only explains. Nothing in the slicer is changed.')),
    change: mode('change', tr('Change'), tr('Makes the changes you ask for. You see settings before they are applied.')),
    models: comboBox({ items: [], width: 'auto', height: 28, name: t('asModel'), title: t('asModel'), onChange: (id) => ai.chooseModel(id) }),
    fresh: button({ label: tr('New chat'), type: 'compact', className: 'vs-ai-small', onClick: () => { reset(); ui.field.input.focus(); } }),
    rows: el('div', { class: 'vs-ai-rows', role: 'log', 'aria-live': 'polite' }),
    quick: el('div', { class: 'vs-ai-quick' }),
    field: textInput({ width: 'auto', height: 32, value: old, label: tr('AI Assistant'), enterkeyhint: 'send', maxlength: 4000 }),
    mic: button({ label: tr('Mic'), type: 'compact', className: 'vs-ai-small vs-ai-mic', onClick: () => voice(true) }),
    send: button({ label: tr('Send'), type: 'compact', style: 'confirm', className: 'vs-ai-send', onClick: go }),
    status: el('p', { class: 'vs-ai-status', role: 'status' }),
  };
  ui.list = el('div', { class: 'vs-ai-list', tabindex: '0' }, el('div', { class: 'vs-ai-space' }), ui.rows, ui.quick);
  ui.field.input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; // 229: the Enter that ends a Korean syllable
    e.preventDefault();
    if (!chat.busy) go();
  });
  tooltip(ui.field, () => (!ui.field.value && ui.field.matches(':hover') ? hint() : ''));
  host.setAttribute('aria-label', tr('AI Assistant'));
  host.replaceChildren(sash(), el('div', { class: 'vs-ai-pane' },
    el('div', { class: 'vs-ai-caption' }, el('h2', {}, tr('AI Assistant')), el('button', { type: 'button', class: 'vs-ai-close', 'aria-label': tr('Close'), onclick: () => toggle(false) })),
    el('div', { class: 'vs-ai-row vs-ai-account-row' }, ui.account, ui.sign),
    el('div', { class: 'vs-ai-row vs-ai-modes' }, ui.tell, ui.change, ui.models, ui.fresh),
    ui.list,
    el('div', { class: 'vs-ai-row vs-ai-ask' }, ui.field, ui.mic, ui.send),
    ui.status));
  new ResizeObserver(() => { for (const row of ui.rows.children) fit(row); toEnd(); }).observe(ui.list);
}
/** The edge that changes the width. */
function sash() {
  let width = Math.max(NARROWEST, prefs.get('assistantWidth', USUAL));
  const most = () => Math.max(NARROWEST, innerWidth - 700);
  const set = (w) => { width = Math.max(NARROWEST, Math.min(Math.round(w), most())); host.style.setProperty('--vs-ai-width', `${width}px`); bar.setAttribute('aria-valuenow', width); };
  const keep = () => prefs.set('assistantWidth', width);
  const bar = el('div', { class: 'vs-ai-sash', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': t('asResize'), 'aria-valuemin': NARROWEST, tabindex: '0',
    onpointerdown: (e) => { if (!e.button) bar.setPointerCapture(e.pointerId); },
    onpointermove: (e) => { if (bar.hasPointerCapture(e.pointerId)) set(host.getBoundingClientRect().right - e.clientX - 2); },
    onpointerup: keep, ondblclick: () => { set(USUAL); keep(); },
    onkeydown: (e) => { const by = { ArrowLeft: 10, ArrowRight: -10 }[e.key]; if (by) { e.preventDefault(); set(width + by); keep(); } } });
  set(width);
  return bar;
}
const hint = () => (S.aiMode === 'change' ? tr('e.g. rotate 45°, scale to 50%, make it stronger, reduce corner warping') : tr('e.g. What is a brim? When do I need supports?'));
function go() {
  if (chat.busy) { stop(); return; }
  const text = ui.field.value;
  if (!text.trim()) return;
  ui.field.value = '';
  hush(); // later words would come back into the empty field
  send(text);
}

// ---- drawing ------------------------------------------------------------------------------------

function draw() {
  if (!ui || host.hidden) return;
  const linked = ai.connected();
  ui.account.textContent = linked ? t('asConnected') : '';
  ui.account.hidden = !linked;
  ui.sign.setLabel(linked ? tr('Sign out') : t('asConnect'));
  ui.sign.classList.toggle('vs-ai-small', linked);
  ui.sign.setStyle(linked ? 'regular' : 'confirm');
  tooltip(ui.sign, linked ? t('asSignOutTip') : t('asConnectTip'));
  ui.models.hidden = !linked;
  for (const [id, node] of [['tell', ui.tell], ['change', ui.change]]) { node.setStyle(S.aiMode === id ? 'confirm' : 'regular'); node.setAttribute('aria-pressed', S.aiMode === id); }
  if (ui.known !== ai.knownModels()) { ui.known = ai.knownModels(); ui.models.items = ui.known.map((m) => ({ value: m.id, label: m.name })); ui.models.value = ai.chosenModel(); }
  const writes = ui.field.contains(document.activeElement);
  for (const node of [ui.sign, ui.tell, ui.change, ui.models, ui.fresh, ui.field]) node.disabled = chat.busy;
  if (chat.busy) ui.wrote ||= writes || document.activeElement === ui.send;
  else if (ui.wrote) { ui.wrote = false; if (document.activeElement === document.body && !narrow() && !dialogOpen()) ui.field.input.focus({ preventScroll: true }); } // the field lost it while it was off; the keys of the plate must not get what is typed next
  ui.field.input.placeholder = hint();
  ui.mic.setLabel(listening() ? tr('Listening') : tr('Mic'));
  ui.mic.setAttribute('aria-pressed', listening());
  ui.send.setLabel(chat.busy ? tr('Stop') : tr('Send'));
  // The status line belongs to a connection; without one it only comes for the microphone.
  ui.status.textContent = chat.status;
  const shut = chat.busy || !(linked || chat.spoken), moved = ui.status.hidden !== shut;
  ui.status.hidden = shut;
  drawRows();
  drawQuick();
  if (moved) toEnd();
}
const kindOf = (m) => m.kind ?? m.role;
const shown = new WeakMap(); // row -> its message
function drawRows() {
  const nodes = [...ui.rows.children], small = (x) => x.kind === 'progress';
  // The first text changes with the mode; long chats lose their oldest bubbles.
  if (nodes[0] && nodes[0].dataset.first !== S.chat[0]?.text) nodes.splice(0).forEach((n) => n.remove());
  const kept = new Set(S.chat), have = new Set();
  for (const n of nodes) if (kept.has(shown.get(n))) have.add(shown.get(n)); else n.remove(); // "Working" is no message
  let added = false;
  for (const [i, m] of S.chat.entries()) {
    if (have.has(m)) continue;
    const before = S.chat[i - 1], gap = !before ? 0 : small(m) && small(before) ? 4 : small(m) || small(before) ? 6 : before.role === m.role ? 4 : 10;
    const node = bubble(m.text, kindOf(m), gap);
    shown.set(node, m);
    if (!i) node.dataset.first = m.text;
    ui.rows.append(node);
    fit(node);
    added = true;
  }
  clearInterval(timer);
  if (chat.busy) {
    const node = bubble('', 'progress', 6), text = node.firstChild;
    const show = () => { text.textContent = tr('Working') + ' ·'.repeat(dots); };
    node.setAttribute('aria-hidden', 'true'); // the dots would be read out all the time
    dots = 0; show();
    timer = setInterval(() => { dots = (dots + 1) % 4; show(); }, 400);
    ui.rows.append(node);
  }
  if (added || chat.busy) toEnd();
}
function bubble(text, kind, gap) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+)/).map((s, i) => (i % 2 ? link({ label: s, href: s, bold: false, title: '' }) : s));
  return el('div', { class: `vs-ai-bubble vs-ai-${kind}`, style: { marginTop: gap } }, el('span', {}, parts));
}
/** The program leaves 3 px more under a bubble for each of its lines. */
function fit(node) {
  if (node.matches('.vs-ai-progress')) return;
  const text = node.firstChild, high = Number.parseFloat(getComputedStyle(text).lineHeight);
  if (high) node.style.paddingBottom = `${8 + 3 * Math.round(text.getBoundingClientRect().height / high)}px`;
}
function toEnd() { ui.list.scrollTop = ui.list.scrollHeight; }
function drawQuick() {
  if (ui.quick.of === chat.quick) return;
  ui.quick.of = chat.quick;
  ui.quick.replaceChildren(...chat.quick.map(({ text, run: start }) => button({ label: text, type: 'compact', className: 'vs-ai-small', onClick: () => { ui.field.input.focus({ preventScroll: true }); start(); } })));
  toEnd();
}

// ---- voice --------------------------------------------------------------------------------------

/** inPane: started by the pane's own button; the one on the canvas tells by notification, as in the program. */
function voice(inPane) {
  const tell = (level, text) => { if (inPane) { chat.spoken = true; status(text); } else emit('notice', { level, text }); };
  const got = listen({
    onText(text, final) {
      if (host.hidden || !ui) { if (final) prefill(text); return; }
      ui.field.value = text;
      if (final) { chat.spoken = true; status(tr('Voice text is in the box. Check it, then send.')); ui.field.input.focus(); }
    },
    onError: (text) => tell('warning', inPane ? text : `${tr('Voice input error: ')}${text}`),
    onChange: draw,
  });
  if (got === 'started') tell('regular', inPane ? tr('Listening… Tap Mic again when you are done.') : tr('Listening… Tap mic again when done speaking.'));
  else if (got === 'stopped') tell('regular', tr('Processing voice…'));
  else tell('warning', t('asNoVoice'));
}

// ---- the connection -----------------------------------------------------------------------------

async function signIn() {
  if (!prefs.get('assistantConsent', false)) {
    if (await ask({ icon: 'info', title: tr('AI assistant and your data'), text: t('asConsent'), className: 'vs-ai-consent', buttons: [{ id: 'cancel', label: tr('Cancel') }, { id: 'yes', label: tr('Agree') }] }) !== 'yes') return;
    prefs.set('assistantConsent', true);
  }
  const key = textInput({ type: 'password', width: '100%', label: t('asKey'), placeholder: 'sk-ant-…' }), wrong = el('p', { class: 'vs-ai-wrong', role: 'alert' });
  let list = null;
  const dialog = openDialog({
    title: t('asConnect'), width: 440, className: 'vs-ai-key', focus: key.input, buttons: ['ok', 'cancel'].map((id) => (id === 'cancel' ? id : { id, onClick: () => { check(); return false; } })),
    body: [el('p', {}, t('asKeyText')), el('label', {}, el('span', {}, t('asKey')), key), wrong, el('p', {}, link({ label: t('asKeyGet'), href: 'https://platform.claude.com/settings/keys' }))],
  });
  async function check() {
    if (!key.value.trim()) { key.input.focus(); return; }
    if (!ai.looksLikeKey(key.value)) { wrong.textContent = t('asKeyBad'); key.select(); return; }
    dialog.buttons.ok.disabled = true;
    wrong.textContent = '';
    ai.connect(key.value);
    try { list = await ai.models(); } catch (e) { ai.disconnect(); wrong.textContent = reason(e); }
    dialog.buttons.ok.disabled = false;
    if (list) dialog.close('ok'); else key.select();
  }
  if (await dialog.closed !== 'ok') { if (!list) ai.disconnect(); draw(); return; }
  greet();
  status(tr('Ready'));
  ui.field.input.focus();
}
async function loadModels() {
  status(tr('Loading models…'));
  try { await ai.models(); status(tr('Ready')); } catch (e) { status(reason(e)); }
}
async function signOut() {
  if (await ask({ title: tr('Sign out'), text: t('asSignOutAsk'), buttons: ['yes', 'no'], primary: 'no' }) !== 'yes') return;
  ai.disconnect();
  greet();
  chat.spoken = true;
  status(t('asSignedOut'));
}

define({ id: 'assistant.toggle', enabled: () => true, checked: () => !host?.hidden, run: () => toggle() });
define({ id: 'assistant.voice', enabled: () => true, checked: listening, run: () => voice(false) });
define({ id: 'smart.undo_ai', enabled: canUndoLast, run: undoLast });
