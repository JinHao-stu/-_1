# COISLE 共屿

本地优先的学习与科研 Agent。一个输入框展开为完整工作台，把模型对话、课程与教学、文献研究、笔记画布、闪卡复习、长期记忆、专家团和任务自动执行接入同一条学习链路。

> **云端入口**：<https://coisle-3b1z9etuvpl.qoder.zone>
>
> 站点已发布，但需要登录 Qoder 后才能进入工作台；它不是匿名公开站点。云端数据按账号隔离，本地数据与云端数据相互独立。

当前功能迭代为 **V13.2（2026-11-30）**。COISLE 不内置第三方遥测；模型对话、文献检索、网页读取和语音转写会按实际操作发送到对应外部服务。

## 快速开始

### 云端版

1. 打开 <https://coisle-3b1z9etuvpl.qoder.zone>。
2. 使用 Qoder 账号登录。
3. 进入工作台后，在模型设置中添加自己的 OpenAI 兼容、Anthropic、Gemini、DeepSeek、OpenRouter、Ollama 或自定义模型；如果站长已启用站点公共 API，也可使用公共配置。
4. 语音输入需要可用的麦克风权限，以及单独配置 OpenAI 兼容的 `/audio/transcriptions` 端点。

### 本地版

**双击启动**

```bash
coisle/start.command
```

首次会自动安装依赖、构建前端并打开 `http://127.0.0.1:8787`。

**终端运行**

```bash
cd coisle
./dev.command        # 开发：Vite + 本地 API，热更新
# 或
./start.command      # 生产：构建并由本地服务直接托管
```

手动等价命令：

```bash
cd coisle
export PATH="$PWD/.tools/node/bin:$PATH"
npm run dev:web
# 另一个终端运行本地 API
npm run dev:api
# 或构建后启动生产服务
npm run build
npm --prefix app start
```

项目内 `.tools/node` 提供 Node 22；使用系统 Node 时，需要 **20.19+（20.x）或 22.12+**。

## 云端架构

- **前端**：`app/` 为 React + Vite 应用，生产构建输出到 `app/dist`。
- **后端**：`functions/index.ts` 是 Qoder Sites Deno Edge Function 入口，`functions/routes.mjs` 是统一路由层。
- **存储**：Postgres 表 `app.coisle_docs` 按 `owner_id + doc_key` 保存 JSONB 文档；`app.coisle_api_usage` 单独记录公共 API 用量。结构见 `schema.sql`。
- **鉴权**：`GET /api/health` 与 `GET /api/openapi` 公开；其余接口须通过 Qoder 会话鉴权。数据隔离由服务端按 `owner_id` 执行，当前 schema 未启用数据库 RLS。
- **前端接入**：非 localhost 域名或带 `?cloud` 参数时，前端请求 `/functions/v1/app`；本地模式使用同路径的 Node 服务。
- **站点公共 API**：优先读取站点 Secrets，未配置时可由站长在管理页写入数据库。公共配置被站长认领后仅站长可修改，并支持启用开关、请求量/Token 配额和用量统计。
- **密钥边界**：模型 Key 与公共 API Key 只保存在服务端，前端读取时脱敏。

### 云端能力边界

- 本地目录选择与 Finder 定位不适用于云端；云端笔记写入账号文档，不直接连接本机 Obsidian vault。
- 文件提取支持文本与 Markdown；DOCX 在浏览器本地解析，云端 PDF 解析尚未完成。
- 语音转写仅支持 OpenAI 兼容端点，默认模型 `whisper-1`；音频在内存中转发，不写入云端文档，单次上限 12MB，上游请求超时 60 秒。
- MCP 支持远程 HTTP/SSE；云端与本地服务端都不执行 stdio 命令，并阻止访问私网、本地回环和元数据地址。
- 站内分享链接把摘要编码进 URL，打开后可导入协作内容；这不等于多人实时共同编辑。

## 第一次使用

1. 登录云端或启动本地版，跳过品牌动画后输入问题，或点击「直接进入」。
2. 提交问题后，输入框展开为工作台，问题自动带入对话。
3. 打开模型选择器 →「管理模型与 API」→「添加配置」，填写 Base URL、API Key 和模型名，测试连接后保存。
4. 没有可用模型时，界面会明确显示「未配置模型」，不会伪造回答；文献检索、笔记、画布、闪卡和专注等不依赖模型的能力仍可使用。
5. 如需语音输入，在设置中指定转写配置；浏览器原生语音识别不可用时，会回退到录音并调用 `/api/transcribe`。

本地模型配置写入 `data/config.json`（权限 `0600`）；云端配置写入账号文档，接口返回时脱敏。

## 核心能力

