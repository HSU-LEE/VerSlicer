// Does a request want a change, or only an answer? As AssistantModeJudge.cpp decides it. Pure.

const VERBS = new Set(['make', 'set', 'change', 'turn', 'increase', 'decrease', 'reduce', 'raise', 'lower', 'rotate', 'scale', 'resize', 'apply', 'enable', 'disable', 'add', 'remove', 'slice', 'arrange', 'undo', 'revert', 'fix', 'use', 'put', 'move',
  'delete', 'copy', 'duplicate', 'clone', 'split', 'mirror', 'repair', 'switch', 'export', 'limit', 'slow', 'flip', 'lay', 'center', 'optimize', 'strengthen']);
const LEAD_IN = new Set(['please', 'can', 'could', 'would', 'will', 'you', 'ok', 'okay', 'now', 'then', 'just', 'and', 'so', 'also', 'hey', 'hi', 'let', 'us', 'lets', 's']);

/** "Rotate it", "please set …", "can you turn on …": the first real word is the change. */
function startsWithVerb(words) {
  for (const w of words) if (VERBS.has(w)) return true; else if (!LEAD_IN.has(w)) return false;
  return false;
}
// "설명해줘" ends like a command; such requests go out first.
const EXPLAIN = /(?:알려|설명해|설명 해|설명 좀 해|가르쳐|말해|보여)\s?(?:주세요|줘|줄래|봐)/g;
const COMMAND = /(?:해|어|여|아|꿔|려|켜|꺼|춰|워|쳐|빼)\s?(?:줘|주세요)|해\s?줄래|시켜\s?줘|해라|하자/;

const commands = (t, words) => startsWithVerb(words) || COMMAND.test(t.replace(EXPLAIN, ' ')) || / (?:(?:fix|make) (?:it|this)|(?:slice|undo) it|(?:print|find) me) /.test(` ${words.join(' ')} `);
function mentions(t, words) {
  if (/바꿔|변경|켜|꺼|올려|낮춰|줄여|늘려|키워|돌려|적용|추가|넣어|지워|맞춰|고쳐|되돌려/.test(t) || words.some((w) => VERBS.has(w))) return true;
  return (words.length <= 6 && /.\d/.test(t)) || /\d[\d.]*\s*(?:%|mm|°|도|개|배|겹|로|으로)/.test(t);
}
const defines = (t, s) => /뭐야|뭐예요|뭐에요|뭔가요|뭔지|뭐지|무엇|무슨|차이|의미|설명해/.test(t) || / (?:what is|what s|what are|what does|what do|explain|difference|meaning|tell me about) /.test(s);
const asks = (t, s) => defines(t, s) || /왜|어떻게|어떤|언제|알려|가르쳐|야 ?해\?|야 ?돼\?|야 ?하나|야 되나|나요|가요\?|까요|인가|되나|될까|좋아\?|좋을까/.test(t)
  || / (?:what|why|how|when|which|should i|do i|does|is it|is there|can i|tell me) /.test(s);
/** Wants this plate or this print looked at. */
const checks = (t, s) => /잘 ?(?:될까|뽑|나올)|실패|망했|망쳤|문제 ?있|괜찮을까|배웠|바뀌었|바꼈|바뀐|카메라|점검|확인해/.test(t) || / (?:will this print|will it print|print well|fail|failed|fails|any problems?|weak spots?|learned|learnt|camera|check) /.test(s);

/** { apply: may this turn change something, offer: a change was asked for although only explaining is chosen } */
export function turnFor(text, change) {
  const t = text.toLowerCase(), words = t.split(/[^a-z0-9\u0080-\uffff]+/).filter(Boolean), s = ` ${words.join(' ')} `;
  const command = commands(t, words), check = checks(t, s), question = asks(t, s);
  if (!change) return { apply: false, offer: command || (!question && !check && mentions(t, words)) };
  return { apply: command || (check && !defines(t, s)) || !question, offer: false };
}
