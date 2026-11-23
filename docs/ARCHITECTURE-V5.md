# COISLE 共屿 · V5 架构说明书（实现版）

> 基线：2026-11-22 仓库中的可运行代码。本文只描述**已经存在并能运行**的能力；未实现的部分单独标为 Minimal / Planned，不把规划写成 Real。
>
> V5 = 当前 V4 代码内核 + 正在进行的 editorial / liquid-glass 界面升级。服务端版本号仍是 `4.0.0`，因为本轮只改文档、不改代码。
>
> **5 分钟速读路径**：第 0 节结论 → 第 1 节系统图 → 第 3 节安全边界 → 第 4 节 vault → 第 5 节 SM-2 → 第 8 节诊断 → 第 10 节状态表。其余章节供追问时查阅。

---

## 0. 一页结论

COISLE 是一个**本地优先的个人学习与科研 harness**。一个输入框展开为四件事：

1. 与真实模型流式对话（可接 OpenAI 兼容、Anthropic、Gemini、Ollama）；
2. 读写你磁盘上的 Obsidian 兼容 Markdown 库，并从真实 `[[双链]]` 生成知识图谱；
3. 把回答与笔记变成 SM-2 间隔重复闪卡；
4. 每次真实模型调用尝试留下可导出、可核对的 AgentRun / 学习回执。

本地版不拥有的东西同样重要：没有云端账号、没有遥测、没有跨用户 Commons、没有团队空间、没有 RSI 自进化、没有拟合过的 BKT。第 10 节逐项列出。仓库另有一套独立的云端实现（`functions/` + Qoder Sites + Postgres，Qoder 登录、按 `owner_id` 隔离），详见 README「云端版（Qoder Site）」；本文其余章节只描述本地运行时。

| 层 | 实现 |
|---|---|
| 前端 | React 18 + Vite 5 + framer-motion + lucide-react；无第三方 UI 框架 |
| 本地服务 | Node 22 内置 `http` / `fetch`；**服务端零第三方依赖** |
| 数据 | 本机 `data/` 下的 JSON + Markdown；密钥文件权限 `0600` |
| 模型 | 用户自带 API Key 或本地 Ollama；密钥不进入浏览器 |
| 部署 | 本地版：`start.command` 一键构建并由 `127.0.0.1:8787` 托管，`dev.command` 为 Vite 5173 + API 8787；云端版：Qoder Sites 托管 `app/dist` + `functions/` |

---

## 1. 本地优先运行时

### 1.1 两种运行形态

```text
生产：浏览器 ──同源 HTTP/SSE──> Node 127.0.0.1:8787 ──> app/dist 静态文件 + /api/*
开发：浏览器 ──Vite 5173──> /api 代理 ──> Node 127.0.0.1:8787
```

- 服务只绑定 `127.0.0.1`，不对局域网或公网监听。
- 生产模式由同一个 Node 进程托管构建产物与 API，不需要第二个 Web 服务器。
- 首次启动自动创建 `data/`；也可用 `COISLE_DATA` 环境变量指向其他数据目录。
- 浏览器连不上本地服务时，前端进入**离线降级**：读取 `localStorage` 快照与内置示例，明确显示“本地服务未启动”，不会伪造模型回答。

### 1.2 系统分层

```mermaid
flowchart TB
    U["浏览器<br/>React 18 + Vite<br/>对话 / 笔记 / 图谱 / 闪卡 / 回执"]
    S["本地 Node 22 服务<br/>127.0.0.1:8787<br/>HTTP 路由 + SSE + 静态托管"]
    A["Provider Adapter<br/>OpenAI 兼容 / Anthropic / Gemini / Ollama"]
    M["用户配置的模型服务商<br/>或本机 Ollama"]
    D["data/ 本地数据目录"]
    V["vault/ Obsidian 兼容 Markdown"]
    J["JSON 账本<br/>config / cards / conversations / memory / runs / skills"]

    U -->|"同源 HTTP / SSE"| S
    S --> A
    A -->|"HTTPS，仅发往用户配置的端点"| M
    S --> D
    D --> V
    D --> J
```

