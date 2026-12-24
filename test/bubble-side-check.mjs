/** 功能 2 校验：译文气泡出现在选区侧边（优先右侧，其次左侧），不落在正文下方遮挡 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:80px 40px;background:#fff">
<p id="p1" style="font:16px/1.8 sans-serif;max-width:420px;margin:0 0 60px 20px">Critical thinking helps us make better decisions in everyday life.</p>
<p id="p2" style="font:16px/1.8 sans-serif;width:380px;margin:0 0 60px 720px">Machine learning is a subset of artificial intelligence.</p>
<p id="p3" style="font:16px/1.8 sans-serif;width:1100px;margin:0">Reading books can improve vocabulary and deepen understanding of complex ideas. Reading books regularly also strengthens attention, critical thinking, and the ability to express thoughts clearly in both speech and writing across many different contexts.</p>
</body></html>`;
const apiCalls = [];
const server = http.createServer(async (req, res) => {
  if (req.url === '/api' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    apiCalls.push(JSON.parse(body));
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
  headless: 'new',
  args: ['--no-sandbox']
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

async function translateAndMeasure(id) {
  await page.evaluate((id) => {
    const el = document.getElementById(id);
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }, id);
  await page.waitForSelector('#ai-select-bar', { timeout: 5000 });
  await page.click('#ai-select-bar [data-action="translate"]');
  await page.waitForFunction(() => {
    const b = document.getElementById('ai-translate-bubble');
    return b && !b.textContent.includes('翻译中');
  }, { timeout: 10000 });
  await new Promise((r) => setTimeout(r, 260));
  return page.evaluate((id) => {
    const el = document.getElementById(id);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selRect = range.getBoundingClientRect();
    const bubbleRect = document.getElementById('ai-translate-bubble').getBoundingClientRect();
    return {
      sel: { left: selRect.left, right: selRect.right, top: selRect.top, bottom: selRect.bottom },
      bubble: { left: bubbleRect.left, right: bubbleRect.right, top: bubbleRect.top, bottom: bubbleRect.bottom },
      viewport: document.documentElement.clientWidth
    };
  }, id);
}

const rightSide = await translateAndMeasure('p1');
console.log('常规选区（右侧）:', JSON.stringify(rightSide));

const leftSide = await translateAndMeasure('p2');
console.log('靠近右边缘（左侧）:', JSON.stringify(leftSide));

const wide = await translateAndMeasure('p3');
console.log('超宽选区（贴边不落下）:', JSON.stringify(wide));
console.log('API 调用:', apiCalls.length, '| 页面错误:', errors.length ? errors : 'none');

await browser.close();
server.close();

const cases = {
  rightSide: rightSide.bubble.left >= rightSide.sel.right + 8 &&
    Math.abs(rightSide.bubble.top - rightSide.sel.top) <= 20 &&
    rightSide.bubble.right <= rightSide.viewport - 6,
  leftSide: leftSide.bubble.right <= leftSide.sel.left - 8 &&
    Math.abs(leftSide.bubble.top - leftSide.sel.top) <= 20 &&
    leftSide.bubble.left >= 6,
  wideSide: (wide.bubble.left <= 12 || wide.bubble.right >= wide.viewport - 12) &&
    wide.bubble.top < wide.sel.bottom &&
    Math.abs(wide.bubble.top - wide.sel.top) <= 20,
  api: apiCalls.length === 3,
  noErrors: errors.length === 0
};
console.log('逐项校验:', JSON.stringify(cases));
if (!Object.values(cases).every(Boolean)) {
  console.error('气泡侧边定位校验未通过');
  process.exitCode = 1;
} else {
  console.log('气泡侧边定位校验全部通过');
}
