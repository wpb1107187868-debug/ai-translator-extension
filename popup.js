/** Popup 配置页面逻辑 */

const $ = (id) => document.getElementById(id);
const statusEl = $('status');

function setStatus(message, type = '') {
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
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

async function withActiveTab(action) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    setStatus('无法找到当前标签页', 'error');
    return;
  }
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: action });
    if (response?.ok) {
      setStatus('操作已发送到当前页面', 'success');
    } else {
      setStatus(`操作失败：${response?.error || '未知错误'}`, 'error');
    }
  } catch (err) {
    setStatus(`无法与页面通信：${err.message}（内置页面如 chrome:// 不支持）`, 'error');
  }
}

async function init() {
  const response = await sendMessage({ type: 'getConfig' });
  if (response.ok) {
    $('cfg-baseurl').value = response.config.baseUrl || '';
    $('cfg-apikey').value = response.config.apiKey || '';
    $('cfg-model').value = response.config.model || '';
    $('cfg-source').value = response.config.sourceLang || 'auto';
    $('cfg-target').value = response.config.targetLang || 'auto';
  } else {
    setStatus(`读取配置失败：${response.error}`, 'error');
  }
}

$('btn-save').addEventListener('click', async () => {
  const response = await sendMessage({ type: 'saveConfig', config: readForm() });
  setStatus(response.ok ? '配置已保存' : `保存失败：${response.error}`, response.ok ? 'success' : 'error');
});

$('btn-test').addEventListener('click', async () => {
  const btn = $('btn-test');
  btn.disabled = true;
  setStatus('正在测试连接…');
  // 先保存当前表单，再测试
  const saved = await sendMessage({ type: 'saveConfig', config: readForm() });
  if (!saved.ok) {
    setStatus(`保存失败：${saved.error}`, 'error');
    btn.disabled = false;
    return;
  }
  const response = await sendMessage({ type: 'testConnection' });
  btn.disabled = false;
  if (response.ok) {
    setStatus(`连接成功，模型回复：${response.reply}`, 'success');
  } else {
    setStatus(`连接失败：${response.error}`, 'error');
  }
});

$('btn-translate').addEventListener('click', () => withActiveTab('translatePage'));
$('btn-restore').addEventListener('click', () => withActiveTab('restorePage'));
$('btn-summarize').addEventListener('click', () => withActiveTab('summarizePage'));
$('btn-dashboard').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

init();