### 1.3 数据目录

```text
data/
├── config.json          # 模型配置与密钥（0600）
├── vault/               # 默认 Obsidian 兼容笔记库，可换成已有 vault
├── cards.json           # 闪卡 + 复习记录（最近 5000 条）
├── conversations.json   # 对话（最多 200 个会话，每会话 200 条消息）
├── memory.json          # Fact / Lesson / Pattern
├── runs.json            # AgentRun / 学习回执（最多 500 条）
├── skills.json          # 自定义技能
├── plugins.json         # 本地插件包（prompt / connector manifest）
├── experiences.json     # 经验卡与反馈
└── .trash/              # 删除的笔记，可恢复
```

---

## 2. Provider 适配层

### 2.1 适配类型

`server/providers.js` 只用 Node 内置 `fetch`，不依赖任何厂商 SDK。七类预设归并为五种适配形态：

| 类型 | 端点 | 鉴权 | 流式解析 |
|---|---|---|---|
| `openai` / `custom` / `ollama` | `POST {base}/chat/completions` | `Authorization: Bearer`（Ollama 可无） | `choices[0].delta.content` |
| `anthropic` | `POST {base}/v1/messages` | `x-api-key` + `anthropic-version: 2023-06-01` | `content_block_delta.delta.text` |
| `gemini` | `POST {base}/v1beta/models/{model}:streamGenerateContent?alt=sse` | `x-goog-api-key` | `candidates[0].content.parts[].text` |

DeepSeek、OpenRouter 属于 OpenAI 兼容预设；Ollama 默认 `http://127.0.0.1:11434/v1`。模型列表接口同样按类型分派。

### 2.2 流式与回退

服务端把上游 SSE 统一转成自己的事件流：

```text
data: {"type":"meta","profile":{...},"startedAt":"..."}
data: {"type":"delta","text":"..."}
data: {"type":"done","chars":1234,"ms":5678}
data: {"type":"error","message":"上游返回 401：..."}
data: {"type":"aborted"}
```

- 客户端断开时，服务端 `AbortController` 中止上游请求，避免继续计费。
- 上游若忽略 `stream` 返回整段 JSON，适配器解析后一次性作为 delta 发出，不把“非流式”误判为失败。
- 新一代 OpenAI 模型把 `max_tokens` 改为 `max_completion_tokens`，且部分模型不接受 `temperature`：收到明确 400 时做**一次**等价参数重试，不做无限重试。
- 上游错误被显式提取：OpenAI 的 `error.message`、Anthropic 的 `type:error`、Gemini 的 `promptFeedback.blockReason` 与 `SAFETY / RECITATION / BLOCKLIST / PROHIBITED_CONTENT / SPII` finishReason。
- 空响应按错误处理，不当作成功；失败也会写入对话与回执。
- 超时：连接测试与模型列表 30 秒，JSON 任务 120 秒，链接核验每次 8 秒；对话本身可随时中止。

### 2.3 对话管线

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant S as 本地服务
    participant P as Provider Adapter
    participant M as 模型服务商

    B->>B: searchNotes 检索笔记，筛 quotable 记忆
    B->>B: buildSystem 组装模式 / 风格 / 笔记 / 记忆 / 卡片协议
    B->>S: POST /api/chat
    S->>P: buildRequest(profile, messages, system)
    P->>M: POST chat/completions 或 messages 或 streamGenerateContent
    M-->>P: SSE chunks
    P-->>S: onDelta(text)
    S-->>B: data:{type:"delta"}
    M-->>P: [DONE] 或结束
    S-->>B: data:{type:"done"}
    B->>B: 解析 coisle-cards，移除协议块，提取 URL
    B->>S: POST /api/runs 写入 AgentRun
    B-->>B: 渲染回答 / 内嵌卡 / 操作按钮
