# 技术栈选型（MVP）

| 项 | 内容 |
|----|------|
| 关联需求 | [PRD-MVP.md](./PRD-MVP.md) |
| 状态 | **已选定** |
| 日期 | 2026-03-08 |

---

## 1. 选型约束（来自 PRD）

- Windows 优先：透明无边框窗、置顶、贴边、托盘
- 长期待机：尽量控制占用（Electron 可接受，注意别开多余窗口/重动画）
- 本地数据：画像、投递、目标
- 简历解析：PDF / DOCX / TXT，默认本地
- JD 匹配、画像抽取需可替换（先规则，后可接模型）
- **无**通用聊天；UI 以小窗 + 面板为主
- **团队熟悉 Electron** → 优先降低窗体与工程风险

---

## 2. 决议

**采用：Electron + Vue 3 + TypeScript + Vite + Pinia**

| 层 | 技术 | 说明 |
|----|------|------|
| 桌面壳 | **Electron**（建议最新稳定版） | 无边框透明窗、`alwaysOnTop`、tray、多窗口成熟 |
| 构建 | **electron-vite** 或 Vite + electron-builder | 熟悉即可，推荐 electron-vite 减少样板 |
| 前端 | **Vue 3 + TypeScript** | Composition API |
| 状态 | **Pinia** | 画像 / 投递 / 目标 / 设置 |
| 样式 | CSS 变量 + 轻量自研 | 宠物层透明；面板实底 |
| 持久化 | **better-sqlite3** 或首期 **JSON 文件**（`electron-store`） | 投递量大用 SQLite；想更快上线可先 JSON |
| 简历 TXT | `fs` 读文本 | |
| 简历 DOCX | `mammoth` 抽纯文本 | |
| 简历 PDF | `pdf-parse` 等；扫描件失败则提示手填 | |
| 打包 | electron-builder（NSIS） | Windows 安装包 |

**不采用本期：** Tauri（作为远期可选优化，非 MVP 路径）

---

## 3. 窗口策略

| 窗口 | 用途 |
|------|------|
| **Pet** | 小、`transparent: true`、`frame: false`、可 `alwaysOnTop`、可拖拽/贴边 |
| **Panel** | 普通有底面板：今日 / 贴 JD / 投递 / 画像 / 设置 |
| **Tray** | 显示隐藏宠物、打开面板、退出 |

主进程只负责窗口生命周期、托盘、文件对话框与磁盘 IO；业务规则放渲染进程 `domain/`（或 preload 暴露的有限 API）。

---

## 4. 领域模块（与壳无关，便于以后换实现）

```
src/
  domain/
    profile/       # 画像类型、校验
    resume/        # 文本 → 画像草案
    jd-match/      # JD + 画像 → MatchResult
    poke/          # 人设词库 + 情境 + 冷却
    applications/  # 投递状态机
    goals/         # 今日目标
  pet/
    state-machine.ts
```

| 模块 | MVP | 替换点 |
|------|-----|--------|
| `resumeToProfile` | 规则/启发式 | 日后 LLM，同 I/O |
| `matchJd` | 规则打分 | 同上 |
| `pokeLine` | JSON 词库 | 增人设包即可 |

---

## 5. 工程结构（建议）

```
/
  docs/
    PRD-MVP.md
    TECH-STACK.md
  electron/          # main + preload（若用 electron-vite 则按其约定）
  src/               # Vue 渲染进程
    pet/
    panel/
    domain/
    shared/
  package.json
  README.md
```

---

## 6. 风险与缓解

| 风险 | 缓解 |
|------|------|
| 常驻内存偏高 | 单宠物窗 + 面板按需创建/隐藏；控制动画与 DevTools |
| 透明窗点击穿透 | 需要时用 `setIgnoreMouseEvents`；拖拽区域与可点区域分开 |
| PDF 无文字层 | 提示换 DOCX/TXT 或手填；MVP 不做 OCR |
| native 模块（better-sqlite3） | 配好 electron 重建；或首期改用 `electron-store` 避坑 |

---

## 7. 修订记录

| 版本 | 日期 | 说明 |
|------|------|------|
| v1.0 | 2026-03-08 | 初稿推荐 Tauri |
| v1.1 | 2026-03-08 | **改为 Electron**（团队熟悉度优先） |
