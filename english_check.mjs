/* 英文检查的过滤层：Harper（本地语法库，跑在浏览器里，稿子不出设备）给原始结果，
   这里压掉噪音、换算位置。write_page.html 动态加载；test_english_check.mjs 直接测。 */

/** 中文、中文标点、全角字符：以它们为界切出英文片段，只把片段送检，中文一个字都不碰。 */
const EN_RUN_RE = /[^\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]+/g;
const HAS_WORD_RE = /[A-Za-z]{2,}/;
const MAX_SUGGESTIONS = 3;

/** 在她的稿子上实测误报多、或属于写法而非错误的规则。 */
const OFF_RULES = [
  "SentenceCapitalization", "OrthographicConsistency", "CapitalizePersonalPronouns",   // 大小写由 capitalIssues 自己判断
  "AvoidCurses", "Wanna", "OhMyGod", "YeaToYeah", "Excellent", "Regionalisms",         // 口语和语气是她的
  "UnclosedQuotes", "QuoteSpacing", "Spaces", "EllipsisLength", "UseEllipsisCharacter",
  "Dashes", "CommaFixes", "OxfordComma", "DiscourseMarkers", "LongSentences",
  "ThereToTheir", "ToTwoToo", "PossessiveYour", "MergeWords", "NominalWants",
  "MissingPreposition", "TransposedSpace", "MultipleSequentialPronouns", "AvoidAndAlso",
  "SplitWords",   // 会抢掉拼写建议：milion → "mil ion"
];
const OFF_KINDS = new Set(["Capitalization", "Formatting", "Punctuation", "Readability", "Style", "Enhancement", "Regionalism"]);

/** 她稿子里常用、但词典没有的小写词。其余的点一次「忽略」就记住。 */
const KNOWN_WORDS = new Set(("ok ai omg ofc lol wtf wanna gonna gotta kinda yea yeah eww ugh haha vlog vlogs vlogger vloggers " +
  "livestream app apps emo ptsd ocd ipad iphone youtube tiktok maya lora biolab br md markdown").split(" "));

/** 引擎给不对建议、但她常打的缩写。 */
const FIXED_SUGGESTIONS = { im: "I'm", ive: "I've" };
/** 放在句首时整个大写，而不是只大写首字母（ai → AI，不是 Ai）。 */
const ACRONYMS = new Set(["ai", "omg", "lol", "wtf", "ptsd", "ocd"]);
const OWN_CASE = new Set(["ipad", "iphone", "id"]);   // id like to：多半是 I'd，改成 Id 更错

const REASONS = {
  Spelling: "拼写", Typo: "拼写", Agreement: "主谓或单复数不一致", Grammar: "语法", Repetition: "重复",
  Redundancy: "多余的词", WordChoice: "用词", Usage: "用法", BoundaryError: "单词分合", Eggcorn: "近音误用",
};

export function lintConfig(defaults) {
  return { ...defaults, ...Object.fromEntries(OFF_RULES.filter((r) => r in defaults).map((r) => [r, false])) };
}

export function englishRuns(text) {
  return [...text.matchAll(EN_RUN_RE)].filter((m) => HAS_WORD_RE.test(m[0])).map((m) => ({ at: m.index, text: m[0] }));
}

/** 英式、美式都算对：color/colour、recognise/recognize、traveling/travelling。 */
const regional = (w) => w.toLowerCase().replace(/our/g, "or").replace(/is(e[ds]?|ing|ation)$/, "iz$1").replace(/ll(ing|ed|er)$/, "l$1");

/** 不像拼错的词：人名（大写开头）、缩写、带数字的编号、拖长的喊叫、HTML 标签。 */
function looksDeliberate(word, before, after) {
  return /^[A-Z]/.test(word) || KNOWN_WORDS.has(word.toLowerCase()) || /\d/.test(word) || /(.)\1{3,}/.test(word) ||
    word.length < 2 || /[\d<\/]$/.test(before);
}

