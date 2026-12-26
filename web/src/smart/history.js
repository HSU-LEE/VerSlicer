// "Print result" and "What VerSlicer learned" (07 §9.3), from what the visitor answers: vs.lastPrint is the last file
// saved for printing, vs.lessons counts the problems per printer. Nothing of it leaves the browser.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { prefs } from '../store.js';
import { SYMPTOMS } from '../understand.js';
import { define } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { ask, openDialog, radioGroup } from '../ui/index.js';

const ISSUES = { good: 'It came out well', lift: 'The first layer came loose', warp: 'Corners lifted or warped', string: 'Strings or blobs between parts', shift: 'Layers shifted sideways', rough: 'Rough or wavy walls', other: 'Something else' };
const book = (printer = S.printer?.preset) => prefs.get('lessons', {})[printer] ?? {};
/** The problems told about this printer, the most frequent first: [{ id, label, count, changes }] */
export const learned = () => Object.entries(book()).filter(([id, n]) => n > 0 && ISSUES[id] && id !== 'good').sort((a, b) => b[1] - a[1])
  .map(([id, count]) => ({ id, label: tr(ISSUES[id]), count: Math.ceil(count), changes: SYMPTOMS.find((s) => s.id === id)?.changes ?? [] }));

/** Writes down how a print came out; a good one lets old problems fade. */
export function record(printer, id) {
  const all = prefs.get('lessons', {}), mine = all[printer] ??= {};
  if (id === 'good') for (const k of Object.keys(mine)) mine[k] = Math.max(0, mine[k] - 0.5); else mine[id] = (mine[id] ?? 0) + 1;
  prefs.set('lessons', all);
}

async function askResult({ name, printer }) {
  const choice = radioGroup({ items: Object.entries(ISSUES).map(([value, text]) => ({ value, label: tr(text) })), value: 'good', label: tr('Print result') });
  const dialog = openDialog({ title: tr('Print result'), className: 'vs-smart-result', body: [name ? tr('How did "%s" come out?').replace('%s', () => name) : tr('How did the print come out?'), choice], buttons: ['ok', 'cancel'] });
  if (await dialog.closed !== 'ok') return;
  prefs.set('lastPrint', null);
  record(printer, choice.value);
  emit('notice', { level: 'regular', text: choice.value === 'good' ? tr('Thanks. Recorded as a good print for this printer.') : tr('You reported %1% problem(s) after prints finished.').replace('%1%', () => learned().reduce((n, l) => n + l.count, 0)) });
}
/** Once per visit, when the last file was saved long enough ago to be printed. */
let asked = false;
on('printer', () => {
  const last = prefs.get('lastPrint', null);
  if (asked || !last || Date.now() - last.at < 45 * 60_000) return;
  asked = true;
  emit('notice', { level: 'regular', text: tr('Print finished. Tell VerSlicer how it came out so the next one is better.'), link: { text: tr('How did it come out?'), run: () => askResult(last) } });
});

define({ id: 'smart.learned', enabled: () => S.printerReady, run() {
  const list = learned();
  const text = list.length ? [`• ${tr('You reported %1% problem(s) after prints finished.').replace('%1%', () => list.reduce((n, l) => n + l.count, 0))}`, '', ...list.map((l) => `• ${l.label} (${l.count})`)].join('\n')
    : tr('Nothing learned yet for this printer.\n\nAfter each print, Smart Print records whether it worked. When a print fails, it learns small setting changes (for example a slower first layer) and uses them in the next suggestions for this printer.');
  return ask({ icon: 'info', title: tr('What VerSlicer learned'), text });
} });
