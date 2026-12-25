// Everything the page shows, drawn from the shared state. No engine calls here.
import { $, $$, S, esc, first, hasModel, icon, isMac, nozzle, patch, phone } from './state.js';
import { L, TEXT, WARNINGS, lang, t, tr, trMessage } from './i18n.js';
import { BRIMS, PURPOSES, SPOKEN, SUPPORTS, brimWord, layerWord, num, ownKeys, purposeNote, purposeOptions, ro, sameValue, supportWord } from './words.js';
import { changedRows, labelOf, renderSettings, show } from './settings.js';
import { ROLE_COLOR, rampColor } from './toolpaths.js';
import { connected } from './ai.js';

export const duration = (seconds) => {
  const m = Math.max(1, Math.round(seconds / 60)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), r = m % 60;
  return lang.index ? `${d ? `${d} d ` : ''}${h ? `${h} h ` : ''}${r} min` : `${d ? `${d}일 ` : ''}${h ? `${h}시간 ` : ''}${r}분`;
};
const mm = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)).replace(/\.0$/, '');

// ---- the sentence -------------------------------------------------------------------------------

/** Settings with the ticked rows of a proposal applied, to show them as corrections in the sentence. */
function proposed() {
  const cfg = { print: { ...S.cfg.print }, filament: { ...S.cfg.filament } };
  for (const r of S.proposal.rows) if (r.on && cfg[r.scope]) cfg[r.scope][r.key] = r.to === true ? '1' : r.to === false ? '0' : String(r.to);
  return { cfg, purpose: S.proposal.purpose && S.proposal.rows.every((r) => r.on) ? S.proposal.purpose : S.purpose };
}

export function filamentName(slot = 0) {
  const name = S.es?.filaments[slot] ?? '';
  const p = S.presets.filament.find((f) => f.name === name);
  return { name: (p?.alias ?? name).replace(/ @.*$/, ''), type: p?.type ?? '' };
}

function words(cfg, purpose) {
  const f = filamentName(), many = (S.es?.filaments.length ?? 1) - 1;
  const material = f.name.length <= (many ? 9 : 18) ? f.name : f.type || f.name;
  return {
    printer: { id: S.printer?.model, phrase: [S.printer?.model, S.printer?.model] },
    filament: { id: material, phrase: many ? [`${material} 외 ${many}가지`, `${material} and ${many} more`] : [material, material], color: S.es?.colors[0] },
    purpose: { id: purpose, phrase: PURPOSES[purpose].phrase },
    layer: { id: num(cfg.print.layer_height), ...layerWord(cfg.print.layer_height ?? 0.2) },
    support: supportWord(cfg.print), brim: brimWord(cfg.print),
  };
}

export function sentence() {
  const el = $('#sentence');
  if (!S.printerReady) {
    const blank = `<button type="button" class="word is-blank" data-word="printer" aria-haspopup="dialog" aria-expanded="false">${esc(S.printer?.model ?? t('blankPrinter'))}</button>`;
    el.innerHTML = lang.index ? `Print on <span class="keep">${blank}</span> …` : `<span class="keep">${blank}에서</span> …`;
    return;
  }
  const now = words(S.cfg, S.purpose), next = S.proposal && proposed(), then = next && words(next.cfg, next.purpose);
  const w = (kind) => {
    const a = now[kind], b = then?.[kind];
    if (b && b.id !== a.id) return `<del>${esc(L(a.phrase))}</del> <ins>${esc(L(b.phrase))}</ins>`;
    return `<button type="button" class="word" data-word="${kind}" aria-haspopup="dialog" aria-expanded="false">${a.color ? `<i class="swatch" style="background:${esc(a.color.slice(0, 7))}"></i>` : ''}${esc(L(a.phrase))}</button>`;
  };
  const nb = (h) => (h.includes('<del>') ? h : `<span class="keep">${h}</span>`);
  const own = customCount(), extra = own ? `<button type="button" class="word" data-custom>${t('custom', { n: own })}</button>` : '';
  el.innerHTML = lang.index
    ? `Print on ${nb(w('printer'))} in ${nb(`${w('filament')},`)} ${nb(`${w('purpose')},`)} in ${nb(`${w('layer')},`)} ${w('support')} and ${nb(`${w('brim')}${extra ? ',' : '.'}`)}${extra ? ` with ${nb(`${extra}.`)}` : ''}`
    : `${nb(`${w('printer')}에서`)} ${nb(`${w('filament')}${ro(L(now.filament.phrase))},`)} ${w('purpose')} ${nb(`${w('layer')}으로`)} ${w('support')} ${w('brim')}${extra ? `, ${nb(`${extra}로`)}` : ''} 출력합니다.`;
}
/** Print settings the user changed. What the purpose set does not count, unless it was changed afterwards. */
export const ownPrintKeys = () => ownKeys((S.es.dirty.print.changed ?? []).filter((k) => S.defs[k] && k in S.cfg.print && !/_id$|compatible|inherits/.test(k)), S.cfg.print, S.purposeKeys, S.purpose === 'plain' ? {} : purposeOptions(S.purpose, S.purposes[S.purpose].options, nozzle()));
export const customCount = () => { const own = new Set(ownPrintKeys()); return changedRows().filter((r) => !SPOKEN.has(r.key) && (!S.purposeKeys.includes(r.key) || own.has(r.key))).length; };

// ---- word choices -------------------------------------------------------------------------------

