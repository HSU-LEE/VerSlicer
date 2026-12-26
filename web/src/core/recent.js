// Recent files: copies of the last projects, kept in this browser, since a page never sees a path. With a handle
// (Chrome, Edge) the file on the disk is read again, as the desktop does.
import { S } from '../state.js';
import { store } from '../store.js';
import { entries } from './archive.js';
import { emit, question } from './bus.js';
import { addFiles } from './files.js';
import { pref } from './prefs.js';
import { openSession } from './session.js';

const ROOM = 300e6; // bytes for all copies together
let list = []; // [{ id, name, date, size, picture: Blob | null }], newest first
const loaded = store.get('recents').then((kept) => { if (kept?.length) { list = [...list, ...kept]; emit('state'); } });

/** Another tab can have added some. */
async function latest() { await loaded; list = (await store.get('recents')) ?? list; }

/** [{ id, name, date, picture? }], newest first; the first can be the job kept from the last visit, id 'session'. */
export const recentFiles = () => [...(S.recent ? [{ id: 'session', ...S.recent }] : []), ...list.map(({ id, name, date, picture }) => ({ id, name, date, ...(picture ? { picture } : {}) }))];

/** A project was opened or saved. */
export async function remember({ name, bytes, handle = null }) {
  await latest();
  const picture = await pictureOf(bytes), most = Number(pref('max_recent_count')) || 0, same = [];
  for (const r of list) if (r.name === name) same.push(r);
  const id = `${Date.now()}`, old = list;
  if (most) list = [{ id, name, date: Date.now(), size: bytes.byteLength, picture }, ...list.filter((r) => !same.includes(r))];
  let room = ROOM;
  list = list.slice(0, most).filter((r) => (room -= r.size) >= 0);
  if (list[0]?.id === id) await store.set(`recent:${id}`, { blob: new Blob([bytes]), handle });
  await store.set('recents', list);
  for (const r of old) if (!list.includes(r)) await store.remove(`recent:${r.id}`);
  emit('state');
}
/** The picture of the first plate, for the start page. */
async function pictureOf(bytes) {
  try { const file = entries(bytes).find((f) => /^Metadata\/plate_1\.png$/i.test(f.name)); return file ? new Blob([await file.read()], { type: 'image/png' }) : null; } catch { return null; }
}
export async function forgetRecent(id) {
  await latest();
  const gone = id ? list.filter((r) => r.id === id) : list;
  list = list.filter((r) => !gone.includes(r));
  await store.set('recents', list);
  for (const r of gone) await store.remove(`recent:${r.id}`);
  emit('state');
}

/** Opens one of them; without an id the job kept from the last visit. The caller has asked mayLeaveProject(). */
export async function openRecent(id = 'session') {
  if (id === 'session') {
    const s = await store.get('session');
    if (s) await openSession(s);
    return;
  }
  const entry = list.find((r) => r.id === id), kept = await store.get(`recent:${id}`);
  let file = null;
  if (kept?.handle) try { if (await kept.handle.requestPermission({ mode: 'read' }) === 'granted') { file = await kept.handle.getFile(); file.handle = kept.handle; } } catch { /* moved or deleted: the copy is left */ }
  if (!file && kept?.blob) file = new File([kept.blob], entry.name);
  if (!file) { await question('projectGone'); await forgetRecent(id); return; }
  file.as = 'project';
  await addFiles([file]);
}
