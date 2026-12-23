/**
 * Background Service Worker
 * 负责：配置存储、消息路由、调用 AI 接口、翻译历史与 Token 统计、右键菜单
 */

import {
  translateBatchEx,
  translateTextEx,
  summarizeEx,
  searchEx,
  testConnection
} from './lib/api.js';
import { createHistoryStore } from './lib/history.js';

const DEFAULTS = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-v4-flash',
  sourceLang: 'auto',
  targetLang: 'auto'
};

const historyStore = createHistoryStore(chrome.storage.local);

async function getConfig() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return stored;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.set(DEFAULTS);
  chrome.contextMenus.create({
    id: 'ai-translate-selection',
    title: '翻译选中文字',
    contexts: ['selection']
  });
  chrome.contextMenus.create({
    id: 'ai-summarize-page',
    title: '总结此网页',
    contexts: ['page']
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
  return true;
});

async function handleMessage(message, sender) {
  const config = await getConfig();

  switch (message.type) {
    case 'getConfig':
      return { ok: true, config };

    case 'saveConfig': {
      const next = {
        baseUrl: String(message.config.baseUrl || '').trim(),
        apiKey: String(message.config.apiKey || '').trim(),
        model: String(message.config.model || '').trim(),
        sourceLang: ['auto', 'zh', 'en'].includes(message.config.sourceLang) ? message.config.sourceLang : 'auto',
        targetLang: ['auto', 'zh', 'en'].includes(message.config.targetLang) ? message.config.targetLang : 'auto'
      };
      if (!next.baseUrl || !next.apiKey || !next.model) {
        return { ok: false, error: 'BaseUrl、API Key、模型名都不能为空' };
      }
      await chrome.storage.sync.set(next);
      return { ok: true, config: next };
    }

    case 'testConnection': {
      const reply = await testConnection(config);
      return { ok: true, reply };
    }

    case 'translate': {
      const result = await translateTextEx(config, message.text, message.sourceLang || config.sourceLang, message.targetLang || config.targetLang);
      await historyStore.add({
        type: 'translate', model: config.model,
        source: result.source, target: result.target, usage: result.usage,
        original: message.text, translated: result.text
      });
      return { ok: true, text: result.text, source: result.source, target: result.target, usage: result.usage };
    }

    case 'translateBatch': {
      const result = await translateBatchEx(config, message.texts, message.sourceLang || config.sourceLang, message.targetLang || config.targetLang);
      await historyStore.add({
        type: 'batch', model: config.model,
        source: result.source, target: result.target, usage: result.usage,
        original: message.texts.join('\n'), translated: result.texts.join('\n')
      });
      return { ok: true, texts: result.texts, source: result.source, target: result.target, usage: result.usage };
    }

    case 'summarize': {
      const result = await summarizeEx(config, message.text, message.sourceLang || config.sourceLang, message.targetLang || config.targetLang);
      await historyStore.add({
        type: 'summarize', model: config.model,
        source: result.source, target: result.target, usage: result.usage,
        original: message.text.slice(0, 4000), translated: result.text
      });
      return { ok: true, text: result.text, source: result.source, target: result.target, usage: result.usage };
    }

    case 'search': {
      const result = await searchEx(config, message.text);
      await historyStore.add({
        type: 'search', model: config.model,
        source: 'auto', target: 'auto', usage: result.usage,
        original: message.text, translated: result.text
      });
      return { ok: true, text: result.text, usage: result.usage };
    }

    case 'getHistory':
      return { ok: true, history: await historyStore.list({ limit: message.limit || 100, type: message.historyType }) };

    case 'getStats':
      return { ok: true, stats: await historyStore.stats() };

    case 'clearHistory':
      return { ok: true, ...(await historyStore.clear()) };

    default:
      return { ok: false, error: `未知消息类型: ${message.type}` };
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: info.menuItemId });
  } catch {
    // 页面不支持内容脚本时静默失败
  }
});
