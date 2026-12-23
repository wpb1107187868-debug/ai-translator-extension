/**
 * OpenAI 协议兼容的 AI 客户端。
 * 浏览器 background.js 与 Node 测试脚本共用。
 * 无浏览器专属依赖，仅使用 fetch。
 */

import {
  normalizeEndpoint,
  decideTargetLang,
  resolveLanguages,
  buildTranslateMessages,
  buildSummaryMessages,
  buildSearchMessages,
  parseStringArray,
  chunkArray
} from './core.js';

/** 合并多份 usage 统计 */
export function mergeUsage(list = []) {
  const total = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  for (const u of list) {
    if (!u) continue;
    total.promptTokens += u.promptTokens || 0;
    total.completionTokens += u.completionTokens || 0;
    total.totalTokens += u.totalTokens || 0;
  }
  return total;
}

function toUsage(data) {
  const u = data?.usage || {};
  return {
    promptTokens: u.prompt_tokens || 0,
    completionTokens: u.completion_tokens || 0,
    totalTokens: u.total_tokens || 0
  };
}

/** 调用 chat/completions，返回 { content, usage } */
export async function chatCompletionRaw(config, messages, { timeout = 60000 } = {}) {
  const endpoint = normalizeEndpoint(config.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.3,
        stream: false
      }),
      signal: controller.signal
    });

    const raw = await response.text();
    if (!response.ok) {
      throw new Error(`API 请求失败 (${response.status}): ${raw.slice(0, 300)}`);
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`API 返回非 JSON: ${raw.slice(0, 300)}`);
    }

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('API 返回内容为空');
    }
    return { content, usage: toUsage(data) };
  } finally {
    clearTimeout(timer);
  }
}

/** 兼容旧接口：只返回 content 字符串 */
export async function chatCompletion(config, messages, options) {
  const { content } = await chatCompletionRaw(config, messages, options);
  return content;
}

/**
 * 批量翻译（带元信息）。
 * 返回 { texts, usage, source, target }，数量与顺序与输入一致。
 */
export async function translateBatchEx(config, texts, sourceSetting = 'auto', targetSetting = 'auto') {
  if (!texts.length) {
    return { texts: [], usage: mergeUsage(), source: 'auto', target: 'auto' };
  }
  const { source, target } = resolveLanguages(texts.join(' '), sourceSetting, targetSetting);
  const results = [];
  const usages = [];

  for (const chunk of chunkArray(texts, 20)) {
    let parsed = null;
    try {
      const { content, usage } = await chatCompletionRaw(config, buildTranslateMessages(chunk, target, source));
      usages.push(usage);
      parsed = parseStringArray(content, chunk.length);
    } catch {
      parsed = null;
    }

    if (parsed && parsed.length === chunk.length) {
      results.push(...parsed);
    } else {
      // 兜底：逐条翻译，保证数量与顺序
      for (const text of chunk) {
        try {
          const { content, usage } = await chatCompletionRaw(config, buildTranslateMessages([text], target, source));
          usages.push(usage);
          const arr = parseStringArray(content, 1);
          results.push(arr ? arr[0] : text);
        } catch {
          results.push(text);
        }
      }
    }
  }
  return { texts: results, usage: mergeUsage(usages), source, target };
}

/** 兼容旧接口：返回译文数组 */
export async function translateBatch(config, texts, targetSetting = 'auto') {
  const { texts: results } = await translateBatchEx(config, texts, 'auto', targetSetting);
  return results;
}

/** 单条翻译（带元信息） */
export async function translateTextEx(config, text, sourceSetting = 'auto', targetSetting = 'auto') {
  const result = await translateBatchEx(config, [text], sourceSetting, targetSetting);
  return { text: result.texts[0] || '', usage: result.usage, source: result.source, target: result.target };
}

/** 兼容旧接口：返回译文字符串 */
export async function translateText(config, text, targetSetting = 'auto') {
  const { text: result } = await translateTextEx(config, text, 'auto', targetSetting);
  return result;
}

/** 网页总结（带元信息） */
export async function summarizeEx(config, text, sourceSetting = 'auto', targetSetting = 'auto') {
  const { source, target } = resolveLanguages(text, sourceSetting, targetSetting);
  const { content, usage } = await chatCompletionRaw(config, buildSummaryMessages(text, target));
  return { text: content.trim(), usage, source, target };
}

/** 兼容旧接口 */
export async function summarize(config, text, targetSetting = 'auto') {
  const { text: result } = await summarizeEx(config, text, 'auto', targetSetting);
  return result;
}

/** AI 搜索：围绕选中文字给出解释与延伸（带元信息） */
export async function searchEx(config, text) {
  const { content, usage } = await chatCompletionRaw(config, buildSearchMessages(text));
  return { text: content.trim(), usage, source: 'auto', target: 'auto' };
}

/** 连通性测试 */
export async function testConnection(config) {
  const { content } = await chatCompletionRaw(config, [
    { role: 'user', content: '只回复 OK 两个字母。' }
  ], { timeout: 30000 });
  return content.trim();
}
