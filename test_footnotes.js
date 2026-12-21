/* 脚注的浏览器回归：写作页 + 分享页，接口全用夹具，绝不连接真实书稿。
   NODE_PATH=<Playwright 模块目录> CHROMIUM_EXECUTABLE_PATH=<可选> node test_footnotes.js */
const fs = require('fs');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const NAME = '测试书/第01章.md';
const DOC = ['# 标题', '她走进房间。', '灯是关的。', '<!-- 批注 2026-12-21 10:00 | 这里再想想 -->'].join('\n');

async function open(browser, content) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const state = { errors: [], writes: [], content };
  page.on('pageerror', e => state.errors.push(e.message));
  await page.addInitScript(name => {
    localStorage.setItem('writing_token', 'test-only-token');
    localStorage.setItem('writing_last_doc', name);
    localStorage.setItem('writing_prefs', JSON.stringify({ grammar: false }));
  }, NAME);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/write' || url.pathname === '/read')
      return route.fulfill({ contentType: 'text/html', body: fs.readFileSync(`${__dirname}${url.pathname}_page.html`) });
    if (route.request().method() !== 'POST') return route.abort();
    let data = { ok: true, comments: [] };
    if (url.pathname.endsWith('/docs/list')) data.docs = [{ name: NAME, updatedAt: 1, readonly: false, marks: [] }];
    if (url.pathname.endsWith('/docs/get')) data = { ok: true, content: state.content, updatedAt: 1 };
    if (url.pathname.endsWith('/docs/put')) { state.content = route.request().postDataJSON().content; state.writes.push(state.content); data = { ok: true, updatedAt: 2, deltaCjk: 0, activeMs: 0 }; }
    await route.fulfill({ json: data });
  });
  return { page, state };
}

async function editorFlow(browser) {
  const { page, state } = await open(browser, DOC);
  await page.goto('http://localhost/write');
  await page.waitForFunction(() => current !== null);
  const content = () => page.evaluate(() => getEditorContent());
  const caretAfter = (word) => page.evaluate((w) => {
    const b = [...editor.childNodes].find(n => !isNote(n) && n.textContent.includes(w));
    editor.focus(); setCaret(b, b.textContent.indexOf(w) + w.length);
  }, word);
  const shown = () => page.evaluate(() => [...editor.querySelectorAll('.fn')].map(e => (e.classList.contains('fn-def') ? 'd' : 'r') + e.dataset.n));
  // 角标是 ::before 画的，盒子高度为 0：在它周围找真能点到的范围，点正中
  const clickTag = async (sel, i) => {
    const hit = await page.evaluate(([sel, i]) => {
      const el = document.querySelectorAll(sel)[i], r = el.getBoundingClientRect(), pts = [];
      for (let y = Math.round(r.top) - 24; y < r.bottom + 24; y++) for (let x = Math.round(r.left) - 6; x < r.right + 6; x++)
        if (document.elementFromPoint(x, y) === el) pts.push([x, y]);
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      return pts.length && { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
    }, [sel, i]);
    assert.ok(hit && hit.w >= 8 && hit.h >= 14, `角标点得到（${JSON.stringify(hit)}）`);
    await page.mouse.click(hit.x, hit.y);
  };
  const key = 'ControlOrMeta+Alt+KeyF';
  const base = await page.evaluate(() => counts(getEditorContent()));

  // 插入 → 写内容 → 回车回正文，光标在角标后面接着写
  await caretAfter('灯是关的');
  await page.keyboard.press(key);
  await page.keyboard.type('旧式拉线灯');
  await page.keyboard.press('Enter');
  await page.keyboard.type('，很黑');
  assert.equal(await content(), DOC.replace('灯是关的', '灯是关的[^1]，很黑') + '\n\n[^1]: 旧式拉线灯');
  assert.deepEqual(await shown(), ['r1', 'd1']);
  const after = await page.evaluate(() => counts(getEditorContent()));
  assert.equal(after.cjk, base.cjk + 2, '脚注内容和记号都不计字数');

  // 前面再插一条：显示的编号重排，原文里的旧记号不动，章末顺序跟正文走
  await caretAfter('房间');
  await page.keyboard.press(key);
  await page.keyboard.type('三楼那间');
  await page.keyboard.press('Enter');
  assert.deepEqual(await shown(), ['r1', 'r2', 'd1', 'd2']);
  const two = '# 标题\n她走进房间[^2]。\n灯是关的[^1]，很黑。\n<!-- 批注 2026-12-21 10:00 | 这里再想想 -->\n\n[^2]: 三楼那间\n[^1]: 旧式拉线灯';
  assert.equal(await content(), two);
  await page.waitForFunction(() => !dirty, null, { timeout: 10000 });
  assert.equal(state.writes.at(-1), two, '照常保存');

  // 宽屏：写在那句话旁边，不叠在一起，每条有箭头；点角标直接进去写
  const side = await page.evaluate(() => {
    const text = editor.childNodes[1], right = text.getBoundingClientRect().right - parseFloat(getComputedStyle(text).paddingRight);
    return footnoteDefs().map(d => { const r = d.parentNode.getBoundingClientRect(), a = footnoteRef(d.dataset.id).getBoundingClientRect();
      return { beside: r.left > right && r.right <= innerWidth, dy: Math.abs(r.top + 12 - a.bottom), top: r.top, bottom: r.bottom }; });
  });
  assert.ok(side.every(s => s.beside && s.dy < 30), JSON.stringify(side));
  assert.ok(side[1].top >= side[0].bottom, '不叠');
  assert.equal(await page.evaluate(() => $('fnPath').getAttribute('d').split('Q').length - 1), 2, '两条箭头');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await clickTag('.fn-ref', 1);
  assert.equal(await page.evaluate(() => caretBlock().textContent), '[^1]: 旧式拉线灯');

  // 窄屏放不下：点角标弹出内容；点章末的号码回正文
  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForFunction(() => !editor.classList.contains('fn-side') && !$('fnPath').getAttribute('d'));
  await clickTag('.fn-ref', 1);
  assert.equal(await page.locator('#fnText').innerText(), '旧式拉线灯');
  await page.locator('#fnEdit').click();
  assert.equal(await page.evaluate(() => caretBlock().textContent), '[^1]: 旧式拉线灯');
  await page.waitForTimeout(600);   // 等平滑滚动停下
  await clickTag('.fn-def', 0);
  assert.match(await page.evaluate(() => caretBlock().textContent), /^她走进房间/);
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.waitForFunction(() => editor.classList.contains('fn-side'));

  // 退格：有内容的脚注删不掉号码；角标一次退格删掉，写过的内容留着
  await page.evaluate(() => { const l = footnoteDef('1').parentNode; editor.focus(); setCaret(l, footnoteDef('1').textContent.length); });
  await page.keyboard.press('Backspace');
  assert.equal(await content(), two);
  await caretAfter('灯是关的[^1]');
  await page.keyboard.press('Backspace');
  assert.equal(await content(), two.replace('关的[^1]', '关的'));
  assert.deepEqual(await shown(), ['r1', 'd1', 'd正文里已删']);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await content(), two, '⌘Z 找回角标');
  assert.deepEqual(await shown(), ['r1', 'r2', 'd1', 'd2']);

  // 反悔：插入后内容还空着，退格一下整条取消；⌘Z 也一样
  for (const undo of ['Backspace', 'ControlOrMeta+z']) {
    await caretAfter('很黑');
    await page.keyboard.press(key);
    assert.match(await content(), /很黑\[\^3\]/);
    await page.keyboard.press(undo);
    assert.equal(await content(), two, undo);
  }

  // 剪切粘贴一段带脚注的文字：角标还在，还是同一条
  await page.evaluate(() => {
    const b = [...editor.childNodes].find(n => n.textContent.startsWith('灯是'));
    editor.focus(); const r = document.createRange(); r.selectNodeContents(b);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    window.cut = s.toString();
    document.execCommand('insertText', false, 'X');
    document.execCommand('insertText', false, window.cut);
  });
  assert.equal(await page.evaluate(() => window.cut), '灯是关的[^1]，很黑。', '复制出来带记号');
  assert.equal(await content(), two.replace('灯是', 'X灯是'));
  await page.waitForFunction(() => editor.querySelectorAll('.fn-ref').length === 2);
  assert.deepEqual(await shown(), ['r1', 'r2', 'd1', 'd2']);
  await page.waitForTimeout(100);
  await page.keyboard.type('嗯');
  assert.equal(await content(), two.replace('灯是', 'X灯是').replace('很黑。', '很黑。嗯'), '光标还在原处');

  // 手打也认
  await caretAfter('嗯');
  await page.keyboard.type('[^2]了');
  await page.waitForFunction(() => editor.querySelectorAll('.fn-ref').length === 3);
  assert.deepEqual(await shown(), ['r1', 'r2', 'r1', 'd1', 'd2']);
  assert.ok((await content()).includes('很黑。嗯[^2]了'));

  // 刷新后一字不差
  await page.waitForFunction(() => !dirty, null, { timeout: 10000 });
  const saved = await content();
  await page.reload();
  await page.waitForFunction(() => current !== null);
  assert.equal(await content(), saved);
  assert.deepEqual(await shown(), ['r1', 'r2', 'r1', 'd1', 'd2']);
  assert.deepEqual(state.errors, []);
}

