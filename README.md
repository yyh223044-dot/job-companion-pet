# AI 求职桌宠

Windows 桌面常驻的求职工位搭子：透明 Live2D 桌宠待机；对照本地求职画像做流式对话与 JD 匹配；一键记投递。数据默认落在本机，API Key 由用户在设置中填写，**不会打进安装包**。

## 界面预览

桌宠在上方，面板在下方。截图背景为透明。图中角色是官方样例雫，说明见下方[素材声明](#素材声明)。

| 对话 | 贴 JD 匹配 |
| --- | --- |
| <img src="./docs/screenshots/chat-panel.png" alt="对话界面：桌宠雫在上方，下方是对话面板" width="270" /> | <img src="./docs/screenshots/jd-match.png" alt="贴 JD 匹配：桌宠雫在上方，下方是贴 JD 匹配弹窗" width="270" /> |

## 核心特性

- **桌宠本体**：透明无边框置顶窗、拖拽、贴边收纳、鼠标穿透、系统托盘、Live2D（官方样例雫）
- **求职画像**：手填；上传 PDF / DOCX / TXT 本地解析后生成可编辑草案
- **流式对话**：主进程代理 OpenAI 兼容接口，渲染进程解析 SSE（规避 CORS / CSP）
- **贴 JD 匹配**：粘贴 JD → 结构化匹配结果（分数 / 结论 / 匹配点 / 缺失项 / 建议）→ 可编辑公司岗位后「已投递」
- **轻量投递**：本地列表回看与删除；托盘 / 设置可见已投数量（不做完整看板与 CSV）

## 技术架构

```text
┌─────────────────────────────────────────────────────────┐
│  渲染进程（src/） Vue 3 + Pinia                          │
│  PetAvatar / ChatPanel / JdMatchModal / ProfileModal    │
│  domain/（画像解析、JD 匹配、Prompt）                      │
└───────────────────────┬─────────────────────────────────┘
                        │  仅经 preload 白名单 IPC
┌───────────────────────▼─────────────────────────────────┐
│  preload（electron/preload）                             │
│  contextBridge → window.api（get/update settings 等）     │
└───────────────────────┬─────────────────────────────────┘
                        │
┌───────────────────────▼─────────────────────────────────┐
│  主进程（electron/main）                                  │
│  BrowserWindow / Tray / 贴边与穿透                        │
│  chat-proxy：流式 / 非流式 AI 请求                         │
│  store.ts → app.getPath('userData')/data/app-data.json  │
└─────────────────────────────────────────────────────────┘
```

红线：渲染进程不直接调用 Node API；密钥与业务数据只经主进程读写 `userData`。

## 环境要求

- Node.js 20+
- pnpm 9+（仓库锁定 `packageManager`）
- Windows 10/11 x64（MVP 目标平台）

## 本地启动

```bash
pnpm install
pnpm dev
```

首次使用：托盘或面板打开 **设置**，填写 OpenAI 兼容的 `baseURL` / `apiKey` / `model`（例如 DeepSeek），再完善求职画像。

其它常用命令：

```bash
pnpm typecheck   # 主进程 + 渲染进程类型检查
pnpm lint
pnpm start       # 预览已构建产物（需先 build）
```

## 打包命令

配置文件：[electron-builder.yml](./electron-builder.yml)

| 命令 | 产物 |
|------|------|
| `pnpm run build:unpack` | 免安装目录 `release/win-unpacked/`（冒烟最快） |
| `pnpm run build:win` | NSIS 安装包 + 免安装目录 → `release/` |
| `pnpm run build:win:safe` | 同上，产物写到 `C:\temp\ai-job-pet-release`（规避工作区内文件锁） |

安装包示例名：`AI 求职桌宠-0.1.0-setup.exe`  
可执行文件名：`AI-Job-Pet.exe`（快捷方式显示名为「AI 求职桌宠」）

若 `release/` 下出现 `EPERM` / `EBUSY`（常见于杀毒占用刚解压的 Electron），请改用 `pnpm run build:win:safe`，或先关掉对项目目录的实时扫描后重试。

静态资源约定：

- Live2D：`src/public/live2d/**` → 构建进 `out/renderer/live2d/**` 并随 asar 打包
- pdfjs worker：由 Vite 把 `pdf.worker.min.mjs` 打进 `out/renderer/assets/`
- 应用图标：`build/icon.ico`（安装包 / 快捷方式）；托盘用 `resources/icon.png`

## 数据与安全

| 项 | 说明 |
|----|------|
| 持久化路径 | `%APPDATA%\job-companion-pet\data\app-data.json`（`app.getPath('userData')`） |
| API Key | 仅用户设置后写入上述 JSON / 本机 localStorage 备选；默认空字符串；`.env*` 已排除出包 |
| 简历 | 渲染进程本地解析，原文不上传（仅当用户触发 AI 画像抽取时发送抽取文本） |

## 打包后建议自测

1. 安装或直接运行 `dist/win-unpacked/AI-Job-Pet.exe` 能启动
2. 透明窗 + Live2D 雫模型正常；贴边收纳 / 托盘显示隐藏可用
3. 设置中填写 Key 后流式对话有回复
4. 上传 PDF 简历能出画像草案（不依赖外网 CDN）
5. 贴 JD 匹配出分并可「已投递」；重启后投递条数仍在
6. 用解压/安装目录全文搜索，确认没有本机真实 `sk-` 密钥被打进包

## 明确未做（本期跳过）

- 今日目标打卡、完整投递看板状态机、CSV 导出、场景话术气泡
- 开机自启、云同步、自动投递

## 素材声明

本作品的角色使用官方样例雫（しずく），属于 Live2D 原创角色。角色名字和设定保持不变。

本作品のキャラクターには株式会社Live2Dの著作物であるサンプルデータが株式会社Live2Dの定める規約に従って用いられています。本作品は制作者の完全な自己の裁量で制作されています。

## 开源说明

本仓库公开的是本项目自己编写的代码，使用 [MIT](./LICENSE) 许可证。

以下文件不包含在仓库中，也不适用 MIT 许可证：

- 官方样例雫的模型：`src/public/live2d/shizuku/`
- 雫的说明文件：`src/public/live2d/Shizuku-ReadMe.txt`
- Live2D Cubism Core：`src/public/live2d/live2dcubismcore.min.js`
- Cubism 2 运行库：`src/public/live2d/cubism2-runtime.js`
- 用雫制作的图标：`build/icon.ico`、`build/icon.png`、`build/icon.icns`、`resources/icon.png`

克隆后要显示雫，需要自行准备这些文件：

1. 从 [Live2D 官方样例：しずく](https://www.live2d.com/learn/sample/shizuku/) 下载雫，把其中 runtime 目录的内容放到 `src/public/live2d/shizuku/`，并把随附说明放到 `src/public/live2d/Shizuku-ReadMe.txt`。
2. 从 [Cubism SDK for Web](https://www.live2d.com/download/cubism-sdk/download-web/) 下载 SDK，把 `Core` 目录中的 `live2dcubismcore.min.js` 放到 `src/public/live2d/live2dcubismcore.min.js`。
3. `cubism2-runtime.js` 是 Cubism 2.1 运行库。公开仓库不附带它，请自行准备后放到 `src/public/live2d/cubism2-runtime.js`。
4. 图标请自行放到 `build/icon.ico`、`build/icon.png`、`build/icon.icns` 和 `resources/icon.png`。缺少这些文件时，应用仍可启动，但安装包、窗口和托盘不会使用现在的雫图标。

使用雫时，角色名字和设定保持不变，并保留上面的素材声明。
