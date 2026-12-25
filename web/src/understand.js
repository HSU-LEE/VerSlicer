// Turns a short Korean or English request into settings and model actions, without any AI service.
// It only acts on what it is sure about: everything else is answered with "I did not understand".
// Pure (see test/unit/understand.test.mjs).

const n = (s) => Number(String(s).replace(',', '.'));
const has = (text, re) => re.test(text);

const OFF = /(취소|(?:넣|쓰|켜|세우|두르)지\s*(?:마|말|않)|꺼|끄|빼|없애|없이|제거|지워|지우|필요\s*없|하지\s*마|말고|안\s*(써|넣|해|할)|\boff\b|\bno\b|\bnot\b|without|disable|remove|delete|cancel|don'?t|turn off)/i;
/** Is this thing to be switched off? Only the part of the sentence that names it counts. */
const isOff = (text, name) => {
  const part = text.split(/,|(?<=[끄켜빼넣하치우]고)\s|(?<=말고|없이|대신)\s|\s(?:but|and|instead of)\s/i).find((p) => name.test(p)) ?? text;
  if (NOT_OFF.test(part)) return false;
  return OFF.test(part);
};
/** "Do not switch it off", "don't forget it": two refusals make a wish. */
const NOT_OFF = /(빼|없애|끄|지우|제거하|취소하)지\s*(마|말|않)|(don'?t|do not|never)\s+(turn\s+(it\s+|them\s+)?off|disable|remove|delete|forget|skip)|without removing/i;

/** "Don't slice", "자르지 마": the thing named is not to be done. Taken out before looking for actions. */
const REFUSED = [
  /\b(?:don'?t|do not|never|without|not)\s+(?:\w+\s+){0,2}?(?:slic\w*|delet\w*|remov\w*|cut\w*|rotat\w*|turn\w*(?!\s+o)|scal\w*|resiz\w*|arrang\w*|mov\w*|copy\w*|duplicat\w*|repair\w*|center\w*)[^,.;]*?(?=[,.;]|\s(?:but|and|just|only)\s|$)/gi,
  /(?:[^\s,.]+\s+){0,1}[^\s,.]*(?:슬라이스|썰|자르|잘라|삭제|지우|돌리|회전|기울이|키우|줄이|복사|복제|배치|정렬|눕히|수리)\s*(?:하)?지\s*(?:는\s*)?(?:마세요|마라|마|말고|말아\s*줘|말아|말|않고|않게|않은|않아도)/g,
];

const PURPOSE_WORDS = [
  ['vase', /꽃병|화병|vase/i], ['toy', /장난감|완구|\btoy/i], ['gift', /선물|\bgift|전시/i],
  ['decorative', /피규어|피겨|장식|미니어처|figur(e|ine)|ornament|miniature|decorat/i],
  ['prototype', /시제품|시험\s*출력|테스트\s*출력|빨리|빠르게|빠른|급해|급하|\bfast(er)?\b|quick|prototype|\bdraft\b/i],
  ['functional', /튼튼|단단|강하게|강도|부품|브라켓|브래킷|부러|무거|하중|버티|걸\s*거|\bstrong(er)?\b|sturd|\bbracket|functional|heavy|load|tough/i],
  ['gift', /매끈|매끄|곱게|예쁘게|이쁘게|깔끔|smooth|pretty|\bnice(r)?\b|clean surface/i],
];

/** Problems people describe -> what to change and why. Values may be functions of the current one. */
export const SYMPTOMS = [
  { id: 'string', re: /거미줄|실이|실처럼|늘어지|string(ing|y)|hair/i, changes: [
    { scope: 'filament', key: 'nozzle_temperature', to: (v) => n(v) - 5, why: ['온도를 조금 낮추면 덜 흘러나옵니다', 'Slightly cooler plastic oozes less'] },
    { scope: 'print', key: 'reduce_crossing_wall', to: true, why: ['빈 곳을 덜 건너다닙니다', 'Fewer moves across open space'] }] },
  { id: 'lift', re: /첫\s*층|안\s*붙|떨어져|떨어졌|붙지\s*않|first layer|won'?t stick|not stick|came loose|adhesion/i, changes: [
    { scope: 'print', key: 'brim_type', to: 'outer_only', why: ['바닥에 닿는 넓이가 늘어납니다', 'More area holds on to the plate'] },
    { scope: 'print', key: 'brim_width', to: 5, why: ['바닥에 닿는 넓이가 늘어납니다', 'More area holds on to the plate'] },
    { scope: 'print', key: 'initial_layer_speed', to: (v) => Math.max(15, Math.round(n(v) * 0.6)), why: ['첫 층을 천천히 눌러 붙입니다', 'A slower first layer sticks better'] }] },
  { id: 'warp', re: /모서리.*(들|뜨|휘)|들렸|들려|휘었|휘어|뒤틀|warp|corner.*lift|curl/i, changes: [
    { scope: 'print', key: 'brim_type', to: 'outer_only', why: ['모서리를 잡아 줍니다', 'Holds the corners down'] },
    { scope: 'print', key: 'brim_width', to: 8, why: ['모서리를 잡아 줍니다', 'Holds the corners down'] },
    { scope: 'filament', key: 'close_fan_the_first_x_layers', to: (v) => Math.max(3, n(v)), why: ['처음 몇 층을 천천히 식힙니다', 'Cools the first layers gently'] }] },
  { id: 'shift', re: /층이\s*밀|밀렸|어긋|layer shift|shifted/i, changes: [
    { scope: 'print', key: 'default_acceleration', to: (v) => Math.round(n(v) * 0.6), why: ['급하게 방향을 바꾸지 않습니다', 'Gentler direction changes'] },
    { scope: 'print', key: 'travel_speed', to: (v) => Math.round(n(v) * 0.7), why: ['이동하다 걸릴 위험이 줄어듭니다', 'Less chance of knocking the print'] }] },
  { id: 'rough', re: /벽이\s*(거칠|울퉁)|물결|울렁|거칠어|rough wall|ringing|ghosting|ripple/i, changes: [
    { scope: 'print', key: 'outer_wall_speed', to: (v) => Math.max(30, Math.round(n(v) * 0.6)), why: ['겉벽을 천천히 그립니다', 'Draws the outer wall slower'] },
    { scope: 'print', key: 'outer_wall_acceleration', to: (v) => Math.max(1000, Math.round(n(v) * 0.5)), why: ['떨림이 줄어듭니다', 'Less vibration'] }] },
];

/** Direct "name + number" requests. */
const NUMBERS = [
  { key: 'initial_layer_print_height', scope: 'print', re: /(?:첫\s*(?:층|레이어)|초기\s*(?:층|레이어)|(?:first|initial) layer)(?:\s*(?:높이|두께|height|thickness))?[^\d]{0,8}(0?\.\d+)\s*(?:mm|미리)?/i, to: (v) => (v >= 0.04 && v <= 1.2 ? v : null) },
  { key: 'sparse_infill_density', scope: 'print', re: /(?:채우기|인필|내부\s*채움|속\s*채움|infill)[^\d]{0,14}(\d+(?:\.\d+)?)\s*(?:%|퍼센트|프로|percent)?|(\d+(?:\.\d+)?)\s*(?:%|percent)\s*infill/i, to: (v) => (v <= 100 ? `${v}%` : null) },
  { key: 'wall_loops', scope: 'print', re: /(?:벽|외벽\s*수|wall(?:s| loops)?|perimeters?)[^\d]{0,10}(\d+)\s*(?:개|겹|줄|loops?|walls?)?(?!\s*(?:mm|\.|%))|(\d+)\s*(?:walls|perimeters)/i, to: (v) => (v >= 1 && v <= 20 ? v : null) },
  { key: 'layer_height', scope: 'print', re: /(?:층|레이어|layer)(?:\s*(?:높이|두께|height|thickness))?[^\d]{0,8}(0?\.\d+)|(0?\.\d+)\s*(?:mm|미리)?\s*(?:층|레이어|layer)/i, to: (v) => (v >= 0.04 && v <= 1.2 ? v : null) },
  { key: 'nozzle_temperature', scope: 'filament', re: /(?:노즐|출력\s*온도|nozzle|print temp\w*)[^\d]{0,16}(\d{3})\s*(?:도|°|c\b)?/i, to: (v) => (v >= 150 && v <= 350 ? v : null) },
  { key: 'bed', scope: 'filament', re: /(?:베드|바닥\s*온도|\bbed)[^\d]{0,16}(\d{2,3})\s*(?:도|°|c\b)?/i, to: (v) => (v >= 0 && v <= 130 ? v : null) },
  { key: 'brim_width', scope: 'print', re: /(?:브림|\bbrim)[^\d]{0,10}(\d+(?:\.\d+)?)\s*(?:mm|미리)?|(\d+(?:\.\d+)?)\s*(?:mm|미리)\s*(?:브림|brim)/i, to: (v) => (v <= 40 ? v : null), also: { brim_type: 'outer_only' } },
  { key: 'top_shell_layers', scope: 'print', re: /(?:윗면|상단|top)\s*(?:쉘|껍질|층|레이어|shell|layers?)?[^\d]{0,8}(\d+)\s*(?:층|겹|레이어|layers?)/i, to: (v) => (v <= 30 ? v : null) },
  { key: 'bottom_shell_layers', scope: 'print', re: /(?:바닥면|하단|bottom)\s*(?:쉘|껍질|층|레이어|shell|layers?)?[^\d]{0,8}(\d+)\s*(?:층|겹|레이어|layers?)/i, to: (v) => (v <= 30 ? v : null) },
  { key: 'outer_wall_speed', scope: 'print', re: /(?:외벽|outer wall)\s*(?:속도|speed)[^\d]{0,8}(\d+)/i, to: (v) => (v >= 5 && v <= 1000 ? v : null) },
];

const PATTERNS = [['gyroid', /자이로이드|gyroid/i], ['grid', /격자|\bgrid\b/i], ['cubic', /큐빅|\bcubic\b/i], ['honeycomb', /벌집|honeycomb/i], ['lightning', /번개|lightning/i], ['triangles', /삼각|triangles?\b/i]];

/**
 * @returns {{kind:'none'} | {kind:'question', about:string} | {kind:'plan', purpose?:string, changes:Array, actions:Array, symptom?:string}}
 */
export function understand(raw) {
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text) return { kind: 'none' };
  const changes = [], actions = [];
  const add = (scope, key, to, why) => { if (!changes.some((c) => c.key === key)) changes.push({ scope, key, to, why }); };

  const question = /(\?|뭐야|뭐예요|뭔가요|무엇|무슨\s*뜻|왜|어떻게|설명|알려|차이|what('s| is| does)|why|how (do|does|to)|explain|meaning|difference)/i.test(text);
  if (question && !/(해\s*줘|해줘|바꿔|설정해|make it|please set|잘\s*(뽑|나올|될))/i.test(text)) {
    const symptom = SYMPTOMS.find((s) => s.re.test(text));
    if (symptom && /왜|why|생겨|생기|나와|돼요|됐/i.test(text)) return { kind: 'plan', symptom: symptom.id, changes: symptom.changes.map((c) => ({ ...c })), actions };
    return { kind: 'question', about: text.replace(/(이|가|은|는|란|이란)?\s*(뭐야|뭐예요|뭔가요|무엇인가요|무슨 뜻이야|무슨 뜻|설명해\s*줘|설명해|설명|알려\s*줘|알려줘|\?|what('s| is| are| does)|explain|mean(s|ing)?( of)?|\bdo(es)?\b|\bthe\b|\ba\b)/gi, ' ').replace(/\s+/g, ' ').trim() };
  }
  if (/(잘\s*(뽑|나올|나오|될)|괜찮을까|will (it|this) print|check (it|this|the model)|점검|약한\s*곳|weak spot)/i.test(text)) actions.push({ type: 'check' });
  if (/^(되돌려|되돌리|취소|실행\s*취소|원래대로|undo|revert)/i.test(text)) return { kind: 'plan', changes, actions: [{ type: 'undo' }] };

  // Numbers first: they are the most specific.
  const wanted = REFUSED.reduce((s, re) => s.replace(re, ' '), text).replace(/\s+/g, ' ').trim();
  let rest = wanted;
  for (const r of NUMBERS) {
    const m = r.re.exec(rest);
    if (!m) continue;
    const to = r.to(n(m[1] ?? m[2]));
    if (to === null) continue;
    add(r.scope, r.key, to);
    for (const [k, v] of Object.entries(r.also ?? {})) add('print', k, v);
    rest = rest.replace(m[0], ' ');
  }
  const spoken = /(\d+)\s*(?:mm|미리|퍼센트|%)/;

  // Model actions
  let m;
  if ((m = /(-?\d+(?:\.\d+)?)\s*(?:도|°|deg(?:rees)?)/i.exec(rest)) && /(돌려|회전|기울|돌리|rotate|turn|spin|tilt)/i.test(rest)) {
    const axis = /(옆으로|눕혀|기울|x\s*축|tilt|x[- ]axis)/i.test(rest) ? 'x' : /(y\s*축|y[- ]axis)/i.test(rest) ? 'y' : 'z';
    actions.push({ type: 'rotate', axis, degrees: n(m[1]) });
    rest = rest.replace(m[0], ' ');
  }
  // "Halve the speed" is not about the model: a sentence that names a setting never resizes it.
  const setting = /(속도|시간|온도|팬|쿨링|냉각|층|레이어|채우기|인필|채움|벽|서포트|지지대|브림|스커트|간격|두께|무게|재료|필라멘트|노즐|베드|리트랙션|밀도|유량|speed|time|fan|cooling|layer|infill|wall|support|brim|skirt|temperature|\bgap|thick|weight|material|filament|nozzle|\bbed\b|retract|density|flow|accelerat)/i;
  if (!setting.test(rest) && /(크기|키워|키우|크게|작게|줄여|줄이|축소|확대|scale|resize|bigger|larger|smaller|shrink|enlarge|배로)/i.test(rest) && !/삼각형|triangle/i.test(rest)) {
    if ((m = /(to\s+)?(\d+(?:\.\d+)?)\s*(?:%|퍼센트|프로|percent)\s*(으?로)?/i.exec(rest))) {
      // "20% bigger" adds to the size, "to 50%" and "120%" name the new one.
      const v = n(m[2]) / 100, named = m[1] || m[3], less = !named && v < 1 && /(줄여|줄이|축소|작게|smaller|scale (it )?down|reduce|shrink)/i.test(rest);
      const more = !named && (/(더\s*(크게|키)|bigger|larger|enlarge)/i.test(rest) || (v < 1 && /(키워|키우|확대|크게|scale (it )?up)/i.test(rest)));
      actions.push({ type: 'scale', factor: Number((less ? 1 - v : more ? 1 + v : v).toFixed(4)) });
    }
    else if ((m = /(\d+(?:\.\d+)?)\s*(?:배|x\b|times)/i.exec(rest))) actions.push({ type: 'scale', factor: n(m[1]) });
    else if (/(두\s*배|twice|double)/i.test(rest)) actions.push({ type: 'scale', factor: 2 });
    else if (/(절반|반으로|half)/i.test(rest)) actions.push({ type: 'scale', factor: 0.5 });
    else if ((m = /(\d+(?:\.\d+)?)\s*(mm|cm|미리|센티)/i.exec(rest))) actions.push({ type: 'height', mm: n(m[1]) * (/cm|센티/i.test(m[2]) ? 10 : 1), ...(/(더|만큼)\s*(크|키|작|줄|높|낮)|(bigger|larger|taller|smaller|shorter|more) *$|by\s+\d/i.test(rest) ? { by: /(작|줄|낮|smaller|shorter|reduce|shrink)/i.test(rest) ? -1 : 1 } : {}), axis: /(가로|너비|폭|width)/i.test(rest) ? 'x' : /(세로|깊이|depth)/i.test(rest) ? 'y' : 'z' });
    if (actions.some((x) => x.type === 'scale' && !(x.factor > 0.005 && x.factor <= 100))) return { kind: 'none' };
    if (actions.some((x) => x.type === 'scale' || x.type === 'height')) rest = rest.replace(/(크기|키워|키우|크게|작게|줄여|줄이|축소|확대|scale|resize|bigger|larger|smaller|shrink|enlarge|half|절반|반으로)/gi, ' ');
  }
  if ((m = /(\d+)\s*(?:개|벌|copies|copy|times)/i.exec(rest)) && /(복사|복제|늘려|만들어|뽑아|출력|더|cop(y|ies)|duplicate|clone)/i.test(rest)) {
    const count = Math.min(200, n(m[1]));
    actions.push({ type: 'copies', add: /(더|복사|복제|more|duplicate|clone)/i.test(rest) ? count : count - 1 });
  } else if (/(하나\s*더|복사해|복제해|one more|duplicate|clone it)/i.test(rest)) actions.push({ type: 'copies', add: 1 });
  if (/(눕혀|눕히|바닥에\s*맞|방향.*(잡|맞춰|바꿔)|auto[- ]?orient|lay (it )?(flat|down)|best orientation)/i.test(rest) && !actions.some((x) => x.type === 'rotate')) actions.push({ type: 'orient' });
  if (/(배치|정렬|나란히|arrange|line (them )?up)/i.test(rest)) actions.push({ type: 'arrange' });
  if (/(가운데|중앙|cent(er|re))/i.test(rest)) actions.push({ type: 'center' });
  if (/(반으로|둘로|절반으로)\s*(잘라|자르|나눠)|cut (it )?in half|(잘라|자르)/i.test(wanted)) actions.push({ type: 'cut' });
  if (/(삭제|지워|없애\s*줘|delete|remove) ?(이거|모델|it|this|the model)?/i.test(rest) && /(모델|이거|물체|삭제|지워|delete|remove (it|this|the model))/i.test(rest) && !/(서포트|브림|설정|support|brim|칠|paint)/i.test(rest)) actions.push({ type: 'delete' });
  if (/(구멍|메쉬|mesh).*(메워|수리|고쳐)|repair/i.test(rest)) actions.push({ type: 'repair' });

  // Switches
  if (/서포트|지지대|받침|받쳐|\bsupports?\b/i.test(rest)) {
    if (isOff(rest, /서포트|지지대|받침|받쳐|\bsupports?\b/i)) add('print', 'enable_support', false);
    else { add('print', 'enable_support', true); add('print', 'support_type', /일반|normal|regular/i.test(rest) ? 'normal(auto)' : 'tree(auto)'); }
  }
  if (/브림|\bbrim\b/i.test(rest) && !changes.some((c) => c.key === 'brim_width')) {
    if (isOff(rest, /브림|\bbrim\b/i)) add('print', 'brim_type', 'no_brim');
    else { add('print', 'brim_type', 'outer_only'); add('print', 'brim_width', 5); }
  }
  if (/다림질|ironing/i.test(rest)) add('print', 'ironing_type', isOff(rest, /다림질|ironing/i) ? 'no ironing' : 'top');
  if (/(재봉선|이음새|\bseam)/i.test(rest)) add('print', 'seam_position', /(뒤|back|rear)/i.test(rest) ? 'back' : /(무작위|흩|random)/i.test(rest) ? 'random' : 'aligned');
  if (/(퍼지|까칠|거친\s*질감|fuzzy)/i.test(rest)) add('print', 'fuzzy_skin', isOff(rest, /퍼지|까칠|거친\s*질감|fuzzy/i) ? 'none' : 'external');
  if (/(하나씩|한\s*개씩|순서대로|one (by|at a) (one|time)|by object)/i.test(rest)) add('print', 'print_sequence', 'by object');
  for (const [id, re] of PATTERNS) if (re.test(rest)) { add('print', 'sparse_infill_pattern', id); break; }

  const symptom = SYMPTOMS.find((s) => s.re.test(rest));
  if (symptom && !changes.length) for (const c of symptom.changes) add(c.scope, c.key, c.to, c.why);

  let purpose;
  if (!symptom && !changes.some((c) => c.key === 'layer_height' || c.key === 'sparse_infill_density')) purpose = PURPOSE_WORDS.find(([, re]) => re.test(rest))?.[0];
  if (/(슬라이스|썰어|\bslice\b)/i.test(wanted) && !/slicer/i.test(wanted)) actions.push({ type: 'slice' });

  if (!changes.length && !actions.length && !purpose) return { kind: 'none', number: spoken.test(text) };
  return { kind: 'plan', purpose, changes, actions, symptom: symptom?.id };
}

/** Extra search words so that "거미줄" or "stick" finds the right settings. */
export const SEARCH_WORDS = {
  layer_height: '층 두께 결 매끈 거칠 smooth rough', initial_layer_print_height: '첫 층 안 붙 stick', seam_position: '세로 줄 점 흉터 재봉선 이음새 line scar',
  xy_hole_compensation: '구멍 작아 뻑뻑 나사 헐거 tight hole screw', xy_contour_compensation: '치수 크기 오차 size', elefant_foot_compensation: '바닥 퍼짐 첫 층 flare', ironing_type: '다림질 윗면 매끈 smooth top',
  wall_generator: '얇은 글자 thin text', bridge_flow: '처짐 sag', wall_loops: '튼튼 강도 두께 부러 strong break snap', detect_thin_wall: '얇은 thin', top_shell_layers: '윗면 구멍 hole top',
  sparse_infill_density: '인필 속 튼튼 무게 strong weight', sparse_infill_pattern: '인필 무늬 튼튼 strong', initial_layer_speed: '첫 층 안 붙 stick', outer_wall_speed: '빠르 물결 거친 벽 fast ringing rough',
  inner_wall_speed: '빠르 fast', sparse_infill_speed: '빠르 fast', travel_speed: '실 거미줄 stringing', default_acceleration: '흔들 소음 밀림 noise shift', enable_support: '받침 공중 처짐 overhang sag', support_type: '트리 tree',
  support_threshold_angle: '받침 각도', support_top_z_distance: '안 떨어 떼기 remove stuck', raft_layers: '안 붙 바닥 stick', enable_prime_tower: '색 섞 여러 색 color', flush_into_infill: '낭비 색 waste',
  brim_width: '안 붙 들림 떨어 휨 warp stick lift', brim_type: '안 붙 들림 떨어 휨 warp stick lift', spiral_mode: '꽃병 vase', print_sequence: '하나씩 one by one', fuzzy_skin: '까칠 무늬 질감 texture',
  nozzle_temperature: '실 거미줄 뜨거 온도 stringing heat', textured_plate_temp: '안 붙 바닥 들림 베드 stick warp bed', hot_plate_temp: '안 붙 바닥 들림 베드 stick warp bed', filament_flow_ratio: '틈 넘침 gap blob', pressure_advance: '모서리 뭉침 corner blob',
  filament_max_volumetric_speed: '빠르 끊김 fast', fan_max_speed: '처짐 뒤틀 cool sag', retraction_length: '실 늘어 거미줄 stringing hair', z_hop: '긁힘 부딪 scratch', printable_height: '크기 size', reduce_crossing_wall: '실 거미줄 stringing',
};
