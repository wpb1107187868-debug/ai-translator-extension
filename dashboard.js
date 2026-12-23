/** 管理面板逻辑：配置、语言、历史、Token 统计 */

const $ = (id) => document.getElementById(id);

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(response || { ok: false, error: '无响应' });
      }
    });
  });
}

function setStatus(message, type = '') {
  const el = $('config-status');
  el.textContent = message;
  el.className = `status ${type}`;
}

function readForm() {
  return {
    baseUrl: $('cfg-baseurl').value,
    apiKey: $('cfg-apikey').value,
    model: $('cfg-model').value,
    sourceLang: $('cfg-source').value,
    targetLang: $('cfg-target').value
  };
}

/* ---------- 标签页切换 ---------- */
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    tab.classList.add('active');
    $(`tab-${tab.dataset.tab}`).classList.add('active');
    if (tab.dataset.tab === 'history') loadHistory();
    if (tab.dataset.tab === 'stats') loadStats();
  });
});

/* ---------- 配置 ---------- */
async function loadConfig() {
  const response = await sendMessage({ type: 'getConfig' });
  if (!response.ok) {
    setStatus(`读取配置失败：${response.error}`, 'error');
    return;
  }
  $('cfg-baseurl').value = response.config.baseUrl || '';
  $('cfg-apikey').value = response.config.apiKey || '';
  $('cfg-model').value = response.config.model || '';
  $('cfg-source').value = response.config.sourceLang || 'auto';
  $('cfg-target').value = response.config.targetLang || 'auto';
}

$('btn-save').addEventListener('click', async () => {
  const response = await sendMessage({ type: 'saveConfig', config: readForm() });
  setStatus(response.ok ? '配置已保存' : `保存失败：${response.error}`, response.ok ? 'success' : 'error');
});

$('btn-test').addEventListener('click', async () => {
  const btn = $('btn-test');
  btn.disabled = true;
  setStatus('正在测试连接…');
  const saved = await sendMessage({ type: 'saveConfig', config: readForm() });
  if (!saved.ok) {
    setStatus(`保存失败：${saved.error}`, 'error');
    btn.disabled = false;
    return;
  }
  const response = await sendMessage({ type: 'testConnection' });
  btn.disabled = false;
  setStatus(
    response.ok ? `连接成功，模型回复：${response.reply}` : `连接失败：${response.error}`,
    response.ok ? 'success' : 'error'
  );
});

/* ---------- 历史记录 ---------- */
const TYPE_LABEL = { translate: '划词翻译', batch: '全页翻译', summarize: '网页总结', search: 'AI 搜索' };
const LANG_LABEL = { auto: '自动', zh: '中文', en: '英文' };

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function formatTime(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

async function loadHistory() {
  const filterType = $('history-filter').value;
  const response = await sendMessage({ type: 'getHistory', limit: 200, historyType: filterType || undefined });
  const list = $('history-list');
  if (!response.ok || !response.history.length) {
    list.innerHTML = '<div class="empty">暂无历史记录</div>';
    return;
  }
  list.innerHTML = response.history.map((h) => `
    <div class="history-item">
      <div class="history-meta">
        <span class="history-type type-${h.type}">${TYPE_LABEL[h.type] || h.type}</span>
        <span class="history-lang">${LANG_LABEL[h.source] || h.source} → ${LANG_LABEL[h.target] || h.target}</span>
        <span class="history-token">${h.totalTokens || 0} tokens</span>
        <span class="history-time">${formatTime(h.time)}</span>
      </div>
      <div class="history-text">
        <div class="orig"><span class="label">原文</span>${escapeHtml(h.original.slice(0, 300))}</div>
        <div class="trans"><span class="label">译文</span>${escapeHtml(h.translated.slice(0, 300))}</div>
      </div>
    </div>`).join('');
}

$('history-filter').addEventListener('change', loadHistory);

$('btn-clear-history').addEventListener('click', async () => {
  if (!confirm('确定要清空所有翻译历史与统计数据吗？此操作不可恢复。')) return;
  const response = await sendMessage({ type: 'clearHistory' });
  if (response.ok) {
    loadHistory();
    loadStats();
  }
});

/* ---------- Token 统计 ---------- */
function renderBreakdown(container, data, labels) {
  const entries = Object.entries(data || {});
  if (!entries.length) {
    container.innerHTML = '<div class="empty">暂无数据</div>';
    return;
  }
  const max = Math.max(...entries.map(([, v]) => v), 1);
  container.innerHTML = entries.map(([key, value]) => `
    <div class="bar-row">
      <div class="bar-label">${escapeHtml(labels?.[key] || key)}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${(value / max) * 100}%"></div></div>
      <div class="bar-value">${value}</div>
    </div>`).join('');
}

async function loadStats() {
  const response = await sendMessage({ type: 'getStats' });
  if (!response.ok) return;
  const s = response.stats;
  $('stat-calls').textContent = s.totalCalls || 0;
  $('stat-total').textContent = (s.totalTokens || 0).toLocaleString();
  $('stat-prompt').textContent = (s.promptTokens || 0).toLocaleString();
  $('stat-completion').textContent = (s.completionTokens || 0).toLocaleString();
  $('stat-chars').textContent = (s.translatedChars || 0).toLocaleString();
  $('stat-updated').textContent = s.lastUpdated ? formatTime(s.lastUpdated) : '—';
  renderBreakdown($('type-stats'), s.byType, TYPE_LABEL);
  renderBreakdown($('model-stats'), s.byModel);
}

/* ---------- 初始化 ---------- */
loadConfig();
loadHistory();
loadStats();
