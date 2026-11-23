# COISLE 共屿 · V5

本地优先的学习与科研 Agent Harness。一个居中的输入框，展开为真实模型对话、多库文献研究、可交互实验、Obsidian 笔记与知识图谱、间隔重复闪卡、可共享/可继承的经验卡，以及可追溯的学习回执。

> 两种形态：**本地版**默认把数据与密钥留在本机；**云端版**部署在 Qoder Site（<https://coisle-3b1z9etuvpl.qoder.zone>），登录 Qoder 后数据按账号存储在站点数据库。两者都没有遥测，也不会把对话转存给第三方。

## 快速开始

**方式一：双击启动**

```
coisle/start.command
```

首次会自动安装依赖、构建前端并打开 `http://127.0.0.1:8787`。

**方式二：终端**

```bash
cd coisle
./dev.command        # 开发：Vite 5173 + API 8787（热更新）
# 或
./start.command      # 生产：构建并由 8787 直接托管
```

手动等价命令（需要先把项目内 Node 放进 PATH）：

```bash
cd coisle
export PATH="$PWD/.tools/node/bin:$PATH"
cd app
npm run dev
# 或 npm run build && npm start
```

> 项目内 `.tools/node` 带了一个 Node 22 运行时；你也可以用自己的 Node 18+。

## 云端版（Qoder Site）

除本地版外，仓库还带一套可部署到 Qoder Sites 的云端实现，已发布为公开站点：<https://coisle-3b1z9etuvpl.qoder.zone>。

- **形态**：`app/dist` 静态前端 + `functions/`（Deno Edge Function，入口 `functions/index.ts`，路由 `functions/routes.mjs`）+ Postgres 表 `app.coisle_docs`（结构见 `schema.sql`）；线上 Function `app` 状态为 published。
- **登录与隔离**：除 `/api/health` 外的接口都先经 `requireUser`，未登录返回 `401 login_required`，界面显示「登录 Qoder」。数据以 `owner_id` 为键按账号隔离，笔记、闪卡、对话、记忆、技能、插件、经验卡、回执与模型配置分别存为 JSON 文档；新账号首次访问自动种子笔记库、闪卡与经验卡。
- **同构 API**：流式对话 `/api/chat`、`/api/ai/json`、语音转写 `/api/transcribe`、模型配置与测试、笔记库、闪卡、经验卡、技能、插件、对话、记忆、学习回执、四库文献检索、链接核验、文件提取、GitHub README 学习均与本地版同路径实现。
- **模型配置**：每位用户可保存自己的模型配置（Key 入库、返回脱敏）；站长还可配置全站「站点公共 API」：优先读站点 Secrets（`COISLE_DEFAULT_API_KEY` / `COISLE_DEFAULT_MODEL` / `COISLE_DEFAULT_BASE_URL` / `COISLE_DEFAULT_TYPE`），否则由站长账号经 `/api/admin/site` 写入数据库。公共 API 被认领后仅站长可改，Secrets 生效时页面内配置锁定。
- **云端差异**：不提供本地目录选择 / Finder 定位（返回 501）；文件提取只支持文本与 Markdown，DOCX 在浏览器本地解析、PDF 待支持；笔记读写走云端文档，不再直连本地 Obsidian vault。
- **前端如何识别**：非 localhost 域名或带 `?cloud` 参数时自动请求 `/functions/v1/app`，登录入口为 `/__qoder_auth/start`（见 `app/src/lib/api.js`）。
- **本地验证云端逻辑**：`./.tools/node/bin/node dev/cloud-harness.mjs`，用内存表模拟 `coisle_docs`，覆盖鉴权、笔记、闪卡、经验、技能、插件、对话、记忆、回执与站点公共 API，当前 24/24 通过。

## 第一次使用

1. 开屏会先播放 COISLE 品牌动画，然后出现一个居中的输入框。直接写下你的问题，或点「直接进入」。
2. 提交后，输入框会以 ScrollExpand 液态光带展开为工作台；问题会自动带入对话输入框。
3. 打开顶部模型选择器 →「管理模型与 API」→「添加配置」。
4. 选一个预设（OpenAI / Anthropic / Gemini / DeepSeek / OpenRouter / Ollama / 自定义），填 Base URL、API Key、模型名，测试连接后保存。
5. 没有 API 时，界面会明确显示「未配置模型」，不会伪造回答；文献检索、交互实验、专注计时、笔记/图谱/闪卡等本地能力仍可使用。

密钥只写入本机 `data/config.json`（权限 600），接口返回时会脱敏。

## 核心能力