const POPULAR = ['Bambu Lab A1 mini', 'Bambu Lab A1', 'Bambu Lab P1S', 'Bambu Lab P2S', 'Bambu Lab X1 Carbon', 'Prusa MK4S', 'Prusa CORE One', 'Creality K1', 'Creality Ender-3 V3', 'Creality Ender-3 V3 KE', 'Elegoo Centauri Carbon', 'Elegoo Neptune 4 Pro', 'Anycubic Kobra 3', 'FlashForge Adventurer 5M'];
export function printerRows(query) {
  const q = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = S.printers;
  const list = q.length ? all.filter((p) => q.every((w) => `${p.model} ${p.vendorName}`.toLowerCase().includes(w)))
    : POPULAR.map((m) => all.find((p) => p.model.toLowerCase() === m.toLowerCase())).filter(Boolean);
  return list.slice(0, 60).map((p) => `<li><button type="button" class="has-pic" data-printer="${esc(p.model)}" data-vendor="${esc(p.vendor)}" aria-pressed="${S.printer?.model === p.model}">${p.cover ? `<img src="data/${p.cover}" alt="" loading="lazy" width="40" height="40">` : '<i></i>'}<span>${esc(p.model)}<small>${esc(p.vendorName)}</small></span></button></li>`).join('') || `<li class="none">${t('noHit').split('.')[0]}</li>`;
}
export function filamentRows(query) {
  const q = query.trim().toLowerCase().split(/\s+/).filter(Boolean), active = S.es.filaments[S.slot];
  const seen = new Set(), rank = (f) => (f.name === active ? 0 : f.user ? 1 : /^generic/i.test(f.alias) ? 2 : 3);
  const list = S.presets.filament.filter((f) => f.compatible && q.every((w) => `${f.name} ${f.type} ${f.vendor}`.toLowerCase().includes(w)))
    .sort((a, b) => rank(a) - rank(b) || a.alias.localeCompare(b.alias)).filter((f) => !seen.has(f.name) && seen.add(f.name));
  return list.slice(0, 80).map((f) => `<li><button type="button" data-filament="${esc(f.name)}" aria-pressed="${f.name === active}">${esc(f.alias.replace(/ @.*$/, ''))}<small>${esc(f.type)}${f.user ? `, ${t('mine')}` : ''}</small></button></li>`).join('') || `<li class="none">${t('noHit').split('.')[0]}</li>`;
}
export const popContent = {
  printer() {
    const cur = S.printers.find((p) => p.model === S.printer?.model && p.vendor === S.printer?.vendor);
    const own = S.printerReady && cur ? S.presets.printer.filter((p) => p.user && p.model === cur.model) : [];
    // Several variants can have the same nozzle: then their full names tell them apart.
    const variants = cur ? [...cur.variants.map((v) => ({ ...v, label: cur.variants.filter((x) => x.nozzle === v.nozzle).length > 1 ? v.preset.replace(cur.model, '').trim() : t('nozzle', { n: v.nozzle }) })), ...own.map((p) => ({ preset: p.name, label: `${p.alias} (${t('mine')})` }))] : [];
    const plates = S.defs.curr_bed_type, showPlates = S.printerReady && plates && S.es.printer.multi_beds;
    return `${S.printerReady && cur ? `<div class="pop-row">${variants.length > 1 ? `<div class="seg seg-wrap" role="group">${variants.map((v) => `<button type="button" data-variant="${esc(v.preset)}" aria-pressed="${v.preset === S.printer.preset}">${esc(v.label)}</button>`).join('')}</div>` : ''}${showPlates ? `<label class="line">${t('plateType')}<select id="bedType">${plates.values.map((v, i) => `<option value="${esc(v)}" ${v === S.es.bed_type ? 'selected' : ''}>${esc(tr(plates.labels[i]))}</option>`).join('')}</select></label>` : ''}</div>` : ''}
      <div class="search">${icon('search')}<label class="sr" for="pq">${t('findPrinter')}</label><input id="pq" type="search" autocomplete="off" placeholder="${t('findPrinter')}"></div><ul id="popList">${printerRows('')}</ul>`;
  },
  filament() {
    const n = S.es.filaments.length;
    return `<div class="pop-row">${n > 1 ? `<div class="seg seg-wrap" role="group">${S.es.filaments.map((_, i) => `<button type="button" data-slot="${i}" aria-pressed="${i === S.slot}"><i class="swatch" style="background:${esc(S.es.colors[i].slice(0, 7))}"></i>${i + 1}</button>`).join('')}</div>` : ''}
      <div class="line"><label>${t('color')} <input type="color" id="filamentColor" value="${esc(S.es.colors[S.slot].slice(0, 7))}"></label><span>${n < S.es.printer.max_filaments ? `<button type="button" class="btn-text" data-addfilament>${t('addFilament')}</button>` : ''}${n > 1 ? ` <button type="button" class="btn-text" data-dropfilament>${t('removeFilament')}</button>` : ''}</span></div></div>
      <div class="search">${icon('search')}<label class="sr" for="fq">${t('findFilament')}</label><input id="fq" type="search" autocomplete="off" placeholder="${t('findFilament')}"></div><ul id="popList">${filamentRows('')}</ul>`;
  },
  purpose: () => `<ul>${Object.entries(PURPOSES).map(([id, p]) => `<li><button type="button" data-purpose="${id}" aria-pressed="${S.purpose === id}">${L(p.name)}<small>${p.note ? L(p.note) : esc(purposeNote(S.purposes[id]?.options ?? {}, lang.index))}</small></button></li>`).join('')}</ul>`,
  layer: () => `<ul>${S.presets.print.filter((p) => p.compatible).map((p) => ({ ...p, h: num(p.name) })).sort((a, b) => (a.h || 9) - (b.h || 9) || a.name.localeCompare(b.name))
    .map((p) => `<li><button type="button" data-process="${esc(p.name)}" aria-pressed="${p.name === S.es.print}">${Number.isFinite(p.h) && p.h < 2 ? `${p.h.toFixed(2)} mm` : esc(p.alias)}<small>${esc(p.alias.replace(/ @.*$/, '').replace(/^[\d.]+\s*mm\s*/i, ''))}${p.user ? `, ${t('mine')}` : ''}</small></button></li>`).join('')}</ul>`,
  support: () => choices(SUPPORTS, supportWord(S.cfg.print).id, 'support'),
  brim: () => choices(BRIMS, brimWord(S.cfg.print).id, 'brim'),
};
const choices = (list, now, kind) => `<ul>${list.map((c) => `<li><button type="button" data-choice="${kind}:${c.id}" aria-pressed="${c.id === now}">${L(c.name)}<small>${L(c.note)}</small></button></li>`).join('')}</ul>`;

