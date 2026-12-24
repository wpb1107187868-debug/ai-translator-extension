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
    panel: null,
    editMenu: null,          // 右键编辑菜单
    editBubble: null,        // 当前正在编辑的气泡
    editTool: null,          // 当前编辑工具
    selectBar: null,         // 选区操作条（AI 搜索 / 复制 / 翻译 / 贴图）
    pendingSelection: null   // 操作条对应的选区 { text, rect }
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

  function cloneRect(rect) {
    return {
      left: rect?.left || 0, top: rect?.top || 0,
      right: rect?.right || 0, bottom: rect?.bottom || 0,
      width: rect?.width || 0, height: rect?.height || 0
    };
  }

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
        if (parent.closest('.ai-translate-ignore')) {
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

  /** 让气泡可拖动（贴图模式可拖动整个贴图，标注绘制时让位给画布） */
  function makeDraggable(bubble, handle) {
    let dragging = false;
    let startX = 0, startY = 0, originLeft = 0, originTop = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button')) return;
      if (e.target.closest('.ai-bubble-canvas') && bubble.classList.contains('editing')) return;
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

  function createBubble(rect, options = {}) {
    const {
      title = 'AI 翻译', loadingText = '翻译中…', text = null,
      pinned: startPinned = false, style = null, atSelection = false
    } = options;
    closeBubble();
    const bubble = document.createElement('div');
    bubble.id = 'ai-translate-bubble';
    bubble.className = 'ai-translate-ignore ai-bubble';
    bubble.innerHTML = `
      <div class="ai-bubble-head">
        <span class="ai-bubble-title">${escapeHtml(title)}</span>
        <div class="ai-bubble-tools">
          <button class="ai-bubble-pin" title="贴图固定（可拖动）">📌</button>
          <button class="ai-bubble-close" title="关闭">×</button>
        </div>
      </div>
      <div class="ai-bubble-body">${text == null ? `<span class="ai-bubble-loading">${escapeHtml(loadingText)}</span>` : ''}</div>
      <div class="ai-bubble-foot">
        <button class="ai-bubble-copy">复制</button>
        <button class="ai-bubble-retry">重试</button>
      </div>`;

    // 默认放在选区侧边（优先右侧，其次左侧），与选区顶部对齐，避免遮挡下方正文
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const gap = 12;
    const desiredW = 320;
    const rightSpace = vw - rect.right - gap - 8;
    const leftSpace = rect.left - gap - 8;
    const useRight = rightSpace >= leftSpace;
    const avail = Math.max(rightSpace, leftSpace);
    const width = Math.min(desiredW, Math.max(200, avail));
    let left = useRight ? rect.right + gap : rect.left - gap - width;
    let top = rect.top - 6;
    left = Math.max(8, Math.min(left, vw - width - 8));
    top = Math.max(8, Math.min(top, vh - 220));
    bubble.style.width = `${width}px`;
    bubble.style.left = `${window.scrollX + left}px`;
    bubble.style.top = `${window.scrollY + top}px`;
    if (atSelection) {
      // 直接贴图：贴合选区左上角，贴图后由 pinBubble 转成 fixed 并应用原文样式
      bubble.style.left = `${window.scrollX + rect.left}px`;
      bubble.style.top = `${window.scrollY + rect.top}px`;
    }
    document.body.appendChild(bubble);
    bubble._selectionStyle = style || state.lastSelectionStyle || null;
    bubble._selectionRect = cloneRect(rect);
    if (text != null) bubble.querySelector('.ai-bubble-body').textContent = text;

    const pinBtn = bubble.querySelector('.ai-bubble-pin');
    const closeBtn = bubble.querySelector('.ai-bubble-close');
    const head = bubble.querySelector('.ai-bubble-head');

    function removeBubble() {
      bubble.remove();
      state.pinnedBubbles = state.pinnedBubbles.filter((b) => b !== bubble);
      if (state.bubble === bubble) state.bubble = null;
    }

    let pinned = false;
    let opacity = 1;

    // 固定贴图后用鼠标滚轮调整透明度，同时阻止页面跟着滚动
    bubble.addEventListener('wheel', (e) => {
      if (!pinned) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.deltaY < 0 ? 0.1 : -0.1;
      opacity = Math.round(Math.min(1, Math.max(0.2, opacity + step)) * 10) / 10;
      bubble.style.opacity = String(opacity);
      bubble.dataset.opacity = String(opacity);
      showToast(`贴图透明度 ${Math.round(opacity * 100)}%`);
    }, { passive: false });

    function pinBubble() {
      if (pinned) return;
      pinned = true;
      bubble.classList.add('pinned');
      pinBtn.classList.add('pinned-active');
      pinBtn.title = '取消贴图固定';
      // 转为固定贴图：只展示内容，字号/宽度与页面原文一致，浮于页面上方、可拖动、滚轮调透明度
      bubble.style.position = 'fixed';
      const selStyle = bubble._selectionStyle;
      let stickerWidth = parseFloat(bubble.style.width) || 320;
      if (selStyle) {
        const body = bubble.querySelector('.ai-bubble-body');
        body.style.fontSize = `${selStyle.fontSize}px`;
        body.style.lineHeight = selStyle.lineHeight || '1.55';
        if (selStyle.fontFamily) body.style.fontFamily = selStyle.fontFamily;
        if (selStyle.color) body.style.color = selStyle.color;
        const rectWidth = Math.round(bubble._selectionRect?.width || 320);
        stickerWidth = Math.min(Math.max(rectWidth, 180), Math.min(720, document.documentElement.clientWidth - 24));
        bubble.style.width = `${stickerWidth}px`;
        bubble.dataset.fontSize = String(selStyle.fontSize);
      }
      bubble.style.left = `${Math.max(8, Math.min(parseFloat(bubble.style.left) - window.scrollX, document.documentElement.clientWidth - stickerWidth - 8))}px`;
      bubble.style.top = `${Math.max(8, Math.min(parseFloat(bubble.style.top) - window.scrollY, document.documentElement.clientHeight - 120))}px`;
      if (!state.pinnedBubbles.includes(bubble)) state.pinnedBubbles.push(bubble);
      if (state.bubble === bubble) {
        // 让出 id，避免与后续新建的划词气泡重复
        bubble.removeAttribute('id');
        state.bubble = null;
      }
      makeDraggable(bubble, bubble);
      showToast('已贴图，可拖动、滚轮调透明度、右键编辑/另存为', 'success');
    }

    function unpinBubble() {
      if (!pinned) return;
      pinned = false;
      bubble.classList.remove('pinned');
      pinBtn.classList.remove('pinned-active');
      pinBtn.title = '贴图固定（可拖动、滚轮调透明度）';
      bubble.style.position = 'absolute';
      bubble.style.left = `${parseFloat(bubble.style.left) + window.scrollX}px`;
      bubble.style.top = `${parseFloat(bubble.style.top) + window.scrollY}px`;
      if (bubble._selectionStyle) {
        const body = bubble.querySelector('.ai-bubble-body');
        body.style.fontSize = '';
        body.style.lineHeight = '';
        body.style.fontFamily = '';
        body.style.color = '';
        bubble.style.width = '';
        delete bubble.dataset.fontSize;
      }
      opacity = 1;
      bubble.style.opacity = '1';
      delete bubble.dataset.opacity;
      state.pinnedBubbles = state.pinnedBubbles.filter((b) => b !== bubble);
      closeBubble(); // 关闭可能存在的临时气泡，避免重叠遮挡
      bubble.id = 'ai-translate-bubble';
      state.bubble = bubble;
    }

    pinBtn.onclick = () => (pinned ? unpinBubble() : pinBubble());
    // 贴图后双击：默认复制为 PNG 图片，成功后移除贴图
    bubble.addEventListener('dblclick', (e) => {
      if (!pinned || bubble.classList.contains('editing')) return;
      if (e.target.closest('button')) return;
      e.preventDefault();
      e.stopPropagation();
      copyBubbleAsPng(bubble).then((result) => {
        if (result?.ok) removeBubble();
      });
    });
    bubble._pinBubble = pinBubble;
    bubble._unpinBubble = unpinBubble;
    bubble._removeBubble = removeBubble;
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
    if (startPinned) pinBubble();
    return bubble;
  }

  async function doSelectionTranslate(text) {
    if (!text || text.length > 1500) return;
    state.lastSelection = text;
    closeSelectBar();
    const bubble = createBubble(state.lastRect || { left: 100, bottom: 100, width: 100 }, { title: 'AI 翻译', loadingText: '翻译中…' });
    bubble._selectionText = text;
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

  async function doSelectionSearch(text) {
    if (!text || text.length > 1500) return;
    state.lastSelection = text;
    closeSelectBar();
    const bubble = createBubble(state.lastRect || { left: 100, bottom: 100, width: 100 }, { title: 'AI 搜索', loadingText: '搜索中…' });
    bubble._selectionText = text;
    const body = bubble.querySelector('.ai-bubble-body');
    body.innerHTML = '<span class="ai-bubble-loading">搜索中…</span>';

    const response = await sendMessage({ type: 'search', text });
    if (!bubble.isConnected) return;
    if (response.ok) {
      body.textContent = response.text;
    } else {
      body.innerHTML = `<span class="ai-bubble-error">搜索失败：${escapeHtml(response.error)}</span>`;
    }
  }

  /* ---------------- 选区操作条：AI 搜索 / 复制 / 翻译 / 贴图 ---------------- */

  const SELECT_ICONS = {
    search: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    translate: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h9M8.5 3v2M6 5c.8 3.2 2.7 5.6 5 7M11 5c-.8 3.2-2.7 5.6-5 7"/><path d="M13 20l3.5-8 3.5 8M14.2 17.5h4.6"/></svg>',
    sticker: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 3h6l-1.5 6 3.5 3.5V15H7v-2.5L10.5 9z"/></svg>'
  };

  const SELECT_ACTIONS = [
    { id: 'search', label: 'AI 搜索', title: '用 AI 搜索并解释选中内容' },
    { id: 'copy', label: '复制', title: '复制选中文字（不消耗 Token）' },
    { id: 'translate', label: '翻译', title: '翻译选中文字' },
    { id: 'sticker', label: '贴图', title: '直接贴图为便签（不消耗 Token，可另存为）' }
  ];

  function closeSelectBar() {
    if (state.selectBar) {
      state.selectBar.remove();
      state.selectBar = null;
    }
  }

  function showSelectBar(text, rect, style = null) {
    closeSelectBar();
    state.pendingSelection = { text, rect: cloneRect(rect), style };
    const bar = document.createElement('div');
    bar.id = 'ai-select-bar';
    bar.className = 'ai-translate-ignore ai-select-bar';
    bar.innerHTML = SELECT_ACTIONS.map(
      (a) => `<button class="ai-select-act" data-action="${a.id}" title="${a.title}">${SELECT_ICONS[a.id]}<span>${a.label}</span></button>`
    ).join('');
    document.body.appendChild(bar);

    // 定位在选区上方，空间不足时放到下方，并保证不超出视口
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let left = rect.left + rect.width / 2 - bw / 2;
    left = Math.max(8, Math.min(left, vw - bw - 8));
    let top = rect.top - bh - 10;
    if (top < 8) top = Math.min(vh - bh - 8, rect.bottom + 10);
    bar.style.left = `${left}px`;
    bar.style.top = `${Math.max(8, top)}px`;

    state.selectBar = bar;
    bar.querySelectorAll('.ai-select-act').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const action = btn.dataset.action;
        const pending = state.pendingSelection;
        closeSelectBar();
        if (!pending) return;
        if (action === 'copy') copySelectedText(pending.text);
        else if (action === 'translate') doSelectionTranslate(pending.text);
        else if (action === 'search') doSelectionSearch(pending.text);
        else if (action === 'sticker') pinSelectionText(pending.text, pending.style);
      });
    });
  }

  async function copySelectedText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制选中文字', 'success');
    } catch {
      // 某些页面无剪贴板权限时退回到 execCommand
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        showToast(ok ? '已复制选中文字' : '复制失败', ok ? 'success' : 'error');
      } catch {
        showToast('复制失败', 'error');
      }
    }
  }

  /** 直接把选中文字贴成便签（不调用 AI，不消耗 Token）；若已有同文本气泡则直接固定该气泡 */
  function pinSelectionText(text, style = null) {
    if (!text) return;
    closeSelectBar();
    const existing = state.bubble;
    if (existing && existing.isConnected && existing._selectionText === text && !existing.classList.contains('pinned')) {
      existing._selectionStyle = style || state.lastSelectionStyle || existing._selectionStyle;
      existing._pinBubble?.();
      return;
    }
    const rect = state.lastRect || { left: 100, top: 80, bottom: 100, width: 100 };
    const selStyle = style || state.lastSelectionStyle || null;
    const bubble = createBubble(rect, { title: '贴图', text, pinned: true, style: selStyle, atSelection: true });
    bubble._selectionText = text;
  }

  /** 读取选区所在元素的字体样式，使贴图与页面原文大小一致 */
  function getSelectionStyle(selection) {
    const node = selection?.anchorNode;
    const el = node?.nodeType === Node.ELEMENT_NODE ? node : (node?.parentElement || selection?.focusNode?.parentElement);
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    const fontSize = parseFloat(cs.fontSize);
    if (!fontSize || fontSize < 10 || fontSize > 40) return null;
    return {
      fontSize,
      lineHeight: cs.lineHeight && cs.lineHeight !== 'normal' ? cs.lineHeight : '',
      fontFamily: cs.fontFamily || '',
      color: cs.color || ''
    };
  }

  function onMouseUp(event) {
    if (event.button === 2) return;
    const target = event.target;
    if (target?.closest?.('#ai-select-bar, .ai-bubble, #ai-edit-menu, #ai-translate-panel')) return;
    if (target?.closest?.('.ai-translate-ignore')) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      closeSelectBar();
      return;
    }
    const text = selection.toString().trim();
    if (!isTranslatableText(text) || text.length > 1500) {
      closeSelectBar();
      return;
    }

    let rect;
    try {
      rect = selection.getRangeAt(0).getBoundingClientRect();
    } catch {
      rect = { left: 100, top: 80, bottom: 100, width: 100 };
    }
    state.lastRect = rect;
    state.lastSelectionStyle = getSelectionStyle(selection);
    // 先展示操作条，由用户选择动作，避免划词就调用 AI 浪费 Token
    showSelectBar(text, rect, state.lastSelectionStyle);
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

  /* ---------------- 贴图右键编辑 ---------------- */

  const EDIT_TOOLS = [
    { id: 'highlight', label: '🖍 荧光标记', desc: '半透明高亮' },
    { id: 'underline', label: '✏️ 下划线', desc: '标记重点' },
    { id: 'mosaic', label: '▦ 马赛克', desc: '遮挡内容' },
    { id: 'pen', label: '🖊 自由画笔', desc: '随手涂画' },
    { id: 'eraser', label: '🧽 橡皮擦', desc: '擦除标注' }
  ];

  function closeEditMenu() {
    if (state.editMenu) {
      state.editMenu.remove();
      state.editMenu = null;
    }
  }

  function setEditTool(bubble, toolId) {
    state.editTool = toolId;
    state.editBubble = bubble;
    bubble.classList.add('editing');
    bubble.querySelectorAll('.ai-edit-tool-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === toolId);
    });
    // 选好工具后立即隐藏菜单，避免遮挡贴图内容；再次右击可重新唤出
    closeEditMenu();
  }

  function exitEditMode() {
    if (state.editBubble) {
      state.editBubble.classList.remove('editing');
      state.editBubble = null;
    }
    state.editTool = null;
    closeEditMenu();
  }

  /** 获取或创建贴图上的标注画布 */
  function ensureCanvas(bubble) {
    let canvas = bubble.querySelector('.ai-bubble-canvas');
    if (canvas) return canvas;
    const body = bubble.querySelector('.ai-bubble-body');
    canvas = document.createElement('canvas');
    canvas.className = 'ai-bubble-canvas ai-translate-ignore';
    body.appendChild(canvas);

    const resize = () => {
      const rect = body.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const snapshot = canvas.width ? canvas.toDataURL() : null;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      if (snapshot) {
        const img = new Image();
        img.onload = () => ctx.drawImage(img, 0, 0, w, h);
        img.src = snapshot;
      }
    };
    resize();
    bubble._resizeCanvas = resize;
    // 保存撤销快照
    bubble._undoStack = [];
    return canvas;
  }

  function pushUndo(bubble) {
    const canvas = ensureCanvas(bubble);
    bubble._undoStack = bubble._undoStack || [];
    bubble._undoStack.push(canvas.toDataURL());
    if (bubble._undoStack.length > 20) bubble._undoStack.shift();
  }

  function undoEdit(bubble) {
    const stack = bubble._undoStack || [];
    if (!stack.length) {
      showToast('没有可撤销的操作', 'warn');
      return;
    }
    const canvas = ensureCanvas(bubble);
    const ctx = canvas.getContext('2d');
    const data = stack.pop();
    const img = new Image();
    img.onload = () => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    };
    img.src = data;
  }

  function clearEdit(bubble) {
    pushUndo(bubble);
    const canvas = ensureCanvas(bubble);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    showToast('已清空标注', 'success');
  }

  function drawToolSegment(ctx, tool, x1, y1, x2, y2) {
    ctx.save();
    if (tool === 'highlight') {
      ctx.strokeStyle = 'rgba(255, 220, 60, 0.45)';
      ctx.lineWidth = 14;
      ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    } else if (tool === 'underline') {
      ctx.strokeStyle = '#e04444';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x1, y1 + 7); ctx.lineTo(x2, y2 + 7); ctx.stroke();
    } else if (tool === 'pen') {
      ctx.strokeStyle = '#2f6bff';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    } else if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = 20;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    } else if (tool === 'mosaic') {
      // 沿拖动轨迹绘制马赛克色块，遮挡文字
      const cell = 8;
      const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
      for (let gx = Math.floor(minX / cell) * cell; gx <= maxX + cell; gx += cell) {
        for (let gy = Math.floor(minY / cell) * cell; gy <= maxY + cell; gy += cell) {
          const shade = 120 + Math.floor(Math.random() * 90);
          ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
          ctx.fillRect(gx, gy, cell, cell);
        }
      }
    }
    ctx.restore();
  }

  function bindCanvasDrawing(bubble, canvas) {
    if (canvas._drawBound) return;
    canvas._drawBound = true;
    let drawing = false;
    let lastX = 0, lastY = 0;

    const pos = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || !state.editTool || state.editBubble !== bubble) return;
      e.preventDefault();
      e.stopPropagation();
      pushUndo(bubble);
      drawing = true;
      const p = pos(e);
      lastX = p.x; lastY = p.y;
      drawToolSegment(canvas.getContext('2d'), state.editTool, p.x, p.y, p.x + 0.1, p.y + 0.1);
    });

    canvas.addEventListener('mousemove', (e) => {
      if (!drawing) return;
      const p = pos(e);
      drawToolSegment(canvas.getContext('2d'), state.editTool, lastX, lastY, p.x, p.y);
      lastX = p.x; lastY = p.y;
    });

    document.addEventListener('mouseup', () => { drawing = false; });
  }

  /** 将贴图（标题 + 内容 + 标注）合成为 PNG 画布 */
  function renderBubblePng(bubble) {
    const body = bubble.querySelector('.ai-bubble-body');
    const text = body.innerText.trim();
    const canvas = bubble.querySelector('.ai-bubble-canvas');
    const dpr = 2;
    const pad = 20;
    const headH = 44;
    const width = Math.max(300, Math.ceil(bubble.getBoundingClientRect().width));
    const bodyFont = Number(bubble.dataset.fontSize) || 14;
    const lineH = Math.round(bodyFont * 1.7);
    const lines = text.split('\n').flatMap((line) => wrapText(line, width - pad * 2, bodyFont));
    const bodyH = Math.max(80, lines.length * lineH + pad * 2);
    const height = headH + bodyH;

    const out = document.createElement('canvas');
    out.width = width * dpr;
    out.height = height * dpr;
    const ctx = out.getContext('2d');
    ctx.scale(dpr, dpr);

    // 背景
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    // 标题栏
    const grad = ctx.createLinearGradient(0, 0, width, headH);
    grad.addColorStop(0, '#5b6cff');
    grad.addColorStop(1, '#8a5bff');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, headH);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    const title = (bubble.querySelector('.ai-bubble-title')?.textContent || 'AI 翻译').trim();
    ctx.fillText(`${title} · 译见`, pad, 28);

    // 正文文字（跟随贴图字号）
    ctx.fillStyle = '#1f2330';
    ctx.font = `${bodyFont}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
    lines.forEach((line, i) => ctx.fillText(line, pad, headH + pad + bodyFont + i * lineH));

    // 叠加标注画布
    if (canvas && canvas.width) {
      ctx.drawImage(canvas, 0, headH, width, bodyH);
    }
    return out;
  }

  /** 将贴图合成 PNG 并下载（仅贴图支持） */
  async function saveBubbleAsPng(bubble) {
    if (!bubble.classList.contains('pinned')) {
      showToast('仅贴图支持另存为', 'warn');
      return { ok: false, error: '仅贴图支持另存为' };
    }
    const out = renderBubblePng(bubble);
    const link = document.createElement('a');
    link.download = `ai-translate-${Date.now()}.png`;
    link.href = out.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast('已另存为 PNG 图片', 'success');
    return { ok: true, width: out.width, height: out.height };
  }

  /** 将贴图合成 PNG 并复制到剪贴板（仅贴图支持，粘贴即可得到图片） */
  async function copyBubbleAsPng(bubble) {
    if (!bubble.classList.contains('pinned')) {
      showToast('仅贴图支持复制图片', 'warn');
      return { ok: false, error: '仅贴图支持复制图片' };
    }
    const out = renderBubblePng(bubble);
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof ClipboardItem === 'undefined') {
        throw new Error('当前环境不支持写入图片剪贴板');
      }
      const blob = await new Promise((resolve, reject) => {
        out.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 生成失败'))), 'image/png');
      });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showToast('已复制为 PNG 图片，可直接粘贴', 'success');
      return { ok: true, width: out.width, height: out.height };
    } catch (err) {
      const message = err?.message || String(err);
      showToast(`复制图片失败：${message}，可改用「另存为」`, 'error');
      return { ok: false, error: message };
    }
  }

  function wrapText(text, maxWidth, fontSize = 14) {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
    const out = [];
    let line = '';
    for (const ch of text) {
      if (ctx.measureText(line + ch).width > maxWidth && line) {
        out.push(line);
        line = ch;
      } else {
        line += ch;
      }
    }
    if (line) out.push(line);
    return out.length ? out : [''];
  }

  function showEditMenu(bubble, x, y) {
    closeEditMenu();
    const canvas = ensureCanvas(bubble);
    bindCanvasDrawing(bubble, canvas);

    const menu = document.createElement('div');
    menu.id = 'ai-edit-menu';
    menu.className = 'ai-translate-ignore';
    menu.innerHTML = `
      <div class="ai-edit-menu-title">贴图编辑</div>
      <div class="ai-edit-tools">
        ${EDIT_TOOLS.map((t) => `<button class="ai-edit-tool-btn" data-tool="${t.id}" title="${t.desc}">${t.label}</button>`).join('')}
      </div>
      <div class="ai-edit-actions">
        <button class="ai-edit-act" data-act="undo">↩ 撤销</button>
        <button class="ai-edit-act" data-act="clear">🗑 清空标注</button>
        <button class="ai-edit-act" data-act="text">✎ 编辑文字</button>
        ${bubble.classList.contains('pinned') ? '<button class="ai-edit-act" data-act="copy-image">📋 复制图片</button>' : ''}
        ${bubble.classList.contains('pinned') ? '<button class="ai-edit-act" data-act="save">💾 另存为</button>' : ''}
        ${bubble.classList.contains('pinned') ? `
        <button class="ai-edit-act" data-act="unpin">📌 取消贴图</button>
        <button class="ai-edit-act danger" data-act="close">✕ 关闭贴图</button>` : ''}
        <button class="ai-edit-act primary" data-act="done">✓ 完成</button>
      </div>`;

    menu.style.left = `${Math.max(8, Math.min(x, document.documentElement.clientWidth - 270))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, document.documentElement.clientHeight - 260))}px`;
    document.body.appendChild(menu);
    state.editMenu = menu;

    menu.querySelectorAll('.ai-edit-tool-btn').forEach((btn) => {
      btn.onclick = () => setEditTool(bubble, btn.dataset.tool);
    });
    menu.querySelector('[data-act="undo"]').onclick = () => undoEdit(bubble);
    menu.querySelector('[data-act="clear"]').onclick = () => clearEdit(bubble);
    menu.querySelector('[data-act="text"]').onclick = () => {
      const body = bubble.querySelector('.ai-bubble-body');
      body.contentEditable = 'true';
      body.focus();
      closeEditMenu();
      showToast('可直接修改译文文字，点击空白处结束', 'success');
    };
    // 只有贴图（已固定）才允许复制图片与另存为
    menu.querySelector('[data-act="copy-image"]')?.addEventListener('click', () => {
      copyBubbleAsPng(bubble);
      closeEditMenu();
    });
    menu.querySelector('[data-act="save"]')?.addEventListener('click', () => {
      saveBubbleAsPng(bubble);
      closeEditMenu();
    });
    menu.querySelector('[data-act="unpin"]')?.addEventListener('click', () => {
      bubble._unpinBubble?.();
      exitEditMode();
    });
    menu.querySelector('[data-act="close"]')?.addEventListener('click', () => {
      bubble._removeBubble?.();
      exitEditMode();
    });
    menu.querySelector('[data-act="done"]').onclick = exitEditMode;
  }

  document.addEventListener('contextmenu', (e) => {
    const bubble = e.target.closest?.('.ai-bubble');
    if (!bubble) {
      closeEditMenu();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    showEditMenu(bubble, e.clientX, e.clientY);
  });

  document.addEventListener('mousedown', (e) => {
    if (state.selectBar && !e.target.closest?.('#ai-select-bar')) closeSelectBar();
    if (state.editMenu && !e.target.closest?.('#ai-edit-menu') && !e.target.closest?.('.ai-bubble')) {
      exitEditMode();
    }
    // 结束文字编辑
    const body = e.target.closest?.('.ai-bubble-body');
    if (!body && state.editBubble) {
      const editable = state.editBubble.querySelector('.ai-bubble-body[contenteditable="true"]');
      if (editable) editable.contentEditable = 'false';
    }
  });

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
  document.addEventListener('scroll', closeSelectBar, true);
  window.addEventListener('resize', closeSelectBar);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSelectBar();
  });

  window.__aiTranslator = {
    translatePage, restorePage, summarizePage,
    doSelectionTranslate, doSelectionSearch, pinSelectionText, copySelectedText,
    saveBubbleAsPng, copyBubbleAsPng
  };
})();