```

---

## 3. 安全边界

这是**单用户本机应用**的威胁模型：防网页跨站、防路径逃逸、防密钥回传、防文件损坏；不声称能防本机恶意软件或已被攻陷的操作系统。

| 威胁 | 控制 | 代码位置 |
|---|---|---|
| 局域网 / 公网暴露 | 只监听 `127.0.0.1` | `server/index.js` |
| DNS rebinding | `Host` 必须是 `127.0.0.1:8787` / `localhost:8787` / `[::1]:8787` | `guardRequest` |
| 跨站写请求 | `Origin` 只允许 127.0.0.1 / localhost 的 8787 与 Vite 5173 | `ALLOWED_ORIGINS` |
| 表单 / 文本 CSRF | 所有 POST / PUT / PATCH / DELETE 必须 `Content-Type: application/json` | `guardRequest` |
| 密钥回传浏览器 | 接口返回统一脱敏为 `••••••后四位`；含 `•` 的占位符不会覆盖真实密钥 | `store.publicConfig` / `mergeConfig` |
| 改 Base URL 偷密钥 | Base URL 或协议类型一变，已保存密钥**不跟随**；除非用户显式输入新密钥 | `draftProfile` |
| 路径穿越 | 词法 `path.resolve` + 边界检查 | `vault.pathFor` |
| 符号链接逃逸 | 对目标或最近已存在父目录做 `realpath`，真实路径必须仍在库内 | `vault.pathFor` |
| 静态文件越界 | `dist` 相对路径检查；无扩展名才回退 `index.html` | `serveStatic` |
| 写文件半截损坏 | 临时文件 + `rename` 原子替换 | `writeFileAtomic` / `store.writeJSON` |
| JSON 损坏被静默覆盖 | 解析失败先复制为 `.corrupt-*` 再降级；闪卡库损坏时拒绝用种子覆盖 | `store.readJSON` / `readJSONStrict` |
| 误删笔记 | 删除 / 重命名旧文件移入 `.trash`；跨卷用 copy + unlink | `trashFile` |
| 超大请求 | 请求体上限 25 MB；单次笔记列表正文预算约 4 MB，超出按需 GET | `readBody` / `listNotes` |
| 密钥落盘权限 | `config.json` 写入后 `chmod 0600` | `saveConfig` |

**已知识别缺口（诚实列出）**：

- 证据核验 L1 会对用户给出的任意 `http(s)` URL 发起 HEAD / GET。这是用户主动触发的出站请求，但当前**没有限制内网地址**；单用户模型下可接受，若未来做多用户服务必须加出站白名单。
- 不加密磁盘上的笔记与记忆；隐私依赖操作系统账户权限与磁盘加密。
- 没有 OS 级沙箱；模型只能通过本服务已有的 HTTP API 行动，不能执行任意代码。
- 本地恶意软件、恶意 Obsidian 插件、模型服务商自身日志，均不在本应用控制范围内。

---

## 4. Obsidian 笔记库模型

### 4.1 读取与解析

支持标准 `.md`，跳过 `.obsidian`、`.trash`、`.git`、`node_modules` 等目录，递归深度上限 8。

- **frontmatter**：解析 `---` 之间的 `key: value`、`[a, b]` 数组与引号字符串。这是**常用子集**，不是完整 YAML；嵌套对象与多行块不解析。
- **标签**：frontmatter 的 `tags` + 正文 `#标签`；解析前剔除代码块与行内代码，避免把代码里的 `#` 当标签。
- **双链**：支持 `[[目标]]`、`[[目标|别名]]`、`[[目标#标题]]`、`![[嵌入]]`；解析时去掉 `#` 与别名。
- **链接解析优先级**：完整路径 → 唯一文件名 → 唯一标题 → 唯一 basename。重名且无法唯一确定时保留为“未解析”，不猜。
- **反向链接**：前端从所有笔记的 `links` 反推，展示“哪些笔记指向当前笔记”。
- **大库保护**：单篇超过 400 KB 或本次响应正文超过约 4 MB 时，列表只带元数据，编辑器按需 `GET /api/vault/note` 拉正文；正文未到达前禁止保存，避免把 frontmatter 写丢。

