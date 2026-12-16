/* Markdown 记号调淡的单测。函数直接从 write_page.html 的 MDSYNTAX 区间抽出来跑。
   运行：node test_md_syntax.js  */
const fs = require("fs");
const assert = require("assert");

const html = fs.readFileSync(`${__dirname}/write_page.html`, "utf8");
const src = html.split("/* MDSYNTAX_START")[1].split("/* MDSYNTAX_END */")[0];
const { mdSyntaxRanges } = new Function(`${src.slice(src.indexOf("*/") + 2)}; return { mdSyntaxRanges };`)();

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const pick = (text) => mdSyntaxRanges(text).map(([a, b]) => text.slice(a, b));

test("标题只调淡井号和空格", () => {
  assert.deepStrictEqual(pick("## 文案定位"), ["## "]);
  assert.deepStrictEqual(pick("# 《电传旅行》"), ["# "]);
});
test("表格分隔行整行调淡", () => {
  const t = "| --- | --- | --- |";
  assert.deepStrictEqual(mdSyntaxRanges(t), [[0, t.length]]);
  assert.deepStrictEqual(pick("|:---|---:|"), ["|:---|---:|"]);
});
test("表格内容行只调淡竖线和 <br />", () => {
  assert.deepStrictEqual(pick("| 0-5s | 整机<br />镜头 |"), ["|", "|", "|", "<br />"]);
});
test("加粗只调淡两侧星号", () => {
  assert.deepStrictEqual(pick("这是**重点**内容"), ["**", "**"]);
});
test("列表与引用调淡开头记号", () => {
  assert.deepStrictEqual(pick("- 第一条"), ["- "]);
  assert.deepStrictEqual(pick("> 引文"), ["> "]);
  assert.deepStrictEqual(pick("1. 步骤"), ["1. "]);
});
test("普通正文、破折号、对白不受影响", () => {
  for (const t of ["她转过身。", "——你来了？", "#没有空格不算标题", "a|b 中间的竖线", "**"])
    assert.deepStrictEqual(mdSyntaxRanges(t), [], t);
});
test("区间都落在文本范围内且不改字符", () => {
  for (const t of ["## 标题", "| a | **b** |<br>", "- **x**"]) {
    for (const [a, b] of mdSyntaxRanges(t)) assert.ok(0 <= a && a < b && b <= t.length, t);
  }
});

console.log(`\n${passed} 个通过`);
