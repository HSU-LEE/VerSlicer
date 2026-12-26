// Tip of the day and the tips under the slicing progress, from data/tips.json (07 §13.6, PLAN 10.4).
import { tr } from '../i18n.js';

let all = null, at = -1;
const load = () => (all ??= fetch(`data/tips.json?v=${import.meta.env?.VITE_DATA_VERSION}`).then((r) => (r.ok ? r.json() : [])).catch(() => { all = null; return []; }));
/** { title, text, url, index, count }, or null without any. by: 1 the next one, -1 the one before, 0 the same. Starts at a random one. */
export async function nextTip(by = 1) {
  const list = await load();
  if (!list.length) return null;
  at = at < 0 ? Math.floor(Math.random() * list.length) : (at + by + list.length) % list.length;
  const [title, ...rest] = tr(list[at].text).split('\n');
  return { title, text: rest.join('\n'), url: list[at].documentation_link ?? '', index: at, count: list.length };
}