// ---- weak spots ---------------------------------------------------------------------------------

const tree = ['트리 서포트 세우기', 'Add tree supports'];
export const SPOT = {
  too_big: { text: ['플레이트보다 커서 이대로는 출력할 수 없습니다.', 'It is larger than the plate and cannot print as it is.'], fix: ['플레이트에 맞게 줄이기', 'Scale it to fit'], act: { type: 'fit' }, at: 'top' },
  steep_overhangs: { text: ['아래가 비어 있는 면이 있습니다. 받쳐 주지 않으면 처지거나 실패합니다.', 'Some surfaces hang over empty space. Without support they sag or fail.'], fix: tree, set: { enable_support: true, support_type: 'tree(auto)' }, alt: { fix: ['다르게 눕히기', 'Turn it over'], act: { type: 'orient' } }, done: ['떠 있는 면은 서포트가 받칩니다.', 'Supports will hold the overhangs.'], handled: (c) => String(c.enable_support) === '1', at: 'overhang' },
  small_base: { text: ['바닥에 닿는 부분이 좁아 출력 중에 떨어질 수 있습니다.', 'Only a small part touches the plate, so it can come loose.'], fix: ['5 mm 브림 두르기', 'Add a 5 mm brim'], set: { brim_type: 'outer_only', brim_width: 5 }, done: ['브림이 바닥을 잡아 줍니다.', 'A brim will hold the base down.'], handled: (c) => !['none', 'auto'].includes(brimWord(c).id), at: 'base' },
  may_tip_over: { text: ['키가 크고 바닥이 좁아 출력 중에 흔들릴 수 있습니다.', 'It is tall on a narrow base and may wobble while printing.'], fix: ['5 mm 브림 두르기', 'Add a 5 mm brim'], set: { brim_type: 'outer_only', brim_width: 5 }, done: ['브림이 흔들림을 줄여 줍니다.', 'A brim steadies it.'], handled: (c) => !['none', 'auto'].includes(brimWord(c).id), at: 'base' },
  thin_parts: { text: ['얇은 부분이 있어 부러지기 쉽습니다.', 'It has thin parts that can snap.'], fix: ['벽을 4겹으로', 'Use 4 walls'], set: { wall_loops: 4 }, done: ['벽을 늘려 얇은 곳을 보강했습니다.', 'More walls strengthen the thin parts.'], handled: (c) => num(c.wall_loops) >= 4, at: 'top' },
  tiny_details: { text: ['작은 모델이라 세부가 뭉개질 수 있습니다.', 'It is small, so fine details can blur.'], fix: ['층을 더 얇게', 'Use finer layers'], set: () => ({ layer_height: Number((nozzle() * 0.3).toFixed(2)) }), done: ['얇은 층으로 세부를 살립니다.', 'Finer layers keep the details.'], handled: (c) => num(c.layer_height) <= nozzle() * 0.35, at: 'top' },
  open_mesh: { text: ['모델 표면에 구멍이 있습니다. 속이 비거나 벽이 빠질 수 있습니다.', 'The surface has holes. Walls or infill may go missing.'], fix: ['구멍 메우기', 'Repair it'], act: { type: 'repair' }, at: 'top' },
  outside: { text: ['플레이트 밖으로 나간 모델이 있습니다.', 'A model is partly off the plate.'], fix: ['플레이트 안에 다시 배치', 'Arrange on the plate'], act: { type: 'arrange' }, at: 'top' },
};

/** Weak spots of the whole plate, one entry per kind, worst first. */
export function openSpots() {
  if (!S.spots) return [];
  return S.spots.filter((s) => SPOT[s.id]).map((s) => ({ ...s, done: SPOT[s.id].handled?.(S.cfg.print) ?? false }));
}

