// Links that carry a job: ?model=https://… and #job=… (purpose, changed print settings, never code). The page makes none any more, but those already sent keep working.
import { S } from '../state.js';
import { t } from '../i18n.js';
import { PURPOSES } from '../words.js';
import { emit, question } from './bus.js';
import { engine } from './engine.js';
import { KINDS, addFiles } from './files.js';
import { applyPurpose } from './purpose.js';
import { readConfig } from './queue.js';

const decode = (s) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))));
const SECRET = /gcode|post_process|filename/;

/** Reads the address of the page once; the settings wait in S.link until there is a printer. */
export function readLink() {
  const hash = new URLSearchParams(location.hash.slice(1)), job = hash.get('job'), model = new URLSearchParams(location.search).get('model') ?? hash.get('model');
  if (!job && !model) return;
  const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  let link = null;
  if (job) try { link = decode(job); } catch { /* cut off on the way */ }
  if (!plain(link)) link = {};
  S.link = { v: 1, p: Object.hasOwn(PURPOSES, link.p) ? link.p : 'plain', s: plain(link.s) ? link.s : {}, m: model ?? (typeof link.m === 'string' ? link.m : '') };
  const left = new URLSearchParams(location.search); // a language stays
  left.delete('model');
  history.replaceState(null, '', location.pathname + `?${left}`.replace(/^\?$/, ''));
  if (S.link.m) fetchModel(S.link.m);
}
/** Inside an action only. Settings from a link are data from a stranger: only known print settings, never code. */
export async function openLink() {
  const link = S.link;
  S.link = null;
  if (link.p !== 'plain') await applyPurpose(link.p).catch(console.warn);
  let n = 0;
  for (const [key, to] of Object.entries(link.s)) {
    const d = S.defs[key];
    if (d?.scope !== 'print' || d.multiline || d.code || !(key in S.cfg.print) || SECRET.test(key)) continue;
    try { await engine.call('set_options', { scope: 'print', values: { [key]: to }, force: true }); n++; } catch (e) { console.warn(key, e.message); }
  }
  await readConfig();
  if (n || link.p !== 'plain') emit('notice', { level: 'info', text: t('linkOpened', { n: n + S.purposeKeys.length }) });
}
/** The file name in an address, readable when it can be. */
const fileNameOf = (u) => { const raw = u.pathname.split('/').pop(); try { return decodeURIComponent(raw); } catch { return raw; } };
async function fetchModel(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  if (u.protocol !== 'https:' || !KINDS.test(u.pathname)) return;
  const name = fileNameOf(u);
  if (!await question('download', { name, host: u.host }, false)) return; // the address came with a link: the visitor decides before anything is requested
  try {
    const r = await fetch(u.href);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    await addFiles([new File([await r.blob()], name)]);
  } catch (e) { emit('notice', { level: 'error', text: t('brokenFile', { n: name, e: e.message }) }); }
}
