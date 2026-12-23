/** 选区操作条（AI 搜索 / 复制 / 翻译 / 贴图）验证：真实 Chrome + 本地假 API，统计调用次数确保不浪费 Token */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import http from 'node:http';

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="height:1600px">
<p id="p1">Critical thinking helps us make better decisions in everyday life.</p>
<p id="p2">Machine learning is a subset of artificial intelligence.</p>
<p id="p3">Reading books can improve vocabulary and deepen understanding.</p>
</body></html>`;

const apiCalls = [];
const server = http.createServer(async (req, res) => {
  if (req.url === '/api' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const msg = JSON.parse(body);
    apiCalls.push(msg);
    let result;
    if (msg.type === 'search') result = { ok: true, text: `搜索解答：${msg.text}` };
    else if (msg.type === 'translate') result = { ok: true, text: `译文：${msg.text}` };
    else result = { ok: false, error: `unexpected ${msg.type}` };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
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
await browser.defaultBrowserContext().overridePermissions(base, ['clipboard-read', 'clipboard-write']);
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

const textOf = (id) => page.$eval(`#${id}`, (el) => el.textContent.trim());

async function selectText(id) {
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

const results = {};

// 1. 选区后展示操作条，四个按钮顺序正确，且不调用 AI
await selectText('p1');
results.actions = await page.$$eval('#ai-select-bar .ai-select-act', (els) =>
  els.map((e) => ({ action: e.dataset.action, label: e.textContent.trim() }))
);
results.apiAfterSelect = apiCalls.length;
console.log('操作条按钮:', JSON.stringify(results.actions), '| 选区后 API 调用:', results.apiAfterSelect);

// Esc 关闭操作条
await page.keyboard.press('Escape');
results.escClosed = (await page.$$eval('#ai-select-bar', (els) => els.length)) === 0;

// 2. 复制：不调用 AI，剪贴板内容正确
const p1Text = await textOf('p1');
await selectText('p1');
await page.click('#ai-select-bar [data-action="copy"]');
await page.waitForFunction(() => !document.getElementById('ai-select-bar'));
const copied = await page.evaluate(async () => {
  try { return await navigator.clipboard.readText(); } catch { return ''; }
});
results.copy = { clipboard: copied, apiCalls: apiCalls.length, barClosed: await page.$$eval('#ai-select-bar', (e) => e.length === 0) };
console.log('复制:', JSON.stringify({ ...results.copy, clipboard: copied.slice(0, 24) + '…' }));

// 3. 贴图：直接固定选中文字为便签，不调用 AI；贴图可右键另存为
const p2Text = await textOf('p2');
await selectText('p2');
await page.click('#ai-select-bar [data-action="sticker"]');
await page.waitForSelector('.ai-bubble.pinned');
results.sticker = await page.evaluate(() => {
  const pinned = document.querySelectorAll('.ai-bubble.pinned');
  const b = pinned[pinned.length - 1];
  return {
    count: pinned.length,
    text: b.querySelector('.ai-bubble-body').textContent.trim(),
    headHidden: getComputedStyle(b.querySelector('.ai-bubble-head')).display === 'none',
    footHidden: getComputedStyle(b.querySelector('.ai-bubble-foot')).display === 'none'
  };
});
results.sticker.apiCalls = apiCalls.length;
console.log('贴图:', JSON.stringify({ ...results.sticker, text: results.sticker.text.slice(0, 24) + '…' }));

const stickerBox = await page.evaluate(() => {
  const pinned = document.querySelectorAll('.ai-bubble.pinned');
  const r = pinned[pinned.length - 1].querySelector('.ai-bubble-body').getBoundingClientRect();
  return { x: r.x, y: r.y };
});
await page.mouse.click(stickerBox.x + 25, stickerBox.y + 14, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
results.stickerHasSave = (await page.$$eval('#ai-edit-menu [data-act="save"]', (els) => els.length)) === 1;
await page.click('#ai-edit-menu [data-act="done"]');
console.log('贴图右键菜单含另存为:', results.stickerHasSave);

// 4. 翻译：调用 AI，气泡显示译文；未贴图的气泡不提供另存为
const p3Text = await textOf('p3');
await selectText('p3');
await page.click('#ai-select-bar [data-action="translate"]');
await page.waitForFunction(() => {
  const b = document.getElementById('ai-translate-bubble');
  return b && !b.textContent.includes('翻译中');
}, { timeout: 10000 });
results.translate = await page.evaluate(() => ({
  title: document.querySelector('#ai-translate-bubble .ai-bubble-title').textContent.trim(),
  body: document.querySelector('#ai-translate-bubble .ai-bubble-body').textContent.trim(),
  pinned: !!document.querySelector('#ai-translate-bubble.pinned')
}));
results.translate.apiTypes = apiCalls.map((m) => m.type);
console.log('翻译:', JSON.stringify(results.translate));

const bubbleBox = await page.evaluate(() => {
  const r = document.querySelector('#ai-translate-bubble .ai-bubble-body').getBoundingClientRect();
  return { x: r.x, y: r.y };
});
await page.mouse.click(bubbleBox.x + 30, bubbleBox.y + 16, { button: 'right' });
await page.waitForSelector('#ai-edit-menu');
results.unpinnedHasSave = (await page.$$eval('#ai-edit-menu [data-act="save"]', (els) => els.length)) > 0;
await page.click('#ai-edit-menu [data-act="done"]');
results.unpinnedSaveBlocked = await page.evaluate(() =>
  window.__aiTranslator.saveBubbleAsPng(document.getElementById('ai-translate-bubble')).then((r) => r.ok === false)
);
console.log('未贴图气泡含另存为:', results.unpinnedHasSave, '| 直接调用另存为被拒绝:', results.unpinnedSaveBlocked);

// 关闭翻译气泡
await page.click('#ai-translate-bubble .ai-bubble-close');

// 5. AI 搜索：调用 AI，显示搜索解答
await selectText('p1');
await page.click('#ai-select-bar [data-action="search"]');
await page.waitForFunction(() => {
  const b = document.getElementById('ai-translate-bubble');
  return b && !b.textContent.includes('搜索中');
}, { timeout: 10000 });
results.search = await page.evaluate(() => ({
  title: document.querySelector('#ai-translate-bubble .ai-bubble-title').textContent.trim(),
  body: document.querySelector('#ai-translate-bubble .ai-bubble-body').textContent.trim()
}));
const callsBeforeReuse = apiCalls.length;
console.log('AI 搜索:', JSON.stringify({ ...results.search, body: results.search.body.slice(0, 24) + '…' }));

// 6. 已有同文本气泡时，再选同一段文字点贴图：直接固定该气泡，不再调用 AI
await selectText('p1');
await page.click('#ai-select-bar [data-action="sticker"]');
await page.waitForFunction(() => document.querySelectorAll('.ai-bubble.pinned').length === 2);
const reuseText = await page.evaluate(() => {
  const pinned = document.querySelectorAll('.ai-bubble.pinned');
  return pinned[pinned.length - 1].querySelector('.ai-bubble-body').textContent.trim();
});
results.reuse = { text: reuseText, apiCallsAdded: apiCalls.length - callsBeforeReuse };
console.log('复用已有气泡贴图（不重复调 AI）:', results.reuse.apiCallsAdded === 0, '| 内容为:', reuseText.slice(0, 20) + '…');

// 7. 点击页面空白处关闭操作条，且不发起调用
await selectText('p2');
await page.mouse.click(600, 500);
await page.waitForFunction(() => !document.getElementById('ai-select-bar'));
results.outsideClosed = true;
const totalApi = apiCalls.length;
const searchCalls = apiCalls.filter((m) => m.type === 'search').map((m) => m.text);
const translateCalls = apiCalls.filter((m) => m.type === 'translate').map((m) => m.text);
console.log('总 API 调用:', totalApi, '| search:', JSON.stringify(searchCalls), '| translate:', JSON.stringify(translateCalls));
console.log('页面错误:', errors.length ? errors : 'none');

await browser.close();
server.close();

const expectActions = [
  { action: 'search', label: 'AI 搜索' },
  { action: 'copy', label: '复制' },
  { action: 'translate', label: '翻译' },
  { action: 'sticker', label: '贴图' }
];
const ok =
  JSON.stringify(results.actions) === JSON.stringify(expectActions) &&
  results.apiAfterSelect === 0 &&
  results.escClosed &&
  results.copy.clipboard === p1Text &&
  results.copy.apiCalls === 0 &&
  results.copy.barClosed &&
  results.sticker.count === 1 &&
  results.sticker.text === p2Text &&
  results.sticker.headHidden &&
  results.sticker.footHidden &&
  results.sticker.apiCalls === 0 &&
  results.stickerHasSave &&
  results.translate.title === 'AI 翻译' &&
  results.translate.body === `译文：${p3Text}` &&
  results.translate.pinned === false &&
  JSON.stringify(results.translate.apiTypes) === JSON.stringify(['translate']) &&
  results.unpinnedHasSave === false &&
  results.unpinnedSaveBlocked === true &&
  results.search.title === 'AI 搜索' &&
  results.search.body === `搜索解答：${p1Text}` &&
  results.reuse.text === `搜索解答：${p1Text}` &&
  results.reuse.apiCallsAdded === 0 &&
  results.outsideClosed &&
  searchCalls.length === 1 && searchCalls[0] === p1Text &&
  translateCalls.length === 1 && translateCalls[0] === p3Text &&
  errors.length === 0;
if (!ok) {
  console.error('选区操作条校验未通过');
  process.exitCode = 1;
} else {
  console.log('选区操作条校验全部通过');
}