### 4.2 图谱

`app/src/lib/graph-layout.js` 不依赖 d3：

1. 节点 = 笔记；边 = 解析成功的 `[[双链]]`；
2. 去重、排除自环，统计未解析链接数；
3. 支持全局图与以当前笔记为中心的局部图（BFS 深度 1–2 层）；
4. 用确定性哈希播种 + 斥力 / 弹簧 / 向心力迭代布局，个人库（< 500 节点）足够；
5. 节点按文件夹着色，点击节点打开笔记。

### 4.3 写入、重命名与删除

- 新建笔记自动生成 `title / created / tags` frontmatter 与一级标题；文件名做非法字符清洗与重名递增。
- 保存为原子写；目标已存在同名文件时拒绝覆盖（大小写不敏感的“仅改大小写”除外）。
- **重命名**：写新文件 → 全库把 `[[旧标题]]`（含别名、标题锚点）改写为新标题 → 旧文件移入 `.trash` → 前端把关联闪卡的 `notePath` 更新为新路径。
- 删除移入 `.trash`，不直接 `unlink`。
- 可导入外部 Markdown 到指定文件夹；可把 vault 路径切换为用户已有的 Obsidian 库，切换前只校验目录存在，不改变其结构。

```mermaid
flowchart LR
    MD["vault/**/*.md"] --> P["解析<br/>frontmatter · tags · 双链"]
    P --> I["内存索引<br/>path / name / title"]
    I --> N["笔记列表 + 反向链接"]
    I --> G["双链图<br/>去重 · 局部 BFS · 力导向布局"]
    N --> E["编辑器 / 预览 / 标签筛选"]
    G --> V["全局 / 局部图谱"]
    E --> W["原子写 / 新建 / 重命名 / 删除"]
    W --> R["全库改写旧双链"]
    W --> T[".trash 可恢复"]
    R --> MD
```

---

## 5. 闪卡与 SM-2 调度

闪卡是完整可用的本地系统：手写、从笔记 AI 生成、从对话中的 `coisle-cards` 协议接收；翻转复习、四档评分、到期队列、84 天热力图、记得率、JSON 导出。

### 5.1 卡片与调度状态

```json
{
  "id": "c_...",
  "front": "问题",
  "back": "答案",
  "notePath": "统计推断/假设检验.md",
  "tags": ["统计推断"],
  "source": "manual | ai | seed | import",
  "srs": {
    "ease": 2.5,
    "interval": 0,
    "due": "ISO 时间",
    "reps": 0,
    "lapses": 0,
    "lastGrade": null,
    "lastReviewed": null
  }
}
```

评分立即写回服务端并生成一条 review 记录。规则是**简化版 SM-2**：

| 评分 | 含义 | 间隔变化 | ease 变化 | 下次到期 |
|---|---|---|---|---|
| 0 忘记 | 完全没想起来 | `interval = 0` | `-0.2`，下限 1.3 | 10 分钟后，`lapses + 1` |
| 1 困难 | 想起来了但很吃力 | `interval × 1.2`，首次 1 天 | `-0.05`，下限 1.3 | `interval` 天后 |
| 2 记得 | 正常回忆 | `interval × ease`，首次 2 天 | 不变 | `interval` 天后 |
| 3 轻松 | 立即且轻松 | `interval × ease × 1.3`，首次 4 天 | `+0.1`，上限 3.0 | `interval` 天后 |

