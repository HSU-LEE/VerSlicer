// Interface texts: key -> [Korean, English]. Engine texts (setting names, warnings) come from the desktop catalogue.
export const TEXT = {
  newShell: ['VerSlicer 웹이 이제 데스크톱 프로그램과 같은 화면입니다. 메뉴와 단축키도 프로그램과 같습니다.', 'VerSlicer on the web now looks and works like the desktop program. Menus and keyboard shortcuts are the same, too.'],
  fetchAsk: ['이 링크는 {h}에서 모델을 내려받으려고 합니다. 아는 곳일 때만 받으세요.', 'This link wants to download a model from {h}. Go on only if you know this site.'],
  badModel: ['이 파일에서 모델을 읽지 못했습니다. 비어 있거나 손상된 것 같습니다.', 'No model could be read from this file. It seems empty or damaged.'], lastPart: ['마지막 남은 부품은 지울 수 없습니다. 모델을 지우세요.', 'The last part cannot be removed. Delete the model instead.'],
  noProfiles: ['프린터 자료를 받지 못했습니다. 인터넷 연결을 확인하고 다시 골라 주세요.', 'The printer’s profiles could not be downloaded. Check your connection and choose it again.'],
  plateOwn: ['플레이트마다 따로 정한 설정(종류, 출력 순서, 꽃병 모드)도 가져왔습니다.', 'Settings made for single plates (type, print order, vase mode) came along too.'],
  filamentMissing: ['쓰던 필라멘트 설정이 없어졌습니다. 필라멘트를 다시 고르세요.', 'The settings of a filament are gone. Choose the filament again.'],
  errEdge: ['‘{n}’이(가) 모서리로 서 있어 첫 층이 비어 있습니다. 바닥에 눕히거나 서포트를 켜세요.', '“{n}” stands on an edge, so its first layer is empty. Lay it flat or turn on supports.'],
  leftAside: ['{n}개는 자리가 없어 플레이트 옆에 두었습니다. 다른 플레이트로 옮기거나 지우세요.', '{n} did not fit and stand beside the plate. Move them to another plate or delete them.'],
  pauses: ['높이에 맞춘 일시정지나 색 바꾸기 {n}개도 가져왔습니다.', 'Pauses and colour changes by height came along: {n}.'], presetLost: ['이 프로필을 찾지 못해 다른 것으로 바꿨습니다: {n}', 'These profiles were not found and were replaced: {n}'],
  offline: ['인터넷에 연결되어 있지 않아 이 파일을 열 수 없습니다.', 'This file cannot be opened without an internet connection.'], aiFailed: ['하지 못했습니다. 바뀐 것은 없습니다.', 'That did not work. Nothing was changed.'],
  badName: ['이름을 적어 주세요. < > [ ] : / \\ | ? * " 는 쓸 수 없습니다.', 'Enter a name without < > [ ] : / \\ | ? * "'], pickFirst: ['모델이 여러 개입니다. 먼저 하나를 고른 뒤 다시 말해 주세요.', 'There are several models. Select one first, then ask again.'],
  whileSlicing: ['슬라이스하는 동안에는 모델을 바꿀 수 없습니다. 먼저 취소하세요.', 'Models cannot be changed while slicing. Cancel it first.'],
  pageChanged: ['새 버전이 나왔을 수 있습니다. 페이지를 새로 고치세요. 작업은 남아 있습니다.', 'There may be a new version. Reload the page. Your job is kept.'], sysName: ['기본 프리셋과 같은 이름은 쓸 수 없습니다.', 'That name belongs to a built-in preset.'], slice: ['슬라이스', 'Slice'],
  needPrinter: ['프린터를 고르면 슬라이스할 수 있습니다', 'Choose a printer to slice'], stale: ['설정이 바뀌어 결과가 오래됐습니다.', 'Settings changed, so this result is out of date.'], engine: ['엔진 받는 중 {a} / {b} MB', 'Getting the engine, {a} of {b} MB'],
  compiling: ['엔진을 준비하는 중', 'Preparing the engine'], engineFail: ['엔진을 받지 못했습니다. 인터넷 연결을 확인하세요.', 'The engine could not be downloaded. Check your connection.'], retry: ['다시 받기', 'Try again'],
  oldBrowser: ['이 브라우저에서는 엔진을 켤 수 없습니다. Chrome 95, Edge 95, Firefox 100, Safari 16.4 이상이 필요합니다.', 'This browser cannot run the engine. Chrome 95, Edge 95, Firefox 100 or Safari 16.4 and later work.'],
  errEmpty: ['이 플레이트에 출력할 모델이 없습니다.', 'There is nothing to print on this plate.'], errMemory: ['모델이 이 브라우저가 다루기엔 큽니다. 삼각형을 줄이거나 Mac 앱에서 여세요.', 'The model is too large for this browser. Simplify it, or open it in the Mac app.'],
  errCrash: ['엔진이 멈춰서 다시 켰습니다. 작업은 그대로 있습니다.', 'The engine stopped and was restarted. Your job is still here.'], fixArrange: ['플레이트 안에 다시 배치', 'Arrange on the plate'], fixSimplify: ['삼각형 절반으로 줄이기', 'Halve the triangles'],
  noglT: ['3D 화면을 켤 수 없습니다.', '3D view is unavailable.'], noglD: ['슬라이스와 저장은 그대로 됩니다. 브라우저의 하드웨어 가속을 켜면 3D로 보입니다.', 'Slicing and saving still work. Turn on hardware acceleration in the browser to get 3D back.'],
  badFile: ['‘{n}’은(는) 열 수 없습니다. STL, 3MF, STEP, OBJ, AMF, DRC, SVG 파일을 쓸 수 있습니다.', '“{n}” cannot be opened. STL, 3MF, STEP, OBJ, AMF, DRC and SVG files work.'], brokenFile: ['‘{n}’을(를) 읽지 못했습니다: {e}', '“{n}” could not be read: {e}'],
  reading: ['‘{n}’ 읽는 중', 'Reading “{n}”'], foreignPrinter: ['이 프로젝트의 프린터를 몰라서 모델만 가져왔습니다. 설정은 지금 프린터 것을 씁니다.', 'This project’s printer is not known here. Only the models were opened, with the settings of your printer.'],
  saved: ['파일을 저장했습니다', 'File saved'], linkOpened: ['링크의 설정 {n}개를 가져왔습니다', '{n} settings came with the link'], loadingPrinter: ['프린터 프로필 여는 중', 'Loading the printer profile'], autoFlat: ['알아서 눕히기', 'Best side down'],
  fitBed: ['플레이트에 맞게', 'Fit to plate'], splitOne: ['나눌 곳이 없는 한 덩어리입니다', 'It is a single piece'],
};

