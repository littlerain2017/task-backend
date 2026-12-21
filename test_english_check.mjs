/* 英文检查过滤层的单测（不加载引擎）。运行：node test_english_check.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { capitalIssues, englishRuns, lintConfig, mergeCapitals, toIssue, verbIssues } from "./english_check.mjs";

const lint = (text, word, suggestions, kind = "Spelling") => {
  const start = text.indexOf(word);
  return toIssue(text, { start, end: start + word.length, kind, suggestions });
};

test("只切出英文片段，位置按整段算", () => {
  const text = "大脑的rewdaarding system关闭，他说「go home」。A";
  assert.deepEqual(englishRuns(text).map((r) => r.text), ["rewdaarding system", "go home"]);
  for (const r of englishRuns(text)) assert.equal(text.slice(r.at, r.at + r.text.length), r.text);
});
test("真拼错：最多给三个改法", () => {
  const got = lint("大脑的rewdaarding system", "rewdaarding", ["rewarding", "a", "b", "c"]);
  assert.deepEqual(got.suggestions, ["rewarding", "a", "b"]);
  assert.equal(got.spelling, true);
});
test("人名、缩写、编号、喊叫、HTML 标签、常用口语不算错", () => {
  for (const [t, w] of [["met Selina there", "Selina"], ["[EP] one", "EP"], ["day100 is", "day100"], ["0–5s</b>", "s"],
                        ["aaaaaaa!", "aaaaaaa"], ["x<br />y", "br"], ["wtf omg", "omg"], ["问maya吧", "maya"]])
    assert.equal(lint(t, w, ["x"]), null, w);
});
test("英式美式拼写都算对，但真错不能漏", () => {
  assert.equal(lint("to recognise it", "recognise", ["recognize"]), null);
  assert.equal(lint("the colour", "colour", ["color"]), null);
  assert.equal(lint("travelling far", "travelling", ["traveling"]), null);
  assert.ok(lint("a milion books", "milion", ["million"]));
});
test("大小写、标点、脏话打码一律不提示", () => {
  assert.equal(lint("then go", "then", ["Then"], "Capitalization"), null);
  assert.equal(lint("a rat's ass", "ass", ["***", "a**"], "WordChoice"), null);
});
test("语法错误保留，删除类建议给空串", () => {
  assert.deepEqual(lint("she adjust it", "adjust", ["adjusts"], "Agreement").suggestions, ["adjusts"]);
  assert.deepEqual(lint("the the cat", "the ", [""], "Repetition").suggestions, [""]);
});
test("只关引擎里真实存在的规则", () => {
  assert.deepEqual(lintConfig({ AvoidCurses: null, SpellCheck: null }), { AvoidCurses: false, SpellCheck: null });
});

const caps = (text) => capitalIssues(text).map((i) => `${i.original}→${i.suggestions[0]}`);
test("句首小写和单独的 i 要改", () => {
  assert.deepEqual(caps("omg he's dead. he left"), ["omg→OMG", "he→He"]);
  assert.deepEqual(caps("可以pay for other to do that.maybe i just dont"), ["maybe→Maybe", "i→I"]);
  assert.deepEqual(caps("启动。it stopped working"), ["it→It"]);
  assert.deepEqual(caps("she knew i'm ok, so am i."), ["she→She", "i→I", "i→I"]);
  assert.deepEqual(caps("| 0-5s | omg it works! |"), ["omg→OMG"]);
});
test("中文句子里夹的英文不动", () => {
  for (const t of ["internet变成一个逃避的乌托邦,real life的体验", "所谓的content-creator. 不过", "他是i人", "用vlog记录", "youtube"])
    assert.deepEqual(caps(t), [], t);
});
test("省略号、引号后的转述、文件名、网址、参数、缩写不动", () => {
  for (const t of ["Well… then nothing happened", "Wait... what is it", '"What?" she asked him', "See notes.md for more", "Open google.com in it",
                   "--ar 16:9 --v 7", "He came at 5 p.m. and left", "Use e.g. the red one", "He said.she_said is a name"])
    assert.deepEqual(caps(t), [], t);
});
test("句首又拼错：并成一条，改法直接大写", () => {
  const text = "dont know it";
  const got = mergeCapitals([toIssue(text, { start: 0, end: 4, kind: "Spelling", suggestions: ["don't"] })], capitalIssues(text));
  assert.deepEqual(got.map((i) => i.suggestions), [["Don't"]]);
});
test("im 给 I'm，ok 不提示", () => {
  assert.deepEqual(lint("yes im sorry", "im", ["i", "id"]).suggestions, ["I'm"]);
  assert.equal(lint("is ok now", "ok", ["okay"], "WordChoice"), null);
});

test("情态动词、people / they / we 后面的动词带 s：给原形", () => {
  const fixes = (t) => verbIssues(t).map((i) => `${i.original}→${i.suggestions[0]}`);
  assert.deepEqual(fixes("people needs to understand, but it could not reflects anything. it must needs satire. they has time"),
    ["reflects→reflect", "needs→need", "needs→need", "has→have"]);
  for (const ok of ["one of these people needs help", "people need this", "she could always see", "it needs people", "knowing people helps"])
    assert.deepEqual(fixes(ok), [], ok);
});

test("只差大小写的专名、its a：要报；已收录的名字不报", () => {
  const issue = (text, word, kind, suggestions) => toIssue(text, { start: text.indexOf(word), end: text.indexOf(word) + word.length, kind, suggestions });
  const city = issue("blame beijing too much", "beijing", "Spelling", ["Beijing", "begging"]);
  assert.deepEqual([city.suggestions, city.capital], [["Beijing"], true]);
  assert.deepEqual(issue("good tv shows", "tv", "Spelling", ["ti", "to", "ta", "TV"]).suggestions, ["TV"]);
  assert.equal(issue("ask lora now", "lora", "Spelling", ["Lora"]), null);
  assert.equal(issue("Use @claude when", "claude", "Spelling", ["Claude"]), null);
  assert.deepEqual(issue("its a crack", "its", "Punctuation", ["it's", "it has"]).suggestions, ["it's", "it has"]);
});
