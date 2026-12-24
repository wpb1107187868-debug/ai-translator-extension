/** 功能 1 校验：贴图字号/宽度与页面原文一致，内容仅为选中文字，不超长 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';

function getRangeRectScript(id) {
  return `(function(){
    const el = document.getElementById('${id}');
    const r = document.createRange(); r.selectNodeContents(el);
    const rect = r.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  })()`;
}

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:60px 80px;background:#fff">
<p id="p1" style="font:18px/1.75 Georgia,serif;max-width:420px;margin:0 0 40px">This document specifies an Internet standards track protocol for the Internet community, and requests discussion and suggestions for improvements.</p>
<p id="p2" style="font:16px/1.8 -apple-system,sans-serif;max-width:460px;margin:0">Critical thinking helps us make better decisions in everyday life.</p>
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

async function selectParagraph(id) {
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
}

const p1Text = await page.$eval('#p1', (el) => el.textContent.trim());

// 1. 直接贴图：字号/宽度/位置与原文一致，0 次 AI 调用
await selectParagraph('p1');
await page.click('#ai-select-bar [data-action="sticker"]');
await page.waitForSelector('.ai-bubble.pinned');
await new Promise((r) => setTimeout(r, 260));
const expectedRect = await page.evaluate(getRangeRectScript('p1'));
console.log('选区包围盒 p1:', JSON.stringify(expectedRect));
const direct = await page.evaluate(() => {
  const p = document.getElementById('p1');
  const b = document.querySelector('.ai-bubble.pinned');
  const body = b.querySelector('.ai-bubble-body');
  const br = b.getBoundingClientRect();
  return {
    pageFontSize: parseFloat(getComputedStyle(p).fontSize),
    stickerFontSize: parseFloat(getComputedStyle(body).fontSize),
    pageLineHeight: getComputedStyle(p).lineHeight,
    stickerLineHeight: getComputedStyle(body).lineHeight,
    bubbleWidth: br.width,
    bubbleLeft: br.left,
    bubbleTop: br.top,
    position: b.style.position,
    text: body.textContent.trim(),
    headHidden: getComputedStyle(b.querySelector('.ai-bubble-head')).display === 'none',
    footHidden: getComputedStyle(b.querySelector('.ai-bubble-foot')).display === 'none',
    viewportWidth: document.documentElement.clientWidth
  };
});
console.log('直接贴图:', JSON.stringify(direct));
console.log('贴图后 API 调用:', apiCalls.length);
const apiCallsAfterSticker = apiCalls.length;

// 2. 翻译后点图钉固定：同样按原文 16px 与选区宽度渲染
await selectParagraph('p2');
await page.click('#ai-select-bar [data-action="translate"]');
await page.waitForFunction(() => {
  const b = document.getElementById('ai-translate-bubble');
  return b && !b.textContent.includes('翻译中');
}, { timeout: 10000 });
const unpinnedFont = await page.$eval('#ai-translate-bubble .ai-bubble-body', (el) => parseFloat(getComputedStyle(el).fontSize));
const p2Rect = await page.evaluate(getRangeRectScript('p2'));
console.log('选区包围盒 p2:', JSON.stringify(p2Rect));
await page.click('#ai-translate-bubble .ai-bubble-pin');
await new Promise((r) => setTimeout(r, 260));
const pinnedTranslation = await page.evaluate(() => {
  const p = document.getElementById('p2');
  const pinned = document.querySelectorAll('.ai-bubble.pinned');
  const b = pinned[pinned.length - 1];
  const body = b.querySelector('.ai-bubble-body');
  return {
    pageFontSize: parseFloat(getComputedStyle(p).fontSize),
    stickerFontSize: parseFloat(getComputedStyle(body).fontSize),
    bubbleWidth: b.getBoundingClientRect().width,
    text: body.textContent.trim()
  };
});
console.log('译文气泡固定前字号:', unpinnedFont, '| 固定后:', JSON.stringify(pinnedTranslation));

// 3. 取消贴图后恢复默认气泡字号与宽度
const pBox = await page.evaluate(() => {
  const pinned = document.querySelectorAll('.ai-bubble.pinned');
  const r = pinned[pinned.length - 1].querySelector('.ai-bubble-body').getBoundingClientRect();
  return { x: r.x, y: r.y };
});
await page.mouse.click(pBox.x + 30, pBox.y + 15, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
await page.click('#ai-edit-menu [data-act="unpin"]');
const afterUnpin = await page.$eval('#ai-translate-bubble', (el) => ({
  fontSize: parseFloat(getComputedStyle(el.querySelector('.ai-bubble-body')).fontSize),
  width: el.getBoundingClientRect().width,
  fontSizeData: el.dataset.fontSize || null
}));
console.log('取消贴图后:', JSON.stringify(afterUnpin));
console.log('页面错误:', errors.length ? errors : 'none');

await browser.close();
server.close();

const checks = {
  pageFont: direct.pageFontSize === 18,
  stickerFont: direct.stickerFontSize === direct.pageFontSize,
  lineHeight: direct.stickerLineHeight === direct.pageLineHeight,
  width: Math.abs(direct.bubbleWidth - expectedRect.width) <= 3,
  viewport: direct.bubbleWidth <= direct.viewportWidth - 24,
  left: Math.abs(direct.bubbleLeft - expectedRect.left) <= 3,
  top: Math.abs(direct.bubbleTop - expectedRect.top) <= 3,
  fixed: direct.position === 'fixed',
  text: direct.text === p1Text,
  headFoot: direct.headHidden && direct.footHidden,
  zeroApi: apiCallsAfterSticker === 0 && apiCalls.length === 1,
  unpinnedFont: unpinnedFont === 14,
  pinnedFont: pinnedTranslation.stickerFontSize === 16,
  pinnedWidth: Math.abs(pinnedTranslation.bubbleWidth - p2Rect.width) <= 3,
  pinnedText: pinnedTranslation.text === '批判性思维帮助我们在日常生活中做出更好的决定。',
  unpinFont: afterUnpin.fontSize === 14,
  unpinWidth: Math.abs(afterUnpin.width - 322) <= 3,
  unpinData: afterUnpin.fontSizeData === null,
  noErrors: errors.length === 0
};
console.log('逐项校验:', JSON.stringify(checks));
const ok = Object.values(checks).every(Boolean);
if (!ok) {
  console.error('贴图尺寸校验未通过');
  process.exitCode = 1;
} else {
  console.log('贴图尺寸校验全部通过');
}