| 工作区 | 能做什么 |
|---|---|
| **对话与 Agent** | 流式回答、真实推理片段、计划确认、对话分枝与恢复、停止接管；消息可记住、存为笔记或沉淀为技能 |
| **全局大总管与专家团** | 唯一全局调度入口查看所有团队与 Bot，按问题派单、收回结果并生成回执；团队和 Bot 拥有独立模型、指令、技能、插件与 MCP 沙箱 |
| **SuperAgent 任务模式** | 批量待办进入计划，检索、读页、模型判断、自动追问并连续执行 2–4 轮；实时显示步骤、来源与当前轮次，可随时停止 |
| **课程与教学** | 从零基础契约生成课程；先猜笨办法、再讲定义与推导；老师根据最近表现识别回避、挫败和正反馈，调整引导姿态；交互实验前置 |
| **学习空间** | 知栖生成宫殿，把主题写成带画面的房间、笔记与闪卡；无限里程碑按真实学习行为持续解锁；支持主动回忆、掌握度与长期记忆等系列 |
| **文献与联网研究** | Crossref、OpenAlex、Semantic Scholar、arXiv 多库检索与去重；站内搜索、网页读取、AI 伴读、证据表、分歧与缺口分析 |
| **笔记与画布** | 标准 Markdown、`[[双链]]`、反向链接、标签、frontmatter、实时预览与分屏；知识图谱、Excalidraw、可自由编辑的 Mermaid（21 类图形）与多文档画布 |
| **闪卡与复习** | 手写或 AI 生成闪卡、SM-2 调度、四档评分、滑动评分、热力图、记得率与成就墙 |
| **记忆与成长** | 四层记忆、记忆保险箱、学习回执、梦境双概念联想、种子转笔记/项目、承诺等级与每周回检 |
| **交互实验室** | 可调参数实验、SVG 模拟、交互图表、沙箱 HTML，以及 2048、汉诺塔、Nim、生命游戏等带来源与概念映射的开源游戏 |
| **技能、插件与 MCP** | 技能/插件导入导出与市场发现；远程 MCP Server 目录、工具调用与按 Bot 隔离；不执行仓库代码或 stdio 命令 |
| **个人工作台** | 个人主页与真实能力标签、专注计时、本机提醒、多源音乐与视频伴看、全局 AI 历史、站内分享和主题设置 |

## 本地优先与安全

```text
coisle/data/
├── config.json          # 模型配置与密钥（本机，0600）
├── vault/               # 默认 Obsidian 兼容笔记库
├── cards.json           # 闪卡与复习记录
├── conversations.json   # 对话
├── memory.json          # 记忆
├── skills.json          # 自定义技能
├── plugins.json         # 插件包与连接器清单
├── experiences.json     # 经验卡
├── runs.json            # 学习回执 / AgentRun
└── .trash/              # 删除的笔记（可恢复）
```

- 本地服务只监听 `127.0.0.1`，校验 Host、Origin 与 JSON Content-Type；写入采用原子替换，损坏 JSON 会先备份。
- 云端数据存于 Qoder Site Postgres，按 `owner_id` 做应用层隔离；模型 Key 与公共 API Key 只存服务端。
- 对话内容只会发送到你配置的模型服务商；文献检索只向对应文献源发送查询词；网页、MCP 与语音按实际操作访问外部端点。
- 语音音频只在内存中转发，不写入本地 `data/` 或云端文档。
- 出站网页与 MCP 请求会拦截私网、本地回环和元数据地址，降低 SSRF 风险。
- 技能与插件是文本能力包；COISLE 不执行插件、连接器或仓库中的代码，云端也不运行 stdio MCP。
- 本地与云端不是自动双向同步；切换前建议分别备份。

## 开发与验证

```bash
npm run audit    # 仓库同步、密钥/隐私、路由、schema、依赖、构建与测试
npm test         # 云端接口与调度 harness
npm run build    # 构建前端
```

V13.2 验收记录见 [`docs/V13.2-ROUND2.md`](docs/V13.2-ROUND2.md)，包含生成宫殿、无限里程碑、老师状态感知、任务自动循环、全局大总管、对话分枝、Mermaid 与 MCP 入口的验证结果。其他当前设计说明见 [`docs/V13-REQUIREMENTS.md`](docs/V13-REQUIREMENTS.md) 和 [`docs/V13-TEAM-ADMIN.md`](docs/V13-TEAM-ADMIN.md)；`docs/ARCHITECTURE-V5.md` 仅作为历史基线保留。

## 当前状态与限制

- **已落地**：多模型对话、课程与老师状态感知、专家团与独立沙箱、SuperAgent 多轮任务、远程 MCP、联网检索、文献伴读、笔记/图谱/多文档画布、闪卡、四层记忆、生成宫殿、无限里程碑、学习回执、站内分享、Qoder 登录与按账号存储、站点公共 API 与配额、语音转写。
- **仍有限制**：云端 PDF 解析未完成；DOCX 依赖浏览器本地解析；跨站页面内点击受同源策略限制；MCP 仅支持远程 HTTP/SSE；当前没有多人实时共同编辑。
- **版本说明**：功能里程碑使用 V13.2；`/api/health` 的 `version` 字段当前仍返回 `5.99.0`，仓库内不同版本号尚未统一。

## 技术栈

React 18、Vite 8、framer-motion、lucide-react、Mermaid、Excalidraw、KaTeX；本地 Node 服务使用内置 `http`/`fetch`，文件解析使用 `pdf-parse`、`mammoth` 等依赖。云端版为 Deno Edge Function + Qoder Sites + Postgres，路由与调度可由 `dev/cloud-harness.mjs` 在本地验证。