function checks() {
  const el = $('#checks'), pins = $('#pins');
  pins.innerHTML = '';
  const start = !hasModel();
  el.hidden = S.view === 'preview';
  if (el.hidden) return;
  if (start) {
    el.innerHTML = `${S.recent ? `<h2>${t('recent')}</h2><ul class="recent"><li><button type="button" data-recent>${esc(S.recent.name)}<span>${esc(new Date(S.recent.date).toLocaleDateString(lang.index ? 'en' : 'ko', { month: 'long', day: 'numeric' }))}</span></button></li></ul>` : ''}<p class="hint">${t('hint')}</p>`;
    return;
  }
  if (!S.spots) { el.innerHTML = `<h2>${t('checking')}</h2>`; return; }
  const list = openSpots(), open = list.filter((s) => !s.done);
  let n = 0;
  const lesson = S.lesson ? `<li class="check is-lesson"><span class="pin-no">!</span><div><p>${esc(t('learned'))} ${esc(L(S.lesson.text))}</p><button type="button" class="btn btn-fix" data-lesson>${t('change')}</button></div></li>` : '';
  el.innerHTML = `<h2>${open.length > 1 ? t('checksTitle', { n: open.length }) : open.length ? t('checksOne') : list.length ? t('clear') : t('fine')}</h2><ul>${lesson}${list.map((s, i) => {
    const k = SPOT[s.id];
    if (!s.done) n++;
    s.no = n;
    return `<li class="check${s.done ? ' is-done' : ''}${s.severity !== 'high' ? ' is-soft' : ''}" id="spot${i}"><span class="pin-no">${s.done ? '✓' : n}</span><div><p>${L(s.done ? k.done : k.text)}${S.objects.length > 1 && s.name ? ` <small>${esc(s.name)}</small>` : ''}</p>${s.done ? '' : `<button type="button" class="btn btn-fix" data-fix="${s.id}" data-object="${s.object ?? ''}">${L(k.fix)}</button>${k.alt ? ` <button type="button" class="btn btn-fix" data-fix="${s.id}" data-object="${s.object ?? ''}" data-alt>${L(k.alt.fix)}</button>` : ''}`}</div></li>`;
  }).join('')}</ul>`;
  if (S.phase !== 'slicing' && S.tool === 'none') pins.innerHTML = list.map((s, i) => (s.done || !s.anchor ? '' : `<button type="button" class="pin${s.severity !== 'high' ? ' is-soft' : ''}" data-pin="${i}" aria-label="${s.no}. ${esc(L(SPOT[s.id].text))}">${s.no}</button>`)).join('');
}
export const pinnedSpots = () => openSpots();

// ---- result, footer -----------------------------------------------------------------------------

function result() {
  const on = S.view === 'preview' && S.result, el = $('#result');
  el.hidden = !on;
  $('#layers').hidden = !on;
  $('#moves').hidden = !on;
  if (!on) return;
  const r = S.result, before = S.previous, diff = before && Math.abs(before.time - r.time) >= 60 ? r.time - before.time : 0;
  const modes = [['role', 'cRole'], ['feed', 'cFeed'], ['height', 'cHeight'], ['width', 'cWidth'], ['flow', 'cFlow'], ['fan', 'cFan'], ['temp', 'cTemp'], ...(S.es.filaments.length > 1 ? [['extruder', 'cExtruder']] : [])];
  const legend = S.range ? `<div class="ramp"><i style="background:linear-gradient(90deg,${[0, 0.17, 0.33, 0.5, 0.67, 0.83, 1].map((x) => `#${rampColor(x).getHexString()}`).join(',')})"></i><span>${mm(S.range.min)}</span><span>${mm(S.range.max)}</span></div>` : '';
  const list = S.colorBy === 'extruder' ? r.filaments.map((f) => `<li><span class="legend"><i style="background:${esc(S.es.colors[f.extruder]?.slice(0, 7))}"></i><span>${esc(filamentName(f.extruder).name)}</span><span>${f.m.toFixed(1)} m</span><span>${f.g.toFixed(1)} g</span></span></li>`).join('')
    : r.roles.filter((x) => x.time > 0.5 || x.g > 0.01).sort((a, b) => b.time - a.time).map((x) => `<li><label><input type="checkbox" data-role="${x.role}" ${S.hidden.has(x.role) ? '' : 'checked'}><i style="background:${S.colorBy === 'role' ? ROLE_COLOR[x.role] ?? '#999' : 'transparent'}"></i><span>${esc(tr(x.name))}</span><span>${duration(x.time)}</span><span>${x.g.toFixed(1)} g</span></label></li>`).join('');
  el.innerHTML = `<dl class="totals"><div><dt>${t('time')}</dt><dd>${duration(r.time)}</dd></div><div><dt>${t('mat')}</dt><dd>${r.grams.toFixed(r.grams < 10 ? 1 : 0)} g</dd></div><div><dt>${t('lay')}</dt><dd>${S.layers}</dd></div></dl>
    ${diff ? `<p class="hint">${t('versus', { d: t(diff > 0 ? 'longer' : 'shorter', { t: duration(Math.abs(diff)) }) })}</p>` : ''}
    ${warnings(r.warnings).map((w) => `<div class="alert${w.serious ? '' : ' is-soft'}">${esc(trMessage(w.text))}${w.key && S.defs[w.key] ? ` <button type="button" class="btn-text" data-goto="${esc(w.key)}">${t('showSetting')}</button>` : ''}</div>`).join('')}
    <label class="line">${t('colorBy')}<select id="colorBy">${modes.map(([id, k]) => `<option value="${id}" ${S.colorBy === id ? 'selected' : ''}>${t(k)}</option>`).join('')}</select></label>${legend}
    <ul class="lines">${list}<li><label><input type="checkbox" id="travel" ${S.travel ? 'checked' : ''}><i style="background:#3f7bd9"></i><span>${t('travel')}</span><span>${duration(r.types?.['8'] ?? 0)}</span><span></span></label></li></ul>`;
}
// One line per warning, in words. The engine repeats some codes for older printers; a null text is not for the user.
const warnings = (list) => [...new Map(list.filter((w) => WARNINGS[w.text] !== null).map((w) => [w.text, w])).values()].map((w) => {
  const known = WARNINGS[w.text];
  return { text: known ? L(known.text) : w.text, serious: known ? known.serious : w.critical, key: known?.key ?? w.key };
});

export function layerOut(height) {
  $('#layerOut').innerHTML = `<b>${t('layerTop', { l: S.layer + 1 })}</b> <span>/ ${S.layers}</span> <span>${height.toFixed(2)} mm</span>`;
  $('#layer').setAttribute('aria-valuetext', `${S.layer + 1} / ${S.layers}, ${height.toFixed(2)} mm`);
}

