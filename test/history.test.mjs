/** 翻译历史与 Token 统计单元测试（内存 storage，无需网络） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistoryStore } from '../lib/history.js';

function memoryStorage() {
  const data = {};
  return {
    data,
    async get(keys) {
      if (typeof keys === 'string') return { [keys]: data[keys] };
      if (Array.isArray(keys)) return Object.fromEntries(keys.map((k) => [k, data[k]]));
      return { ...data };
    },
    async set(obj) { Object.assign(data, obj); }
  };
}

test('记录历史并累计统计', async () => {
  const storage = memoryStorage();
  const store = createHistoryStore(storage);

  await store.add({
    type: 'translate', model: 'deepseek-v4-flash', source: 'en', target: 'zh',
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    original: 'Hello', translated: '你好'
  });
  await store.add({
    type: 'batch', model: 'deepseek-v4-flash', source: 'zh', target: 'en',
    usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 },
    original: '早上好\n晚上好', translated: 'Good morning\nGood evening'
  });

  const history = await store.list();
  assert.equal(history.length, 2);
  assert.equal(history[0].type, 'batch', '最新记录应排在前面');
  assert.equal(history[0].totalTokens, 28);

  const stats = await store.stats();
  assert.equal(stats.totalCalls, 2);
  assert.equal(stats.promptTokens, 30);
  assert.equal(stats.completionTokens, 13);
  assert.equal(stats.totalTokens, 43);
  assert.equal(stats.byType.translate, 1);
  assert.equal(stats.byType.batch, 1);
  assert.equal(stats.byModel['deepseek-v4-flash'], 2);
  assert.ok(stats.lastUpdated);
});

test('按类型过滤与清空', async () => {
  const storage = memoryStorage();
  const store = createHistoryStore(storage);
  await store.add({ type: 'translate', original: 'a', translated: 'b' });
  await store.add({ type: 'summarize', original: 'c', translated: 'd' });

  const onlySummary = await store.list({ type: 'summarize' });
  assert.equal(onlySummary.length, 1);
  assert.equal(onlySummary[0].type, 'summarize');

  await store.clear();
  assert.equal((await store.list()).length, 0);
  const stats = await store.stats();
  assert.equal(stats.totalCalls, 0);
  assert.equal(stats.totalTokens, 0);
});

test('历史记录数量上限', async () => {
  const storage = memoryStorage();
  const store = createHistoryStore(storage, { maxRecords: 3 });
  for (let i = 0; i < 5; i++) {
    await store.add({ type: 'translate', original: `t${i}`, translated: `译${i}` });
  }
  const history = await store.list();
  assert.equal(history.length, 3);
  assert.equal(history[0].original, 't4');
});
