/** 贴图滚轮透明度功能验证（真实 Chrome） */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="height:2000px">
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

// 未固定时滚轮无效
await page.evaluate(() => {
  const b = document.getElementById('ai-translate-bubble');
  b.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
});
const beforePin = await page.$eval('#ai-translate-bubble', (el) => el.style.opacity || '1');
console.log('未固定时透明度:', beforePin);

await page.click('#ai-translate-bubble .ai-bubble-pin');

async function wheel(deltaY, times = 1) {
  for (let i = 0; i < times; i++) {
    await page.evaluate((d) => {
      const b = document.querySelector('.ai-bubble.pinned');
      b.dispatchEvent(new WheelEvent('wheel', { deltaY: d, bubbles: true, cancelable: true }));
    }, deltaY);
  }
  return page.$eval('.ai-bubble.pinned', (el) => ({
    opacity: el.style.opacity,
    data: el.dataset.opacity,
    scrollY: window.scrollY
  }));
}

const down3 = await wheel(100, 3);
console.log('向下滚 3 次:', JSON.stringify(down3));

const downMore = await wheel(100, 10);
console.log('继续向下（下限）:', JSON.stringify(downMore));

const up = await wheel(-100, 2);
console.log('向上滚 2 次:', JSON.stringify(up));

const upMore = await wheel(-100, 10);
console.log('继续向上（上限）:', JSON.stringify(upMore));

const rect = await page.$eval('.ai-bubble.pinned .ai-bubble-body', (el) => {
  const r = el.getBoundingClientRect(); return { x: r.x, y: r.y };
});
await page.mouse.click(rect.x + 30, rect.y + 15, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="unpin"]');
const afterUnpin = await page.$eval('#ai-translate-bubble', (el) => ({
  opacity: el.style.opacity,
  data: el.dataset.opacity || null
}));
console.log('取消固定后:', JSON.stringify(afterUnpin));
console.log('页面错误:', errors.length ? errors : 'none');

await browser.close();
server.close();

const ok = beforePin === '1' && down3.opacity === '0.7' && downMore.opacity === '0.2'
  && up.opacity === '0.4' && upMore.opacity === '1'
  && down3.scrollY === 0 && afterUnpin.opacity === '1' && afterUnpin.data === null
  && errors.length === 0;
if (!ok) process.exitCode = 1;