function errorCard() {
  const e = S.error, fixes = [];
  let text = trMessage(e.message);
  if (e.code === 'outside_bed') { text = t('errOutside', { n: esc([...new Set(e.objects)].join(', ')) }); fixes.push(['arrange', t('fixArrange')], ['fit', t('fitBed')]); }
  else if (e.code === 'empty_plate') text = t('errEmpty');
  else if (e.code === 'out_of_memory') { text = t('errMemory'); fixes.push(['simplify', t('fixSimplify')]); }
  else if (e.code === 'crashed') text = t('errCrash');
  else if (e.code === 'filament_missing') text = t('filamentMissing');
  else if (e.code === 'empty_first_layer') { text = t('errEdge', { n: esc([...new Set(e.objects)].join(', ')) }); fixes.push(['orient', t('autoFlat')]); }
  else text = esc(text);
  return `<div class="alert" role="alert"><strong>${t('errT')}</strong>${text}${e.key && S.defs[e.key] ? ` <button type="button" class="btn-text" data-goto="${esc(e.key)}">${t('showSetting')}</button>` : ''}</div>${fixes.map(([id, label]) => `<button type="button" class="btn" data-errfix="${id}">${label}</button>`).join('')}`;
}

const size = (area) => { const span = (k) => { const v = area.map((p) => p[k]); return Math.round(Math.max(...v) - Math.min(...v)); }; return { w: span(0), d: span(1) }; };
/** Is there a result, and of the plate on show? */
export const hasResult = () => Boolean(S.result) && S.result.plate === S.plate;
export function footer() {
  const ready = S.printerReady && hasModel(), fresh = hasResult() && !S.stale;
  let run = '', note = '', alert = '';
  if (S.phase === 'slicing') {
    const bars = $$('.run'); // moving on: the Cancel button must not be swapped under somebody's finger
    if (bars.length === 2) {
      for (const b of bars) {
        $('span', b).textContent = tr(S.progress.text) || t('slice');
        $('.bead', b).setAttribute('aria-valuenow', S.progress.percent);
        $('.bead i', b).style.width = `${S.progress.percent}%`;
      }
      return;
    }
    run =`<div class="run"><div class="run-row"><span>${esc(tr(S.progress.text)) || t('slice')}</span><button type="button" class="btn-text" data-cancel>${t('cancel')}</button></div><div class="bead" role="progressbar" aria-valuenow="${S.progress.percent}" aria-valuemin="0" aria-valuemax="100" aria-label="${t('slice')}"><i style="width:${S.progress.percent}%"></i></div></div>`;
  } else {
    if (S.phase === 'error') alert = errorCard();
    else if (S.wantSlice) note = t('queued');
    else if (!S.printerReady && !S.busy) note = t('needPrinter');
    else if (!hasModel()) note = t('needModel');
    else if (!hasResult()) note = t('before');
    else if (S.stale) note = t('stale');
    run = fresh ? `<button type="button" class="btn btn-go" data-export ${S.result.outside ? 'disabled' : ''}>${t(S.es.printer.bbl ? 'outBbl' : 'outGcode')}</button>`
      : `<button type="button" class="btn btn-go" data-slice ${(ready || (hasModel() && !S.engineReady)) && !S.wantSlice && !S.busy ? '' : 'disabled'}>${t(hasResult() ? 'reslice' : 'slice')}</button>`;
  }
  $('#foot').innerHTML = `${alert}${note ? `<p class="estimate">${note}</p>` : ''}${run}`;
  $('#dock').innerHTML = `${alert}${S.phase === 'slicing' ? '' : `<button type="button" class="mini" data-open="assistant">${icon('chat')}${t('aiTitle')}</button><button type="button" class="mini" data-open="settings">${icon('sliders')}${L(['설정', 'Settings'])}</button>`}${run}`;
}

// ---- assistant ----------------------------------------------------------------------------------

export function assistant() {
  const box = $('#assistant');
  box.hidden = S.panel !== 'assistant';
  if (box.hidden) return;
  for (const b of $$('[data-aimode]')) b.setAttribute('aria-pressed', b.dataset.aimode === S.aiMode);
  $('#aiNote').textContent = t(connected() ? 'cloudNote' : 'localNote');
  $('#connect').textContent = t(connected() ? 'disconnect' : 'connect');
  const tries = L([['더 튼튼하게 해줘', '더 빨리 뽑고 싶어', '거미줄이 생겨요', '브림이 뭐야?'], ['Make it stronger', 'Print it faster', 'I get stringing', 'What is a brim?']]);
  const ideas = `<div class="tries">${tries.map((x) => `<button type="button" class="btn" data-try>${x}</button>`).join('')}</div>`;
  let h = `<p class="msg-ai">${t('aiHello')}</p>${S.chat.length ? '' : ideas}`;
  h += S.chat.map((m, i) => {
    if (m.me) return `<p class="msg-me">${esc(m.text)}</p>`;
    const undo = m.undo && i === S.chat.length - 1 && S.es?.undo ? ` <button type="button" class="btn-text" data-undo>${t('undo')}</button>` : '';
    return `<div class="msg-ai">${m.title ? `<strong>${esc(m.title)}</strong>` : ''}<p>${esc(m.text).replace(/\n+/g, '</p><p>')}${undo}</p>${m.ideas && i === S.chat.length - 1 ? ideas : ''}${m.key ? `<button type="button" class="btn btn-fix" data-goto="${esc(m.key)}">${t('showSetting')}</button>` : ''}</div>`;
  }).join('');
  if (S.aiBusy) h += `<p class="msg-ai hint" role="status">${t('thinking')}…</p>`;
  if (S.proposal) {
    const n = S.proposal.rows.filter((r) => r.on).length;
    h += `<section class="review" aria-labelledby="revT"><h3 id="revT">${t('revTitle', { n })}</h3><p>${t('revSub')}</p><ul class="diff">${S.proposal.rows.map((r, i) => `<li><label><input type="checkbox" data-row="${i}" ${r.on ? 'checked' : ''}><span class="row"><span>${esc(labelOf(r.key))}</span><span><del>${esc(show(r.key, S.cfg[r.scope][r.key]))}</del> <ins>${esc(show(r.key, r.to === true ? '1' : r.to === false ? '0' : String(r.to)))}</ins></span></span>${r.why ? `<small>${esc(L(r.why))}</small>` : ''}</label></li>`).join('')}</ul><div class="review-foot"><button type="button" class="btn" data-discard>${t('drop')}</button><button type="button" class="btn btn-yes" data-apply ${n ? '' : 'disabled'}>${t('apply', { n })}</button></div></section>`;
  }
  const talk = $('#talk');
  talk.innerHTML = h;
  talk.scrollTop = talk.scrollHeight;
}