| 工作区 | 能做什么 |
|---|---|
| **对话** | 流式回答；真实「思考过程」折叠块（提供商返回推理时才展示）；计划模式先给结构化计划、确认后执行；工具坞添加技能 / 插件 / 文献 / 实验 / 计时；自动检索相关笔记；消息可「记住」「存为笔记」「沉淀为技能」；对话落盘并可恢复 |
| **文献研究** | Crossref + OpenAlex + Semantic Scholar + arXiv 并行检索；跨库合并去重；保留来源标签、DOI、URL、引用数、摘要与证据级别；多库不一致提示；选中结果经确认后保存到「文献」笔记；AI 伴读生成证据表、分歧与缺口 |
| **交互实验** | 内置可调参数的 SVG 实验（中心极限定理、回归、贝叶斯、抛体运动等）与沙箱 HTML 实验；在对话内联展开；模型可通过协议请求实验；先预测再验证 |
| **笔记与图谱** | 读写标准 `.md`；`[[双链]]`、反向链接、标签、frontmatter、实时预览、分屏；重命名自动改写链接；从真实双链生成全局/局部力导向图谱；可连接已有 Obsidian vault |
| **闪卡** | 手写或从笔记 AI 生成；SM-2 调度；翻转复习与四档评分；热力图与记得率；ReflectiveCard 每张卡拥有独特材质；完成后触发成就卡 |
| **经验 Commons** | 从对话/笔记提炼结构化经验卡；脱敏预览；导出/导入经验卡包；对话中按触发信号推荐；只有真实「有帮助」反馈才升级 |
| **学习回执** | 每次真实调用生成 AgentRun：检索了哪些笔记、调用了什么模型、生成了什么、是否失败；可导出 Markdown |
| **插件与技能** | 本地提示包（prompt）与连接器清单（connector manifest）；启用后进入每次请求；JSON 导入/导出；从公开 GitHub 仓库读取 README 作为学习素材，人工审查后保存为草稿；不执行任何仓库代码 |
| **个人主页** | 头像 / 名字 / 简介 / 状态 / 主题色；可拖拽工牌（挂绳随拖动拉伸，松手弹簧回正）；成就卡墙；第一次进入的 Stepper 引导 |

设置里还有：模型与 API、Obsidian 路径、记忆保险箱（Fact / Lesson / Pattern，逐条允许或禁止 AI 引用）、自定义技能、插件与学习、交互偏好、通知、数据目录、高级管理面板（管理员密码，仅当前浏览器会话解锁）。

界面：暖象牙纸 + 深墨 + 玫瑰/琥珀/鼠尾草克制强调；大圆角窗口、白色悬浮侧栏、白色动态岛、Newsreader / Instrument Serif 衬线标题；TechText / SplitText / RotatingText / ScrollExpand / GooeyNav / PillNav / Counter / Lanyard 等动效组件。

## 本地优先与安全

```
coisle/data/
├── config.json          # 模型配置与密钥（本机，0600）
├── vault/               # 默认 Obsidian 兼容笔记库（可换成你已有的 vault）
├── cards.json           # 闪卡 + 复习记录
├── conversations.json   # 对话
├── memory.json          # 记忆
├── skills.json          # 自定义技能
├── plugins.json         # 本地插件包与连接器清单
├── experiences.json     # 经验卡
├── runs.json            # 学习回执 / AgentRun
└── .trash/              # 删除的笔记（可恢复）
```

- 本地服务只监听 `127.0.0.1`，校验 Host / Origin / JSON Content-Type；写入使用原子替换，损坏 JSON 会先备份。
- 云端版数据存于 Qoder Site 的 Postgres，按 `owner_id` 隔离；模型 Key 与站点公共 API Key 只存服务端，接口返回脱敏。
- 对话内容只会发送到你配置的模型服务商；COISLE 不转存到第三方。
- 文献检索只向 Crossref / OpenAlex / Semantic Scholar / arXiv 发送查询词；GitHub 学习只读取公开仓库的元数据与 README。
- 插件是本地文本能力包：服务端从不执行插件、连接器或仓库中的代码。
- 修改 Obsidian vault 路径不会改变目录结构；删除笔记先移入 `.trash`。切换前建议先备份。

## 状态标注（不假进度）

- **Real**：多模型 API、流式对话、推理片段透传、计划模式、对话 / 笔记 / 闪卡 / 记忆 / 技能 / 插件持久化、Obsidian 双链与图谱、SM-2 复习、多库文献检索与去重、文献存入库、AI 伴读、交互实验、PDF/DOCX/文本提取、链接可达性核验（L1）、学习回执、GitHub README 学习、经验卡包导出 / 导入与反馈升级、云端 Qoder 登录与按账号存储、站点公共 API、云端同构 Functions。
- **Minimal**：卡点诊断（模型生成假设/探针，不伪造 BKT 数值）、专注计时（本地）、通知开关（仅本地记录）、插件连接器仅保存清单、GitHub 学习只读 README 且需人工审查、云端文件提取（仅文本 / Markdown，DOCX 浏览器本地解析，PDF 待支持）。
- **Planned**：MCP 运行时、远程连接器执行、跨账号网络共享与贡献护照、团队空间、同行互评、系统级通知、全文 / 定量证据核验（L2–L5）、RSI 自进化。

## 技术栈

React 18 + Vite + framer-motion + lucide-react；Node 22 内置 `http` / `fetch`，服务端零第三方依赖（PDF/DOCX 提取使用 `pdf-parse` 与 `mammoth`）。云端版为 Deno Edge Function + Qoder Sites + Postgres（`functions/`、`schema.sql`），路由可用 `dev/cloud-harness.mjs` 本地校验。详细架构与验收清单见 `docs/ARCHITECTURE-V5.md`、`docs/V4-OVERHAUL.md`；V3 基线见 `docs/PLAN-V3.md` 与 `docs/architecture-v3.md`。