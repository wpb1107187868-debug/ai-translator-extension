import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<p id="p1">Critical thinking helps us make better decisions in everyday life.</p>
<p id="p2">Machine learning is a subset of artificial intelligence.</p>
</body></html>`;
const server = http.createServer((req, res) => {
  if (req.url === '/api' && req.method === 'POST') {
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({ ok: true, text: '批判性思维帮助我们在日常生活中做出更好的决定。' }));
    return;
  }
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
  res.end(html);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({ executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe', headless:'new', args:['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({width: 1200, height: 800});
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.evaluateOnNewDocument(`window.chrome = { runtime: { lastError: null, sendMessage: (m, cb) => {
  fetch('${base}/api', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(m)}).then(r=>r.json()).then(cb);
}, onMessage: { addListener: () => {} } } };`);
await page.goto(base, {waitUntil:'networkidle0'});
await page.addStyleTag({path: path.resolve('content.css')});
await page.addScriptTag({path: path.resolve('content.js')});

async function select(id) {
  await page.evaluate((id) => {
    const el = document.getElementById(id);
    const range = document.createRange(); range.selectNodeContents(el);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  }, id);
  await page.waitForSelector('#ai-select-bar');
  await page.click('#ai-select-bar [data-action="translate"]');
  await page.waitForFunction(() => {
    const b = document.getElementById('ai-translate-bubble');
    return b && !b.textContent.includes('翻译中');
  }, {timeout: 10000});
}

await select('p1');
const pinExists = await page.$$eval('#ai-translate-bubble .ai-bubble-pin', els => els.length === 1);
console.log('图钉按钮存在:', pinExists);

await page.click('#ai-translate-bubble .ai-bubble-pin');
const pinned = await page.$eval('.ai-bubble.pinned', el => ({
  hasId: el.id, position: el.style.position, left: el.style.left, top: el.style.top
}));
console.log('固定状态:', JSON.stringify(pinned));

// 贴图模式只显示译文，拖动整个贴图
const minimal = await page.evaluate(() => {
  const b = document.querySelector('.ai-bubble.pinned');
  const head = b.querySelector('.ai-bubble-head');
  const foot = b.querySelector('.ai-bubble-foot');
  return {
    headHidden: getComputedStyle(head).display === 'none',
    footHidden: getComputedStyle(foot).display === 'none',
    bodyText: b.querySelector('.ai-bubble-body').textContent.trim()
  };
});
console.log('仅显示译文:', JSON.stringify(minimal));

const pinnedEl = await page.$('.ai-bubble.pinned');
const box = await pinnedEl.boundingBox();
await page.mouse.move(box.x + 40, box.y + 12);
await page.mouse.down();
await page.mouse.move(box.x + 140, box.y + 62, {steps: 5});
await page.mouse.up();
const moved = await page.$eval('.ai-bubble.pinned', el => ({left: el.style.left, top: el.style.top}));
console.log('拖动后位置:', JSON.stringify(moved));

await select('p2');
const state = await page.evaluate(() => ({
  pinnedCount: document.querySelectorAll('.ai-bubble.pinned').length,
  activeCount: document.querySelectorAll('#ai-translate-bubble').length,
  totalBubbles: document.querySelectorAll('.ai-bubble').length
}));
console.log('新划词后状态:', JSON.stringify(state));

// 通过右键菜单取消贴图
const rect = await page.$eval('.ai-bubble.pinned .ai-bubble-body', (el) => {
  const r = el.getBoundingClientRect(); return { x: r.x, y: r.y };
});
await page.mouse.click(rect.x + 30, rect.y + 15, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="unpin"]');
const unpinned = await page.evaluate(() => ({
  pinnedCount: document.querySelectorAll('.ai-bubble.pinned').length,
  fixedCount: [...document.querySelectorAll('.ai-bubble')].filter(b => b.style.position === 'fixed').length
}));
console.log('取消固定:', JSON.stringify(unpinned));

console.log('关闭前气泡数:', await page.$$eval('.ai-bubble', els => els.length));
await page.click('#ai-translate-bubble .ai-bubble-close');
const closed = await page.$$eval('.ai-bubble', els => els.length === 0);
console.log('全部关闭:', closed, '| 页面错误:', errors.length ? errors : 'none');

await browser.close(); server.close();
if (!pinExists || !minimal.headHidden || !minimal.footHidden || pinned.hasId || pinned.position !== 'fixed' || moved.left === pinned.left || state.pinnedCount !== 1 || state.totalBubbles !== 2 || unpinned.pinnedCount !== 0 || !closed || errors.length) process.exitCode = 1;
