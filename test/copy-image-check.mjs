/** 贴图右键「复制图片」功能验证：剪贴板中应为 PNG 图片，且包含标注内容 */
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

// 划词翻译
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

// 未贴图气泡：右键菜单不提供复制图片，直接调用也被拒绝
const bubbleBox = await page.evaluate(() => {
  const r = document.querySelector('#ai-translate-bubble .ai-bubble-body').getBoundingClientRect();
  return { x: r.x, y: r.y };
});
await page.mouse.click(bubbleBox.x + 30, bubbleBox.y + 16, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
const unpinnedHasCopy = (await page.$$eval('#ai-edit-menu [data-act="copy-image"]', (els) => els.length)) > 0;
await page.click('#ai-edit-menu [data-act="done"]');
const unpinnedBlocked = await page.evaluate(() =>
  window.__aiTranslator.copyBubbleAsPng(document.getElementById('ai-translate-bubble')).then((r) => r.ok === false)
);
console.log('未贴图气泡含复制图片:', unpinnedHasCopy, '| 直接调用被拒绝:', unpinnedBlocked);

// 固定贴图
await page.click('#ai-translate-bubble .ai-bubble-pin');
const box = await page.$eval('.ai-bubble.pinned .ai-bubble-body', (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});

// 右键菜单应同时提供「复制图片」与「另存为」
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
const menu = await page.evaluate(() => ({
  copyImage: document.querySelectorAll('#ai-edit-menu [data-act="copy-image"]').length,
  save: document.querySelectorAll('#ai-edit-menu [data-act="save"]').length,
  copyLabel: document.querySelector('#ai-edit-menu [data-act="copy-image"]')?.textContent.trim()
}));
console.log('贴图右键菜单:', JSON.stringify(menu));

// 画一笔荧光高亮，验证复制出的图片包含标注
await page.click('#ai-edit-menu [data-tool="highlight"]');
await page.mouse.move(box.x + 20, box.y + 20);
await page.mouse.down();
await page.mouse.move(box.x + 160, box.y + 20, { steps: 6 });
await page.mouse.up();

// 复制图片
await page.mouse.click(box.x + 40, box.y + 20, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="copy-image"]');
await new Promise((r) => setTimeout(r, 200));
const toast = await page.$eval('#ai-translate-toast', (el) => el.textContent).catch(() => '');
const menuClosed = (await page.$$eval('#ai-edit-menu', (els) => els.length)) === 0;
console.log('提示:', toast, '| 菜单已关闭:', menuClosed);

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
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let yellow = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] > 240 && d[i + 1] > 210 && d[i + 2] < 195) yellow++;
  }
  return {
    count: items.length,
    types: item.types,
    bytes: buf.length,
    head: Array.from(buf.slice(0, 4)),
    width: img.width,
    height: img.height,
    yellow
  };
});
console.log('剪贴板内容:', JSON.stringify(clip));
console.log('页面错误:', errors.length ? errors : 'none');

await browser.close();
server.close();

const pngMagic = JSON.stringify(clip.head) === JSON.stringify([0x89, 0x50, 0x4e, 0x47]);
const ok =
  unpinnedHasCopy === false &&
  unpinnedBlocked === true &&
  menu.copyImage === 1 &&
  menu.save === 1 &&
  /复制图片/.test(menu.copyLabel || '') &&
  /已复制为 PNG 图片/.test(toast) &&
  menuClosed &&
  clip.count === 1 &&
  Array.isArray(clip.types) && clip.types.includes('image/png') &&
  pngMagic && clip.bytes > 1000 &&
  clip.width > 0 && clip.height > 0 && clip.yellow > 0 &&
  errors.length === 0;
if (!ok) {
  console.error('复制图片校验未通过');
  process.exitCode = 1;
} else {
  console.log('复制图片校验全部通过');
}
