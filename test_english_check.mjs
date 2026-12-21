/* 英文检查过滤层的单测（不加载引擎）。运行：node test_english_check.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { englishRuns, lintConfig, toIssue } from "./english_check.mjs";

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
