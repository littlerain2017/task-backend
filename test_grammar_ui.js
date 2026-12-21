/* 英文检查的浏览器回归：真 Harper 引擎 + 假书稿。接口全部用夹具拦截，绝不连接真实书稿。
   NODE_PATH=<Playwright 模块目录> CHROMIUM_EXECUTABLE_PATH=<可选> node test_grammar_ui.js */
const fs = require('fs');
const zlib = require('zlib');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const NAME = '测试书/第01章.md';
const MIXED = '人类的大脑的rewdaarding system彻底关闭,she adjust the 机器, omg Selina.';
const STRUCK = '~~a speling here~~ 删掉的';
const LOWER = 'then she said hi. he left and i stayed.';
const WRAPPED = "that's what people say\nto someone they like a lot.";
const RAW = ['## 标题', MIXED, '纯中文段落。', STRUCK, LOWER, '', WRAPPED].join('\n');
// 打开后大小写自动改好；折行接着写的 to 不改
const DOC = RAW.replace(LOWER, 'Then she said hi. He left and I stayed.').replace("that's what", "That's what");
const FIXED = DOC.replace('rewdaarding', 'rewarding');

async function main() {
  const html = fs.readFileSync(__dirname + '/write_page.html', 'utf8');
  const docs = { [NAME]: RAW };
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], writes = [], posts = [], engine = [];
    let engineDown = true;
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(name => {
      localStorage.setItem('writing_token', 'test-only-token');
      localStorage.setItem('writing_book', '测试书');
      localStorage.setItem('writing_last_doc', name);
    }, NAME);
    await page.context().route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/write') return route.fulfill({ contentType: 'text/html', body: html });
      if (url.pathname === '/writing/english-check.js')
        return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(__dirname + '/english_check.mjs') });
      if (url.pathname.startsWith('/writing/harper/')) {
        engine.push(url.pathname);
        if (engineDown) return route.abort();
        const file = __dirname + '/vendor/harper/' + url.pathname.split('/').pop();
        return file.endsWith('.wasm')
          ? route.fulfill({ contentType: 'application/wasm', headers: { 'access-control-allow-origin': '*' }, body: zlib.gunzipSync(fs.readFileSync(file + '.gz')) })
          : route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(file) });
      }
      if (!url.pathname.startsWith('/writing/') || route.request().method() !== 'POST') return route.abort();
      const req = route.request().postDataJSON();
      posts.push(url.pathname);
      let data = { ok: true, comments: [] };
      if (url.pathname === '/writing/docs/list') data.docs = [{ name: NAME, updatedAt: 1, readonly: false, marks: [] }];
      if (url.pathname === '/writing/docs/get') data = { ok: true, content: docs[req.name], updatedAt: 1 };
      if (url.pathname === '/writing/docs/put') {
        writes.push(req); docs[req.name] = req.content;
        data = { ok: true, updatedAt: 2, deltaCjk: 0, activeMs: 0 };
      }
      await route.fulfill({ json: data });
    });
    await page.goto('http://localhost/write');
    await page.waitForFunction(() => current !== null);
    const content = () => page.evaluate(() => getEditorContent());
    const marks = () => page.evaluate(() => [...(CSS.highlights.get('gram') || [])].map(r => r.toString()));

    // 打开文档会自动查；引擎下载失败时不出声，手动检查才说清楚
    await page.waitForFunction(() => grammarPending.size > 0);
    await page.waitForFunction(() => grammarPending.size === 0 && !grammarRunning, null, { timeout: 8000 });
    assert.ok(engine.length > 0, '打开文档就去加载引擎');
    assert.doesNotMatch(await page.locator('#syncText').innerText(), /没查成/);
    await page.evaluate(() => checkChapterGrammar());
    assert.match(await page.locator('#syncText').innerText(), /没查成/);
    engineDown = false;
    await page.reload();   // 浏览器会记住失败的模块地址，刷新后重试
    await page.waitForFunction(() => current !== null);

    // 什么都不点：大小写自动改好并保存，其余画线；光标不动
    posts.length = 0;
    const caretAt = () => page.evaluate(() => [[...editor.childNodes].indexOf(caretBlock()), caretOffsetIn(caretBlock()), scrollY]);
    const before = await caretAt();
    await page.waitForFunction(want => getEditorContent() === want, DOC, { timeout: 20000 });
    assert.deepEqual(await caretAt(), before, '光标和滚动位置不动');
    assert.deepEqual(await marks(), ['rewdaarding', 'adjust', 'to'], '人名、omg、删除线里的错都不画；折行开头只画线');
    await page.waitForFunction(() => !dirty, null, { timeout: 10000 });
    assert.equal(writes.at(-1).content, DOC, '改完照常保存');
    assert.deepEqual(posts.filter(p => !/docs\/(list|changes|put)|comments/.test(p)), [], '检查过程不向别处发稿子');

    const clickWord = async (word) => {
      const box = await page.evaluate((w) => {
        const block = [...editor.childNodes].find(n => n.textContent.includes(w));
        const a = block.textContent.indexOf(w);
        const r = rangeInBlock(block, a + 1, a + 2).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, word);
      await page.mouse.click(box.x, box.y);
      await page.waitForSelector('#gramPop.open', { timeout: 5000 });
    };
    const fix = (name) => page.locator('#gpFixes').getByRole('button', { name, exact: true });

    // 点一个改法：只动那个词，走正常保存，⌘Z 撤回
    await clickWord('rewdaarding');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await fix('rewarding').click();
    assert.equal(await content(), FIXED);
    await page.waitForFunction(() => !dirty, null, { timeout: 10000 });
    assert.equal(writes.at(-1).content, FIXED);
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await content(), DOC, '撤销后恢复原文');

    // 「这个词不再提示」：同一个词以后都不画
    await page.waitForFunction(() => (CSS.highlights.get('gram') || { size: 0 }).size === 3);
    await clickWord('rewdaarding');
    await page.locator('#gpIgnore').click();
    assert.deepEqual(await marks(), ['adjust', 'to']);

    const caretToEnd = (start) => page.evaluate((w) => {
      const block = [...editor.childNodes].find(n => n.textContent.startsWith(w));
      const r = document.createRange(); r.selectNodeContents(block); r.collapse(false);
      editor.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }, start);
    const has = (t) => page.waitForFunction(w => getEditorContent().includes(w), t, { timeout: 8000 });

    // 边写边改：停笔后改大小写，光标还在句尾；光标贴着的词不动
    await caretToEnd('Then she');
    await page.keyboard.type(' maybe we go. and i');
    await has('Maybe we go. And i');
    assert.ok((await content()).includes('And i\n'), '还没打完的词不改');
    await page.keyboard.type(' wait');
    await has('And I wait\n');

    // ⌘Z 退回去的那处不再自动改
    await page.keyboard.press('ControlOrMeta+z');
    await has('And i wait\n');
    await caretToEnd('Then she');
    await page.keyboard.type(' ok. he slept');
    await has('And i wait ok. He slept');

    // 输入法正在选字时不动手
    await page.evaluate(() => editor.dispatchEvent(new CompositionEvent('compositionstart')));
    await page.keyboard.type(' well. she ran');
    await page.waitForTimeout(3500);
    assert.ok((await content()).includes('well. she ran'), '输入法选字期间不改');
    await page.evaluate(() => editor.dispatchEvent(new CompositionEvent('compositionend')));
    await has('Well. She ran'.slice(6));

    // 停笔自动检查刚写的那一段
    await page.evaluate(() => {
      const block = [...editor.childNodes].find(n => n.textContent === '纯中文段落。');
      const r = document.createRange(); r.selectNodeContents(block); r.collapse(false);
      editor.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    });
    await page.keyboard.type('three monthes');
    await page.waitForFunction(() => [...(CSS.highlights.get('gram') || [])].some(r => r.toString() === 'monthes'), null, { timeout: 8000 });

    await page.locator('#grammarToggle').evaluate(el => el.click());
    assert.deepEqual(await marks(), [], '关掉开关，波浪线全部消失');
    // 她 12-21 那段：打印真引擎的结果，供人工看
    if (process.env.SAMPLE) {
      const out = await page.evaluate(async (t) => (await (await loadEnglishChecker())(t)).map(i => `${i.original} → ${i.suggestions.join(' / ')}`), process.env.SAMPLE);
      console.log(out.join('\n'));
    }
    assert.deepEqual(errors, []);
    console.log('PASS: 打开自动检查、加载失败提示、真引擎检查、不外发稿子、单处修改、大小写自动改（光标、折行、撤回、输入法）、忽略、停笔自动检查、开关');
  } finally {
    await browser.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
