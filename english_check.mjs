/* 英文检查的过滤层：Harper（本地语法库，跑在浏览器里，稿子不出设备）给原始结果，
   这里压掉噪音、换算位置。write_page.html 动态加载；test_english_check.mjs 直接测。 */

/** 中文、中文标点、全角字符：以它们为界切出英文片段，只把片段送检，中文一个字都不碰。 */
const EN_RUN_RE = /[^\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]+/g;
const HAS_WORD_RE = /[A-Za-z]{2,}/;
const MAX_SUGGESTIONS = 3;

/** 在她的稿子上实测误报多、或属于写法而非错误的规则。 */
const OFF_RULES = [
  "SentenceCapitalization", "OrthographicConsistency", "CapitalizePersonalPronouns",   // 混写时句首本来就小写
  "AvoidCurses", "Wanna", "OhMyGod", "YeaToYeah", "Excellent", "Regionalisms",         // 口语和语气是她的
  "UnclosedQuotes", "QuoteSpacing", "Spaces", "EllipsisLength", "UseEllipsisCharacter",
  "Dashes", "CommaFixes", "OxfordComma", "DiscourseMarkers", "LongSentences",
  "ThereToTheir", "ToTwoToo", "PossessiveYour", "MergeWords", "NominalWants",
  "MissingPreposition", "TransposedSpace", "MultipleSequentialPronouns", "AvoidAndAlso",
  "SplitWords",   // 会抢掉拼写建议：milion → "mil ion"
];
const OFF_KINDS = new Set(["Capitalization", "Formatting", "Punctuation", "Readability", "Style", "Enhancement", "Regionalism"]);

/** 她稿子里常用、但词典没有的小写词。其余的点一次「忽略」就记住。 */
const KNOWN_WORDS = new Set(("ai omg ofc lol wtf wanna gonna gotta kinda yea yeah eww ugh haha vlog vlogs vlogger vloggers " +
  "livestream app apps emo ptsd ocd ipad iphone youtube tiktok maya lora biolab br md").split(" "));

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

/** 一条原始结果 { start, end, kind, suggestions } → 给页面用的建议；不该提示就返回 null。 */
export function toIssue(text, lint) {
  const { start, end, kind, suggestions } = lint;
  const original = text.slice(start, end);
  const picks = [...new Set(suggestions)].filter((s) => s !== original).slice(0, MAX_SUGGESTIONS);
  if (OFF_KINDS.has(kind) || !original.trim() || !picks.length || picks.some((s) => s.includes("*"))) return null;
  if (kind === "Spelling" || kind === "Typo") {
    if (looksDeliberate(original, text.slice(0, start), text.slice(end))) return null;
    if (picks.some((s) => regional(s) === regional(original))) return null;
  }
  if (/^guys$/i.test(original)) return null;
  return { start, end, original, suggestions: picks, reason: REASONS[kind] || "语法", spelling: kind === "Spelling" || kind === "Typo" };
}

/** harper: index.js 的导出；binary: slimBinary。返回 (段落) => 建议列表，位置按整段算。 */
export async function createChecker(harper, binary) {
  const Linter = typeof Worker === "undefined" ? harper.LocalLinter : harper.WorkerLinter;   // 浏览器里走后台线程，不卡打字
  const linter = new Linter({ binary, dialect: harper.Dialect.American });
  await linter.setup();
  await linter.setLintConfig(lintConfig(await linter.getDefaultLintConfig()));
  return async function check(text) {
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
    return out;
  };
}
