# 译见 · AI 翻译助手

> 一款简洁强大的 Chrome AI 翻译插件：全页面翻译、选区操作条（AI 搜索 / 复制 / 翻译 / 贴图）、贴图固定与标注、网页总结，兼容 OpenAI 协议，支持中英互译。

[![Chrome Extension](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://chrome.google.com)
[![OpenAI Compatible](https://img.shields.io/badge/API-OpenAI%20Compatible-5b6cff)](https://platform.openai.com/docs/api-reference/chat)
[![License: MIT](https://img.shields.io/badge/License-MIT-16a06a)](#许可证)

---

## 产品介绍

**译见**是一款基于 Manifest V3 的浏览器翻译插件。它把 AI 翻译能力直接带进你的阅读流程：整页阅读、随手查词、快速提炼长文，都能在一个插件里完成。

- **自带 AI，不依赖第三方中转**：填入你自己的 BaseUrl 与 API Key，请求直接发往你配置的 AI 服务
- **协议通用**：兼容 OpenAI Chat Completions 协议，可接入 DeepSeek、OpenAI 或其他兼容服务
- **轻量简洁**：无外部前端依赖，界面清爽，交互直接

---

## 核心功能

### 🌐 全页面翻译

一键翻译当前网页，保留原有排版与 DOM 结构，支持批量分段处理与一键恢复原文。

- 自动跳过脚本、样式、代码与隐藏元素
- 批量请求，长文也能快速呈现
- 随时「恢复原文」对照阅读

### ⚡ 选区操作条与贴图

在页面上选中任意文字，会先弹出四合一操作条：**AI 搜索、复制、翻译、贴图**。只有「翻译」与「AI 搜索」会调用 AI 消耗 Token；「复制」与「贴图」完全本地完成，**0 Token 消耗**。

- **AI 搜索**：围绕选中文字给出解释、背景与延伸，结果展示在气泡中
- **复制**：一键复制选中文字，不调用 AI
- **翻译**：调用 AI 翻译选中文字，浮动气泡显示译文，支持复制、重试，点右上角 📌 可把译文贴到页面上（只显示译文内容）
- **贴图**：直接把选中文字固定为便签，不调用 AI；若当前已有同文本的译文 / 搜索结果气泡，则直接复用该气泡贴图，不重复请求
- 贴图固定后只显示内容，可直接拖动、滚轮调透明度（20%–100%）
- 右击贴图可标注（荧光标记、下划线、马赛克、自由画笔、橡皮擦、撤销、清空、编辑文字），选好工具后菜单自动隐藏，再次右击唤出
- **仅贴图（已固定）**的右键菜单提供「📋 复制图片」与「💾 另存为」：
  - 复制图片：把贴图文字 + 标注合成为 **PNG 图片** 写入剪贴板，Ctrl+V / ⌘V 即可粘贴到聊天窗口、文档或笔记
  - 另存为：将贴图合成为高清 PNG 文件下载；未贴图的临时气泡不提供这两个入口

### 📝 网页总结

自动提取正文要点，生成结构化摘要，帮你快速读懂长篇报道或技术文章。

- 优先提取 `article` / `main` 正文区域
- 输出 3–6 条要点 + 一句话概览
- 右侧浮层展示，可一键复制

### 更多能力

| 能力 | 说明 |
| --- | --- |
| AI 搜索 | 选中文字后让 AI 搜索并解释，适合快速了解概念与背景 |
| 中英互译 | 自动识别源语言并切换目标语言，也可手动指定「自动 / 中文 / 英文」 |
| 管理面板 | 集中管理 API 配置、语言设置、翻译历史与 Token 消耗统计 |
| 隐私可控 | 配置仅保存在本地浏览器，不上传至任何第三方服务器 |
| 右键菜单 | 划词翻译、总结此网页快捷入口 |

---

## 安装步骤

1. 下载或克隆本项目到本地：

   ```bash
   git clone https://github.com/wpb1107187868-debug/ai-translator-extension.git
   cd ai-translator-extension
   ```

2. 打开 Chrome 浏览器，在地址栏输入 `chrome://extensions` 并回车。
3. 开启右上角的 **开发者模式**。
4. 点击 **加载已解压的扩展程序**，选择项目根目录（包含 `manifest.json` 的文件夹）。
5. 点击工具栏中的插件图标，填入配置：

   | 配置项 | 示例 |
   | --- | --- |
   | BaseUrl | `https://api.deepseek.com` |
   | API Key | 你自己的密钥（如 `sk-...`） |
   | 模型 | `deepseek-v4-flash` |
   | 源语言 / 目标语言 | 自动 / 简体中文 / 英文 |

6. 点击 **测试连接** 验证配置，出现「连接成功」即可开始使用。

> 适用于 Chrome 及 Chromium 内核浏览器（如 Edge）。也可用其他兼容 OpenAI 协议的服务，BaseUrl 会自动补全 `/v1/chat/completions`（若已包含 `/v1` 或完整端点则不会重复拼接）。

---

## 使用说明

| 操作 | 方式 |
| --- | --- |
| 翻译整页 | 点击插件图标 →「翻译本页」 |
| 恢复原文 | 点击插件图标 →「恢复原文」 |
| 选区操作条 | 在网页上选中文字，弹出「AI 搜索 / 复制 / 翻译 / 贴图」操作条；Esc 或点击空白处收起 |
| AI 搜索 | 选中文字 → 操作条点「AI 搜索」，气泡中查看解答（会调用 AI） |
| 复制选中文字 | 选中文字 → 操作条点「复制」，不调用 AI |
| 划词翻译 | 选中文字 → 操作条点「翻译」，浮动气泡显示译文（会调用 AI） |
| 贴图 | 选中文字 → 操作条点「贴图」直接固定原文；或译文气泡右上角 📌 固定译文。均不额外调用 AI |
| 复制图片 / 另存为 | 仅贴图支持：右击已固定的贴图 →「📋 复制图片」（PNG 写入剪贴板）或「💾 另存为」PNG 文件 |
| 总结网页 | 点击插件图标 →「总结网页」，或右键「总结此网页」 |
| 管理面板 | 点击插件图标 →「管理面板」，或右键扩展图标 →「选项」 |

### 管理面板

- **配置**：BaseUrl、API Key、模型、测试连接
- **语言**：源语言与目标语言独立切换
- **翻译历史**：按类型（划词 / 全页 / 总结 / AI 搜索）查看与过滤，支持一键清空，最多保留 300 条
- **Token 统计**：总调用次数、Prompt / Completion / 总 Token、累计翻译字数，以及按功能与按模型的分布

---

## 项目结构

```text
.
├── manifest.json          # Manifest V3 配置
├── background.js          # Service Worker：配置存储、消息路由、历史与统计
├── content.js             # 页面脚本：全页翻译 / 选区操作条 / 划词翻译与 AI 搜索 / 贴图 / 网页总结
├── content.css            # 注入页面的 UI 样式
├── popup.html/css/js      # 工具栏弹窗配置页
├── dashboard.html/css/js  # 管理面板（配置 / 历史 / Token 统计）
├── lib/
│   ├── core.js            # URL 归一化、语言检测、提示词与响应解析
│   ├── api.js             # OpenAI 协议客户端，批量翻译与 usage 统计
│   └── history.js         # 翻译历史与 Token 统计存储
├── icons/                 # 插件图标
├── docs/                  # 官方宣传网站（静态，响应式；assets/ 为真实效果图）
├── test/                  # 单元测试、API 集成测试、浏览器端到端测试
└── package.json
```

---

## 本地开发与测试

```bash
npm install
npm test
```

测试分为四部分：

- `test/core.test.mjs`：核心纯函数单元测试
- `test/history.test.mjs`：历史与统计单元测试
- `test/api.test.mjs`：真实 API 集成测试（需提供密钥）
- `test/browser.test.mjs`：真实 Chrome 端到端测试（需提供密钥）

此外 `npm test` 还会依次运行 6 个真实 Chrome 交互校验脚本（本地假 API，不消耗 Token）：

- `test/select-bar-check.mjs`：选区操作条、复制/贴图 0 次 AI 调用、仅贴图可另存为、AI 搜索
- `test/pin-check.mjs`：贴图固定、仅显示译文、拖动、新划词共存、取消贴图与关闭
- `test/opacity-check.mjs`：滚轮调透明度（20%–100%）与页面不误滚
- `test/edit-check.mjs`：右键标注工具、选工具隐藏菜单、撤销、清空、改文字
- `test/save-check.mjs`：贴图另存为 PNG，并校验导出图片包含标注
- `test/copy-image-check.mjs`：贴图右键「复制图片」，校验剪贴板为 `image/png` 且包含标注；未贴图气泡不提供入口

联网测试通过环境变量读取配置，避免把密钥提交进仓库：

```bash
AI_BASE_URL=https://api.deepseek.com \
AI_API_KEY=你的密钥 \
AI_MODEL=deepseek-v4-flash \
npm test
```

不提供 `AI_API_KEY` 时，联网测试会自动跳过，单元测试仍可正常运行。

---

## 隐私与安全

- API Key 与配置仅保存在本机 `chrome.storage.sync`，不会上传到任何第三方服务器
- 翻译与总结请求由插件直接发送给你配置的 AI 服务
- 翻译历史与 Token 统计保存在本机 `chrome.storage.local`，可随时在管理面板清空
- 仓库中的 `test/test-config.json` 已被 `.gitignore` 排除，仅保留占位示例文件 `test/test-config.example.json`

---

## 常见问题

**Q：插件免费吗？**
A：插件完全免费。翻译调用使用你自己的 AI 服务密钥，只需向对应服务商支付正常的 API 费用。

**Q：为什么提示「连接失败」？**
A：请检查 BaseUrl、API Key、模型名是否正确，以及所用服务是否支持 OpenAI Chat Completions 协议；可先在管理面板点击「测试连接」排查。

**Q：支持哪些语言？**
A：当前重点支持中文与英文互译。源语言与目标语言均可在 popup 或管理面板中切换。

**Q：可以在 chrome:// 等内置页面使用吗？**
A：浏览器限制扩展脚本注入内置页面，请在普通网页（http/https）中使用。

**Q：选中文字就弹操作条，会不会浪费 Token？**
A：不会。选中文字只显示操作条，不会自动调用 AI；点「复制」或「贴图」完全不消耗 Token，只有点「翻译」或「AI 搜索」才会请求模型。已有同文本结果时再点贴图会直接复用，不重复调用。

**Q：「复制图片」复制出来是什么格式？**
A：右击已固定的贴图（或译文气泡点 📌 固定后）选择「📋 复制图片」，会生成一张 PNG 图片写入剪贴板，直接粘贴到微信、文档或笔记即可；标注也会一并合成进去，格式与「另存为」的 PNG 一致。

---

## 许可证

MIT License · 自由使用、修改与分发，请保留版权声明。
