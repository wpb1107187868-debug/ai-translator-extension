/** 真实 API 集成测试：通过环境变量 AI_API_KEY 等提供配置 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chatCompletion, translateBatch, translateText, summarize, searchEx, testConnection } from '../lib/api.js';
import { config, hasLiveConfig } from './config.mjs';

const liveTest = hasLiveConfig ? test : test.skip;

liveTest('API 连通性测试', async () => {
  const reply = await testConnection(config);
  assert.ok(reply.length > 0, '应有非空回复');
  console.log('  连接测试回复:', reply);
});

liveTest('chatCompletion 走 OpenAI 协议返回内容', async () => {
  const content = await chatCompletion(config, [
    { role: 'user', content: '只回复单词 hello' }
  ]);
  assert.ok(content.toLowerCase().includes('hello'));
});

liveTest('英译中：translateText 自动互译', async () => {
  const result = await translateText(config, 'Artificial intelligence is transforming the way we work and learn.', 'auto');
  assert.ok(result.length > 0);
  assert.ok(/[\u4e00-\u9fff]/.test(result), `结果应含中文: ${result}`);
  console.log('  英译中:', result);
});

liveTest('中译英：translateText 自动互译', async () => {
  const result = await translateText(config, '批判性思维能帮助我们做出更好的决定。', 'auto');
  assert.ok(result.length > 0);
  assert.ok(/[A-Za-z]/.test(result), `结果应含英文: ${result}`);
  console.log('  中译英:', result);
});

liveTest('批量翻译保持数量与顺序', async () => {
  const inputs = ['Hello', 'Good morning', 'Thank you very much'];
  const results = await translateBatch(config, inputs, 'zh');
  assert.equal(results.length, inputs.length);
  results.forEach((r) => assert.ok(r.length > 0));
  console.log('  批量翻译:', results);
});

liveTest('网页总结返回要点', async () => {
  const article = [
    'JavaScript 是一种广泛用于网页开发的编程语言。',
    '它能够为网页添加交互行为，例如表单验证、动画和数据处理。',
    '现代浏览器普遍支持 ES6 及更高版本的语法特性。',
    '常用的前端框架包括 React、Vue 和 Angular，它们提升了大型应用的开发效率。',
    'Node.js 让 JavaScript 也能运行在服务端，实现全栈开发。'
  ].join('\n');
  const result = await summarize(config, article, 'zh');
  assert.ok(result.length > 20);
  assert.ok(/[\u4e00-\u9fff]/.test(result), `总结应为中文: ${result}`);
  console.log('  总结结果:', result.slice(0, 160));
});

liveTest('AI 搜索围绕选中文字给出解答', async () => {
  const result = await searchEx(config, '光合作用');
  assert.ok(result.text.length > 10);
  assert.ok(/[\u4e00-\u9fff]/.test(result.text), `解答应为中文: ${result.text}`);
  assert.ok(result.usage && typeof result.usage.totalTokens === 'number');
  console.log('  搜索结果:', result.text.slice(0, 160));
});
