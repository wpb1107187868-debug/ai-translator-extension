/** 功能 3 校验：贴图后双击默认复制为 PNG 图片并让贴图消失，未贴图气泡双击无效 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<p id="p1">Critical thinking helps us make better decisions in everyday life.</p>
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
await browser.defaultBrowserContext().overridePermissions(base, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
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
await page.bringToFront();

await page.evaluate(() => {
  const el = document.getElementById('p1');
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});
await page.waitForSelector('#ai-select-bar');
await page.click('#ai-select-bar [data-action="translate"]');
await page.waitForFunction(() => {
  const b = document.getElementById('ai-translate-bubble');
  return b && !b.textContent.includes('翻译中');
}, { timeout: 10000 });
await new Promise((r) => setTimeout(r, 260));

// 未贴图气泡双击：不复制、不消失
await page.click('#ai-translate-bubble .ai-bubble-body', { clickCount: 2 });
await new Promise((r) => setTimeout(r, 150));
const unpinned = await page.evaluate(async () => {
  let hasImage = false;
  try {
    const items = await navigator.clipboard.read();
    hasImage = items.some((i) => i.types.includes('image/png'));
  } catch { /* 剪贴板为空 */ }
  return { bubbleExists: !!document.getElementById('ai-translate-bubble'), hasImage };
});
console.log('未贴图双击:', JSON.stringify(unpinned));

// 固定贴图后双击
await page.click('#ai-translate-bubble .ai-bubble-pin');
await page.waitForSelector('.ai-bubble.pinned');
await new Promise((r) => setTimeout(r, 260));
await page.click('.ai-bubble.pinned .ai-bubble-body', { clickCount: 2 });
await page.waitForFunction(() => document.querySelectorAll('.ai-bubble.pinned').length === 0, { timeout: 6000 });
await new Promise((r) => setTimeout(r, 100));
const toast = await page.$eval('#ai-translate-toast', (el) => el.textContent).catch(() => '');

const clip = await page.evaluate(async () => {
  const items = await navigator.clipboard.read();
  if (!items.length) return { count: 0 };
  const item = items[0];
  const blob = await item.getType('image/png');
  const buf = new Uint8Array(await blob.arrayBuffer());
  const b64 = await new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.readAsDataURL(blob);
  });
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = b64; });
  return {
    count: items.length,
    types: item.types,
    bytes: buf.length,
    head: Array.from(buf.slice(0, 4)),
    width: img.width,
    height: img.height
  };
});
console.log('双击后提示:', toast);
console.log('剪贴板内容:', JSON.stringify(clip));
console.log('API 调用:', apiCalls.length, '| 页面错误:', errors.length ? errors : 'none');

await browser.close();
server.close();

const pngMagic = JSON.stringify(clip.head) === JSON.stringify([0x89, 0x50, 0x4e, 0x47]);
const ok =
  unpinned.bubbleExists === true &&
  unpinned.hasImage === false &&
  /已复制为 PNG 图片/.test(toast) &&
  clip.count === 1 &&
  Array.isArray(clip.types) && clip.types.includes('image/png') &&
  pngMagic && clip.bytes > 1000 && clip.width > 0 && clip.height > 0 &&
  apiCalls.length === 1 &&
  errors.length === 0;
if (!ok) {
  console.error('双击贴图复制校验未通过');
  process.exitCode = 1;
} else {
  console.log('双击贴图复制校验全部通过');
}
