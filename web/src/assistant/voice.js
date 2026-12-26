// Voice input with the Web Speech API (04 §8.3). The words go into the assistant's field; nothing is sent by itself.
import { lang, t } from '../i18n.js';

let now = null; // the recognition that runs
export const listening = () => Boolean(now);
const maker = () => globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;

/** Starts listening, or ends it when it runs. onText(text, final); onError(text); onChange() when it begins or ends.
 *  The answer: 'started', 'stopped' or null, when this browser cannot do it. */
export function listen({ onText, onError = () => {}, onChange = () => {} }) {
  if (now) { now.stop(); return 'stopped'; }
  const Maker = maker();
  if (!Maker) return null;
  const mine = now = new Maker();
  let words = '', failed = '';
  mine.lang = lang.index ? 'en-US' : 'ko-KR';
  mine.interimResults = true;
  mine.continuous = true; // until the button is pressed again, as on the desktop
  mine.onresult = (e) => { words = [...e.results].map((r) => r[0].transcript).join('').trim(); onText(words, false); };
  mine.onerror = (e) => { failed = { 'not-allowed': t('asMicBlocked'), 'service-not-allowed': t('asNoVoice'), 'no-speech': t('asNoSound'), aborted: '' }[e.error] ?? e.error; };
  mine.onend = () => { if (now === mine) now = null; onChange(); if (failed && !words) onError(failed); else if (words) onText(words, true); };
  try { mine.start(); } catch (e) { now = null; onError(e.message); return 'stopped'; }
  onChange();
  return 'started';
}