const CJK = "\\u3000-\\u303f\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef";
const FILE_OR_DOMAIN_RE = /^(?:md|txt|docx?|pdf|png|jpe?g|gif|mp[34]|mov|js|py|html?|css|json|blend|com|cn|net|org|io|ai|app|tv|co)$/;
const LOWER_WORD_RE = /(?<![A-Za-z0-9_@#\/\\'’-])[a-z][A-Za-z'’]*(?![A-Za-z0-9_\/\\=:@]|\.[A-Za-z0-9])/g;
const PRONOUN_I_RE = /(?<![A-Za-z0-9_@#\/\\'’.&-])i(?=['’](?:m|ll|ve|d|re|s)\b|[ \t]+[A-Za-z]|[,.!?;…"”]+(?:\s|$)|$)/g;

/** at 处的小写词，是不是一句英文的开头。
    中文句子里夹的英文（「internet变成…」「体验pay for…」）不算；省略号后面接着说的不算；
    "what?" she asked 这种引号后的转述也不算。 */
export function startsEnglishSentence(text, at) {
  const lead = text.slice(0, at).split(/\||<br\s*\/?>/).pop();          // 表格单元格、换行标签各算一行的开头
  if (/--$/.test(lead)) return false;                                   // --ar 16:9 这类参数
  const gap = lead.match(/[\s"'“”‘’「」『』*_#>()（）\[\]\-—–]*$/)[0];
  const before = lead.slice(0, lead.length - gap.length);
  if (before) {
    // 句号后没空格：是她的习惯写法（that.maybe i），但 xx.md、google.com 不是新句子
    if (!gap && /\.$/.test(before) && (!/[A-Za-z\u4e00-\u9fff)]{2}\.$/.test(before) ||
        FILE_OR_DOMAIN_RE.test(text.slice(at).match(/^[a-z]+/)[0]))) return false;
    if (!/[.!?。！？]$/.test(before) || /\.\.$/.test(before)) return false;
    if (/^["'”’」』*]+\s/.test(gap)) return false;
    if (/\b(?:e\.g|i\.e|etc|vs|mr|mrs|ms|dr|st|no|a\.m|p\.m)\.$/i.test(before)) return false;
  }
  const sentence = text.slice(at).match(/^[^.!?。！？…|]*/)[0];
  const english = sentence.match(new RegExp(`^[^${CJK}]*`))[0];
  const words = (english.match(/[A-Za-z][A-Za-z'’]*/g) || []).length;
  // 整句英文：两个词以上；后面接着中文：四个词以上才当成英文句子
  return words >= (english === sentence ? 2 : 4);
}

/** 句首小写、单独的 i。自己判断而不用引擎的规则：引擎不认识中英混写的句子边界，漏得多。 */
export function capitalIssues(text) {
  const out = [];
  const add = (start, original, fixed) => out.push({
    start, end: start + original.length, original, suggestions: [fixed], reason: "大小写", capital: true,
    key: `cap:${text.slice(start, start + 30)}`,                        // 「忽略」只忽略这一处
  });
  for (const m of text.matchAll(LOWER_WORD_RE)) {
    const lower = m[0].toLowerCase();
    if (/^i(['’]|$)/.test(m[0]) || OWN_CASE.has(lower) || !startsEnglishSentence(text, m.index)) continue;
    add(m.index, m[0], ACRONYMS.has(lower) ? m[0].toUpperCase() : m[0][0].toUpperCase() + m[0].slice(1));
  }
  for (const m of text.matchAll(PRONOUN_I_RE)) add(m.index, "i", "I");
  return out;
}

/** 同一个词既要大写又有别的错（句首的 dont、lets）：并成一条，改法直接给大写的。 */
export function mergeCapitals(issues, capitals) {
  const hit = (c, i) => c.start < i.end && i.start < c.end;
  const merged = issues.map((i) => capitals.some((c) => c.start === i.start && hit(c, i))
    ? { ...i, suggestions: i.suggestions.map((s) => s.charAt(0).toUpperCase() + s.slice(1)) } : i);
  return [...merged, ...capitals.filter((c) => !issues.some((i) => hit(c, i)))].sort((a, b) => a.start - b.start);
}

const VERBS = ("need want make get know think feel look see say tell take give come become work live love like hate mean seem keep " +
  "let help show reflect happen understand believe remember forget start stop try use find leave call ask turn play run write read " +
  "talk speak eat sleep buy pay sell wear sit stand walk hear learn change create watch go do have").split(" ");
const thirdPerson = (v) => v === "have" ? "has" : /(?:ch|sh|s|x|o)$/.test(v) ? v + "es" : /[^aeiou]y$/.test(v) ? v.slice(0, -1) + "ies" : v + "s";
const BASE_OF = Object.fromEntries(VERBS.map((v) => [thirdPerson(v), v]));
const VERB_S = Object.keys(BASE_OF).join("|");
const AFTER_MODAL_RE = new RegExp(`\\b(?:can|could|will|would|should|might|must|cannot|(?:ca|could|wo|would|should|must)n['’]t)(?: not| never| also| just| really)? (${VERB_S})\\b`, "gi");
const AFTER_PLURAL_RE = new RegExp(`\\b(?:people|they|we) (?:also |just |really |always |never )?(${VERB_S})\\b`, "gi");
const SINGULAR_HEAD_RE = /\b(?:one|each|none|neither|either|any|who|that|which|\w+ing) (?:\w+ ){0,3}$/i;   // one of these people needs：对的

/** 引擎不查、但错法固定的两种：情态动词后带 s（could not reflects）、people / they / we 后带 s（people needs）。 */
export function verbIssues(text) {
  const out = [];
  const add = (m) => {
    const original = m[1], start = m.index + m[0].length - original.length, fixed = BASE_OF[original.toLowerCase()];
    out.push({ start, end: start + original.length, original, suggestions: [fixed], reason: "动词形式", key: `${m[0].toLowerCase()}→${fixed}` });
  };
  for (const m of text.matchAll(AFTER_MODAL_RE)) add(m);
  for (const m of text.matchAll(AFTER_PLURAL_RE)) if (!SINGULAR_HEAD_RE.test(text.slice(0, m.index))) add(m);
  return out;
}

/** 一条原始结果 { start, end, kind, suggestions } → 给页面用的建议；不该提示就返回 null。 */
export function toIssue(text, lint) {
  const { start, end, kind, suggestions } = lint;
  const original = text.slice(start, end);
  const fixed = FIXED_SUGGESTIONS[original.toLowerCase()];
  const picks = fixed ? [fixed] : [...new Set(suggestions)].filter((s) => s !== original).slice(0, MAX_SUGGESTIONS);
  // 只差大小写的专名（beijing → Beijing、tv → TV）：改法唯一，归到大小写
  const proper = suggestions.find((s) => s !== original && s.toLowerCase() === original.toLowerCase());
  if (kind === "Spelling" && proper && /^[a-z]/.test(original) && !/[.@\/~_-]$/.test(text.slice(0, start)) && !looksDeliberate(original, text.slice(0, start), text.slice(end))) {
    return { start, end, original, suggestions: [proper], reason: "大小写", capital: true, key: original };
  }
  const isIts = /^its$/i.test(original);                                // its a crack → it's：引擎归在标点类，但这是真错
  if ((OFF_KINDS.has(kind) && !isIts) || !original.trim() || !picks.length || picks.some((s) => s.includes("*"))) return null;
  if (kind === "Spelling" || kind === "Typo") {
    if (looksDeliberate(original, text.slice(0, start), text.slice(end))) return null;
    if (picks.some((s) => regional(s) === regional(original))) return null;
  }
  if (/^guys$/i.test(original) || KNOWN_WORDS.has(original.toLowerCase())) return null;
  const spelling = kind === "Spelling" || kind === "Typo";
  // key：点「不再提示」时记住什么。拼写记这个词本身，到哪都不提示；其余记这一种改法
  return { start, end, original, suggestions: picks, reason: REASONS[kind] || "语法", spelling,
           key: spelling ? original.toLowerCase() : `${original}→${picks[0]}` };
}

/** harper: index.js 的导出；binary: slimBinary。返回 (段落) => 建议列表，位置按整段算。 */
export async function createChecker(harper, binary) {
  const Linter = typeof Worker === "undefined" ? harper.LocalLinter : harper.WorkerLinter;   // 浏览器里走后台线程，不卡打字
  const linter = new Linter({ binary, dialect: harper.Dialect.American });
  await linter.setup();
  await linter.setLintConfig(lintConfig(await linter.getDefaultLintConfig()));
  return async function check(raw) {
    const text = raw.replace(/\[\^[A-Za-z0-9_-]+\]:?/g, (m) => " ".repeat(m.length));   // 脚注记号不是英文，换成等长空格，位置不变
    const out = [];
    for (const run of englishRuns(text)) {
      for (const lint of await linter.lint(run.text, { language: "plaintext" })) {
        const span = lint.span();
        const problem = lint.get_problem_text();
        const suggestions = lint.suggestions().map((s) => {
          if (s.kind() === harper.SuggestionKind.Remove) return "";
          return s.kind() === harper.SuggestionKind.InsertAfter ? problem + s.get_replacement_text() : s.get_replacement_text();
        });
        const issue = toIssue(text, { start: run.at + span.start, end: run.at + span.end, kind: lint.lint_kind(), suggestions });
        if (issue) out.push(issue);
      }
    }
    const verbs = verbIssues(text).filter((v) => !out.some((i) => v.start < i.end && i.start < v.end));
    return mergeCapitals([...out, ...verbs], capitalIssues(text));
  };
}
