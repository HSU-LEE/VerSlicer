// What a print can be for, what that means for the settings, and Korean particles.
// Pure functions only (see test/unit).

export const PURPOSES = {
  plain: { name: ['특별히 없음', 'Nothing special'] },
  functional: { name: ['힘을 받는 부품', 'A part that carries load'] },
  toy: { name: ['장난감이나 자주 만지는 물건', 'A toy, or handled a lot'] },
  decorative: { name: ['피규어나 장식품', 'A figure or ornament'] },
  gift: { name: ['선물이나 전시용', 'A gift or display piece'] },
  prototype: { name: ['크기와 모양 확인', 'A quick fit test'] },
  vase: { name: ['꽃병이나 통', 'A vase or container'] },
};

const SHORT = {
  layer_height: (v) => [`${v} mm 층`, `${v} mm layers`], wall_loops: (v) => [`벽 ${v}겹`, `${v} walls`],
  sparse_infill_density: (v) => [`채우기 ${v}`, `${v} infill`], ironing_type: (v) => (v === 'no ironing' ? null : ['윗면 다림질', 'ironed top']),
  spiral_mode: () => ['나선형 한 겹', 'one spiral wall'],
};

/** What the desktop's purpose profile really changes, in a few words. */
export function purposeNote(options, langIndex) {
  return Object.entries(options).map(([k, v]) => SHORT[k]?.(v)?.[langIndex]).filter(Boolean).slice(0, 3).join(', ');
}

/** Profile values adjusted to the nozzle: they are written for 0.4 mm. */
export function purposeOptions(id, options, nozzle) {
  const out = { ...options };
  if ('layer_height' in out && Math.abs(nozzle - 0.4) > 0.01) {
    const h = (out.layer_height * nozzle) / 0.4;
    out.layer_height = Number(Math.min(nozzle * 0.75, Math.max(0.06, h)).toFixed(2));
  }
  if (id === 'vase') Object.assign(out, { enable_support: false, detect_thin_wall: false }); // the spiral cannot be combined with these
  return out;
}

/** 로/으로 after a Latin or Korean word: 받침 decides, ㄹ and vowels take 로. */
export function ro(word) {
  const last = word.trim().replace(/[)\]"'’”]+$/, '').slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) { const f = (code - 0xac00) % 28; return f === 0 || f === 8 ? '로' : '으로'; }
  if (/[mn]/i.test(last)) return '으로'; // 엠, 엔
  if (/[36]/.test(last)) return '으로'; // 삼, 육
  if (last === '0') return '으로'; // 영
  return '로';
}

export const num = (v) => Number.parseFloat(String(v));

/** 'none', 'auto' or the width in mm. */
export function brimWord(cfg) {
  const w = num(cfg.brim_width);
  if (cfg.brim_type === 'no_brim' || (cfg.brim_type !== 'auto_brim' && !w)) return { id: 'none' };
  if (cfg.brim_type === 'auto_brim') return { id: 'auto' };
  return { id: String(w) };
}

/** Which of the changed settings are the user's own, not what the purpose set. */
export const ownKeys = (changed, cfg, purposeKeys, options) => changed.filter((k) => !purposeKeys.includes(k) || !(k in options) || !(sameValue(cfg[k], options[k]) || (options[k] === 'top' && cfg[k] !== 'no ironing')));

export const sameValue = (a, b) => {
  const flat = (v) => (Array.isArray(v) ? v.join(',') : v === true ? '1' : v === false ? '0' : String(v ?? ''));
  const x = flat(a), y = flat(b);
  if (x === y) return true;
  if (x.endsWith('%') !== y.endsWith('%')) return false;
  const p = Number(x.replace('%', '')), q = Number(y.replace('%', ''));
  return x !== '' && y !== '' && Number.isFinite(p) && Number.isFinite(q) && Math.abs(p - q) < 1e-6;
};