```mermaid
stateDiagram-v2
    [*] --> Due
    Due --> Review: 打开复习
    Review --> Forget: 0 忘记
    Review --> Hard: 1 困难
    Review --> Good: 2 记得
    Review --> Easy: 3 轻松
    Forget --> Due: 10 分钟后 · ease-0.2 · lapses+1
    Hard --> Due: 间隔×1.2 · ease-0.05
    Good --> Due: 间隔×ease
    Easy --> Due: 间隔×ease×1.3 · ease+0.1
```

说明：这不是完整 SM-2（没有 0–5 质量分、没有失败后重置为 1 天的固定规则），但四个参数的方向与间隔递增语义一致；所有数值可复现、可导出，不在 UI 里伪造“记忆强度”。

---

## 6. 记忆：Fact / Lesson / Pattern 与引用门

### 6.1 已实现

- 三类记忆：`Fact`（事实）、`Lesson`（教训）、`Pattern`（跨任务模式）。
- 设置中的“记忆保险箱”：新增、编辑、删除、逐条开关“允许 AI 引用”。
- 对话回答下方的“记住”：用户手动确认后写入一条 Lesson。
- 注入规则：**只有 `quotable !== false` 的条目**进入系统提示，最多 10 条；关闭开关立即不再被引用。
- 数据字段预留：`source`、`evidence`、`confidence`（默认 0.8）、`expiresAt`、`shared`。

### 6.2 尚未实现（重要）

V3 设计的“写入门四条件”（证据 + 置信度 + 用户确认 + 过期时间）目前只是**数据模型与产品语义**，没有强制执行的采集→判别→入册管道；没有夜间整理、合并去重、Pattern 归纳、向量检索、置信度阈值门控。`shared` 只记录在本机，不会上传。当前版本的诚实定位是：**手动确认 + 可引用开关的记忆保险箱**，不是自动记忆系统。

---

## 7. AgentRun 与学习回执

### 7.1 已实现的最小执行账本

每次真实模型调用由前端尝试生成一条 AgentRun；失败与诊断也会记录，正常停止会落账，客户端强制中断的极端情况可能来不及写账：

```json
{
  "id": "run_...",
  "title": "对话标题",
  "question": "用户问题",
  "answerPreview": "回答前 200 字",
  "mode": "teach | guide | execute | cocreate | diagnose",
  "model": "...",
  "profile": "...",
  "provider": "openai | anthropic | gemini | ollama | custom",
  "startedAt": "...",
  "endedAt": "...",
  "durationMs": 12345,
  "status": "succeeded | stopped | failed",
  "steps": [
    {"type": "context", "notes": ["统计推断/假设检验.md"], "memory": 2},
    {"type": "provider", "provider": "openai", "model": "..."},
    {"type": "stream", "chars": 1234},
    {"type": "cards", "count": 1}
  ],
  "cards": 1,
  "links": 2,
  "evidence": {"checked": 2, "total": 2}
}
```

回执视图按时间聚合，展示“我问了什么 / AI 做了什么 / 我自己完成了什么 / 引用核验状态”，可导出 Markdown。链接核验只做 **L1 可达性**（HTTP 状态），结果回写 `evidence.checked`。

### 7.2 与 V3 目标架构的差距

V3 设计的 12 步 Harness、11 态状态机、四级完成判定（C1 模型认为 / C2 工具执行 / C3 验证通过 / C4 用户确认）、`context_manifest`、token 用量与 trace，目前**没有完整实现**。当前 AgentRun 是一个可审计的**最小账本**：足以回答“这次用了哪个模型、检索了哪些笔记、生成了什么、是否失败”，但不足以重放复杂工具链。这是 V5 之后最值得补的工程层。

---

## 8. 卡点诊断（Why-Stuck，Minimal）

### 8.1 已实现流程

用户在一条 AI 回答下点击“诊断卡点”：

