/** 贴图右键编辑功能验证（真实 Chrome） */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<p id="p1">Critical thinking helps us make better decisions in everyday life.</p>
</body></html>`;
const server = http.createServer((req, res) => {
  if (req.url === '/api' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, text: '批判性思维帮助我们在日常生活中做出更好的决定。' }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new', args: ['--no-sandbox']
});
const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 800 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.evaluateOnNewDocument(`window.chrome = { runtime: { lastError: null, sendMessage: (m, cb) => {
  fetch('${base}/api', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(m)}).then(r=>r.json()).then(cb);
}, onMessage: { addListener: () => {} } } };`);
await page.goto(base, { waitUntil: 'networkidle0' });
await page.addStyleTag({ path: path.resolve('content.css') });
await page.addScriptTag({ path: path.resolve('content.js') });

await page.evaluate(() => {
  const el = document.getElementById('p1');
  const range = document.createRange(); range.selectNodeContents(el);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});
await page.waitForSelector('#ai-select-bar');
await page.click('#ai-select-bar [data-action="translate"]');
await page.waitForFunction(() => {
  const b = document.getElementById('ai-translate-bubble');
  return b && !b.textContent.includes('翻译中');
}, { timeout: 10000 });

// 固定贴图
await page.click('#ai-translate-bubble .ai-bubble-pin');

// 右键贴图
const box = await page.$eval('.ai-bubble.pinned .ai-bubble-body', (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu', { timeout: 5000 });
const tools = await page.$$eval('#ai-edit-menu .ai-edit-tool-btn', (els) => els.map((e) => e.dataset.tool));
console.log('编辑工具:', tools.join(', '));

// 选择荧光标记并绘制
await page.click('#ai-edit-menu [data-tool="highlight"]');
const menuHidden = await page.$$eval('#ai-edit-menu', (els) => els.length === 0);
const editing = await page.$eval('.ai-bubble.pinned', (el) => el.classList.contains('editing'));
console.log('选工具后菜单隐藏:', menuHidden, '| 进入编辑态:', editing);
await page.mouse.move(box.x + 20, box.y + 20);
await page.mouse.down();
await page.mouse.move(box.x + 160, box.y + 20, { steps: 6 });
await page.mouse.up();
const hasPixels = await page.$eval('.ai-bubble.pinned .ai-bubble-canvas', (c) => {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
  return false;
});
console.log('高亮绘制像素:', hasPixels);

// 右键选择马赛克并绘制
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-tool="mosaic"]');
await page.mouse.move(box.x + 180, box.y + 20);
await page.mouse.down();
await page.mouse.move(box.x + 240, box.y + 30, { steps: 4 });
await page.mouse.up();

// 撤销（验证马赛克像素被清除，高亮仍在）
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="undo"]');
await new Promise((r) => setTimeout(r, 100));
const mosaicCleared = await page.$eval('.ai-bubble.pinned .ai-bubble-canvas', (c) => {
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let gray = 0, yellow = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    if (Math.abs(d[i] - d[i + 1]) < 5 && Math.abs(d[i + 1] - d[i + 2]) < 5) gray++;
    else if (d[i] > 200 && d[i + 1] > 180 && d[i + 2] < 120) yellow++;
  }
  return { gray, yellow };
});
console.log('撤销后像素统计:', JSON.stringify(mosaicCleared), '| 菜单仍可用:', await page.$$eval('#ai-edit-menu', (els) => els.length === 1));

// 清空标注
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="clear"]');
await new Promise((r) => setTimeout(r, 100));
const cleared = await page.$eval('.ai-bubble.pinned .ai-bubble-canvas', (c) => {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return false;
  return true;
});
console.log('清空标注:', cleared);

// 编辑文字
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="text"]');
const editable = await page.$eval('.ai-bubble.pinned .ai-bubble-body', (el) => el.contentEditable);
console.log('文字可编辑:', editable);

// 完成
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="done"]');
const done = await page.evaluate(() => ({
  menu: document.querySelectorAll('#ai-edit-menu').length,
  editing: document.querySelectorAll('.ai-bubble.editing').length
}));
console.log('完成编辑:', JSON.stringify(done), '| 页面错误:', errors.length ? errors : 'none');

await browser.close(); server.close();
const ok = tools.length === 5 && menuHidden && editing && hasPixels && mosaicCleared.gray === 0
  && mosaicCleared.yellow > 0 && cleared && editable === 'true'
  && done.menu === 0 && done.editing === 0 && errors.length === 0;
if (!ok) process.exitCode = 1;