async function sharePage(browser) {
  const { page, state } = await open(browser, '');
  await page.goto('http://localhost/read?s=x');
  await page.evaluate(() => {
    bookInfo = { book: '测试书', chapters: [] };
    renderChapter('测试书/第01章.md', { title: '第01章', content: '灯[^b]和<b>门[^a]，丢了的[^zz]\n\n[^a]: 木门\n[^b]: 拉线灯\n[^c]: 没人引用\n[^d]: ' },
      [{ para: '[^a]: 木门', author: '朋友', text: '好', createdAt: 1 }]);
  });
  const text = await page.locator('#main').innerText();
  assert.ok(!text.includes('[^') && !text.includes('没人引用'), text);
  assert.deepEqual(await page.locator('.side-notes div').allInnerTexts(), ['拉线灯', '木门']);
  assert.equal(await page.locator('#fnArrows path').count(), 1);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '_share.png') });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.waitForFunction(() => !document.getElementById('fnArrows'));
  const order = await page.evaluate(() => { const [n] = document.querySelectorAll('.side-notes'); return n.getBoundingClientRect().top >= n.nextSibling.getBoundingClientRect().bottom; });
  assert.ok(order, '手机上跟在那段下面');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '_share_m.png') });
  assert.deepEqual(state.errors.filter(e => !/bookInfo|share/i.test(e)), []);
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const results = await Promise.allSettled([editorFlow(browser), sharePage(browser)]);
    results.forEach((r, i) => { if (r.status === 'rejected') { console.error(['写作页', '分享页'][i], r.reason); process.exitCode = 1; } });
    if (!process.exitCode) console.log('PASS: 插入、写在旁边、箭头、窄屏弹出、来回跳、退格与撤销、剪切粘贴、手打、不计字数、保存重开、分享页');
  } finally { await browser.close(); }
})();
