/**
 * 浏览器端到端测试
 *
 * 说明：Chrome 157 稳定版限制 headless 加载未打包扩展，因此采用桥接方案：
 * - 真实 Chrome 渲染测试页面
 * - 注入插件的 content.js / content.css / popup 页面
 * - mock chrome.runtime / chrome.tabs，把消息转发到本地服务
 * - 本地服务调用 lib/api.js 真实请求 DeepSeek API
 * 这样完整验证 DOM 交互 + 真实 AI 调用链路，等价于扩展内的运行效果。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import puppeteer from 'puppeteer-core';
import { translateBatchEx, translateTextEx, summarizeEx, searchEx, testConnection } from '../lib/api.js';
import { createHistoryStore } from '../lib/history.js';
import { config as testConfig, hasLiveConfig } from './config.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const runtimeConfig = { ...testConfig, sourceLang: 'auto', targetLang: 'auto' };

// 内存版 storage，模拟 chrome.storage.local
const memoryStore = (() => {
  const data = {};
  return {
    async get(keys) {
      if (typeof keys === 'string') return { [keys]: data[keys] };
      if (Array.isArray(keys)) return Object.fromEntries(keys.map((k) => [k, data[k]]));
      return { ...data };
    },
    async set(obj) { Object.assign(data, obj); }
  };
})();
const historyStore = createHistoryStore(memoryStore);

const SAMPLE_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Test Page</title></head>
<body>
<h1 id="title">Artificial intelligence is transforming our world</h1>
<p id="p1">Critical thinking helps us make better decisions in everyday life.</p>
<p id="p2">Machine learning is a subset of artificial intelligence.</p>
<article id="article">
<h2>Why learning matters</h2>
<p>Learning new skills keeps the brain active and opens more opportunities.</p>
<p>Reading books can improve vocabulary and deepen understanding of complex ideas.</p>
<p>Practicing a language every day leads to steady progress over time.</p>
</article>
</body></html>`;

async function handleMessage(msg) {
  switch (msg.type) {
    case 'getConfig': return { ok: true, config: runtimeConfig };
    case 'saveConfig': Object.assign(runtimeConfig, msg.config); return { ok: true, config: runtimeConfig };
    case 'testConnection': return { ok: true, reply: await testConnection(runtimeConfig) };
    case 'translate': {
      const r = await translateTextEx(runtimeConfig, msg.text, msg.sourceLang || runtimeConfig.sourceLang, msg.targetLang || runtimeConfig.targetLang);
      await historyStore.add({ type: 'translate', model: runtimeConfig.model, source: r.source, target: r.target, usage: r.usage, original: msg.text, translated: r.text });
      return { ok: true, text: r.text, source: r.source, target: r.target, usage: r.usage };
    }
    case 'translateBatch': {
      const r = await translateBatchEx(runtimeConfig, msg.texts, msg.sourceLang || runtimeConfig.sourceLang, msg.targetLang || runtimeConfig.targetLang);
      await historyStore.add({ type: 'batch', model: runtimeConfig.model, source: r.source, target: r.target, usage: r.usage, original: msg.texts.join('\n'), translated: r.texts.join('\n') });
      return { ok: true, texts: r.texts, source: r.source, target: r.target, usage: r.usage };
    }
    case 'summarize': {
      const r = await summarizeEx(runtimeConfig, msg.text, msg.sourceLang || runtimeConfig.sourceLang, msg.targetLang || runtimeConfig.targetLang);
      await historyStore.add({ type: 'summarize', model: runtimeConfig.model, source: r.source, target: r.target, usage: r.usage, original: msg.text.slice(0, 4000), translated: r.text });
      return { ok: true, text: r.text, source: r.source, target: r.target, usage: r.usage };
    }
    case 'search': {
      const r = await searchEx(runtimeConfig, msg.text);
      await historyStore.add({ type: 'search', model: runtimeConfig.model, source: r.source, target: r.target, usage: r.usage, original: msg.text, translated: r.text });
      return { ok: true, text: r.text, usage: r.usage };
    }
    case 'getHistory': return { ok: true, history: await historyStore.list({ limit: msg.limit || 100, type: msg.historyType }) };
    case 'getStats': return { ok: true, stats: await historyStore.stats() };
    case 'clearHistory': return { ok: true, ...(await historyStore.clear()) };
    default: return { ok: false, error: 'unknown type' };
  }
}

function startServer() {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api') {
      let body = '';
      for await (const chunk of req) body += chunk;
      try {
        const msg = JSON.parse(body);
        const result = await handleMessage(msg);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }
    // 提供项目静态文件（供 <script src> / <link href> 请求）
    const filePath = path.join(root, req.url === '/' ? 'test' : '');
    if (req.url && req.url !== '/' && /\.(js|css)$/.test(req.url)) {
      try {
        const content = readFileSync(path.join(root, req.url.replace(/^\//, '')));
        const type = req.url.endsWith('.js') ? 'application/javascript' : 'text/css';
        res.writeHead(200, { 'Content-Type': type });
        res.end(content);
        return;
      } catch { /* 落到默认 HTML */ }
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(SAMPLE_HTML);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function mockChromeScript(apiBase) {
  return `
window.chrome = {
  runtime: {
    lastError: null,
    sendMessage: (msg, cb) => {
      fetch('${apiBase}/api', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(msg)})
        .then(r => r.json()).then(cb).catch(e => cb({ok:false, error:String(e)}));
    },
    onMessage: { addListener: () => {} },
    openOptionsPage: () => {}
  },
  tabs: {
    query: async () => [{id: 1}],
    sendMessage: async () => ({ok:true})
  }
};
`;
}

