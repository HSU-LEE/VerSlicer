// Events between the parts of the page, and questions core/ has to ask without knowing the page.
//   'job'       { what: ['objects', 'config', 'plates', 'presets'], plates: [n] }  the job changed, S is up to date
//   'state'     something else that is drawn changed: S.busy, phase, error, engineReady, selection of a printer …
//   'selection' | 'printer' | 'mode' | 'theme' | 'dirty' | 'tab' { from, to } | 'tool' { id } | 'prefs' { key }
//   'slicing'   { plate } a slice begins   'result' { plate } it is done   'progress' { plate, percent, text }
//   'goto'      { tab } core asks the tab strip to show a page       'opened' { name, added, first, project, file }
//   'project'   another project takes the place of the one before: new or opened
//   'restored'  a kept job is back, with all its plates
//   'data'      printers, settings and the words of the program are there; the engine may still be loading
//   'started'   the engine runs and has its printer: at the start, or after "Try again"
//   'notice'    { level, text, undo?, link?: { text, run } } for the user, as in canvas/notify.js
const listeners = new Map(), answers = new Map();

export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name).delete(fn);
}

/** Calls everybody at once, in the order they came. One that fails does not keep the others from hearing it. */
export function emit(name, data = {}) {
  for (const fn of [...listeners.get(name) ?? []]) try { fn(data); } catch (e) { console.error(name, e); }
}

/** answer('openProject', async ({ name }) => 'project'): the dialog that answers a question of core/. One per question. */
export function answer(name, fn) {
  answers.set(name, fn);
  return () => { if (answers.get(name) === fn) answers.delete(name); };
}
/** Asks the user. Without a dialog for it, or when it fails, the answer is `otherwise`. */
export async function question(name, data = {}, otherwise = null) {
  try { return (await answers.get(name)?.(data)) ?? otherwise; } catch (e) { console.error(name, e); return otherwise; }
}
