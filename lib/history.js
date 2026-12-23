/**
 * 翻译历史与 Token 消耗统计存储。
 * 依赖注入 storage（chrome.storage.local 或测试中的内存实现），便于 Node 测试。
 */

const KEY = 'aiTranslatorHistory';
const STATS_KEY = 'aiTranslatorStats';
const MAX_RECORDS = 300;

function emptyStats() {
  return {
    totalCalls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    translatedChars: 0,
    byType: { translate: 0, batch: 0, summarize: 0, search: 0 },
    byModel: {},
    lastUpdated: null
  };
}

function newId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 创建历史存储实例 */
export function createHistoryStore(storage, { maxRecords = MAX_RECORDS } = {}) {
  async function readHistory() {
    const data = await storage.get(KEY);
    return Array.isArray(data?.[KEY]) ? data[KEY] : [];
  }

  async function readStats() {
    const data = await storage.get(STATS_KEY);
    return { ...emptyStats(), ...(data?.[STATS_KEY] || {}) };
  }

  return {
    /** 记录一次 AI 调用 */
    async add(record) {
      const now = new Date().toISOString();
      const usage = record.usage || {};
      const entry = {
        id: newId(),
        time: now,
        type: record.type || 'translate',        // translate | batch | summarize | search
        source: record.source || 'auto',
        target: record.target || 'auto',
        model: record.model || '',
        original: String(record.original || '').slice(0, 4000),
        translated: String(record.translated || '').slice(0, 4000),
        promptTokens: usage.promptTokens || 0,
        completionTokens: usage.completionTokens || 0,
        totalTokens: usage.totalTokens || 0
      };

      const history = await readHistory();
      history.unshift(entry);
      await storage.set({ [KEY]: history.slice(0, maxRecords) });

      const stats = await readStats();
      stats.totalCalls += 1;
      stats.promptTokens += entry.promptTokens;
      stats.completionTokens += entry.completionTokens;
      stats.totalTokens += entry.totalTokens;
      stats.translatedChars += entry.original.length;
      if (stats.byType[entry.type] !== undefined) stats.byType[entry.type] += 1;
      else stats.byType[entry.type] = 1;
      if (entry.model) stats.byModel[entry.model] = (stats.byModel[entry.model] || 0) + 1;
      stats.lastUpdated = now;
      await storage.set({ [STATS_KEY]: stats });
      return entry;
    },

    /** 查询历史，可选按类型过滤与数量限制 */
    async list({ limit = 100, type } = {}) {
      let history = await readHistory();
      if (type) history = history.filter((h) => h.type === type);
      return history.slice(0, limit);
    },

    /** 获取统计数据 */
    async stats() {
      return readStats();
    },

    /** 清空历史（统计一并清零） */
    async clear() {
      await storage.set({ [KEY]: [], [STATS_KEY]: emptyStats() });
      return { ok: true };
    }
  };
}
