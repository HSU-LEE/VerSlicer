// The job sentence: which words it has, what each one means for the settings, and Korean particles.
// Pure functions only (see test/unit).

export const PURPOSES = {
  plain: { phrase: ['무난하게', 'balanced'], name: ['특별히 없음', 'Nothing special'], note: ['프린터 기본값 그대로', 'Printer defaults'] },
  functional: { phrase: ['부품답게 튼튼하게', 'strong, like a working part'], name: ['힘을 받는 부품', 'A part that carries load'] },
  toy: { phrase: ['장난감답게 질기게', 'tough, like a toy'], name: ['장난감이나 자주 만지는 물건', 'A toy, or handled a lot'] },
  decorative: { phrase: ['장식품답게 곱게', 'fine, like an ornament'], name: ['피규어나 장식품', 'A figure or ornament'] },
  gift: { phrase: ['선물답게 매끈하게', 'smooth, like a gift'], name: ['선물이나 전시용', 'A gift or display piece'] },
  prototype: { phrase: ['시험 삼아 빠르게', 'fast, as a test'], name: ['크기와 모양 확인', 'A quick fit test'] },
  vase: { phrase: ['꽃병처럼 한 겹으로', 'in one wall, like a vase'], name: ['꽃병이나 통', 'A vase or container'] },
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

export function layerWord(height) {
  const v = num(height).toFixed(2);
  return { phrase: [`${v} mm 층`, `${v} mm layers`] };
}

export function supportWord(cfg) {
  if (String(cfg.enable_support) !== '1') return { id: 'none', phrase: ['서포트 없이', 'without supports'] };
  if (/^tree/.test(cfg.support_type)) return { id: 'tree', phrase: ['트리 서포트를 세우고', 'with tree supports'] };
  return { id: 'normal', phrase: ['일반 서포트를 세우고', 'with regular supports'] };
}
export const SUPPORTS = [
  { id: 'none', name: ['받치지 않음', 'No supports'], note: ['재료와 시간을 아낌', 'Saves time and material'], set: { enable_support: false } },
  { id: 'tree', name: ['트리 서포트', 'Tree supports'], note: ['필요한 곳만, 떼기 쉬움', 'Only where needed, easy to remove'], set: { enable_support: true, support_type: 'tree(auto)' } },
  { id: 'normal', name: ['일반 서포트', 'Regular supports'], note: ['넓고 평평한 아랫면에', 'For wide, flat undersides'], set: { enable_support: true, support_type: 'normal(auto)' } },
];

export function brimWord(cfg) {
  const w = num(cfg.brim_width);
  if (cfg.brim_type === 'no_brim' || (cfg.brim_type !== 'auto_brim' && !w)) return { id: 'none', phrase: ['브림 없이', 'no brim'] };
  if (cfg.brim_type === 'auto_brim') return { id: 'auto', phrase: ['브림은 알아서 넣어', 'a brim only if needed'] };
  return { id: String(w), phrase: [`${w} mm 브림을 둘러`, `a ${w} mm brim`] };
}
export const BRIMS = [
  { id: 'auto', name: ['필요하면 알아서', 'Only if needed'], note: ['모양을 보고 엔진이 정함', 'The engine decides from the shape'], set: { brim_type: 'auto_brim' } },
  { id: 'none', name: ['두르지 않음', 'No brim'], note: ['바닥이 넓은 모델에', 'For models with a wide base'], set: { brim_type: 'no_brim' } },
  { id: '5', name: ['5 mm 브림', '5 mm brim'], note: ['키가 크거나 바닥이 좁을 때', 'For tall or narrow models'], set: { brim_type: 'outer_only', brim_width: 5 } },
  { id: '10', name: ['10 mm 브림', '10 mm brim'], note: ['모서리가 자꾸 들릴 때', 'When corners keep lifting'], set: { brim_type: 'outer_only', brim_width: 10 } },
];

/** Settings the sentence already speaks for; anything else the user changed is counted at its end. */
export const SPOKEN = new Set(['layer_height', 'enable_support', 'support_type', 'brim_type', 'brim_width']);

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
