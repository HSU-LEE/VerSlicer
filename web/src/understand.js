// Turns a short Korean or English request into settings and model actions, without any AI service.
// It only acts on what it is sure about: everything else is answered with "I did not understand".
// Pure (see test/unit/understand.test.mjs).

const n = (s) => Number(String(s).replace(',', '.'));
const has = (text, re) => re.test(text);

const OFF = /(취소|(?:넣|쓰|켜|세우|두르)지\s*(?:마|말|않)|꺼|끄|빼|없애|없이|제거|지워|지우|필요\s*없|하지\s*마|말고|안\s*(써|넣|해|할)|\boff\b|\bno\b|\bnot\b|without|disable|remove|delete|cancel|don'?t|turn off)/i;
const ON = /켜|켤|넣|추가|세우|세워|두르|둘러|써|쓰고|만|\b(on|with|add|use|enable|tree|normal|only)\b/i;
/** "Remove A and B", "A랑 B 빼줘": the refusal goes for each thing of the list. */
const LIST_OFF = /\b(remove|delete|disable|without|turn\s+off|switch\s+off|don'?t\s+(use|add|want|need))\b/i;
/** Is this thing to be switched off? Only the part of the sentence that names it counts, or the one it is listed with. */
const isOff = (text, name) => {
  const parts = text.split(/,|(?<=[가-힣]고)\s|(?<=말고|없이|대신)\s|\s(?:and)\s|\s(?=(?:but|instead of)\s)/i), i = parts.findIndex((p) => name.test(p)), part = parts[i] ?? text;
  if (NOT_OFF.test(part)) return false;
  if (OFF.test(part) || /대신$|^instead of\b/i.test(part.trim())) return true;
  if (i < 0 || ON.test(part)) return false;
  const before = parts[i - 1] ?? '', after = parts[i + 1] ?? '';
  return (!/^but/i.test(part) && LIST_OFF.test(before) && !NOT_OFF.test(before)) || (/[가-힣]/.test(part) && OFF.test(after) && !NOT_OFF.test(after));
};
/** "Do not switch it off", "don't forget it": two refusals make a wish. */
const NOT_OFF = /(빼|없애|끄|지우|제거하|취소하)지\s*(마|말|않)|(don'?t|do not|never)\s+(turn\s+(it\s+|them\s+)?off|disable|remove|delete|forget|skip)|without removing/i;

/** "Don't slice", "자르지 마": the thing named is not to be done. Taken out before looking for actions. */
const REFUSED = [
  /\b(?:don'?t|do not|never|without|not)\s+(?:\w+\s+){0,2}?(?:slic\w*|delet\w*|remov\w*|cut\w*|rotat\w*|turn\w*(?!\s+o)|scal\w*|resiz\w*|arrang\w*|mov\w*|copy\w*|duplicat\w*|repair\w*|center\w*)[^,.;]*?(?=[,.;]|\s(?:but|and|just|only)\s|$)/gi,
  /(?:[^\s,.]+\s+){0,1}[^\s,.]*(?:슬라이스|썰|자르|잘라|삭제|지우|돌리|회전|기울이|키우|줄이|복사|복제|배치|정렬|눕히|수리)\s*(?:하)?지\s*(?:는\s*)?(?:마세요|마라|마|말고|말아\s*줘|말아|말|않고|않게|않은|않아도)/g,
];

const PURPOSE_WORDS = [
  ['vase', /꽃병|화병|vase|(스파이럴|나선)\s*모드|spiral mode/i], ['toy', /장난감|완구|\btoy/i], ['gift', /선물|\bgift|전시/i],
  ['decorative', /피규어|피겨|장식|미니어처|figur(e|ine)|ornament|miniature|decorat/i],
  ['prototype', /시제품|시험\s*출력|테스트\s*출력|빨리|빠르게|빠른|급해|급하|\bfast(er)?\b|quick|prototype|\bdraft\b/i],
  ['functional', /튼튼|단단|강하게|강도|부품|브라켓|브래킷|부러|무거|하중|버티|걸\s*거|\bstrong(er)?\b|sturd|\bbracket|functional|heavy|\bload[- ]?bearing|carr(y|ies|ying)\b|under load|tough/i],
  ['gift', /매끈|매끄|곱게|예쁘게|이쁘게|깔끔|smooth|pretty|\bnicer\b|nice (surface|finish)|look nice|clean surface/i],
];

/** Words that only name the model unless more is said: "rotate the vase", "부품 두 개 복사". */
const NAMES = /꽃병|화병|\bvase|장난감|완구|\btoy|피규어|피겨|미니어처|figur(e|ine)|ornament|miniature|부품|브라켓|브래킷|\bbracket/i;
const MEANT = /(꽃병|화병|장난감|완구|피규어|피겨|미니어처|부품|브라켓|브래킷)\s*(용|이야|이에요|예요|야|입니다|이라|라서|니까|모드|으?로\s*쓸|출력할|만들)|\b(it'?s|it is|this is|this will be|as|for)\s+(a|an|my|the)?\s*\w*\s*(vase|toy|figur|ornament|miniature|bracket)|vase mode/i;

/** Goes down by a factor, but never under what still makes sense, and never up. What is no plain number stays. */
const slower = (v, factor, least) => { const x = n(v); return !Number.isFinite(x) ? v : x > least ? Math.max(least, Math.round(x * factor)) : x; };
/** Problems people describe -> what to change and why. Values may be functions of the current one. */
export const SYMPTOMS = [
  { id: 'stuck', re: /(서포트|지지대).*(안\s*떨어|안\s*떼|떼기|떼어|제거하기|제거가|자국)|supports?\b.*(stuck|hard to|won'?t come|difficult|easier|easy|scar)|(hard|easy|easier) to remove.*support/i, changes: [
    { scope: 'print', key: 'support_top_z_distance', to: (v) => Number(Math.min(0.4, Math.max(n(v), n(v) + 0.05)).toFixed(2)), why: ['틈을 조금 넓히면 서포트가 쉽게 떨어집니다', 'A slightly wider gap lets the supports come off'] }] },
  { id: 'string', re: /거미줄|(?<![가-힣])실이|실처럼|늘어지|strings?\b|string(ing|y)|\bhair(s|y)?\b(?!\s*(clip|pin|brush|band|tie))/i, changes: [
    { scope: 'filament', key: 'nozzle_temperature', to: (v) => n(v) - 5, why: ['온도를 조금 낮추면 덜 흘러나옵니다', 'Slightly cooler plastic oozes less'] },
    { scope: 'print', key: 'reduce_crossing_wall', to: true, why: ['빈 곳을 덜 건너다닙니다', 'Fewer moves across open space'] }] },
  { id: 'lift', re: /첫\s*(층|레이어).*(안|못|문제|이상|들|뜨|떠|떨|벗|망|나쁘)|안\s*붙|떨어져|떨어졌|붙지\s*않|first layer\b.*(fail|problem|bad|loose|lift|issue|off|not)|won'?t stick|not stick|(came|comes?|coming) (loose|off)|adhesion/i, changes: [
    { scope: 'print', key: 'brim_type', to: 'outer_only', why: ['바닥에 닿는 넓이가 늘어납니다', 'More area holds on to the plate'] },
    { scope: 'print', key: 'brim_width', to: 5, why: ['바닥에 닿는 넓이가 늘어납니다', 'More area holds on to the plate'] },
    { scope: 'print', key: 'initial_layer_speed', to: (v) => slower(v, 0.6, 15), why: ['첫 층을 천천히 눌러 붙입니다', 'A slower first layer sticks better'] }] },
  { id: 'warp', re: /모서리.*(들|뜨|떠|떴|휘)|들렸|들려|휘었|휘어|뒤틀|warp|corner.*lift|curl/i, changes: [
    { scope: 'print', key: 'brim_type', to: 'outer_only', why: ['모서리를 잡아 줍니다', 'Holds the corners down'] },
    { scope: 'print', key: 'brim_width', to: 8, why: ['모서리를 잡아 줍니다', 'Holds the corners down'] },
    { scope: 'filament', key: 'close_fan_the_first_x_layers', to: (v) => Math.max(3, n(v)), why: ['처음 몇 층을 천천히 식힙니다', 'Cools the first layers gently'] }] },
  { id: 'shift', re: /층이\s*밀|밀렸|어긋|layers? (is |are |was |were |have |has )?shift|shifted layers?/i, changes: [
    { scope: 'print', key: 'default_acceleration', to: (v) => slower(v, 0.6, 1000), why: ['급하게 방향을 바꾸지 않습니다', 'Gentler direction changes'] },
    { scope: 'print', key: 'travel_speed', to: (v) => slower(v, 0.7, 100), why: ['이동하다 걸릴 위험이 줄어듭니다', 'Less chance of knocking the print'] }] },
  { id: 'rough', re: /벽이\s*(거칠|울퉁)|물결|울렁|거칠어|rough.*wall|wavy|\bringing|ghosting|ripple/i, changes: [
    { scope: 'print', key: 'outer_wall_speed', to: (v) => slower(v, 0.6, 30), why: ['겉벽을 천천히 그립니다', 'Draws the outer wall slower'] },
    { scope: 'print', key: 'outer_wall_acceleration', to: (v) => slower(v, 0.5, 1000), why: ['떨림이 줄어듭니다', 'Less vibration'] }] },
];

/** Direct "name + number" requests. The number is whole (no "10" out of 100) and belongs to the name: see misread(). */
const NUMBERS = [
  { key: 'initial_layer_speed', scope: 'print', re: /(?:첫\s*(?:층|레이어)|초기\s*(?:층|레이어)|(?:first|initial) layer)\s*(?:출력\s*)?(?:속도|speed)[^\d]{0,8}(\d+)(?!\d)/i, to: (v) => (v >= 5 && v <= 1000 ? v : null) },
  { key: 'nozzle_temperature_initial_layer', scope: 'filament', re: /(?:첫\s*(?:층|레이어)|초기\s*(?:층|레이어)|(?:first|initial) layer)\s*(?:노즐\s*|nozzle\s*)?(?:온도|temp\w*)[^\d]{0,8}(\d{3})(?!\d)/i, to: (v) => (v >= 150 && v <= 350 ? v : null) },
  { key: 'initial_layer_print_height', scope: 'print', re: /(?:첫\s*(?:층|레이어)|초기\s*(?:층|레이어)|(?:first|initial) layer)(?:\s*(?:높이|두께|height|thickness))?[^\d]{0,8}(0?\.\d+)\s*(?:mm|미리)?/i, to: (v) => (v >= 0.04 && v <= 1.2 ? v : null) },
  { key: 'outer_wall_speed', scope: 'print', re: /(?:외벽|outer wall)\s*(?:출력\s*)?(?:속도|speed)[^\d]{0,8}(\d+)(?!\d)/i, to: (v) => (v >= 5 && v <= 1000 ? v : null) },
  { key: 'inner_wall_speed', scope: 'print', re: /(?:내벽|inner wall)\s*(?:출력\s*)?(?:속도|speed)[^\d]{0,8}(\d+)(?!\d)/i, to: (v) => (v >= 5 && v <= 1000 ? v : null) },
  { key: 'support_top_z_distance', scope: 'print', re: /(?:서포트|지지대|supports?)\s*(?:상단\s*|top\s*)?(?:z\s*)?(?:간격|거리|틈|distance|gap)[^\d]{0,8}(\d*\.?\d+)\s*(?:mm|미리)?/i, to: (v) => (v <= 2 ? v : null) },
  { key: 'support_threshold_angle', scope: 'print', re: /(?:서포트|지지대|supports?)\s*(?:임계\s*|threshold\s*|overhang\s*)?(?:각도|angle)[^\d]{0,8}(\d+)(?!\d)\s*(?:도|°|deg(?:rees)?)?/i, to: (v) => (v <= 90 ? v : null) },
  { key: 'sparse_infill_density', scope: 'print', re: /(?:채우기|인필|내부\s*채움|속\s*채움|infill)([^\d]{0,14})(?<n>\d+(?:\.\d+)?)(?!\d)\s*(?:%|퍼센트|프로|percent)?|(?<m>\d+(?:\.\d+)?)\s*(?:%|percent)\s*infill/di, to: (v) => (v <= 100 ? `${v}%` : null) },
  { key: 'wall_loops', scope: 'print', re: /(?:벽|외벽\s*수|wall(?:s| loops)?|perimeters?)([^\d]{0,10})(?<n>\d+)(?!\d)\s*(?:개|겹|줄|loops?|walls?)?(?!\s*(?:mm|미리|\.|%|퍼센트|프로|도|°))|(?<m>\d+)(?!\d)\s*(?:walls|perimeters)/di, to: (v) => (v >= 1 && v <= 20 ? v : null), not: /속도|두께|폭|너비|온도|간격|가속|speed|thick|width|gap|accel/i },
  { key: 'layer_height', scope: 'print', re: /(?:층|레이어|layer)(?:\s*(?:높이|두께|height|thickness))?[^\d]{0,8}(0?\.\d+)|(0?\.\d+)\s*(?:mm|미리)?\s*(?:층|레이어|layer)/i, to: (v) => (v >= 0.04 && v <= 1.2 ? v : null) },
  { key: 'nozzle_temperature', scope: 'filament', re: /(?:노즐|출력\s*온도|nozzle|print temp\w*)([^\d]{0,16})(?<n>\d{3})(?!\d)\s*(?:도|°|c\b)?/di, to: (v) => (v >= 150 && v <= 350 ? v : null) },
  { key: 'bed', scope: 'filament', re: /(?:베드|바닥\s*온도|\bbed)([^\d]{0,16})(?<n>\d{2,3})(?!\d)\s*(?:도|°|c\b)?/di, to: (v) => (v >= 0 && v <= 130 ? v : null) },
  { key: 'brim_width', scope: 'print', re: /(?:브림|\bbrim)([^\d]{0,10})(?<n>\d+(?:\.\d+)?)(?!\d)\s*(?:mm|미리)?|(?<m>\d+(?:\.\d+)?)\s*(?:mm|미리)\s*(?:브림|brim)/di, to: (v) => (v <= 40 ? v : null), also: (v) => ({ brim_type: v > 0 ? 'outer_only' : 'no_brim' }) },
  { key: 'top_shell_layers', scope: 'print', re: /(?:윗면|상단|top)\s*(?:쉘|껍질|층|레이어|shell|layers?)?[^\d]{0,8}(\d+)(?!\d)\s*(?:층|겹|레이어|layers?)|\btop layers?\D{0,6}(\d+)(?![\d.])/i, to: (v) => (v <= 30 ? v : null) },
  { key: 'bottom_shell_layers', scope: 'print', re: /(?:바닥면|하단|bottom)\s*(?:쉘|껍질|층|레이어|shell|layers?)?[^\d]{0,8}(\d+)(?!\d)\s*(?:층|겹|레이어|layers?)|\bbottom layers?\D{0,6}(\d+)(?![\d.])/i, to: (v) => (v <= 30 ? v : null) },
];
/** "베드 5도 올려줘", "bed 5 degrees warmer": so much more or less than now. */
const WARMER = /(?:베드|바닥)\s*(?:온도)?\D{0,8}?(?<ko>\d{1,2})\s*(?:도|°)\s*(?:만|정도|쯤)?\s*(?:더\s*)?(?:올려|올리|높여|높이|낮춰|낮추|내려|내리|뜨겁|차갑)|\bbed\b\D{0,20}?(?<en>\d{1,2})\s*(?:°\s*c?|deg(?:rees)?|c)?\s*(?:warmer|hotter|cooler|colder|higher|lower)|(?:raise|increase|lower|decrease|reduce)\b\D{0,20}\bbed\b\D{0,20}\bby\s+(?<by>\d{1,2})(?!\d)/i;
const COLDER = /낮|내려|내리|차갑|cooler|colder|lower|decrease|reduce/i;
/** "브림 켜고 30도 돌려줘", "keep the infill and make 3 copies": the number is not that of the setting named before it. */
const TURNS = /^\s*(도|°|deg(rees)?)?\s*(만큼\s*)?(돌|회전|기울|눕|rotat|turn|tilt|clockwise|around)/i, PIECES = /^\s*(개|벌|copies|copy|배|times)/i;
const misread = (key, between, after) => /[가-힣]고\s|그대로|\b(and|but|then|with|on|off|as is)\b/i.test(between ?? '') || TURNS.test(after) || (key !== 'wall_loops' && PIECES.test(after));

const PATTERNS = [['gyroid', /자이로이드|gyroid/i], ['grid', /격자|\bgrid\b/i], ['cubic', /큐빅|\bcubic\b/i], ['honeycomb', /벌집|honeycomb/i], ['lightning', /번개|lightning/i], ['triangles', /삼각|triangles?\b/i]];

/**
 * @returns {{kind:'none'} | {kind:'question', about:string} | {kind:'plan', purpose?:string ('plain': no longer the one chosen), changes:Array, actions:Array, symptom?:string}}
 */
export function understand(raw) {
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text) return { kind: 'none' };
  const changes = [], actions = [];
  const add = (scope, key, to, why) => { if (!changes.some((c) => c.key === key)) changes.push({ scope, key, to, why }); };

  const checks = /(잘\s*(뽑|나올|나오|될)|괜찮을까|(will|does|would) (it|this) print|print (well|ok|fine)\b|check (it|this|the model)|점검|약한\s*곳|weak spot)/i.test(text);
  const question = /(\?|(나|가|까|죠)요$|필요한가|뭐야|뭐예요|뭔가요|무엇|무슨\s*뜻|왜|어떻게|설명|알려|차이|what('s| is| does)|why|how (do|does|to)|explain|meaning|difference)/i.test(text);
  if (question && !checks && !/(해\s*줘|해줘|바꿔|설정해|make it|please set)/i.test(text)) {
    const symptom = SYMPTOMS.find((s) => s.re.test(text));
    if (symptom && /왜|why|생겨|생기|나와|돼요|됐/i.test(text)) return { kind: 'plan', symptom: symptom.id, changes: symptom.changes.map((c) => ({ ...c })), actions };
    return { kind: 'question', about: text.replace(/(이|가|은|는|란|이란)?\s*(뭐야|뭐예요|뭔가요|무엇인가요|무슨 뜻이야|무슨 뜻|설명해\s*줘|설명해|설명|알려\s*줘|알려줘|\?|what('s| is| are| does)|explain|mean(s|ing)?( of)?|\bdo(es)?\b|\bthe\b|\ba\b)/gi, ' ').replace(/\s+/g, ' ').trim() };
  }
  if (checks) actions.push({ type: 'check' });
  if (/^(되돌려|되돌리|취소|실행\s*취소|원래대로|(please\s+)?(undo|revert))|^(방금|마지막|이전|아까).{0,12}(되돌|취소)/i.test(text)) return { kind: 'plan', changes, actions: [{ type: 'undo' }] };

  // Numbers first: they are the most specific.
  const wanted = REFUSED.reduce((s, re) => s.replace(re, ' '), text).replace(/\s+/g, ' ').trim();
  let rest = wanted, m;
  if ((m = WARMER.exec(rest))) { // before "bed 10" is read as ten degrees
    const { ko, en, by } = m.groups, d = n(ko ?? en ?? by) * (COLDER.test(m[0]) ? -1 : 1);
    add('filament', 'bed', (v) => Math.min(130, Math.max(0, n(v) + d)));
    rest = rest.replace(m[0], ' ');
  }
  for (const r of NUMBERS) {
    const m = r.re.exec(rest);
    if (!m) continue;
    const { n: after, m: before } = m.groups ?? {}, value = n(after ?? before ?? m[1] ?? m[2]), to = r.to(value), end = m.index + m[0].length;
    if (to === null || (after && (r.not?.test(m[1]) || misread(r.key, m[1], rest.slice(m.indices.groups.n[1]))))) continue;
    // "두 겹 더", "one more wall": added to what is there
    const more = r.key === 'wall_loops' && (/^\s*(더|more\b|추가)/i.test(rest.slice(end)) || /\b(add|by)\s*$/i.test(`${m[1] ?? ''}${rest.slice(0, m.index)}`));
    add(r.scope, r.key, more ? (v) => Math.min(20, n(v) + value) : to);
    for (const [k, v] of Object.entries(r.also?.(value) ?? {})) add('print', k, v);
    rest = `${rest.slice(0, m.index)} ${rest.slice(end)}`;
  }
  const spoken = /(\d+)\s*(?:mm|미리|퍼센트|%)/;
  if ((m = /(?:노즐|출력|nozzle|print(?:ing)?)\s*(?:온도|temp\w*)\D{0,14}?(\d{1,2})(?!\d)\s*(?:도|°|deg(?:rees)?)/i.exec(rest)) && /(올려|올리|높여|높이|raise|increase|낮춰|낮추|내려|내리|lower|decrease|reduce)/i.test(rest)) {
    const by = n(m[1]) * (/(낮춰|낮추|내려|내리|lower|decrease|reduce)/i.test(rest) ? -1 : 1);
    add('filament', 'nozzle_temperature', (v) => n(v) + by);
    rest = rest.replace(m[0], ' ');
  }

  // Model actions
  if (/(돌려|회전|기울|돌리|돌아|뒤집|눕혀|눕히|rotate|turn|spin|tilt|flip)/i.test(rest) && ((m = /(-?\d+(?:\.\d+)?)\s*(?:도|°|deg(?:rees)?)/i.exec(rest)) || (m = /(?:rotate|turn|spin|tilt)\s+(?:it|this|the model)?\s*(?:by\s+)?(-?\d+(?:\.\d+)?)(?![\d.]*\s*(?:%|mm|cm|x|times|cop))/i.exec(rest)))) {
    const about = (k) => new RegExp(`${k}\\s*(축|[- ]axis)|\\b(around|about|on|along)\\s+(the\\s+)?${k}\\b`, 'i').test(rest);
    const axis = about('y') ? 'y' : about('x') || (!about('z') && /(옆으로|눕혀|눕히|기울|뒤집|tilt|flip)/i.test(rest)) ? 'x' : 'z';
    // Seen from above a positive angle turns to the left.
    const right = axis === 'z' && (/(?<!반\s*)시계|오른쪽|우측/.test(rest) || /(?<!(counter|anti)[- ]?)clockwise|\bright\b/i.test(rest));
    actions.push({ type: 'rotate', axis, degrees: right ? -Math.abs(n(m[1])) : n(m[1]) });
    rest = rest.replace(m[0], ' ');
  } else if (/뒤집|upside[- ]down|flip (it|this|the model)( over)?$/i.test(rest)) actions.push({ type: 'rotate', axis: 'x', degrees: 180 });
  // "Halve the speed" is not about the model: the part of a sentence that names a setting never resizes it.
  const setting = /(속도|시간|온도|팬|쿨링|냉각|층|레이어|채우기|인필|채움|벽|서포트|지지대|브림|스커트|간격|두께|무게|재료|필라멘트|노즐|베드|리트랙션|밀도|유량|speed|time|fan|cooling|layer|infill|wall|support|brim|skirt|temperature|\bgap|thick|weight|material|filament|nozzle|\bbed\b|retract|density|flow|accelerat)/i;
  const size = /(높이|너비|폭|가로|세로|깊이)\s*(을|를|이|가|은|는)?\s*\d+(\.\d+)?\s*(mm|cm|미리|센티)|\d+(\.\d+)?\s*(mm|cm)\s+(tall|high|wide|deep|long)|\b(twice|half) (as|the) \w+|taller|shorter/i;
  const own = rest.split(/[,;]|\.\s|(?<=[가-힣]고)\s|\s(?:and|then|but)\s/i).filter((p) => !setting.test(p)).join(' , ');
  if ((size.test(own) || /(크기|키워|키우|크게|작게|줄여|줄이|축소|확대|scale|resize|bigger|larger|smaller|shrink|enlarge|배로)/i.test(own)) && !/삼각형|triangle/i.test(own)) {
    if ((m = /(to\s+)?(\d+(?:\.\d+)?)\s*(?:%|퍼센트|프로|percent)\s*(으?로)?/i.exec(own))) {
      // "20% bigger" adds to the size, "to 50%" and "120%" name the new one.
      const v = n(m[2]) / 100, named = m[1] || m[3], less = !named && v < 1 && /(줄여|줄이|축소|작게|smaller|scale (it )?down|reduce|shrink)/i.test(own);
      const more = !named && (/(더\s*(크게|키)|bigger|larger|enlarge)/i.test(own) || (v < 1 && /(키워|키우|확대|크게|scale (it )?up)/i.test(own)));
      actions.push({ type: 'scale', factor: Number((less ? 1 - v : more ? 1 + v : v).toFixed(4)) });
    }
    else if ((m = /(\d+(?:\.\d+)?)\s*(?:배|x\b|times)|scale (?:it |this )?by (\d+(?:\.\d+)?)(?!\s*(?:mm|cm|%))/i.exec(own))) actions.push({ type: 'scale', factor: n(m[1] ?? m[2]) });
    else if (/세\s*배|\btriple/i.test(own)) actions.push({ type: 'scale', factor: 3 });
    else if (/(두\s*배|twice|double)/i.test(own)) actions.push({ type: 'scale', factor: 2 });
    else if (/(절반|반으로|half)/i.test(own)) actions.push({ type: 'scale', factor: 0.5 });
    else if ((m = /(\d+(?:\.\d+)?)\s*(mm|cm|미리|센티)/i.exec(own))) actions.push({ type: 'height', mm: n(m[1]) * (/cm|센티/i.test(m[2]) ? 10 : 1), ...(/(더|만큼)\s*(크|키|작|줄|높|낮)|(bigger|larger|taller|smaller|shorter|more) *$|by\s+\d/i.test(own) ? { by: /(작|줄|낮|smaller|shorter|reduce|shrink)/i.test(own) ? -1 : 1 } : {}), axis: /(가로|너비|폭|width|\bwide\b)/i.test(own) ? 'x' : /(세로|깊이|depth|\bdeep\b)/i.test(own) ? 'y' : 'z' });
    if (actions.some((x) => x.type === 'scale' && !(x.factor > 0.005 && x.factor <= 100))) return { kind: 'none' };
    if (actions.some((x) => x.type === 'scale' || x.type === 'height')) rest = rest.replace(/(크기|키워|키우|크게|작게|줄여|줄이|축소|확대|scale|resize|bigger|larger|smaller|shrink|enlarge|half|절반|반으로)/gi, ' ');
  }
  // What the number counts can also be plates, colours or walls.
  const counted = /(색상?|필라멘트|플레이트|조각|부분|벽|겹)(을|를|은|는|이|가)?\s*(하나|\d+\s*개)/.test(rest) || setting.test(rest.split(/[,.]|고\s|\band\b/).find((p) => /\d+\s*개|하나\s*더|one more/i.test(p)) ?? '');
  if (counted) { if (/(벽|외벽|walls?)/i.test(rest) && /(하나|한\s*겹)\s*더|one more/i.test(rest)) add('print', 'wall_loops', (v) => Math.min(20, n(v) + 1)); }
  else if ((m = /(\d+)\s*(?:개|벌|copies|copy|times)/i.exec(rest)) && /(복사|복제|늘려|만들어|뽑아|출력|더|cop(y|ies)|duplicate|clone)/i.test(rest)) {
    const count = Math.min(200, n(m[1]));
    const extra = /(더|복사|복제|more|duplicate|clone)/i.test(rest) && !/개로/.test(rest) ? count : count - 1;
    if (extra > 0) actions.push({ type: 'copies', add: extra });
  } else if (/(하나\s*더|복사해|복제해|^복[사제]$|one more|duplicate|clone it|copy it$)/i.test(rest)) actions.push({ type: 'copies', add: 1 });
  if (/(눕혀|눕히|바닥에\s*맞|방향.*(잡|맞춰|바꿔)|auto[- ]?orient|lay (it )?(flat|down)|best orientation)/i.test(rest) && !actions.some((x) => x.type === 'rotate')) actions.push({ type: 'orient' });
  if (!/(재봉선|이음새|\bseam)/i.test(rest) && /(배치|정렬|나란히|arrange|line (them )?up)/i.test(rest)) actions.push({ type: 'arrange' });
  if (/(가운데|중앙|cent(er|re))/i.test(rest) && !/(구멍|뚫|잘라|자르|\bhole|\bcut)/i.test(rest)) actions.push({ type: 'center' });
  if (/(반으로|둘로|절반으로)\s*(잘라|자르|나눠)|cut (it )?in half|(잘라|자르)/i.test(wanted)) actions.push({ type: 'cut' });
  if (/(삭제|지워|없애\s*줘|delete|remove) ?(이거|모델|it|this|the model)?/i.test(rest) && /(모델|이거|물체|삭제|지워|delete|remove (it|this|the model|everything|all))/i.test(rest) && !/(서포트|브림|설정|support|brim|칠|paint)/i.test(rest)) actions.push({ type: 'delete', ...(/(모두|전부|다\s*(삭제|지워)|everything|\ball\b)/i.test(rest) && { all: true }) });
  if (/(구멍|메쉬|mesh).*(메워|수리|고쳐)|repair/i.test(rest)) actions.push({ type: 'repair' });

  if (/(첫\s*(층|레이어)|first layer).*(천천히|느리|slow)/i.test(rest)) add('print', 'initial_layer_speed', (v) => slower(v, 0.6, 15));

  // Switches
  const onlyPlate = /(서포트|지지대|supports?).*(플레이트에서만|바닥에서만|only (on|from) (the )?(build )?(plate|bed))/i.test(rest);
  if (/서포트|지지대|받침|받쳐|\bsupports?\b/i.test(rest) && !SYMPTOMS.find((x) => x.id === 'stuck').re.test(rest)) {
    if (isOff(rest, /서포트|지지대|받침|받쳐|\bsupports?\b/i)) add('print', 'enable_support', false);
    else { add('print', 'enable_support', true); add('print', 'support_type', /일반|normal|regular/i.test(rest) ? 'normal(auto)' : 'tree(auto)'); }
    if (onlyPlate) add('print', 'support_on_build_plate_only', true);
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

  // "Rotate the vase" names the model; "it's a vase" tells what it is for.
  const named = (actions.length > 0 || changes.length > 0) && !MEANT.test(rest);
  let purpose;
  if (/꽃병\s*모드|나선|스파이럴|vase mode|spiral/i.test(rest) && isOff(rest, /꽃병\s*모드|나선|스파이럴|vase mode|spiral/i)) { purpose = 'plain'; add('print', 'spiral_mode', false); }
  else if (!symptom && !changes.some((c) => c.key === 'layer_height' || c.key === 'sparse_infill_density')) {
    const said = named ? rest.replace(new RegExp(NAMES, 'gi'), ' ') : rest;
    purpose = PURPOSE_WORDS.find(([, re]) => re.test(said) && !isOff(said, re))?.[0];
  }
  if (/(슬라이스(?!\s*(한|했|된|됐|할|결과|전|후|설정))|썰어|\bslice\b)/i.test(wanted) && !/slicer/i.test(wanted)) actions.push({ type: 'slice' });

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
