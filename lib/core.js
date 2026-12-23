/**
 * 纯函数工具集：URL 归一化、语言检测、提示词构造、响应解析。
 * 不依赖浏览器 API，可被 background.js 与 Node 测试共同使用。
 */

/** 把用户填写的 BaseUrl 归一化为 OpenAI 兼容的 chat/completions 地址 */
export function normalizeEndpoint(baseUrl) {
  let url = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!url) throw new Error('请填写 BaseUrl');
  if (/\/chat\/completions$/i.test(url)) return url;
  if (/\/v\d+$/i.test(url)) return `${url}/chat/completions`;
  return `${url}/v1/chat/completions`;
}

/** 粗略判断文本主要语言：zh / en / other */
export function detectLang(text) {
  const s = String(text || '');
  const zh = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  if (zh === 0 && en === 0) return 'other';
  // 只要出现中文字符就判为中文（中文文本常夹杂英文专名）
  if (zh > 0) return 'zh';
  return 'en';
}

/** 根据源语言与用户设置决定目标语言（保留旧接口，兼容既有调用） */
export function decideTargetLang(text, setting = 'auto') {
  if (setting === 'zh' || setting === 'en') return setting;
  return detectLang(text) === 'zh' ? 'en' : 'zh';
}

/**
 * 解析源语言与目标语言的具体取值。
 * 支持 auto：源语言 auto 时按文本检测；目标 auto 时取源语言的另一种语言。
 * 当源语言与目标语言相同时，自动把目标切换为另一种，避免无效翻译。
 */
export function resolveLanguages(text, sourceSetting = 'auto', targetSetting = 'auto') {
  const detected = detectLang(text);
  const source = sourceSetting === 'zh' || sourceSetting === 'en' ? sourceSetting : detected;

  let target;
  if (targetSetting === 'zh' || targetSetting === 'en') {
    // 用户明确指定目标语言时，直接尊重（即使源/目标相同，也按用户意图执行）
    target = targetSetting;
  } else {
    target = (source === 'zh' ? 'en' : 'zh');
  }
  return { source, target };
}

const LANG_NAME = { zh: '简体中文', en: '英文' };

/** 构造翻译消息（批量，要求返回等长 JSON 数组） */
export function buildTranslateMessages(texts, targetLang, sourceLang = 'auto') {
  const name = LANG_NAME[targetLang] || LANG_NAME.zh;
  const sourceHint =
    sourceLang === 'zh' || sourceLang === 'en'
      ? `源语言为${LANG_NAME[sourceLang]}。`
      : '自动识别源语言。';
  return [
    {
      role: 'system',
      content:
        `你是一名专业翻译引擎。${sourceHint}把用户提供的 JSON 字符串数组中的每一项翻译成${name}。` +
        '要求：1) 只返回一个 JSON 字符串数组，不要任何解释、注释或 Markdown 代码块；' +
        '2) 返回数组的长度与顺序必须与输入完全一致；3) 保留原文中的换行、标点与专有名词；' +
        '4) 中英互译时自然流畅，符合目标语言习惯。'
    },
    { role: 'user', content: JSON.stringify(texts) }
  ];
}

/** 构造网页总结消息 */
export function buildSummaryMessages(text, targetLang = 'zh') {
  const name = LANG_NAME[targetLang] || LANG_NAME.zh;
  return [
    {
      role: 'system',
      content:
        `你是一名擅长提炼网页要点的助手。请用${name}总结用户提供的网页正文。` +
        '输出格式：先用 3-6 条要点（每条以 - 开头），再用一句话概括全文。' +
        '只输出总结内容，不要写“以下是总结”之类的话。'
    },
    { role: 'user', content: String(text).slice(0, 15000) }
  ];
}

/** 构造 AI 搜索（解释选中内容）消息 */
export function buildSearchMessages(text) {
  return [
    {
      role: 'system',
      content:
        '你是一名博学的 AI 搜索助手。用户会给你一段选中的网页文字，请围绕它给出清晰、准确、结构化的解答：' +
        '1) 先用一句话说明它是什么或核心含义；2) 再分点补充背景、关键信息或相关延伸；' +
        '3) 涉及事实性信息时保持客观，不确定时明确说明。' +
        '使用与选中文字相同的语言回答，只输出解答内容，不要重复原文，不要写“以下是回答”之类的话。'
    },
    { role: 'user', content: String(text).slice(0, 4000) }
  ];
}

/**
 * 从模型输出中尽力解析出字符串数组。
 * 支持纯 JSON、```json 代码块、前后夹带说明文字、逐行编号文本。
 */
export function parseStringArray(raw, expectedCount) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();

  const direct = tryParseArray(s);
  if (direct) return normalizeStrings(direct, expectedCount);

  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const arr = tryParseArray(fenced[1].trim());
    if (arr) return normalizeStrings(arr, expectedCount);
  }

  const first = s.indexOf('[');
  const last = s.lastIndexOf(']');
  if (first !== -1 && last > first) {
    const arr = tryParseArray(s.slice(first, last + 1));
    if (arr) return normalizeStrings(arr, expectedCount);
  }

  // 逐行兜底：去掉编号、项目符号、引号
  const lines = s
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').replace(/^["'“"]|["'”"]$/g, '').trim())
    .filter(Boolean);
  if (lines.length && (!expectedCount || lines.length >= expectedCount)) {
    return normalizeStrings(lines, expectedCount);
  }
  return null;
}

function tryParseArray(str) {
  try {
    const val = JSON.parse(str);
    if (!Array.isArray(val)) return null;
    return val.map((item) =>
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? item.text ?? item.translation ?? item.result ?? ''
          : ''
    );
  } catch {
    return null;
  }
}

function normalizeStrings(arr, expectedCount) {
  const out = arr.map((x) => String(x ?? ''));
  if (expectedCount && out.length !== expectedCount) {
    if (out.length > expectedCount) return out.slice(0, expectedCount);
    // 数量不足时返回 null，让调用方逐条重试
    return null;
  }
  return out;
}

/** 把长数组切成固定大小的块 */
export function chunkArray(arr, size = 25) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