1. 取该回答对应的用户问题、回答正文与对话标题；
2. 调用一次结构化 JSON 任务，要求模型给出 **1 个 K1–K8 假设**（含 `confidence` 与一句证据）与 **1 道最小探针题**（单选、选项反馈、解析）；
3. 结果存回该条消息并随对话落盘；
4. 写一条 `mode: diagnose` 的 AgentRun，步骤中记录 `code / label / confidence`。

K1–K8：遗忘 / 先修缺失 / 概念理解 / 逻辑推理 / 方法选择 / 迁移 / 题意理解 / 证据不足。证据不足时模型应输出 K8，而不是强行贴标签。

### 8.2 为什么标 Minimal

- 探针题的**作答结果不会回传更新假设置信度**；没有贝叶斯更新，没有 BKT 拟合，没有掌握度数值。
- 诊断不自动写入知识图谱，不自动生成复习计划，不包含反向教学与迁移小测。
- 置信度是模型自报的初始值，**没有经过标注集校准**，不能对外称为“准确率”。

它仍然有价值：诊断被结构化为“可证伪的假设 + 一个最小验证动作”，而不是一次性人格标签；探针本身也是一次检索练习。但要成为可评测的引擎，还差第 10 节列出的更新循环与标注集。

---

## 9. 上下文构建器

`app/src/lib/ai.js` 的 `searchNotes` 是纯前端、零依赖的轻量检索：

- 标题包含查询 +8；问题包含标题 +4；
- 标签命中 +3 / +2；
- 正文二元组命中每个 +0.35，最多 +6；
- ASCII 查询再 +2；
- 阈值 0.6，取前 4 篇；每篇截取约 420 字摘要，剔除 frontmatter 与代码块。

系统提示包含：角色（学习伙伴，不替用户做完）、诚实原则（不编造 DOI / 链接 / 数据）、当前模式规则（默认 auto，由 AI 判断讲授与协作比例；计划模式显式开启）、风格规则、允许引用的记忆、相关笔记（以 `[[标题]]` 形式给出）、已启用技能/插件、以及可选的 `coisle-cards` / `coisle-research` / `coisle-timer` 协议。卡片协议最多 2 张，支持 quiz 与 flashcards；解析后从正文移除，避免把 JSON 展示给用户。

**限制**：没有 embedding、没有分块、没有向量库、没有 token 计数与预算、没有重排；检索是词面匹配，同义改写会漏。笔记内容进入系统提示，因此导入的第三方笔记理论上可携带提示注入文本；当前依赖“笔记是用户自己的”这一前提。上述都是 V5 的明确改进项，不在本版冒充已解决。

---

## 10. 律令器典映射与 Real / Minimal / Planned

### 10.1 律令器典不是四个代码模块

它是一套治理语义，当前主要硬编码在 `server/index.js`、`server/store.js`、`server/vault.js`、`server/cards.js` 与前端逻辑中；没有独立的 Policy 引擎。

| 层 | 语义 | 本实现中的对应 |
|---|---|---|
| **律**（不可违反） | 不擅自外传个人知识；不以假数据冒充真实回答；不伪造进度 | 只监听本机；无遥测；无 Key 时明确报错而非假回答；失败/停止也如实记录；Planned 功能不冒充 Real |
| **令**（流程与阈值） | 请求校验、密钥不随端点漂移、引用门、默认模式、时限 | Host / Origin / JSON 守卫；Base URL 变化丢弃旧 Key；`quotable` 过滤；默认 Guide；请求体 25 MB；L1 最多 8 个 URL；SM-2 参数 |
| **器**（工具） | 模型适配、笔记解析、图谱布局、调度、核验、回执 | `providers.js`、`vault.js`、`graph-layout.js`、`cards.js`、`/api/evidence/check`、`runs.json`、`skills.js` |
| **典**（细则与案例） | 示例库、经验卡模板、提示词、验收清单 | 种子 vault（统计推断 / 科研 / 学习方法）；种子闪卡；经验 Commons 种子卡；`ai.js` 任务模板；`docs/` |

### 10.2 状态表

