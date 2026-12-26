// The match of "Search in preset": fts_fuzzy_match.h of the desktop, with its scores.
const SEQUENTIAL = 75, SEPARATOR = 10, FIRST = -30, LEADING = -15, MOST = 255;
const fold = (c) => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** { score, at: [indices of the letters that match] }, or null */
export function fuzzy(pattern, text) {
  let calls = 0;
  const p = [...pattern.toLowerCase()], s = [...text], low = s.map((c) => c.toLowerCase());
  const walk = (from, start, before) => {
    if (++calls > 1000 || from >= p.length || start >= s.length) return null;
    let i = from, best = null;
    const at = [...before];
    for (let k = start; i < p.length && k < s.length; k++) {
      if (p[i] !== low[k] && p[i] !== fold(low[k])) continue;
      if (at.length >= MOST) return null;
      const other = walk(i, k + 1, at);
      if (other && (!best || other.score > best.score)) best = other;
      at.push(k); i++;
    }
    if (i < p.length) return best;
    const mine = { score: rate(at), at };
    return best && best.score > mine.score ? best : mine;
  };
  function rate(at) {
    let start = at[0], score = 100, bonus = SEQUENTIAL;
    for (let c = at[0]; c >= 0 && s[c] !== ':'; c--) if (s[c] !== ' ' && s[c] !== '\t') start = c;
    score += at[0] === start ? FIRST : Math.max(-(at[0] - start), LEADING);
    score -= s.length - start - at.length;
    for (const [n, i] of at.entries()) if (i > 0) {
      if (n > 0 && i === at[n - 1] + 1) { score += bonus; bonus = Math.min(5 * SEQUENTIAL, bonus + Math.floor(bonus / 3)); } else bonus = SEQUENTIAL;
      if (s[i - 1] === '_' || s[i - 1] === ' ') score += SEPARATOR;
    }
    return score;
  }
  return walk(0, 0, []);
}
