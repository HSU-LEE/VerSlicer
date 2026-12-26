// "Archive preview": which files of a ZIP to open (FileArchiveDialog.cpp). Role K.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { entries } from '../core/archive.js';
import { answer } from '../core/bus.js';
import '../core/commands.js'; // first its entries, then what is completed here
import { addFiles } from '../core/files.js';
import { button, checkBox, el, openDialog } from '../ui/index.js';
import { ask } from './ask.js';

const MODELS = /\.(stl|obj|amf|3mf|step|stp)$/i;

/** list: names with folders. Folders first, each with what is in it: [{ name, file? , children? }] */
export function folders(names) {
  const root = { children: [] };
  for (const [index, path] of names.entries()) {
    let at = root;
    for (const part of path.split('/').slice(0, -1)) { let next = at.children.find((c) => c.children && c.name === part); if (!next) at.children.push(next = { name: part, children: [] }); at = next; }
    at.children.push({ name: path.split('/').at(-1), index });
  }
  const order = (node) => { node.children.sort((a, b) => Boolean(b.children) - Boolean(a.children) || a.name.localeCompare(b.name)); node.children.forEach((c) => c.children && order(c)); };
  order(root);
  return root.children;
}

/** Asks which files of the ZIP to open. The answer: Files; an empty list when nothing was chosen. */
export async function open({ file }) {
  let list;
  try { list = entries(await file.arrayBuffer()).filter((f) => MODELS.test(f.name) && !f.name.includes('__MACOSX')); } catch (e) {
    console.warn(file.name, e);
    await ask({ icon: 'error', title: tr('Error'), text: tr('Loading of a ZIP archive on path %1% has failed.').replace('%1%', file.name) });
    return [];
  }
  const chosen = new Set(list.length === 1 ? [0] : []), boxes = [], inside = (node) => (node.children ? node.children.flatMap(inside) : [node.index]);
  const draw = () => { for (const [box, all] of boxes) { const n = all.filter((i) => chosen.has(i)).length; box.checked = n === all.length; box.half = n > 0 && n < all.length; } dialog.buttons.open.disabled = !chosen.size; };
  const set = (all, on) => { for (const i of all) if (on) chosen.add(i); else chosen.delete(i); draw(); };
  const row = (node, depth) => {
    const all = inside(node), box = checkBox({ name: node.name, onChange: (on) => set(all, on) });
    boxes.push([box, all]);
    const line = el('div', { class: 'vs-dlg-zip-row', style: { paddingLeft: 8 + depth * 16 } }, node.children ? el('button', { type: 'button', class: 'vs-dlg-zip-fold', 'aria-expanded': 'true', 'aria-label': node.name }) : el('span', { class: 'vs-dlg-zip-fold vs-dlg-zip-file' }), box, el('span', {}, node.name));
    if (!node.children) return [line];
    const under = el('div', {}, node.children.flatMap((c) => row(c, depth + 1)));
    line.firstChild.addEventListener('click', () => { under.hidden = !under.hidden; line.firstChild.setAttribute('aria-expanded', String(!under.hidden)); });
    return [line, under];
  };
  const small = (label, on) => button({ label, type: 'window', onClick: () => set(list.map((_, i) => i), on) });
  const dialog = openDialog({
    title: tr('Archive preview'), padding: false, resizable: true, className: 'vs-dlg-zip', primary: 'open', buttons: [{ id: 'open', label: tr('Open') }, 'cancel'], extra: [small(tr('All'), true), small(tr('None'), false)],
    body: el('div', { class: 'vs-dlg-zip-list', role: 'group', 'aria-label': tr('Archive preview') }, el('div', { class: 'vs-dlg-zip-row vs-dlg-zip-head' }, el('span', {}, '✔'), el('span', {}, 'filename')), folders(list.map((f) => f.name)).flatMap((n) => row(n, 0))),
  });
  draw();
  if (await dialog.closed !== 'open') return [];
  const picked = [...chosen].sort((a, b) => a - b), files = [], projects = picked.filter((i) => /\.3mf$/i.test(list[i].name)).length;
  for (const i of picked) {
    const made = new File([await list[i].read()], list[i].name.split('/').at(-1));
    if (projects > 1) made.as = 'models'; // one is opened like a dropped one, of several only the models come
    files.push(made);
  }
  return files;
}
answer('archive', open);

const choose = () => new Promise((resolve) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.zip', hidden: true });
  for (const type of ['change', 'cancel']) input.addEventListener(type, () => { resolve(input.files[0]); input.remove(); });
  document.body.append(input);
  input.click();
});
define({ id: 'file.import_zip', enabled: () => S.engineReady && S.phase !== 'slicing' && !S.busy, run: async () => { const file = await choose(); if (file) await addFiles([file]); } });