| 模块 | 状态 | 证据 |
|---|---|---|
| 多模型配置、连接测试、模型列表 | **Real** | 七类预设、五种适配、真实上游调用 |
| 流式对话、停止、重试、失败落盘 | **Real** | SSE 事件流 + AgentRun |
| Obsidian 读写、frontmatter、标签、双链、反链 | **Real** | `vault.js` + 编辑器 |
| 知识图谱（全局 / 局部、力导向） | **Real** | 从真实双链构建，无写死节点 |
| 闪卡（手写 / AI 生成 / SM-2 / 热力图 / 导出） | **Real** | `cards.js` + `CardsView` |
| 记忆 CRUD + 引用开关 | **Real（手动）** | 设置中的记忆保险箱 |
| AgentRun + 回执 + L1 链接核验 | **Real（最小账本）** | `runs.json` + `ReceiptView` |
| 卡点诊断 | **Minimal** | 模型生成假设 + 1 道探针，不更新置信度、不拟合 BKT |
| 经验 Commons（本地经验卡、反馈升级、包导出/导入） | **Real（本地）** | `experiences.js` + `CommonsView`；跨用户共享仍 Planned |
| 自定义技能与本地插件包 | **Real** | `skills.js` / `plugins.js`；插件只注入文本，不执行代码 |
| 多库文献研究 / AI 伴读 | **Real** | 四库并行、去重、DOI/URL、入库需确认；摘要级证据 |
| 交互实验 / 自动工具触发 | **Real（本地计算）** | 参数化 SVG / 沙箱 HTML；意图明确时才触发 |
| 计划模式 / 真实推理透传 | **Real（依赖提供商）** | 提供商返回推理才展示；否则只显示本地管线步骤 |
| RSI 自进化 / canary 自动回滚 | **Planned** | 只有本地反馈升级，无自动改自己 |
| BKT 参数拟合与掌握度图谱 | **Planned** | 无作答序列拟合 |
| 完整 12 步 Harness / 11 态状态机 | **Planned** | 当前是执行账本，不是完整状态机 |

---

## 11. 关键缺口（给评委与后续工程）

1. **没有跨用户层**：没有账号、Commons、团队、同行互评、k-匿名聚合；经验共享目前只在单机种子库层面。
2. **没有 RSI**：没有 Skill 生命周期、评测集先行、灰度与回滚；`skills.json` 只是简单 CRUD，且未在 UI 展开。
3. **没有 BKT**：诊断不更新置信度，不产生掌握度数值；任何“掌握度”展示都不应被理解为拟合结果。
4. **记忆不是自动系统**：写入门、三阶段管道、夜间整理、检索置信度门控都未实现。
5. **证据只到 L1**：没有摘要一致性、全文比对、定量重算、独立复现。
6. **检索是词面匹配**：无 embedding / 向量库 / 重排；上下文无 token 预算。
7. **回执不是完整审计**：无工具链重放、无 C1–C4 判定、无 token / trace；`steps` 是前端汇总，不是服务端不可变事件历史。
8. **单机信任模型**：无磁盘加密、无 OS 沙箱；L1 核验未限制内网地址。
9. **导出是 Markdown / JSON**：没有 PDF 导出；没有系统级通知。
10. **界面升级进行中**：editorial / liquid-glass 视觉重构不改变上述能力边界；文档不以新视觉冒充新功能。

---

## 12. 仓库地图