let browser;
let server;

const browserTest = hasLiveConfig ? test : test.skip;

browserTest('浏览器端到端：真实 Chrome 中验证插件全部功能', async (t) => {
  const s = await startServer();
  server = s.server;
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--no-first-run']
  });

  const apiBase = `http://127.0.0.1:${s.port}`;
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(mockChromeScript(apiBase));
  await page.goto(`${apiBase}/`, { waitUntil: 'networkidle0' });
  await page.addStyleTag({ path: path.join(root, 'content.css') });
  await page.addScriptTag({ path: path.join(root, 'content.js') });
  await page.waitForFunction(() => !!window.__aiTranslator, { timeout: 5000 });

  await t.test('content.js 注入成功', async () => {
    const ok = await page.evaluate(() => !!window.__aiTranslator);
    assert.equal(ok, true);
  });

  await t.test('全页面翻译：英文段落译为中文', async () => {
    const result = await page.evaluate(async () => await window.__aiTranslator.translatePage());
    assert.equal(result.ok, true, JSON.stringify(result));
    const title = await page.$eval('#title', (el) => el.textContent);
    const p1 = await page.$eval('#p1', (el) => el.textContent);
    console.log('  译文标题:', title);
    console.log('  译文段落:', p1);
    assert.ok(/[\u4e00-\u9fff]/.test(title), '标题应含中文');
    assert.ok(/[\u4e00-\u9fff]/.test(p1), '段落应含中文');
  });

  await t.test('恢复原文', async () => {
    const result = await page.evaluate(() => window.__aiTranslator.restorePage());
    assert.equal(result.ok, true);
    const title = await page.$eval('#title', (el) => el.textContent);
    assert.equal(title, 'Artificial intelligence is transforming our world');
  });

  await t.test('划词操作条与划词翻译：操作条 → 翻译 → 气泡显示译文', async () => {
    await page.evaluate(() => {
      const el = document.getElementById('p1');
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.waitForSelector('#ai-select-bar', { timeout: 5000 });
    const actions = await page.$$eval('#ai-select-bar .ai-select-act', (els) => els.map((e) => e.dataset.action));
    assert.deepEqual(actions, ['search', 'copy', 'translate', 'sticker'], '选区操作条应包含 AI 搜索/复制/翻译/贴图');
    await page.click('#ai-select-bar [data-action="translate"]');
    await page.waitForFunction(
      () => {
        const bubble = document.getElementById('ai-translate-bubble');
        return bubble && !bubble.textContent.includes('翻译中');
      },
      { timeout: 30000 }
    );
    const text = await page.$eval('#ai-translate-bubble', (el) => el.textContent);
    console.log('  划词译文:', text.replace(/\s+/g, ' ').slice(0, 120));
    assert.ok(/[\u4e00-\u9fff]/.test(text), '气泡中应含中文译文');
  });

  await t.test('网页总结：右侧面板显示要点', async () => {
    const result = await page.evaluate(async () => await window.__aiTranslator.summarizePage());
    assert.equal(result.ok, true, JSON.stringify(result));
    const text = await page.$eval('#ai-translate-panel .ai-panel-body', (el) => el.innerText);
    console.log('  总结内容:', text.slice(0, 160));
    assert.ok(/[\u4e00-\u9fff]/.test(text), '总结应为中文');
    assert.ok(text.length > 20, '总结应有足够内容');
  });

  await t.test('popup 配置页：加载、保存、测试连接', async () => {
    const popup = await browser.newPage();
    await popup.goto(`${apiBase}/`, { waitUntil: 'domcontentloaded' });
    const popupHtml = readFileSync(path.join(root, 'popup.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
    await popup.setContent(popupHtml, { waitUntil: 'domcontentloaded' });
    await popup.evaluate(mockChromeScript(apiBase));
    await popup.addStyleTag({ path: path.join(root, 'popup.css') });
    await popup.addScriptTag({ path: path.join(root, 'popup.js') });
    await popup.waitForFunction(() => document.getElementById('cfg-baseurl').value.length > 0, { timeout: 5000 });

    const baseUrl = await popup.$eval('#cfg-baseurl', (el) => el.value);
    assert.equal(baseUrl, testConfig.baseUrl);

    await popup.click('#btn-test');
    await popup.waitForFunction(
      () => document.getElementById('status').textContent.includes('连接成功'),
      { timeout: 30000 }
    );
    const status = await popup.$eval('#status', (el) => el.textContent);
    console.log('  popup 状态:', status);
    assert.match(status, /连接成功/);
    await popup.close();
  });

  await t.test('管理面板：配置、语言、历史、Token 统计', async () => {
    const dash = await browser.newPage();
    await dash.goto(`${apiBase}/`, { waitUntil: 'domcontentloaded' });
    const dashHtml = readFileSync(path.join(root, 'dashboard.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
    await dash.setContent(dashHtml, { waitUntil: 'domcontentloaded' });
    await dash.evaluate(mockChromeScript(apiBase));
    await dash.addStyleTag({ path: path.join(root, 'dashboard.css') });
    await dash.addScriptTag({ path: path.join(root, 'dashboard.js') });
    await dash.waitForFunction(() => document.getElementById('cfg-baseurl').value.length > 0, { timeout: 5000 });

    // 配置与语言加载
    const baseUrl = await dash.$eval('#cfg-baseurl', (el) => el.value);
    const source = await dash.$eval('#cfg-source', (el) => el.value);
    const target = await dash.$eval('#cfg-target', (el) => el.value);
    assert.equal(baseUrl, testConfig.baseUrl);
    assert.equal(source, 'auto');
    assert.equal(target, 'auto');

    // 切换语言并保存
    await dash.select('#cfg-source', 'en');
    await dash.select('#cfg-target', 'zh');
    await dash.click('#btn-save');
    await dash.waitForFunction(() => document.getElementById('config-status').textContent.includes('已保存'), { timeout: 5000 });
    assert.equal(runtimeConfig.sourceLang, 'en');
    assert.equal(runtimeConfig.targetLang, 'zh');
    // 恢复默认，避免影响其它断言
    await dash.select('#cfg-source', 'auto');
    await dash.select('#cfg-target', 'auto');
    await dash.click('#btn-save');

    // 历史记录：前面几次翻译/总结已产生记录
    await dash.click('.tab[data-tab="history"]');
    await dash.waitForFunction(() => document.querySelectorAll('#history-list .history-item').length > 0, { timeout: 5000 });
    const historyCount = await dash.$$eval('#history-list .history-item', (els) => els.length);
    console.log('  历史记录条数:', historyCount);
    assert.ok(historyCount >= 3, '应至少有 3 条历史记录');

    // Token 统计
    await dash.click('.tab[data-tab="stats"]');
    await dash.waitForFunction(() => Number(document.getElementById('stat-calls').textContent) > 0, { timeout: 5000 });
    const calls = await dash.$eval('#stat-calls', (el) => Number(el.textContent));
    const totalTokens = await dash.$eval('#stat-total', (el) => el.textContent);
    console.log('  统计调用次数:', calls, '总 Token:', totalTokens);
    assert.ok(calls >= 3, '调用次数应至少 3 次');
    assert.ok(Number(totalTokens.replace(/,/g, '')) > 0, 'Token 消耗应大于 0');

    await dash.close();
  });
});

test.after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});