/** index: 0 Korean, 1 English; engine: the desktop's catalogue of that language, loaded with the other data. */
export const lang = { index: 0, engine: {} };
export const t = (key, values = {}) => (TEXT[key]?.[lang.index] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');
export const L = (pair) => pair[lang.index];

/** Adds the page-only wording of a folder (its texts.js): key -> [Korean, English]. */
export function addTexts(texts) {
  for (const [key, both] of Object.entries(texts)) {
    if (TEXT[key] && String(TEXT[key]) !== String(both)) throw new Error(`Two texts are called "${key}"`);
    TEXT[key] = both;
  }
}

/** A text of the desktop program or the engine as the program shows it: in Korean, or in the English of its own catalogue. context: as in the catalogue, tr('Left', 'Camera'). */
export const tr = (text, context) => lang.engine[context ? `${context}\u0004${text}` : text] || text || '';
/** A text with a number (%1$d). The catalogue has the words for one; Korean has no others. */
export const trCount = (one, many, n) => (lang.index && n !== 1 ? many : tr(one)).replace('%1$d', n);

/** Engine messages arrive with values filled in, so look for a catalogue entry with the same shape. */
export function trMessage(text) {
  if (!text) return text;
  if (lang.engine[text]) return lang.engine[text];
  for (const [en, ko] of Object.entries(lang.engine)) {
    if (en.length < 12 || !/%[0-9.]*[a-z%]|%\d+%/i.test(en)) continue;
    const names = [];
    const pattern = en.split(/(%\d+%|%\d*\$?[-0-9.]*l*[sdfu])/).map((s, i) => (i % 2 ? (names.push(s), '(.+?)') : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
    const m = new RegExp(`^${pattern}$`, 's').exec(text);
    if (!m) continue;
    let k = 0;
    return ko.replace(/%\d+%|%\d*\$?[-0-9.]*l*[sdfu]/g, (hole) => { const at = /^%\d+%$/.test(hole) ? names.indexOf(hole) : k; k++; return m[at + 1] ?? hole; });
  }
  return text;
}
/** Several texts of the engine, one in a line; a single text of the catalogue can have several lines, too. */
export const trLines = (text) => (lang.engine[text] ?? lang.engine[text.trim()] ?? text.trim().split('\n').map(trMessage).join('\n')).trim();

// Codes the engine reports after slicing. null: the desktop app keeps it to itself too.
export const WARNINGS = {
  nozzle_cannot_reach: { serious: true, text: ['이 필라멘트를 맡은 노즐이 닿지 못하는 곳까지 모델이 나가 있습니다. 모델을 가운데로 옮기거나 줄이세요.', 'The model goes beyond what the nozzle for this filament can reach. Move it to the middle or make it smaller.'] },
  filament_not_for_plate: { serious: true, key: 'curr_bed_type', text: ['이 플레이트에는 쓸 수 없는 필라멘트가 있습니다. 플레이트 종류나 필라멘트를 바꾸세요.', 'A filament cannot be used on this plate. Change the plate type or the filament.'] },
  toolpath_outside: { serious: true, text: ['경로 일부가 플레이트 밖으로 나갑니다. 배치를 바꾼 뒤 다시 슬라이스하세요.', 'Some paths leave the plate. Move things and slice again.'] },
  no_room_for_tower: { serious: true, text: ['색을 바꿀 때 쓰는 프라임 타워를 놓을 자리가 없습니다. 모델을 옮기거나 다른 플레이트로 나누세요.', 'There is no room for the prime tower that colour changes need. Move models or use another plate.'] },
  bed_temperature_too_high_than_filament: { serious: false, text: ['베드 온도가 이 필라멘트의 연화 온도보다 높습니다. 앞문을 열거나 온도를 낮추세요.', 'The bed is hotter than this filament’s softening point. Open the door or lower the temperature.'] },
  the_actual_nozzle_hrc_smaller_than_the_required_nozzle_hrc: { serious: true, text: ['이 필라멘트는 노즐을 갈아 냅니다. 경화강 노즐로 바꾸거나 다른 필라멘트를 쓰세요.', 'This filament wears the nozzle down. Fit a hardened nozzle or use another filament.'] },
  not_support_traditional_timelapse: { serious: false, key: 'timelapse_type', text: ['이 프린터로 타임랩스를 찍으면 표면에 자국이 남을 수 있습니다. 찍을 때는 「유연」 방식을 쓰세요.', 'Recording a timelapse on this printer can mark the surface. Use the smooth mode when you record.'] },
  smooth_timelapse_without_prime_tower: { serious: true, key: 'enable_prime_tower', text: ['「유연」 타임랩스에는 프라임 타워가 필요합니다. 프라임 타워를 켜고 다시 슬라이스하세요.', 'A smooth timelapse needs the prime tower. Turn it on and slice again.'] },
  not_generate_timelapse: null,
};