| 路径 | 作用 |
|---|---|
| `server/index.js` | HTTP 路由、SSE、安全守卫、静态托管 |
| `server/providers.js` | 多厂商适配、流式解析、参数回退 |
| `server/vault.js` | Markdown 库、frontmatter、双链、原子写、重命名、回收站 |
| `server/cards.js` | 闪卡与 SM-2 调度 |
| `server/store.js` | JSON 持久化、配置合并、密钥脱敏、损坏备份 |
| `server/skills.js` | 技能 CRUD（API 层） |
| `app/src/lib/ai.js` | 系统提示、笔记检索、卡片协议、诊断/生成任务模板 |
| `app/src/lib/graph-layout.js` | 双链图构建与力导向布局 |
| `app/src/lib/app-context.jsx` | 全局状态、离线降级、API 封装 |
| `app/src/views/chat/ChatView.jsx` | 对话、诊断、记忆、回执写入 |
| `app/src/views/vault/` | Obsidian 笔记与图谱 |
| `app/src/views/cards/CardsView.jsx` | 闪卡复习与统计 |
| `app/src/views/receipt/ReceiptView.jsx` | 学习回执与 Markdown 导出 |
| `docs/architecture-v3.md` | V3 目标架构（12 步 Harness、BKT、经验卡生命周期等） |
| `docs/verified-sources.md` | 论文与工程实践的来源核验 |

---

## 13. V5.1 增量（实现与边界）

| 能力 | 实现 | 状态 / 边界 |
|---|---|---|
| 开屏 TechText + 中置输入 + ScrollExpand | `Splash.jsx` / `ScrollExpand.jsx` / `splash.css` | Real；输入提交后 `onDone(prompt)`，无模型时问题进入输入框 |
| 真实思考过程 | `providers.js` 透传 `reasoning_content` / Anthropic thinking；`ThinkTrace.jsx` | Real；提供商不返回推理时只显示本地管线步骤，并明确标注 |
| 计划模式 | `ai.js` PLAN_RULE + `PlanCard.jsx` | Real；模型先给结构化计划，用户确认后执行 |
| 工具坞（技能 / 插件 / MCP / 文献 / 实验 / 计时） | `Composer.jsx` / `ToolDock.jsx` | 技能与插件 Real；MCP 明确 Planned |
| 多库文献研究 | `server/research.js`、`ResearchPanel.jsx`、`LiteratureCard.jsx` | Real；Crossref / OpenAlex / Semantic Scholar / arXiv，跨库去重并保留 DOI / URL / 来源标签；摘要级证据，不做全文核验 |
| 文献入库与 AI 伴读 | `ChatView.jsx` 保存到 `文献` 笔记；伴读提示 | Real；需用户选中并确认，伴读结论受摘要级证据限制 |
| 交互实验 | `components/labs/*`、内联实验卡 | Real；参数可调，结果由本地确定性模型计算 |
| 本地插件包 | `server/plugins.js`、`PluginsSection.jsx` | Real；只保存/注入文本，不执行代码；connector 仅为清单 |
| GitHub 学习 | `server/learn.js` | Real（只读）；仅读取公开仓库元数据与 README，2MB / 15s 上限、6 次/分，人工审查后保存为草稿 |
| 任务后沉淀记忆 / 技能 | `SedimentCard.jsx` + 严格 JSON 提取 | Real（需模型）；AI 提出建议，用户点击后才写入 |
| 文献 / 实验 / 计时自动触发 | `detectToolIntents` + 工具卡 | Real；只在明确意图时触发，可随时关闭或忽略 |
| Counter / GooeyNav / Lanyard 工牌 | `Counter.jsx` / `GooeyNav.jsx` / `LanyardProfile.jsx` | Real；数值来自真实状态，挂绳随拖动拉伸并弹簧回正 |

**V5.1 仍不声称拥有**：MCP 运行时、远程连接器执行、跨用户经验网络、团队空间、BKT 拟合、全文/定量证据核验（L2–L5）、系统级通知、RSI 自进化。

---

**结论**：COISLE V5 的真实形态是“一个能日常使用的本地学习工作台 + 一条可审计的最小执行链”。它的差异化不来自功能数量，而来自四件事被放在同一个本地闭环里：真实模型对话、你自己的 Obsidian 库、可调度的复习、可导出的使用回执。跨用户经验网络、BKT 掌握追踪与 RSI 是明确的下一条曲线，不是本版已有的能力。