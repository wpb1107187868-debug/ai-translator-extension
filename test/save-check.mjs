/** 贴图另存为 PNG 功能验证（真实 Chrome） */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';
import { writeFileSync, unlinkSync, existsSync } from 'node:fs';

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

await page.click('#ai-translate-bubble .ai-bubble-pin');
const box = await page.$eval('.ai-bubble.pinned .ai-bubble-body', (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y };
});
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
const hasSave = await page.$$eval('#ai-edit-menu [data-act="save"]', (els) => els.length === 1);
console.log('另存为按钮存在:', hasSave);

// 监听下载
const client = await page.createCDPSession();
await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: path.resolve('test/.downloads') });

// 先画一个高亮，验证导出时包含标注
await page.click('#ai-edit-menu [data-tool="highlight"]');
await page.mouse.move(box.x + 20, box.y + 20);
await page.mouse.down();
await page.mouse.move(box.x + 150, box.y + 20, { steps: 5 });
await page.mouse.up();

await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="save"]');

// 等待下载完成
const dir = path.resolve('test/.downloads');
let file = null;
for (let i = 0; i < 40; i++) {
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(dir).filter((f) => f.endsWith('.png'));
  if (files.length) { file = path.join(dir, files[0]); break; }
  await new Promise((r) => setTimeout(r, 150));
}
console.log('下载文件:', file ? path.basename(file) : '无');
let pngValid = false, pngSize = 0, hasYellow = false;
if (file) {
  const buf = (await import('node:fs')).readFileSync(file);
  pngSize = buf.length;
  pngValid = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  console.log('PNG 有效:', pngValid, '| 大小:', pngSize, 'bytes');
  // 用页面 canvas 解码检查是否存在高亮黄色像素
  const b64 = buf.toString('base64');
  hasYellow = await page.evaluate(async (data) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + data; });
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let yellow = 0;
    for (let i = 0; i < d.length; i += 4) {
      // 高亮 rgba(255,220,60,0.45) 合成白底后约为 (255,239,167)
      if (d[i] > 240 && d[i + 1] > 210 && d[i + 2] < 195) yellow++;
    }
    return { yellow, width: img.width, height: img.height };
  }, b64);
  console.log('导出图片内容与标注:', JSON.stringify(hasYellow));
  unlinkSync(file);
}
console.log('页面错误:', errors.length ? errors : 'none');

await browser.close(); server.close();
const ok = hasSave && pngValid && pngSize > 1000 && hasYellow.yellow > 0 && errors.length === 0;
if (!ok) process.exitCode = 1;
