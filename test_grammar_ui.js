/* 英文自动纠错的浏览器回归。所有接口用夹具拦截，绝不连接真实书稿。
   NODE_PATH=<Playwright 模块目录> CHROMIUM_EXECUTABLE_PATH=<可选> node test_grammar_ui.js */
const fs = require('fs');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const NAME = '测试书/第01章.md';
const MIXED = '人类的大脑的rewdaarding system彻底关闭,你可以pay for other to do that.';
const DOC = ['## 标题', MIXED, '纯中文段落。', '~~a speling here~~ 删掉的'].join('\n');
const FIXED = '人类的大脑的rewarding system彻底关闭,你可以pay others to do that.';

function grammarFor(text) {
  if (text.includes('rewdaarding')) return [
    { original: 'rewdaarding', suggestion: 'rewarding', reason: '拼写' },
    { original: 'pay for other', suggestion: 'pay others', reason: '复数' }];
  if (text.includes('speling')) return [{ original: 'speling', suggestion: 'spelling', reason: '拼写' }];
  if (text.includes('he dont')) return [{ original: 'he dont', suggestion: "he doesn't", reason: '主谓一致' }];
  return [];
}

async function main() {
  const html = fs.readFileSync(__dirname + '/write_page.html', 'utf8');
  const docs = { [NAME]: DOC };
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], writes = [], checked = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(name => {
      localStorage.setItem('writing_token', 'test-only-token');
      localStorage.setItem('writing_book', '测试书');
      localStorage.setItem('writing_last_doc', name);
    }, NAME);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/write') return route.fulfill({ contentType: 'text/html', body: html });
      if (!url.pathname.startsWith('/writing/')) return route.abort();
      const req = route.request().postDataJSON();
      let data = { ok: true, comments: [] };
      if (url.pathname === '/writing/docs/list') data.docs = [{ name: NAME, updatedAt: 1, readonly: false, marks: [] }];
      if (url.pathname === '/writing/docs/get') data = { ok: true, content: docs[req.name], updatedAt: 1 };
      if (url.pathname === '/writing/docs/put') {
        writes.push(req); docs[req.name] = req.content;
        data = { ok: true, updatedAt: 2, deltaCjk: 0, activeMs: 0 };
      }
      if (url.pathname === '/writing/grammar') { checked.push(req.text); data = { ok: true, issues: grammarFor(req.text) }; }
      await route.fulfill({ json: data });
    });
    await page.goto('http://grammar.test/write');
    await page.waitForFunction(() => current !== null);
    const content = () => page.evaluate(() => getEditorContent());
    const gramCount = () => page.evaluate(() => (CSS.highlights.get('gram') || { size: 0 }).size);

    // 打开文档不自动花钱检查；只有改过的段落或手动「检查本章英文」才查
    await page.waitForTimeout(3000);
    assert.equal(checked.length, 0, '打开文档时不应自动检查');

    await page.evaluate(() => checkChapterGrammar());
    await page.waitForFunction(() => !grammarRunning);
    assert.deepEqual(checked.sort(), [MIXED, '~~a speling here~~ 删掉的'].sort(), '只查含英文的段落，标题和纯中文跳过');
    assert.equal(await gramCount(), 2, '删除线里的错不画');
    assert.equal(await content(), DOC, '画下划线不改正文');
    assert.equal(writes.length, 0);

    // 点波浪线 → 建议卡
    const clickWord = async (word) => {
      const box = await page.evaluate((w) => {
        const block = [...editor.childNodes].find(n => n.textContent.includes(w));
        const a = block.textContent.indexOf(w);
        const r = rangeInBlock(block, a + 1, a + 2).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, word);
      await page.mouse.click(box.x, box.y);
    };
    await clickWord('rewdaarding');
    await page.waitForSelector('#gramPop.open');
    assert.equal(await page.locator('#gpTo').innerText(), 'rewarding');
    assert.equal(await page.locator('#gpAll').innerText(), '本段 2 处全改');

    // 全改：只动那两处，其余逐字不变；走正常保存
    await page.locator('#gpAll').click();
    assert.equal(await content(), DOC.replace(MIXED, FIXED));
    await page.waitForFunction(() => !dirty, null, { timeout: 10000 });
    assert.equal(writes.at(-1).content, DOC.replace(MIXED, FIXED));

    // ⌘Z 能撤回（两次替换＝两步）
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await content(), DOC, '撤销后恢复原文');

    // 忽略：这条以后不再画
    await page.waitForFunction(() => (CSS.highlights.get('gram') || { size: 0 }).size === 2);
    await clickWord('rewdaarding');
    await page.waitForSelector('#gramPop.open');
    await page.locator('#gpIgnore').click();
    assert.equal(await gramCount(), 1);
    assert.equal(await content(), DOC);

    // 自动：在纯中文段落末尾打英文，停笔后只检查这一段
    const before = checked.length;
    await page.evaluate(() => {
      const block = [...editor.childNodes].find(n => n.textContent === '纯中文段落。');
      const r = document.createRange(); r.selectNodeContents(block); r.collapse(false);
      editor.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    });
    await page.keyboard.type(' he dont know');
    await page.waitForFunction((n) => !grammarRunning && grammarCache.has('纯中文段落。 he dont know'), before, { timeout: 10000 });
    assert.equal(checked.length, before + 1);
    assert.equal(checked.at(-1), '纯中文段落。 he dont know');
    assert.equal(await gramCount(), 2);

    // 关掉开关：下划线全部消失
    await page.evaluate(() => { setPref('grammar', false); renderHighlights(); });
    assert.equal(await gramCount(), 0);

    assert.deepEqual(errors, []);
    console.log('PASS: 只查英文段落、不改正文、建议卡、全改、撤销、忽略、停笔自动检查、开关');
  } finally {
    await browser.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