// ---- objects drawer and tool panel --------------------------------------------------------------

export function objects() {
  const box = $('#objects');
  box.hidden = S.panel !== 'objects';
  if (box.hidden) return;
  const here = S.objects.filter((o) => o.instances.some((i) => i.plate === S.plate)), sel = S.selected?.[0]?.object, many = S.es?.filaments.length > 1;
  const slots = (now, attr, inherit) => (many ? `<select ${attr} aria-label="${t('pFilament')}">${inherit ? `<option value="0" ${now ? '' : 'selected'}>${t('forAll')}</option>` : ''}${S.es.filaments.map((_, i) => `<option value="${i + 1}" ${now === i + 1 ? 'selected' : ''}>${t('filamentNo', { n: i + 1 })}</option>`).join('')}</select>` : '');
  const kinds = [['part', 'part'], ['modifier', 'pModifier'], ['negative', 'pNegative'], ['support_blocker', 'pBlocker'], ['support_enforcer', 'pEnforcer']];
  patch($('#objList'), `${here.map((o) => {
    const on = o.id === sel, copies = o.instances.filter((i) => i.plate === S.plate).length;
    return `<section class="obj${on ? ' is-on' : ''}"><div class="obj-head"><button type="button" class="obj-name" data-pickobj="${o.id}" aria-expanded="${on}">${esc(o.name)}${copies > 1 ? ` × ${copies}` : ''}</button>${slots(o.extruder, `data-objslot="${o.id}"`)}</div>${on ? `
      <label class="line">${t('rename')}<input data-rename="${o.id}" value="${esc(o.name)}" autocomplete="off"></label>
      ${o.volumes.length > 1 || o.volumes[0].type !== 'part' ? `<ul class="parts">${o.volumes.map((v) => `<li><span>${esc(v.name)}</span><select data-parttype="${o.id}:${v.id}" aria-label="${esc(v.name)}">${kinds.map(([id, k]) => `<option value="${id}" ${v.type === id ? 'selected' : ''}>${t(k)}</option>`).join('')}</select>${slots(v.extruder, `data-partslot="${o.id}:${v.id}"`, true)}<button type="button" class="btn-icon" data-delpart="${o.id}:${v.id}" aria-label="${t('del')} ${esc(v.name)}">${icon('trash')}</button></li>`).join('')}</ul>` : ''}
      <p class="hint">${t('triangles', { n: o.triangles.toLocaleString() })}${o.open_edges ? `, <span class="risk">${L(['열린 모서리', 'open edges'])} ${o.open_edges}</span>` : ''}</p>
      <div class="obj-tools"><button type="button" class="btn" data-obj="copy">${t('addCopy')}</button><button type="button" class="btn" data-obj="split">${t('splitObj')}</button><button type="button" class="btn" data-obj="parts">${t('splitParts')}</button>${o.open_edges ? `<button type="button" class="btn" data-obj="repair">${t('repair')}</button>` : ''}<button type="button" class="btn" data-obj="simplify">${t('simplify')}</button><button type="button" class="btn" data-obj="stl">${t('exportStl')}</button><button type="button" class="btn" data-obj="settings">${t('forThis')} ${L(['설정', 'settings'])}</button></div>
      <label class="line">${t('addPart')}<select data-addpart="${o.id}"><option value="">…</option>${kinds.slice(1).filter(([id]) => id !== 'modifier' || many).map(([id, k]) => `<option value="${id}">${t(id === 'modifier' ? 'pOtherFilament' : k)}</option>`).join('')}</select></label>
      ${S.plates.length > 1 ? `<label class="line">${t('moveTo')}<select data-toplate="${o.id}">${S.plates.map((_, i) => `<option value="${i}" ${i === S.plate ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>` : ''}` : ''}</section>`;
  }).join('')}
    <section class="obj-more"><h3>${t('shapes')}</h3><div class="obj-tools">${['cube', 'cylinder', 'sphere', 'cone'].map((k) => `<button type="button" class="btn" data-shape="${k}">${t(k)}</button>`).join('')}</div>
    <h3>${t('moveTo')}</h3><div class="obj-tools"><button type="button" class="btn" data-addplate>${t('addPlate')}</button>${S.plates.length > 1 ? `<button type="button" class="btn" data-delplate>${t('delPlate')}</button>` : ''}</div></section>`);
}

const TOOLS = [['move', 'tMove', 'M'], ['rotate', 'tRotate', 'R'], ['scale', 'tScale', 'S'], ['flat', 'tFlat', 'F'], ['cut', 'tCut', 'C'], ['paint', 'tPaint', 'P'], ['arrange', 'tArrange', 'A'], ['objects', 'tObjects', 'O'], ['trash', 'tDelete', isMac ? '⌫' : 'Del']];
export function tools(box) {
  const show3 = S.view === 'prepare' && hasModel() && S.phase !== 'slicing', el = $('#tools');
  el.hidden = !show3;
  $('#toolPanel').hidden = !show3 || !['move', 'rotate', 'scale', 'flat', 'cut', 'paint'].includes(S.tool);
  if (!show3) return;
  el.innerHTML = TOOLS.map(([id, k, key]) => `<button type="button" data-tool="${id}" title="${key}" ${['move', 'rotate', 'scale', 'flat', 'cut', 'paint'].includes(id) ? `aria-pressed="${S.tool === id}"` : id === 'objects' ? `aria-pressed="${S.panel === 'objects'}"` : ''}>${icon(id)}${t(k)}</button>`).join('');
  if ($('#toolPanel').hidden) return;
  const size = box ? box.max.map((m, i) => m - box.min[i]) : [0, 0, 0], mid = box ? box.max.map((m, i) => (m + box.min[i]) / 2) : [0, 0, 0];
  const three = (attr, values, count = 3) => ['X', 'Y', 'Z'].slice(0, count).map((a, i) => `<label class="axis">${a}<input inputmode="decimal" ${attr}="${i}" value="${values[i]}"></label>`).join('');
  const f = (v) => Number(v.toFixed(2));
  const panel = $('#toolPanel'), html = {
    move: () => `<strong>${t('posMm')}</strong><div class="axes">${three('data-pos', mid.map(f), 2)}</div><div class="obj-tools"><button type="button" class="btn" data-act="center">${t('center')}</button></div>`,
    rotate: () => `<strong>${t('rotDeg')}</strong><div class="axes">${three('data-rot', [0, 0, 0])}</div><div class="obj-tools">${['X', 'Y', 'Z'].map((a, i) => `<button type="button" class="btn" data-turn="${i}">${a} 90°</button>`).join('')}<button type="button" class="btn" data-act="orient">${t('autoFlat')}</button></div>`,
    scale: () => `<strong>${t('sizeMm')}</strong><div class="axes">${three('data-size', size.map(f))}</div><label class="tick"><input type="checkbox" id="keepRatio" ${S.keepRatio ? 'checked' : ''}><span>${t('keepRatio')}</span></label><div class="obj-tools"><label class="axis">%<input inputmode="decimal" data-percent value="100"></label><button type="button" class="btn" data-act="fit">${t('fitBed')}</button><button type="button" class="btn" data-act="mirror">${t('mirror')}</button></div>`,
    flat: () => `<p>${t('flatHint')}</p><button type="button" class="btn" data-act="orient">${t('autoFlat')}</button>`,
    cut: () => `<label class="line">${t('cutHint')}<output id="cutOut"></output></label><input type="range" id="cutAt" min="1" max="99" value="${S.cut}" aria-label="${t('cutHint')}"><label class="tick"><input type="checkbox" id="cutBoth" ${S.cutBoth ? 'checked' : ''}><span>${t('keepBoth')}</span></label><button type="button" class="btn" data-act="cut">${t('cutNow')}</button>`,
    paint: () => {
      const p = S.paint, color = p.kind === 'color';
      return `<strong>${t('paintKind')}</strong><div class="seg seg-wrap" role="group">${[['support', 'pkSupport'], ['seam', 'pkSeam'], ...(S.es.filaments.length > 1 ? [['color', 'pkColor']] : [])].map(([id, k]) => `<button type="button" data-paintkind="${id}" aria-pressed="${p.kind === id}">${t(k)}</button>`).join('')}</div>
        <div class="seg seg-wrap" role="group">${(color ? S.es.colors.map((c, i) => [i + 1, `<i class="swatch" style="background:${esc(c.slice(0, 7))}"></i>${i + 1}`]) : [[1, t('paintAdd')], [2, t('paintBlock')]]).concat([[0, t('paintErase')]]).map(([id, label]) => `<button type="button" data-paintstate="${id}" aria-pressed="${p.state === id}">${label}</button>`).join('')}</div>
        <label class="line">${t('brush')}<input type="range" id="brush" min="0.4" max="12" step="0.2" value="${p.radius}"></label><label class="tick"><input type="checkbox" id="brushFill" ${p.shape === 'fill' ? 'checked' : ''}><span>${t('brushFill')}</span></label><button type="button" class="btn" data-act="clearpaint">${t('paintClear')}</button>`;
    },
  }[S.tool]();
  if (panel.dataset.tool === S.tool) patch(panel, html); else { panel.innerHTML = html; panel.dataset.tool = S.tool; }
}

// ---- whole page ---------------------------------------------------------------------------------

export function labels() {
  const html = document.documentElement;
  html.lang = lang.index ? 'en' : 'ko';
  html.dataset.theme = S.theme;
  for (const e of $$('[data-t]')) e.textContent = t(e.dataset.t);
  for (const e of $$('[data-t-ph]')) e.placeholder = t(e.dataset.tPh);
  for (const e of $$('[data-t-label]')) { e.setAttribute('aria-label', t(e.dataset.tLabel)); if (e.tagName === 'BUTTON') e.title = t(e.dataset.tLabel); }
  $('#lang').textContent = lang.index ? '한국어' : 'EN';
  $('#lang').setAttribute('aria-label', lang.index ? '한국어로 보기 (한국어)' : 'View in English (EN)');
  const mod = isMac ? '⌘' : 'Ctrl+', shift = isMac ? '⇧' : 'Shift+';
  const keys = [[['모든 설정에서 찾기', 'Find any setting'], '/', `${mod}K`], [['도우미에게 말하기', 'Talk to the assistant'], 'T'], [['슬라이스', 'Slice'], `${mod}Enter`], [['내보내기', 'Export'], `${mod}E`], [['파일 열기', 'Open a file'], `${mod}O`], [['프로젝트 저장', 'Save project'], `${mod}S`], [['준비, 미리 보기', 'Prepare, Preview'], '1', '2'], [['층 위아래로 (열 층씩은 Shift)', 'Layer up and down (Shift: ten)'], '↑', '↓'], [['이동, 회전, 크기', 'Move, rotate, scale'], 'M', 'R', 'S'], [['바닥 맞춤, 자르기, 칠하기', 'Lay flat, cut, paint'], 'F', 'C', 'P'], [['배치, 물체', 'Arrange, objects'], 'A', 'O'], [['복사', 'Duplicate'], `${mod}D`], [['화면에 맞추기', 'Fit to view'], '0'], [['되돌리기, 다시 하기', 'Undo, redo'], `${mod}Z`, `${mod}${shift}Z`], [['닫기', 'Close'], 'Esc']];
  $('#keys').innerHTML = keys.map(([name, ...k]) => `<dt>${L(name)}</dt><dd>${k.map((x) => `<kbd>${x}</kbd>`).join(' ')}</dd>`).join('');
}

export function render(stageInfo) {
  const app = $('#app'), has = hasModel();
  app.dataset.phase = S.phase;
  if (S.panel) app.dataset.panel = S.panel; else delete app.dataset.panel;
  for (const s of ['#job', '#stage', '#dock']) $(s).inert = phone() && Boolean(S.panel);
  $('.ask-inline').hidden = S.panel === 'assistant' || !S.printerReady;
  $('.all-settings').hidden = S.panel === 'settings' || !S.printerReady;
  $('#undo').disabled = !S.es?.undo || S.phase === 'slicing';
  $('#redo').disabled = !S.es?.redo || S.phase === 'slicing';
  for (const b of $$('[data-view]')) { b.setAttribute('aria-pressed', b.dataset.view === S.view); b.disabled = b.dataset.view === 'preview' && !hasResult(); }
  $('#fileName').textContent = has ? S.fileName : '';
  const sel = stageInfo?.box, count = S.objects.reduce((a, o) => a + o.instances.filter((i) => i.plate === S.plate).length, 0);
  const title = S.selected?.length === 1 ? S.objects.find((o) => o.id === S.selected[0].object)?.name : S.selected?.length ? t('sel', { n: S.selected.length }) : count === 1 ? S.objects.find((o) => o.instances.some((i) => i.plate === S.plate))?.name : t('ofModels', { n: count });
  $('#modelTag').innerHTML = has ? `<strong>${esc(title)}</strong><span>${sel ? `${sel.max.map((m, i) => mm(m - sel.min[i])).join(' × ')} mm` : ''}</span>` : '';
  $('#drop').hidden = has || S.pending?.length > 0 || S.view === 'preview' || Boolean(S.busy);
  const note = $('#note');
  const loading = !S.engineReady && !S.engineError;
  note.innerHTML = S.engineError ? `<strong>${esc(S.engineError)}</strong><button type="button" class="btn" data-retry>${t('retry')}</button>`
    : S.busy ? `<strong>${esc(S.busy)}</strong>`
      : loading ? `<strong>${S.compiling || !S.download ? t('compiling') : t('engine', { a: (S.download.got / 1e6).toFixed(1), b: Math.max(S.download.total, S.download.got) / 1e6 >= 10 ? Math.round(Math.max(S.download.total, S.download.got) / 1e6) : (S.download.total / 1e6).toFixed(1) })}</strong><span>${t('engineSub')}</span>`
        : S.noWebgl ? `<strong>${t('noglT')}</strong><span>${t('noglD')}</span>` : '';
  note.hidden = !note.innerHTML;
  note.classList.toggle('is-low', !$('#drop').hidden);
  $('#view').setAttribute('aria-label', has ? `${title}` : S.es ? t('plate', size(S.es.printer.area)) : t('stage'));
  const plates = $('#plates');
  plates.hidden = S.plates.length < 2 || S.view === 'preview';
  plates.innerHTML = S.plates.map((n, i) => `<button type="button" data-plate="${i}" aria-pressed="${i === S.plate}" title="${esc(n || t('plateN', { n: i + 1 }))}">${i + 1}</button>`).join('');
  $('#feedback').hidden = !S.feedback;
  if (S.feedback) { $('#feedback legend').textContent = t('fbTitle', { n: S.feedback.name }); $('#fbList').innerHTML = [['good', ['잘 나왔어요', 'It came out well']], ['lift', ['첫 층이 떨어졌어요', 'First layer came loose']], ['warp', ['모서리가 들렸어요', 'Corners lifted']], ['string', ['실이 늘어졌어요', 'Stringing']], ['shift', ['층이 밀렸어요', 'Layers shifted']], ['rough', ['벽이 거칠어요', 'Rough walls']]].map(([id, x]) => `<button type="button" class="btn btn-fix" data-fb="${id}">${L(x)}</button>`).join('') + `<button type="button" class="btn-text" data-fb="skip">${t('fbSkip')}</button>`; }
  sentence(); checks(); result(); footer(); renderSettings(); assistant(); objects(); tools(sel);
}
export { TEXT, sameValue, first };
