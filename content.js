/**
 * Content Script
 * 注入网页，负责：全页面翻译、划词翻译、网页总结的 UI 与交互。
 * 所有 AI 调用通过 background 代理。
 */

(() => {
  if (window.__aiTranslatorInjected) return;
  window.__aiTranslatorInjected = true;

  const state = {
    originalTexts: [],       // 全页面翻译前的文本节点缓存 [{node, text, replaced}]
    translated: false,
    bubble: null,
    pinnedBubbles: [],       // 已粘贴固定的译文气泡
    panel: null
  };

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

  /* ---------------- 工具 ---------------- */

  function isTranslatableText(text) {
    const t = text.trim();
    return t.length >= 2 && /[\u4e00-\u9fffA-Za-z]/.test(t);
  }

  /** 收集页面中可翻译的文本节点 */
  function collectTextNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName.toLowerCase();
        if (['script', 'style', 'noscript', 'code', 'pre', 'textarea', 'select', 'option', 'svg', 'canvas', 'iframe'].includes(tag)) {
          return NodeFilter.FILTER_REJECT;
        }
        if (parent.isContentEditable || parent.closest('[contenteditable="true"]')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (node.nodeValue && node.nodeValue.includes('ai-translate-ignore')) {
          return NodeFilter.FILTER_REJECT;
        }
        const style = window.getComputedStyle(parent);
        if (style.display === 'none' || style.visibility === 'hidden') return NodeFilter.FILTER_REJECT;
        if (!isTranslatableText(node.nodeValue || '')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  /** 提取网页正文（优先 article / main） */
  function extractMainText() {
    const candidates = document.querySelectorAll('article, main, [role="main"]');
    let text = '';
    for (const el of candidates) {
      const t = (el.innerText || '').trim();
      if (t.length > text.length) text = t;
    }
    if (text.length < 120) text = (document.body?.innerText || '').trim();
    return text.replace(/\n{3,}/g, '\n\n').slice(0, 15000);
  }

  function showToast(message, type = 'info') {
    let toast = document.getElementById('ai-translate-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'ai-translate-toast';
      toast.className = 'ai-translate-ignore';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.className = `ai-translate-ignore show ${type}`;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  /* ---------------- 全页面翻译 ---------------- */

  async function translatePage() {
    if (state.translated) restorePage();

    const nodes = collectTextNodes(document.body);
    const texts = nodes.map((n) => n.nodeValue);
    if (!nodes.length) {
      showToast('没有找到可翻译的文本', 'warn');
      return { ok: true, count: 0 };
    }

    showToast(`正在翻译 ${nodes.length} 段文本…`);
    const response = await sendMessage({ type: 'translateBatch', texts });

    if (!response.ok) {
      showToast(`翻译失败：${response.error}`, 'error');
      return { ok: false, error: response.error };
    }
    if (!Array.isArray(response.texts) || response.texts.length !== texts.length) {
      showToast('翻译结果数量不匹配，请重试', 'error');
      return { ok: false, error: '译文数量不匹配' };
    }

    state.originalTexts = nodes.map((node, i) => ({ node, text: texts[i], replaced: response.texts[i] }));
    nodes.forEach((node, i) => {
      node.nodeValue = response.texts[i];
    });
    state.translated = true;
    showToast(`已翻译 ${nodes.length} 段文本`, 'success');
    return { ok: true, count: nodes.length };
  }

  function restorePage() {
    if (!state.translated) return { ok: true, count: 0 };
    let count = 0;
    for (const item of state.originalTexts) {
      if (item.node && item.node.nodeValue === item.replaced) {
        item.node.nodeValue = item.text;
        count++;
      }
    }
    state.originalTexts = [];
    state.translated = false;
    showToast(`已恢复 ${count} 段原文`, 'success');
    return { ok: true, count };
  }

  /* ---------------- 划词翻译 ---------------- */

  function closeBubble() {
    if (state.bubble) {
      state.bubble.remove();
      state.bubble = null;
    }
  }

  /** 让气泡可拖动（拖动头部移动位置） */
  function makeDraggable(bubble, handle) {
    let dragging = false;
    let startX = 0, startY = 0, originLeft = 0, originTop = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      e.preventDefault();
      startX = e.clientX;
      startY = e.clientY;
      originLeft = parseFloat(bubble.style.left) || 0;
      originTop = parseFloat(bubble.style.top) || 0;
      bubble.classList.add('dragging');
    });

    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const left = Math.max(8, originLeft + e.clientX - startX);
      const top = Math.max(8, originTop + e.clientY - startY);
      bubble.style.left = `${left}px`;
      bubble.style.top = `${top}px`;
    });

    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      bubble.classList.remove('dragging');
    });
  }

  function createBubble(rect) {
    closeBubble();
    const bubble = document.createElement('div');
    bubble.id = 'ai-translate-bubble';
    bubble.className = 'ai-translate-ignore ai-bubble';
    bubble.innerHTML = `
      <div class="ai-bubble-head">
        <span class="ai-bubble-title">AI 翻译</span>
        <div class="ai-bubble-tools">
          <button class="ai-bubble-pin" title="贴图固定（可拖动）">📌</button>
          <button class="ai-bubble-close" title="关闭">×</button>
        </div>
      </div>
      <div class="ai-bubble-body"><span class="ai-bubble-loading">翻译中…</span></div>
      <div class="ai-bubble-foot">
        <button class="ai-bubble-copy">复制</button>
        <button class="ai-bubble-retry">重试</button>
      </div>`;

    const x = Math.min(window.scrollX + rect.left + rect.width / 2 - 160, window.scrollX + document.documentElement.clientWidth - 330);
    const y = window.scrollY + rect.bottom + 10;
    bubble.style.left = `${Math.max(8, x)}px`;
    bubble.style.top = `${y}px`;
    document.body.appendChild(bubble);

    const pinBtn = bubble.querySelector('.ai-bubble-pin');
    const closeBtn = bubble.querySelector('.ai-bubble-close');
    const head = bubble.querySelector('.ai-bubble-head');

    function removeBubble() {
      bubble.remove();
      state.pinnedBubbles = state.pinnedBubbles.filter((b) => b !== bubble);
      if (state.bubble === bubble) state.bubble = null;
    }

    let pinned = false;
    pinBtn.onclick = () => {
      pinned = !pinned;
      bubble.classList.toggle('pinned', pinned);
      pinBtn.classList.toggle('pinned-active', pinned);
      pinBtn.title = pinned ? '取消贴图固定' : '贴图固定（可拖动）';
      if (pinned) {
        // 转为固定贴图：浮于页面上方，不随新划词消失，可拖动
        bubble.style.position = 'fixed';
        bubble.style.left = `${Math.max(8, Math.min(parseFloat(bubble.style.left) - window.scrollX, document.documentElement.clientWidth - 330))}px`;
        bubble.style.top = `${Math.max(8, Math.min(parseFloat(bubble.style.top) - window.scrollY, document.documentElement.clientHeight - 220))}px`;
        if (!state.pinnedBubbles.includes(bubble)) state.pinnedBubbles.push(bubble);
        if (state.bubble === bubble) {
          // 让出 id，避免与后续新建的划词气泡重复
          bubble.removeAttribute('id');
          state.bubble = null;
        }
        makeDraggable(bubble, head);
        showToast('已贴图固定，可拖动标题栏调整位置', 'success');
      } else {
        bubble.style.position = 'absolute';
        bubble.style.left = `${parseFloat(bubble.style.left) + window.scrollX}px`;
        bubble.style.top = `${parseFloat(bubble.style.top) + window.scrollY}px`;
        state.pinnedBubbles = state.pinnedBubbles.filter((b) => b !== bubble);
        closeBubble(); // 关闭可能存在的临时气泡，避免重叠遮挡
        bubble.id = 'ai-translate-bubble';
        state.bubble = bubble;
      }
    };
    closeBtn.onclick = removeBubble;
    bubble.querySelector('.ai-bubble-copy').onclick = async () => {
      const text = bubble.querySelector('.ai-bubble-body').textContent;
      try {
        await navigator.clipboard.writeText(text);
        showToast('已复制译文', 'success');
      } catch {
        showToast('复制失败', 'error');
      }
    };
    bubble.querySelector('.ai-bubble-retry').onclick = () => {
      if (state.lastSelection) doSelectionTranslate(state.lastSelection);
    };
    state.bubble = bubble;
    return bubble;
  }

  async function doSelectionTranslate(text) {
    if (!text || text.length > 1500) return;
    state.lastSelection = text;
    const bubble = createBubble(state.lastRect || { left: 100, bottom: 100, width: 100 });
    const body = bubble.querySelector('.ai-bubble-body');
    body.innerHTML = '<span class="ai-bubble-loading">翻译中…</span>';

    const response = await sendMessage({ type: 'translate', text });
    if (!bubble.isConnected) return;
    if (response.ok) {
      body.textContent = response.text;
    } else {
      body.innerHTML = `<span class="ai-bubble-error">翻译失败：${escapeHtml(response.error)}</span>`;
    }
  }

  function onMouseUp(event) {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    const text = selection.toString().trim();
    if (!isTranslatableText(text) || text.length > 1500) return;
    if (event.target?.closest?.('.ai-translate-ignore')) return;

    try {
      state.lastRect = selection.getRangeAt(0).getBoundingClientRect();
    } catch {
      state.lastRect = { left: 100, bottom: 100, width: 100 };
    }
    doSelectionTranslate(text);
  }

  /* ---------------- 网页总结 ---------------- */

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function renderSummary(text) {
    return text
      .split('\n')
      .map((line) => {
        const t = line.trim();
        if (!t) return '';
        if (/^[-*•]\s*/.test(t)) return `<li>${escapeHtml(t.replace(/^[-*•]\s*/, ''))}</li>`;
        return `<p>${escapeHtml(t)}</p>`;
      })
      .join('');
  }

  function closePanel() {
    if (state.panel) {
      state.panel.remove();
      state.panel = null;
    }
  }

  async function summarizePage() {
    if (state.panel) state.panel.remove();
    const text = extractMainText();
    if (text.length < 30) {
      showToast('正文内容太少，无法总结', 'warn');
      return { ok: false, error: '正文内容太少' };
    }

    const panel = document.createElement('div');
    panel.id = 'ai-translate-panel';
    panel.className = 'ai-translate-ignore';
    panel.innerHTML = `
      <div class="ai-panel-head">
        <span class="ai-panel-title">网页总结</span>
        <button class="ai-panel-close" title="关闭">×</button>
      </div>
      <div class="ai-panel-body"><div class="ai-panel-loading">正在总结网页内容…</div></div>
      <div class="ai-panel-foot">
        <button class="ai-panel-copy">复制总结</button>
      </div>`;
    document.body.appendChild(panel);
    state.panel = panel;
    panel.querySelector('.ai-panel-close').onclick = closePanel;
    panel.querySelector('.ai-panel-copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(panel.querySelector('.ai-panel-body').innerText);
        showToast('已复制总结', 'success');
      } catch {
        showToast('复制失败', 'error');
      }
    };

    const body = panel.querySelector('.ai-panel-body');
    const response = await sendMessage({ type: 'summarize', text });
    if (state.panel !== panel) return { ok: false, error: '面板已关闭' };
    if (response.ok) {
      body.innerHTML = renderSummary(response.text);
      showToast('总结完成', 'success');
      return { ok: true, length: response.text.length };
    }
    body.innerHTML = `<p class="ai-panel-error">总结失败：${escapeHtml(response.error)}</p>`;
    showToast(`总结失败：${response.error}`, 'error');
    return { ok: false, error: response.error };
  }

  /* ---------------- 消息监听 ---------------- */

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
      switch (message.type) {
        case 'translatePage':
          sendResponse(await translatePage());
          break;
        case 'restorePage':
          sendResponse(restorePage());
          break;
        case 'summarizePage':
          sendResponse(await summarizePage());
          break;
        case 'ai-translate-selection': {
          const selection = window.getSelection();
          const text = selection?.toString().trim();
          if (text && isTranslatableText(text)) {
            try {
              state.lastRect = selection.getRangeAt(0).getBoundingClientRect();
            } catch {
              state.lastRect = { left: 100, bottom: 100, width: 100 };
            }
            await doSelectionTranslate(text);
            sendResponse({ ok: true });
          } else {
            sendResponse({ ok: false, error: '未选中文字' });
          }
          break;
        }
        case 'ai-summarize-page':
          sendResponse(await summarizePage());
          break;
        default:
          sendResponse({ ok: false, error: '未知命令' });
      }
    })();
    return true;
  });

  document.addEventListener('mouseup', (event) => {
    setTimeout(() => onMouseUp(event), 10);
  });

  window.__aiTranslator = { translatePage, restorePage, summarizePage, doSelectionTranslate };
})();
