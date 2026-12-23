/** 核心纯函数单元测试（无需网络） */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEndpoint,
  detectLang,
  decideTargetLang,
  resolveLanguages,
  buildTranslateMessages,
  buildSummaryMessages,
  buildSearchMessages,
  parseStringArray,
  chunkArray
} from '../lib/core.js';

test('normalizeEndpoint 处理各种 BaseUrl', () => {
  assert.equal(normalizeEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeEndpoint('https://api.deepseek.com/'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeEndpoint('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeEndpoint('https://x.com/v1/chat/completions'), 'https://x.com/v1/chat/completions');
  assert.throws(() => normalizeEndpoint(''), /BaseUrl/);
});

test('detectLang 与 decideTargetLang 自动互译', () => {
  assert.equal(detectLang('你好世界'), 'zh');
  assert.equal(detectLang('Hello world'), 'en');
  assert.equal(decideTargetLang('你好世界', 'auto'), 'en');
  assert.equal(decideTargetLang('Hello world', 'auto'), 'zh');
  assert.equal(decideTargetLang('Hello world', 'en'), 'en');
  assert.equal(decideTargetLang('你好世界', 'zh'), 'zh');
});

test('buildTranslateMessages 要求等长 JSON 数组', () => {
  const messages = buildTranslateMessages(['a', 'b'], 'zh');
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /简体中文/);
  assert.match(messages[0].content, /JSON/);
  assert.equal(messages[1].content, '["a","b"]');
});

test('buildSummaryMessages 截断长文本', () => {
  const messages = buildSummaryMessages('x'.repeat(20000), 'zh');
  assert.equal(messages[1].content.length, 15000);
});

test('buildSearchMessages 构造搜索消息并截断文本', () => {
  const messages = buildSearchMessages('x'.repeat(6000));
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /搜索助手/);
  assert.equal(messages[1].role, 'user');
  assert.equal(messages[1].content.length, 4000);
});

test('parseStringArray 支持纯 JSON / 代码块 / 夹带文字 / 逐行', () => {
  assert.deepEqual(parseStringArray('["你","好"]', 2), ['你', '好']);
  assert.deepEqual(parseStringArray('```json\n["a","b"]\n```', 2), ['a', 'b']);
  assert.deepEqual(parseStringArray('译文如下：\n["a","b"]\n希望有帮助', 2), ['a', 'b']);
  assert.deepEqual(parseStringArray('- 第一点\n- 第二点', 2), ['第一点', '第二点']);
  assert.equal(parseStringArray('["只有一个"]', 2), null);
});

test('resolveLanguages 源/目标语言解析', () => {
  assert.deepEqual(resolveLanguages('Hello world', 'auto', 'auto'), { source: 'en', target: 'zh' });
  assert.deepEqual(resolveLanguages('你好世界', 'auto', 'auto'), { source: 'zh', target: 'en' });
  assert.deepEqual(resolveLanguages('你好世界', 'zh', 'en'), { source: 'zh', target: 'en' });
  assert.deepEqual(resolveLanguages('Hello', 'en', 'en'), { source: 'en', target: 'en' }, '明确指定目标时应尊重用户选择');
  assert.deepEqual(resolveLanguages('Hello', 'en', 'zh'), { source: 'en', target: 'zh' });
});

test('buildTranslateMessages 带源语言提示', () => {
  const messages = buildTranslateMessages(['a'], 'en', 'zh');
  assert.match(messages[0].content, /源语言为简体中文/);
  assert.match(messages[0].content, /英文/);
});

test('chunkArray 分块', () => {
  assert.deepEqual(chunkArray([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});
