# COISLE 共屿：系统架构、教学链路与融合部署全记录

_整合日期：2026-11-30。本文基于当前仓库代码、对话中完成的融合部署记录、线上健康检查结果和源码交叉核对，面向 COISLE owner、开发者与后续维护者。_

---

## 1. 文档范围与版本基线

### 1.1 本文回答的问题

本文不只描述“有哪些模块”，而是回答以下端到端问题：

1. 用户在浏览器里的一次操作，如何进入 COISLE 的前端、后端、模型、工具和数据库。
2. 云端版与本地版的边界在哪里，哪些行为一致，哪些实现并不完全相同。
3. 普通对话教学如何从问题进入上下文检索、教学姿态判断、模型流式输出和会话沉淀。
4. 完整课程讲授如何从教学意图进入大纲生成、逐章生成、质量门、交互 UI 和计划导入。
5. 掌握学习如何从先修诊断进入讲解、复述、练习、评分、掌握度写回和补救。
6. 专家团与全局大总管如何派单、执行、汇总和保存。
7. 哪些数据自动保存，哪些必须用户显式确认。
8. 失败、重试、停止、超时、降级和取消分别发生在哪一层。
9. 本次从 GitHub 融合女朋友提交到重新部署的过程中，实际执行了哪些验证。
10. 当前实现还有哪些限制、未知和容易误解的地方。

### 1.2 版本与提交基线

| 项目 | 值 | 说明 |
| --- | --- | --- |
| 产品里程碑 | V13.2 | README 中的当前功能里程碑 |
| 运行时健康版本 | `5.99.0` | `/api/health` 返回的 `version` |
| 对话中完成部署的代码提交 | `b9ef6a7` | `feat(v13.2): 生成宫殿、无限里程碑、老师状态感知、任务自动循环与唯一大总管` |
| 编写本文时的仓库 HEAD | `e71759a` | `docs: 更新 README 至 V13.2 云端能力与架构` |
| `b9ef6a7..e71759a` 的变化 | 仅 `README.md` | 88 行新增、56 行删除，无运行时代码变化 |
| 线上地址 | <https://coisle-3b1z9etuvpl.qoder.zone> | 需要 Qoder 登录，不是匿名公开站点 |
| 数据隔离 | 按 Qoder 用户 `owner_id` | 云端文档按账号隔离，本地与云端不自动双向同步 |

运行时版本定义见 [functions/cloud-docs.mjs:43](../functions/cloud-docs.mjs#L43)。当前产品说明见 [README.md:1](../README.md#L1)。

> **版本口径：**产品里程碑是 V13.2，健康接口版本是 `5.99.0`，根 `package.json` 与前端包仍保留较旧的版本号。这些版本号尚未统一，不应互相替代。

### 1.3 证据等级

本文使用以下证据等级：

| 等级 | 含义 |
| --- | --- |
| 高 | 直接来自当前源码、配置、数据库 schema、测试或对话中的线上健康检查 |
| 中 | 由多个代码信号共同确认，但缺少完整运行时追踪 |
| 低 | 根据命名、目录或产品意图推断，尚未找到完整行为证据 |
| 未知 | 当前仓库无法确认，需要平台内部信息或额外运行时证据 |

本文主链路以高证据为主；无法确认的部分会在“当前限制与未知”中单独列出。

---

## 2. 本次 GitHub 融合与重新部署记录

### 2.1 融合前状态

融合前本地 `main` 位于：

```text
abf8661 feat: 对话历史支持归档、在新对话中打开、交给专家团
```

GitHub `origin/main` 已前进到：

```text
b9ef6a7 feat(v13.2): 生成宫殿、无限里程碑、老师状态感知、任务自动循环与唯一大总管
```

远端配置为：

```text
origin  git@github.com:JinHao-stu/-_1.git
```

本地 `main` 与 `origin/main` 同源，但本地落后 19 个提交。 远端 提交的作者为：

```text
向锐钰 <266291996+Rachel-Xiang-01@users.noreply.github.com>
```

### 2.2 融合方式

本次采用快进融合：

```bash
git fetch origin --prune
git merge --ff-only origin/main
```

结果：

```text
更新 abf8661..b9ef6a7
Fast-forward
```

这次融合没有产生 merge commit，因为本地没有领先提交，也没有与 远端 提交冲突的已跟踪修改。

融合前存在一个未跟踪文件：

```text
docs/agent-architecture-current.mmd
```

该文件在融合过程中被保留，没有被覆盖或删除。

### 2.3 远端 提交覆盖的主要内容

19 个提交覆盖 169 个文件，约 27,476 行新增、1,285 行删除，主要包括：

| 领域 |  远端 变化 |
| --- | --- |
| 对话与全局助手 | 侧边 AI、全局搜索、引用气泡、流式停止修复、对话历史接力 |
| 课程与教学 | 完整课程、掌握学习、老师状态感知、交互实验前置、作业排程 |
| 专家团 | 主 Agent 按任务分派、团队沙箱、团队浏览器、唯一全局大总管 |
| 学习空间 | 知栖生成宫殿、无限里程碑、能力标签、成就墙 |
| 知识工具 | Excalidraw、Mermaid、多文档导图、Obsidian 右键 |
| 交互 UI | 30 个动效组件、交互图表、HTML 游戏、实验库 |
| 浏览器与媒体 | 站内搜索、AI 伴读、多源音乐、视频伴看 |
| 后端 | 课程、记忆、文献、媒体代理、团队路由、站点管理 |
| 测试 | 课程顺序、记忆、提醒、分享链接等新增测试 |

### 2.4 融合后的验证

执行了全量审计：

```bash
node dev/audit.mjs --full
```

结果全部通过：

| 检查 | 结果 |
| --- | --- |
| 仓库同步 | 本地与 `origin/main` 一致 |
| 密钥扫描 | 未发现疑似真实密钥 |
| 本地数据未入库 | 只有 `data/vault` 种子库在版本库中 |
| 接口兼容 | 93 个前端调用点均能找到后端路由 |
| React Hook 导入 | 13 类 Hook 调用均已导入 |
| 数据库结构 | `schema.sql` 2 张表，代码引用 2 张表 |
| 依赖声明 | 使用的外部依赖均在 `package.json` 中 |
| 版本号 | 云端版本 `5.99.0` |
| UI 契约与审计基线 | 文档存在 |
| 生产构建 | 成功 |
| 接口与调度测试 | `246/246 passed` |

另外执行了新增测试：

```bash
node dev/lesson-order-test.mjs
node dev/memory-system-test.mjs
node dev/reminders-test.mjs
node dev/share-link-test.mjs
```

结果：

| 测试文件 | 通过数 |
| --- | ---: |
| `lesson-order-test.mjs` | 3 |
| `memory-system-test.mjs` | 9 |
| `reminders-test.mjs` | 6 |
| `share-link-test.mjs` | 5 |
| 合计 | 23 |

因此，本次融合后的验证总数为：

```text
246 个接口与调度测试 + 23 个新增测试 = 269 个测试通过
```

### 2.5 部署与线上验收

部署使用既有 Qoder Site，没有创建新站点，也没有改变访问范围。

部署内容：

```text
前端：app/dist
云函数：functions
数据库：既有 app.coisle_docs / app.coisle_api_usage
访问模式：selected，需要 Qoder 登录
```

发布状态确认：

```text
published: true
readiness: publication_completed
operation.state: succeeded
operation.committed: true
```

随后在登录态的内置浏览器中进入云端工作台，并调用：

```text
GET /functions/v1/app/api/health
```

实际返回：

```json
{
  "auth": "qoder",
  "cloud": true,
  "hasSiteProfile": true,
  "ok": true,
  "publicApi": "configured",
  "publicApiEnabled": true,
  "uptime": 0,
  "version": "5.99.0"
}
```

HTTP 状态为 `200`，页面成功进入云端工作台。说明发布不只停留在“上传成功”，而是完成了线上版本与运行时健康检查。

### 2.6 部署后的新提交

编写本文时，仓库又增加了一个提交：

```text
e71759a docs: 更新 README 至 V13.2 云端能力与架构
```

该提交只修改 `README.md`，没有修改前端、云函数、数据库 schema 或运行时版本。因此：

- 当前仓库 HEAD 是 `e71759a`。
- 对话中完成部署的代码是 `b9ef6a7`。
- 两者在运行时代码上等价。
- 线上健康版本仍为 `5.99.0`。

---

## 3. 产品能力全景

COISLE 的定位不是单一聊天机器人，而是“本地优先的学习与科研 Agent 工作台”。

### 3.1 核心角色

| 角色 | 主要目标 |
| --- | --- |
| 学习者 | 提问、学习、复习、做实验、形成笔记与计划 |
| 研究者 | 查文献、读网页、整理证据、生成研究快照 |
| 站长 | 配置公共 API、管理成员、限额、封禁、查看用量与日志 |
| 专家团成员 | 在独立模型、技能、插件和 MCP 配置下完成子任务 |
| 全局大总管 | 查看团队与 Bot，按问题派单、收回结果并生成回执 |

### 3.2 主要工作区

| 工作区 | 能力 |
| --- | --- |
| 对话与 Agent | 流式回答、真实推理片段、停止接管、对话分枝、历史接力 |
| 全局大总管与专家团 | 多 Agent 派单、独立沙箱、结果汇总、跨团队协作 |
| SuperAgent 任务模式 | 批量待办、检索、读页、多轮执行、步骤与来源展示 |
| 课程与教学 | 完整课程、掌握学习、交互实验、老师状态感知 |
| 学习空间 | 知栖宫殿、无限里程碑、主动回忆、长期记忆 |
| 文献与联网研究 | 多库检索、证据表、分歧与缺口分析 |
| 笔记与画布 | Markdown、双链、图谱、Excalidraw、Mermaid、单文档多房间画布 |
| 闪卡与复习 | SM-2、四档评分、滑动评分、热力图、成就墙 |
| 记忆与成长 | 四层记忆、记忆保险箱、学习回执、梦境联想 |
| 交互实验室 | 参数实验、SVG 模拟、交互图表、沙箱 HTML、教育游戏 |
| 技能、插件与 MCP | 文本能力包、市场发现、远程 MCP、按 Bot 隔离 |
| 个人工作台 | 个人主页、专注计时、本机提醒、音乐、视频伴看、分享 |

### 3.3 三种教学执行模式

| 模式 | 触发 | 输出 | 是否流式 | 核心目标 |
| --- | --- | --- | --- | --- |
| 普通对话教学 | 用户发送消息 | Markdown + 可选交互块 | 是，SSE | 即时解答与引导 |
| 完整课程讲授 | 教学意图命中 | 一份完整 `coisle.ui/v1` 课程文档 | 否，JSON | 系统讲完一个概念 |
| 掌握学习 | 掌握检查或计划路径 | 多轮 JSON 对话与状态推进 | 否，多次 JSON | 诊断、作答、评分、写回掌握度 |

---

## 4. 系统总体架构

### 4.1 一句话架构

COISLE 是“一个 React 前端 + 云端/本地双运行时后端 + 按用户隔离的文档型数据层 + 多模型供应商适配 + 工具与专家团执行内核”的单体全栈学习系统。

### 4.2 逻辑架构图

```mermaid
flowchart TB
    accTitle: COISLE Logical System Architecture
    accDescr: COISLE 的用户界面通过云端或本地后端进入业务模块，业务模块调用模型、工具和按用户隔离的数据存储，并把结果回流到界面。

    user["学习者 / 研究者 / 站长"]

    subgraph client_layer["客户端层"]
        shell["工作台 Shell"]
        chat_ui["对话与课程 UI"]
        learning_ui["掌握学习 UI"]
        knowledge_ui["笔记 / 闪卡 / 计划 UI"]
        team_ui["专家团与大总管 UI"]
        app_state["AppProvider 全局状态"]
    end

    subgraph runtime_layer["运行时层"]
        mode_switch{"云端还是本地？"}
        cloud_api["Qoder Edge Function<br/>functions/index.ts"]
        cloud_routes["云端统一路由<br/>functions/routes.mjs"]
        local_api["本地 Node 服务<br/>server/index.js"]
    end

    subgraph domain_layer["领域与 Agent 层"]
        chat_domain["普通对话"]
        lesson_domain["完整课程"]
        mastery_domain["掌握学习"]
        team_domain["专家团调度"]
        research_domain["文献与网页研究"]
        memory_domain["记忆与上下文"]
        agent_runtime["Agent Runtime<br/>TOOL_CALL 工具循环"]
    end

    subgraph integration_layer["外部集成层"]
        providers["模型供应商适配"]
        literature["Crossref / OpenAlex<br/>Semantic Scholar / arXiv"]
        web_tools["网页搜索与读取"]
        mcp["远程 MCP"]
    end

    subgraph data_layer["数据层"]
        cloud_docs[("云端 coisle_docs<br/>owner_id + doc_key")]
        cloud_usage[("云端 API 用量")]
        local_files[("本地 JSON / Markdown vault")]
        browser_store[("浏览器 localStorage<br/>掌握学习进度 / 侧栏对话")]
    end

    user --> shell
    shell --> chat_ui
    shell --> learning_ui
    shell --> knowledge_ui
    shell --> team_ui
    chat_ui --> app_state
    learning_ui --> app_state
    knowledge_ui --> app_state
    team_ui --> app_state
    app_state --> mode_switch
    mode_switch -->|"云端域名"| cloud_api
    mode_switch -->|"本地或 ?local"| local_api
    cloud_api --> cloud_routes
    cloud_routes --> chat_domain
    cloud_routes --> lesson_domain
    cloud_routes --> mastery_domain
    cloud_routes --> team_domain
    cloud_routes --> research_domain
    local_api --> chat_domain
    local_api --> lesson_domain
    local_api --> mastery_domain
    local_api --> team_domain
    local_api --> research_domain
    chat_domain --> memory_domain
    chat_domain --> providers
    lesson_domain --> providers
    mastery_domain --> providers
    team_domain --> agent_runtime
    research_domain --> agent_runtime
    agent_runtime --> providers
    agent_runtime --> literature
    agent_runtime --> web_tools
    agent_runtime --> mcp
    chat_domain --> cloud_docs
    lesson_domain --> cloud_docs
    mastery_domain --> cloud_docs
    team_domain --> cloud_docs
    research_domain --> cloud_docs
    chat_domain --> local_files
    lesson_domain --> local_files
    mastery_domain --> local_files
    team_domain --> local_files
    research_domain --> local_files
    providers --> cloud_usage
    learning_ui --> browser_store
    chat_ui --> browser_store
```

### 4.3 前端层

前端入口与全局状态：

- `app/src/main.jsx`：挂载 React 应用。
- `app/src/App.jsx`：组织启动页与主工作台。
- `app/src/lib/app-context.jsx`：加载配置、笔记、卡片、会话、记忆、运行、技能、经验、插件、计划、团队、社交、画布、工作流、MCP 与信号。
- `app/src/views/Shell.jsx`：工作台外壳与主导航。
- `app/src/views/chat/ChatView.jsx`：普通聊天与完整课程的主要编排界面。
- `app/src/components/LessonSession.jsx`：掌握学习界面。
- `app/src/components/ui/UiDocument.jsx`：生成式课程 UI 渲染器。

启动时核心数据并行加载，见 [app/src/lib/app-context.jsx:312](../app/src/lib/app-context.jsx#L312)。

如果云端请求失败，前端会进入降级状态，从浏览器本地恢复数据；鉴权失败则提示登录，见 [app/src/lib/app-context.jsx:345](../app/src/lib/app-context.jsx#L345)。

### 4.4 云端运行时

云端入口：

- [functions/index.ts:1](../functions/index.ts#L1)
- [functions/routes.mjs:1842](../functions/routes.mjs#L1842)

`functions/index.ts` 负责：

1. 创建数据库客户端。
2. 创建站点上下文。
3. 调用 Qoder `requireUser`。
4. 读取环境变量。
5. 把依赖注入 `application()`。

`functions/routes.mjs` 负责：

- 路径归一化。
- 公开健康检查与 OpenAPI。
- 业务接口鉴权。
- 从认证用户得到 `ownerId`。
- 分发到对话、课程、掌握度、团队、文献、笔记、卡片、计划、管理等领域模块。

### 4.5 本地运行时

本地服务：

- [server/index.js:23](../server/index.js#L23)
- [server/index.js:3849](../server/index.js#L3849)
- [server/index.js:4064](../server/index.js#L4064)

特征：

- 监听 `127.0.0.1:8787`。
- 托管 `app/dist`。
- `/api/me` 返回固定本地用户 `local-user`。
- 数据写入 `data/` 下的 JSON 与 Markdown 文件。
- 配置文件权限为 `0600`。
- 写入采用临时文件与原子重命名。

### 4.6 双运行时边界

| 维度 | 云端 | 本地 |
| --- | --- | --- |
| 入口 | Deno Edge Function | Node HTTP 服务 |
| 鉴权 | Qoder 会话 + `requireUser` | 固定本地用户 + Host/Origin 校验 |
| 数据 | Postgres JSONB 文档 | JSON 文件 + Markdown vault |
| 模型密钥 | 服务端文档或站点 Secret | 本地配置文件 |
| 部署 | Qoder Sites | 本机进程 |
| 数据同步 | 不自动同步到本地 | 不自动同步到云端 |

本地与云端共享部分领域模块，例如 `agent-runtime.mjs`、`team-runner.mjs`、`lesson.mjs`，但路由和存储实现是分开的。

---

## 5. 请求生命周期与 API 模式

### 5.1 云端与本地模式选择

模式选择逻辑见 [app/src/lib/api.js:4](../app/src/lib/api.js#L4)。

```text
file:
localhost / 127.0.0.1 / 0.0.0.0 / ::1
→ 本地模式

其他域名
→ 默认云端模式

任意域名 + ?local
→ 强制本地模式
```

API 前缀：

| 模式 | 前缀 |
| --- | --- |
| 云端 | `/functions/v1/app` |
| 本地 | 空字符串，直接请求 `/api/...` |

请求使用 `credentials: 'same-origin'`，因此云端登录态由 Qoder 站点会话提供。

### 5.2 典型请求时序

```mermaid
sequenceDiagram
    accTitle: COISLE Request Lifecycle
    accDescr: 一次典型请求从 React 界面进入 API 模式分流，再经过鉴权、业务路由、模型或工具调用、数据读写并返回界面。

    participant UI as React 界面
    participant State as AppProvider
    participant API as API 客户端
    participant Auth as 鉴权边界
    participant Route as 统一路由
    participant Domain as 领域模块
    participant Model as 模型 / 工具
    participant Store as 数据存储

    UI->>State: 用户操作
    State->>API: 调用业务接口
    API->>API: 根据 URL 选择云端或本地
    API->>Auth: 携带同源会话
    Auth->>Auth: 验证用户与权限
    Auth->>Route: 注入 ownerId
    Route->>Domain: 分发请求
    Domain->>Store: 读取配置与上下文
    Store-->>Domain: 返回用户文档
    Domain->>Model: 调用模型或工具
    Model-->>Domain: 返回文本 / JSON / 流式事件
    Domain->>Store: 写入结果与事件
    Domain-->>API: JSON 或 SSE
    API-->>State: 更新状态
    State-->>UI: 渲染结果
```

### 5.3 公开与受保护接口

公开接口：

- `GET /api/health`
- `GET /api/openapi`

其他业务接口需要认证。云端数据隔离依赖服务端使用认证用户的 `owner_id`，不是前端传入的任意用户 ID。

### 5.4 本地请求安全边界

本地服务会校验：

- Host。
- Origin。
- JSON Content-Type。
- 本地回环监听地址。

这些检查降低本地服务被恶意网页直接调用的风险。

---

## 6. 数据模型与持久化

### 6.1 云端数据库 schema

```mermaid
erDiagram
    accTitle: COISLE Cloud Data Model
    accDescr: 云端数据由按用户和文档键存储的 JSONB 文档表，以及按用户和周期存储的 API 用量表组成；用户关系由应用层 owner_id 建立。

    QODER_USER ||..o{ COISLE_DOCS : "owner_id 应用层隔离"
    QODER_USER ||..o{ COISLE_API_USAGE : "owner_id 用量归属"

    COISLE_DOCS {
        text owner_id PK
        text doc_key PK
        jsonb content
        timestamptz updated_at
    }

    COISLE_API_USAGE {
        text owner_id PK
        text period PK
        integer requests
        integer prompt_tokens
        integer completion_tokens
        integer chars
        timestamptz updated_at
    }
```

实际 schema 见 [schema.sql:1](../schema.sql#L1)。

### 6.2 文档类型

`DOC_KEYS` 定义了约 26 类用户文档，见 [functions/cloud-docs.mjs:15](../functions/cloud-docs.mjs#L15)。

| 类别 | `doc_key` | 内容 |
| --- | --- | --- |
| 配置 | `config` | 模型配置、偏好、公共 API 关联 |
| 笔记 | `vault` | Markdown 笔记、标签、双链、元数据 |
| 闪卡 | `cards` | 卡片、复习记录、调度状态 |
| 会话 | `conversations` | 对话消息、课程文档、归档状态 |
| 记忆 | `memory` | 可引用记忆、来源、置信度 |
| 运行 | `runs` | AgentRun、学习回执、工具轨迹 |
| 技能 | `skills` | 自定义技能 |
| 经验 | `experiences` | 经验卡 |
| 插件 | `plugins` | 插件与连接器清单 |
| 计划 | `plan` | 课程、作业、待办、掌握度 |
| 团队 | `teams` | 团队成员、模型、技能、MCP |
| 社交 | `social` | 个人主页与分享资料 |
| 画布 | `canvas` | 单文档多房间画布 |
| 工作流 | `workflows` | 自动化工作流 |
| MCP | `mcp` | 远程 MCP 配置 |
| 考核 | `assessment` | 测验与作答记录 |
| 教材 | `textbook` | 课本、章节（无学习进度字段） |
| 专注 | `focus` | 专注计时会话 |
| 事件 | `events` | 事件队列与序列号 |
| 双生 | `twin` | 学习者状态快照 |
| 教练 | `coach` | 今日教练建议 |
| 种子 | `seeds` | 灵感种子 |
| 项目 | `projects` | 学习项目 |
| 承诺 | `commitment` | 承诺等级与回检 |

### 6.3 并发写入

部分关键写路径使用 `updated_at` 乐观并发控制：

- 闪卡复习。
- 团队文档更新。
- 掌握度尝试写回。

例如掌握度写回会读取当前文档元数据，应用变更，然后仅在 `updated_at` 未变化时写入；冲突时最多重试 6 次，见 [functions/routes.mjs:3664](../functions/routes.mjs#L3664)。

普通文档写入更多采用“读取后整体更新”，不是跨文档事务。

### 6.4 本地数据

本地数据目录：

```text
data/
├── config.json
├── vault/
├── cards.json
├── conversations.json
├── memory.json
├── skills.json
├── plugins.json
├── experiences.json
├── runs.json
└── .trash/
```

本地与云端数据相互独立，不会自动双向同步。

### 6.5 浏览器本地数据

浏览器 `localStorage` 主要保存：

- 掌握学习会话快照。
- 侧栏 AI 对话。
- 离线降级数据。
- 宫殿布局与房间内容。
- 成就与卡面皮肤状态。
- 专注计时器与本地会话。
- 本机提醒。
- 视频字幕缓存。
- 部分 UI 偏好与去重标记。

掌握学习存储键为 `coisle.lesson-session.v1`，并按 owner 作用域隔离，见 [app/src/components/LessonSession.jsx:17](../app/src/components/LessonSession.jsx#L17)。

---

## 7. 模型、Agent 与工具运行时

### 7.1 模型配置

模型配置支持：

- OpenAI 兼容。
- Anthropic。
- Gemini。
- Ollama。
- Custom。

配置字段包括：

```text
id
name
type
baseUrl
apiKey
model
createdAt
```

返回前端时密钥会脱敏，见 [functions/cloud-docs.mjs:77](../functions/cloud-docs.mjs#L77)。

### 7.2 供应商适配

供应商适配层负责：

- OpenAI / Ollama / Custom：`/chat/completions`。
- Anthropic：`/v1/messages`。
- Gemini：模型端点与流式生成。
- 三类 SSE 流式解析。
- JSON 非流式响应兼容。
- 参数不兼容时的有限回退。

主要实现见 [functions/providers.mjs:254](../functions/providers.mjs#L254)。

### 7.3 普通聊天与 Agent Runtime 的区别

这是系统中最容易混淆的地方。

| 路径 | 是否进入 `runAgentTurn` | 工具循环 |
| --- | --- | --- |
| `POST /api/chat` | 否 | 直接流式调用模型 |
| `POST /api/agent` | 是 | 最多 3 轮工具循环 |
| 团队聊天 | 部分路径使用 | 团队调度与成员执行 |
| 完整课程 | 否 | 大纲与章节顺序生成 |
| 掌握学习 | 否 | 前端状态机多次调用 `/api/ai/json` |

普通聊天后端见 [functions/routes.mjs:531](../functions/routes.mjs#L531)。

全局 Agent 后端见 [functions/routes.mjs:909](../functions/routes.mjs#L909)。

### 7.4 Agent Runtime 工具循环

`runAgentTurn` 的流程：

1. 调用模型。
2. 检查输出是否包含 `TOOL_CALL:`。
3. 解析工具名与参数。
4. 执行工具。
5. 把工具结果作为下一轮用户消息。
6. 再调用模型。
7. 最多执行 `maxToolRounds` 轮。
8. 返回文本、工具调用记录和来源。

实现见 [functions/agent-runtime.mjs:202](../functions/agent-runtime.mjs#L202)。

支持的工具：

| 工具 | 作用 |
| --- | --- |
| `search_knowledge` | 搜索知识文档 |
| `search_literature` | 检索文献 |
| `web_search` | 网页搜索 |
| `web_read` | 读取网页 |
| `wiki` | 维基摘要 |
| `github_search` | GitHub 搜索 |
| `mcp` | 调用远程 MCP 工具 |

工具失败不会凭空变成成功，而会返回明确的失败摘要或证据不足状态。

### 7.5 文献研究

文献研究支持：

- Crossref。
- OpenAlex。
- Semantic Scholar。
- arXiv。

多库结果会去重并形成文献快照。AI 文献总结要求服务端绑定快照，L1 仅元数据证据会被拒绝，避免模型无依据扩写。

主要实现见 [functions/research.mjs:11](../functions/research.mjs#L11)。

### 7.6 网页与媒体工具

网页工具具备：

- HTTPS 限制。
- 域名白名单。
- 逐跳重定向校验。
- 私网、回环、元数据地址拦截。

媒体代理只允许固定媒体源主机。

当前“浏览器”能力主要是：

- iframe 页面阅读。
- 搜索与来源保存。
- 视频播放器。
- 团队浏览器工作流。

没有证据表明存在无头浏览器自动点击、自动填表或任意网页操作。

### 7.7 MCP 边界

MCP 配置支持 `stdio`、`http`、`sse` 类型，但执行层明确拒绝 `stdio`。当前可确认执行的是远程 HTTP/SSE。

这是安全边界：COISLE 不在云端执行任意本地命令。

### 7.8 站点公共 API 与配额

站点公共 API 支持：

- 站长启用或暂停。
- 站长绕过配额。
- 日请求数。
- 日 Token。
- 月 Token。
- 按用户用量记录。
- 站点管理员聚合查看。

公共 API Key 只保存在服务端，前端读取时脱敏。

---

## 8. 普通对话教学链路

### 8.1 入口类型

普通对话有三个主要入口：

| 入口 | 接口 | 存储 |
| --- | --- | --- |
| 主聊天 `ChatView` | `POST /api/chat` SSE | 主会话 |
| 侧栏 `SideAI` | `POST /api/chat` SSE | 仅 localStorage |
| 全局助手 `GlobalAssistant` | `POST /api/agent` JSON | 全局助手历史 |

主聊天与侧栏使用 `streamChatWithReasoning`，见 [app/src/components/chat/chat-stream.js:8](../app/src/components/chat/chat-stream.js#L8)。

### 8.2 主聊天时序

```mermaid
sequenceDiagram
    accTitle: Conversational Teaching Sequence
    accDescr: 普通对话教学由浏览器完成上下文检索与教学姿态判断，后端直接流式调用模型，前端解析事件并保存会话。

    participant User as 学习者
    participant Chat as ChatView
    participant Context as 上下文与 Director
    participant API as 云端或本地 API
    participant Provider as 模型供应商
    participant Store as 会话与事件存储

    User->>Chat: 输入问题 / 附件
    Chat->>Chat: 建立会话与占位消息
    Chat->>Context: 检索笔记、卡片、记忆、技能
    Context->>Context: 判断学习者状态与教学姿态
    Context-->>Chat: system 与 contextManifest
    Chat->>API: POST /api/chat
    API->>API: 鉴权、模型配置、额度检查
    API->>Provider: streamProvider
    Provider-->>API: 文本 / 推理流
    API-->>Chat: meta
    API-->>Chat: delta / reasoning
    API-->>Chat: done / error / aborted
    Chat->>Chat: 解析 Markdown 与交互块
    Chat->>Store: 保存会话、usage、run
    Chat-->>User: 展示回答与后续操作
```

### 8.3 第一步：提交问题与附件

`ChatView.send()` 位于 [app/src/views/chat/ChatView.jsx:1378](../app/src/views/chat/ChatView.jsx#L1378)。

发送时会：

1. 规范化用户文本。
2. 等待附件解析。
3. 建立或复用会话 ID。
4. 乐观插入用户消息。
5. 插入 `streaming: true` 的助手占位消息。
6. 启动保存、自动工具与路由逻辑。

附件导入后，会以 fire-and-forget 方式调用 `/api/vault/import`，把文件内容导入笔记。

### 8.4 第二步：浏览器端上下文检索

发送前，前端会检索：

- 笔记。
- 经验卡。
- 可引用记忆。
- 闪卡。
- 种子笔记。
- 事件队列。
- 技能。
- 插件。
- 用户手动启用的工具芯片。

上下文预算：

```text
总预算：4000 tokens
单项上限：500 tokens
最多条目：8
```

历史压缩：

```text
最多保留 4 轮
预算约 1200 tokens
```

相关代码见 [app/src/views/chat/ChatView.jsx:1012](../app/src/views/chat/ChatView.jsx#L1012)。

### 8.5 第三步：Director 教学姿态判断

前端依次执行：

```text
listen
→ readLearnerState
→ chooseStance
→ proposeMoves
→ rankMoves
→ decide
```

`director.mjs` 是规则函数，不调用模型，见 [functions/director.mjs:66](../functions/director.mjs#L66)。

它会根据：

- 用户文本中的挫败、回避、正反馈等信号。
- 最近错误。
- 掌握度。
- 到期卡片数量。
- 动机水平。

选择本轮姿态，例如支持、挑战、诊断或推进，并选出优先教学动作。

这些内部标签不会直接展示给用户，而是转成 system 提示，引导模型采用相应讲解方式。

### 8.6 第四步：组装 system 与 messages

最终 system 由三部分组成：

1. 有界上下文。
2. 用户人格与学习方法。
3. Director 本轮姿态提示。

实际发送给模型的 messages 只保留压缩后的 user/assistant 文本，避免把全部 UI 状态和工具记录无限制塞进上下文。

请求体核心字段：

```json
{
  "messages": [],
  "system": "",
  "contextManifest": {},
  "profileId": "",
  "temperature": 0.7,
  "maxTokens": 4096,
  "reasoningEffort": ""
}
```

`maxTokens` 至少为 4096，见 [app/src/views/chat/ChatView.jsx:1132](../app/src/views/chat/ChatView.jsx#L1132)。

### 8.7 第五步：后端鉴权、配置与额度检查

`handleChat` 会：

1. 检查用户限制。
2. 读取配置文档。
3. 根据 `profileId` 选择模型。
4. 检查是否存在配置与 API Key。
5. 检查站点公共 API 权限与配额。
6. 计算 Token 预算。
7. 建立 AbortController。
8. 创建 SSE ReadableStream。

实现见 [functions/routes.mjs:531](../functions/routes.mjs#L531)。

### 8.8 第六步：模型流式调用

后端直接调用 `streamProvider`，不进入 `runAgentTurn`。

这意味着：

- 主聊天不会因为模型输出了 `TOOL_CALL` 就自动执行任意服务端工具。
- 主聊天的文献、实验、计时器等能力，主要由前端规则或模型协议块触发。
- 真正的服务端工具代理主要发生在 `/api/agent` 和团队路径。

### 8.9 SSE 事件协议

| 事件 | 字段 | 含义 |
| --- | --- | --- |
| `meta` | `profile`, `startedAt`, `quota`, `budget` | 本次模型调用元信息 |
| `delta` | `text` | 正文增量 |
| `reasoning` | `text` | 上游真实推理增量 |
| `retry` | `attempt`, `reason`, `reset` | 准备重试 |
| `done` | `chars`, `ms`, `endedAt`, `truncated` | 正常结束 |
| `error` | `message` | 模型或上游错误 |
| `aborted` | 无 | 用户或连接中止 |

前端解析器见 [app/src/components/chat/chat-stream.js:56](../app/src/components/chat/chat-stream.js#L56)。

### 8.10 第七步：前端流式刷新

前端使用批量刷新器，约 10 FPS 更新界面，避免每个 token 都触发 React 重渲染。

停止行为：

- 前端 abort。
- 后端取消 provider。
- 后端发送 `aborted`。
- 前端保留部分内容并标记为停止。

超时行为：

- 90 秒没有新 SSE 数据，前端判定 `STALLED`。

截断行为：

- 没有收到 `done` 且不是用户主动取消，标记为 `partial`。
- 保留已生成内容并提示连接中断。

### 8.11 第八步：回答解析与渲染

回答结束后，前端会解析：

- Markdown。
- `coisle-ui` 生成式界面。
- `coisle-cards` 卡片协议。
- `coisle-lab` 实验协议。
- 引用与来源。
- 建议问题。
- trace 步骤。

协议优先级为：

```text
coisle-ui > coisle-cards > coisle-lab
```

### 8.12 第九步：保存与沉淀

自动执行：

- 保存会话。
- 刷新会话列表。
- 记录模型事件。
- 记录 usage。
- 写入 run。
- 执行已完成模型请求中的协议块。
- 触发 `coisle:chat-complete`。

需要用户显式操作：

- 保存为笔记。
- 添加闪卡。
- 确认记忆。
- 导入计划。
- 创建种子或项目。
- 建立双链。

`sediment` 默认只是待确认建议，不自动写入长期记忆。

### 8.13 普通聊天中的工具触发

普通聊天中的工具主要来自两类机制：

1. `applyAutoTools` 根据用户文本正则触发文献、实验、计时器等。
2. 模型输出围栏协议块，前端解析后执行对应动作。

这与 `/api/agent` 的服务端 `TOOL_CALL` 循环不同。

### 8.14 侧栏 AI 的存储边界

`SideAI` 不写主会话，只保存到：

```text
coisle.chat.sideThreads.v1
```

因此侧栏对话不会出现在主会话列表中，也不会自动进入云端会话文档。

---

## 9. 完整课程讲授链路

### 9.1 定位

完整课程不是持续流式课堂，而是一次性生成一份可交互课程文档。

它适合：

- “系统讲一下这个概念。”
- “从零基础教我这一章。”
- “给我一份完整课程，包括定义、推导、例题和实验。”

### 9.2 入口条件

完整课程入口位于 [app/src/views/chat/ChatView.jsx:1515](../app/src/views/chat/ChatView.jsx#L1515)。

条件包括：

- 无附件。
- 非计划模式。
- 当前路由为 `model`。
- 无 mentions。
- 问题匹配教学意图。

如果接口不存在、失败或离线，前端会静默回退到普通聊天流。

### 9.3 完整课程时序

```mermaid
sequenceDiagram
    accTitle: Full Course Generation Sequence
    accDescr: 完整课程由教学意图触发，后端生成大纲后逐章生成内容块，经过质量门和兜底后返回 JSON 课程文档，由前端保存并渲染。

    participant User as 学习者
    participant Chat as ChatView
    participant API as 课程接口
    participant Prompt as 课程提示词
    participant Builder as buildLesson
    participant Model as 模型供应商
    participant UI as UiDocument

    User->>Chat: 提出课程请求
    Chat->>Chat: 插入 coursePending 占位
    Chat->>API: POST /api/teach/lesson
    API->>API: 读取模型配置与计划
    API->>Prompt: 构建教学约束
    Prompt->>Builder: concept / question / context
    Builder->>Model: 生成 4–6 章大纲
    Model-->>Builder: outline
    loop 逐章生成
        Builder->>Model: 生成章节 blocks
        Model-->>Builder: 章节内容
    end
    Builder->>Builder: 质量门、重写、补块、兜底
    Builder-->>API: lesson + coisle.ui/v1
    API-->>Chat: JSON 课程文档
    Chat->>Chat: 保存 courseDoc 到会话
    Chat->>UI: 渲染交互块
    UI-->>User: 完整课程
```

### 9.4 服务端接口

接口路由见 [functions/routes.mjs:2778](../functions/routes.mjs#L2778)。

后端会：

1. 读取用户配置。
2. 选择模型 profile。
3. 检查公共 API 权限。
4. 以 90 秒超时调用模型。
5. 读取计划文档用于作业排程。
6. 调用 `handleLessonRequest`。
7. 记录用量。
8. 记录 `lesson.generated` 事件。
9. 返回 JSON。

### 9.5 课程提示词

课程提示词定义了固定学习者画像：

- 怕数字。
- 需要直观解释。
- 容易走神。
- 先结论与直觉。
- 后公式与推导。
- 短段落。
- 严格作业与练习。

提示词见 [functions/lesson-prompt.mjs:17](../functions/lesson-prompt.mjs#L17)。

### 9.6 两阶段生成

核心实现见 [functions/lesson.mjs:2325](../functions/lesson.mjs#L2325)。

第一阶段：大纲

```text
generateOutline
→ 4–6 章
→ 每章标题、目标、内容约束
```

第二阶段：章节

```text
for each chapter:
    generateSection
    → 若干 blocks
    → 加入 rawBlocks
```

限制：

- 最多 6 章。
- 总预算约 100 秒。
- 单章失败不会立即拖垮整节课。
- 后续质量门会尝试补全。

### 9.7 质量门与降级

生成流程包含多级保护：

| 阶段 | 行为 |
| --- | --- |
| 无模型 | 使用确定性 fallback 课程 |
| 章节全部失败 | 尝试用大纲恢复课程 |
| 正文太短或缺模态 | 调用模型重写一次 |
| 仍缺必要块 | 调用模型只补缺失块 |
| 仍不达标 | 使用确定性模板补齐 |
| 最终质量门失败 | 返回 fallback 课程 |
| 整体异常 | 返回带错误原因的 fallback |

因此完整课程接口倾向于“尽量给出一份可读课程”，而不是直接失败。

### 9.8 生成式 UI 协议

协议名称：

```text
coisle.ui/v1
```

定义见 [functions/ui-protocol.mjs:16](../functions/ui-protocol.mjs#L16)。

主要 block 类型：

| 类型 | 作用 |
| --- | --- |
| `prose` | 正文与直觉解释 |
| `figure` | 图片 |
| `svg` | SVG 示意图 |
| `icon` | 图标 |
| `diagram` | 结构图 |
| `plot` | 交互函数图像 |
| `plot3d` | 三维曲面 |
| `image` | 图像 |
| `sim` | 参数模拟 |
| `game` | 交互游戏 |
| `quiz` | 测验 |
| `steps` | 分步骤讲解 |
| `compare` | 对比 |
| `video` | 视频 |
| `video_suggestion` | 视频建议 |
| `review_note` | 复习笔记 |
| `mistake_set` | 错题集 |
| `flashcards` | 闪卡 |
| `one_page` | 一页总结 |
| `lab_library` | 实验库 |
| `plan_tasks` | 计划与作业任务 |

渲染分发见 [app/src/components/ui/UiDocument.jsx:467](../app/src/components/ui/UiDocument.jsx#L467)。

### 9.9 长课程分段渲染

当课程超过 10 个 block 或标记为长课程时，`UiDocument` 会分段渲染：

```text
每段 4–12 个 block，默认 8 个
显示“第 X / Y 段”
提供上一段 / 下一段
最后一个 block 提供文字版说明
```

这样避免一次性渲染大量交互组件导致页面卡顿。

### 9.10 课程保存

课程消息会保存：

```text
content = lesson.text
courseDoc = lesson.ui
meta.fullCourse
meta.courseMeta
```

因此课程随会话持久化，重新打开会话可以继续查看。

### 9.11 作业与计划

`buildHomeworkSchedule` 会在课程生成时 deterministic 地计算作业排程，见 [functions/lesson.mjs:1459](../functions/lesson.mjs#L1459)。

但“计算排程”不等于“写入计划”。

前端只有用户点击“加入我的计划”才调用 `/api/plan/import`，见 [app/src/components/ui/UiDocument.jsx:406](../app/src/components/ui/UiDocument.jsx#L406)。

### 9.12 课程测验的当前边界

课程内 quiz 当前主要记录完成事件，不自动判分，也不会自动标记通过，见 [app/src/components/ai/Questionnaire.jsx:8](../app/src/components/ai/Questionnaire.jsx#L8)。

这意味着：

- 完整课程更适合“讲授与交互展示”。
- 自动判分与掌握度闭环主要发生在掌握学习链路。
- 课程内 toast 文案可能与实际判分能力存在不一致，后续需要修正。

### 9.13 当前不存在独立课堂页面

代码中没有独立的实时课堂页面。完整课程本质上是聊天消息中的交互文档。

当前也没有：

- 教师在线状态。
- 心跳 Presence。
- 后台自动续课。
- 多人在线共同听课。
- 实时白板协作。

---

## 10. 掌握学习链路

### 10.1 定位

掌握学习是 COISLE 中最接近“一对一教学”的链路。

它不是让模型一次讲完，而是形成一个可验证的学习闭环：

```text
诊断
→ 讲解
→ 学生复述
→ 练习
→ 模型评分
→ 掌握度写回
→ 反馈或补救
```

### 10.2 入口

掌握学习有两个主要入口：

1. 计划页的自适应学习路径。
2. 聊天中的“掌握检查”。

入口载荷包含：

```json
{
  "lessonSession": true,
  "conceptId": "concept-id"
}
```

计划页入口见 [app/src/views/plan/PlanView.jsx:218](../app/src/views/plan/PlanView.jsx#L218)。

### 10.3 学习上下文

`buildMasteryLessonContext` 会读取：

- 当前概念。
- 先修概念。
- 最多 4 段笔记。
- 最多 8 张卡片。
- 最多 4 门课程。
- 当前掌握度。
- 考试目标与截止时间。

实现见 [app/src/lib/mastery.js:191](../app/src/lib/mastery.js#L191)。

### 10.4 状态定义

状态集合见 [app/src/lib/lesson-session.js:14](../app/src/lib/lesson-session.js#L14)。

```mermaid
stateDiagram-v2
    accTitle: Mastery Learning State Machine
    accDescr: 掌握学习从诊断开始，经过可选定向卡片、讲解复述、练习评分和记录，再进入反馈、补救、复验或完成；取消与错误是旁路状态。

    [*] --> Idle: 创建会话
    Idle --> Diagnosing: 开始学习
    Diagnosing --> CardReview: 存在薄弱先修
    Diagnosing --> Teaching: 无定向卡片
    CardReview --> Teaching: 复习完成或跳过
    Teaching --> Generating: 所有讲解点已复述
    Generating --> Practice: 题目生成成功
    Practice --> Grading: 提交答案
    Grading --> Recording: 模型评分成功
    Recording --> Teaching: 首次答错，定向再教学
    Recording --> Feedback: 记录答案
    Feedback --> Practice: 还有题目
    Feedback --> Complete: 题目完成
    Teaching --> Generating: 再教学后复验
    Complete --> [*]: 完成或需复习
    Diagnosing --> Error: 调用失败
    Teaching --> Error: 调用失败
    Practice --> Error: 生成失败
    Grading --> Error: 评分失败
    Recording --> Error: 写回失败
    Idle --> Cancelled: 用户取消
    Teaching --> Cancelled: 用户取消
    Practice --> Cancelled: 用户取消
    Cancelled --> Diagnosing: 继续学习
```

### 10.5 持久化状态字段

会话快照包含：

| 字段 | 含义 |
| --- | --- |
| `sessionId` | 学习会话 ID |
| `conceptId` | 当前概念 |
| `phase` | 当前阶段 |
| `mode` | `standard` 或 `remediation` |
| `context` | 笔记、卡片、课程、先修上下文 |
| `diagnosis` | 先修诊断结果 |
| `lessonPoints` | 讲解点 |
| `pointIndex` | 当前讲解点 |
| `pointsAcknowledged` | 已复述讲解点数 |
| `questions` | 练习题与 rubric |
| `questionIndex` | 当前题目 |
| `answers` | 答案、评分、requestId、是否记录 |
| `pendingGrade` | 待写回评分 |
| `pendingAttempt` | 待写回 requestId |
| `targetedCards` | 定向复习卡 |
| `modelCalls` | 已用模型调用数 |
| `draftAnswer` | 当前答案草稿 |
| `reteachingUsed` | 是否已再教学 |
| `verificationUsed` | 是否已复验 |
| `adaptation` | 学习结果类型 |
| `nextConceptId` | 下一概念 |
| `error` | 错误操作、消息、是否可重试 |
| `cancelled` | 是否取消 |
| `expiresAt` | 过期时间 |

字段定义见 [app/src/lib/lesson-session.js:72](../app/src/lib/lesson-session.js#L72)。

### 10.6 诊断阶段

`runStart` 会：

1. 确认概念仍存在。
2. 确认先修概念已解锁。
3. 如果已掌握，直接快进完成。
4. 调用模型诊断先修。
5. 标记 `mastered`、`weak`、`unknown`。
6. 如果存在薄弱点，选择最多 2 张定向卡片。
7. 进入卡片复习或直接进入讲解。

实现见 [app/src/lib/lesson-session.js:439](../app/src/lib/lesson-session.js#L439)。

### 10.7 定向卡片复习

定向卡片不是普通“翻卡片”，而是掌握学习的前置补救：

- 最多 2 张。
- 与薄弱概念关联。
- 学生选择 0–3 分。
- 写回卡片复习接口。
- 更新掌握度。
- 复习完成后进入讲解。

如果学生跳过卡片，也可以直接进入讲解。

### 10.8 讲解阶段

模型生成 2–4 个讲解点。

每个讲解点包含：

- 标题。
- 解释。
- 必要公式或例子。
- 理解检查要求。

学生每看完一点，必须输入至少 6 个字的复述，才能继续，见 [app/src/components/LessonSession.jsx:254](../app/src/components/LessonSession.jsx#L254)。

“我已理解”按钮不再被视为有效证据。

### 10.9 练习阶段

所有讲解点复述完成后，进入题目生成：

| 模式 | 题数 |
| --- | ---: |
| 标准 | 2 |
| 补救 | 5 |
| 复验 | 1 |

每题包含：

```text
prompt
rubric
id
```

如果模型没有返回足量题目或缺少评分标准，状态机会报错，不会伪造题目。

### 10.10 评分阶段

学生提交答案后：

1. 保存 `draftAnswer`。
2. 生成 `requestId`。
3. 进入 `grading`。
4. 调用模型按 rubric 评分。
5. 得到：

```json
{
  "correct": true,
  "score": 0.9,
  "feedback": "..."
}
```

如果模型没有返回有效判定与反馈，本次答案不会记录。

### 10.11 幂等写回

评分成功后进入 `recording`，调用：

```text
POST /api/mastery/attempt
```

服务端使用 `requestId` 防止重复记账，并通过 `updated_at` CAS 避免并发覆盖，见 [functions/routes.mjs:3664](../functions/routes.mjs#L3664)。

写回结果包括：

```json
{
  "mastery": {},
  "revision": 1,
  "recorded": true,
  "duplicate": false
}
```

### 10.12 补救与复验

如果学生首次答错：

1. 进入定向再教学。
2. 模型根据错误答案与反馈生成新的讲解点。
3. 学生重新复述。
4. 生成 1 道复验题。
5. 复验通过则继续。
6. 复验仍失败则进入 `needs-review`。

系统不会把失败伪装成掌握。

### 10.13 完成类型

最终 `adaptation` 可能为：

| 值 | 含义 |
| --- | --- |
| `on-track` | 当前作答正常 |
| `targeted-review` | 存在薄弱点，需要定向复习 |
| `needs-review` | 复验仍未通过 |
| `fast-forwarded` | 掌握证据已达到目标，跳过重复练习 |
| `continue` | 正常完成当前练习 |

### 10.14 保护限制

限制定义见 [app/src/lib/lesson-session.js:3](../app/src/lib/lesson-session.js#L3)。

| 限制 | 值 |
| --- | ---: |
| 标准题数 | 2 |
| 最大题数 | 5 |
| 额外复验题 | 1 |
| 最大讲解点 | 4 |
| 最大模型调用 | 12 |
| 最长会话时长 | 15 分钟 |
| 单次模型调用超时 | 45 秒 |
| 最大答案长度 | 4000 字 |
| 最大定向卡片 | 2 |

### 10.15 取消与恢复

- 取消会 abort 当前调用。
- 已完成答案与当前进度保留。
- 会话快照写入 localStorage。
- 重新进入时可恢复。
- 评分或保存失败不会写入虚假成功。
- 重试会根据 `pendingGrade`、`pendingAttempt`、`draftAnswer` 等状态恢复。

---

## 11. 专家团与全局大总管链路

### 11.1 团队模型

每个团队成员可以拥有：

- 独立模型配置。
- 独立系统指令。
- 独立技能。
- 独立插件。
- 独立 MCP。
- 独立浏览器开关。
- 记忆共享策略。

主 Agent 或“大总管”负责规划、派单和汇总，不占普通成员席位。

### 11.2 团队调度顺序

```mermaid
flowchart TB
    accTitle: Expert Team Dispatch Flow
    accDescr: 团队任务优先按点名或所有人执行，否则由主 Agent 选择成员；路由失败回落全员，成员并行执行后由主 Agent 汇总。

    task["团队任务"] --> mention{"有点名或 @everyone？"}
    mention -->|"有"| selected["执行被点名成员"]
    mention -->|"没有"| router["主 Agent 选择 1–2 位成员"]
    router --> route_ok{"路由成功？"}
    route_ok -->|"是"| selected
    route_ok -->|"否"| all_members["回落全体成员"]
    selected --> parallel["成员并行执行"]
    all_members --> parallel
    parallel --> usable{"有可用产出？"}
    usable -->|"有"| synthesis["主 Agent 汇总"]
    usable -->|"没有"| failed["全部失败"]
    synthesis --> result["保存结果与回执"]
    failed --> result
```

核心实现见 [functions/team-runner.mjs:35](../functions/team-runner.mjs#L35)。

### 11.3 调度规则

优先级：

1. `@everyone` / `@所有人`。
2. `@成员名` 或直接写成员名。
3. 主 Agent 输出 JSON 路由。
4. 路由失败回落全体成员。

主 Agent 路由输出示例：

```json
{
  "memberIds": ["member-id"],
  "reason": "该成员具备相关领域配置"
}
```

### 11.4 成员并行执行

被选中的成员通过 `Promise.all` 并行执行。

每个成员：

- 使用自己的模型配置。
- 使用自己的技能与插件。
- 只处理职责范围内内容。
- 区分事实、推断与假设。
- 不编造文献、数字或 DOI。

### 11.5 主 Agent 汇总

汇总提示词要求：

- 保留成员分歧。
- 标出缺乏证据的点。
- 不引入成员产出之外的新事实。
- 给出可验证的下一步。

如果主 Agent 汇总失败：

- 状态为 `partial`。
- 保留成员产出。
- 明确显示汇总失败。

如果所有成员都失败：

- 状态为 `error`。
- 提示检查模型配置或稍后重试。

### 11.6 全局大总管

全局助手 `/api/agent` 可以：

- 查看团队目录。
- 检索知识与文献。
- 调用网页与 MCP。
- 输出严格 `ACTION` JSON 触发团队。
- 收回团队结果。
- 把协调信息、成员结果和最终综合写回同一条团队对话。

团队动作协议：

```text
ACTION: {"action":"run_team","teamId":"...","task":"..."}
```

只有通过校验的动作才会执行；普通建议不会自动执行。

---

## 12. 教学数据闭环与状态所有权

### 12.1 自动与显式行为

| 数据或行为 | 是否自动 | 说明 |
| --- | --- | --- |
| 会话消息保存 | 自动 | 主聊天保存到会话文档 |
| 模型 usage | 自动 | 记录请求、Token、字符 |
| AgentRun | 自动 | 聊天完成后 best-effort 写入 |
| 模型完成/失败事件 | 自动 | 写入事件文档 |
| 附件导入笔记 | 自动 | 上传解析后 fire-and-forget |
| 文献快照 | 自动 | 检索后由服务端创建 |
| 闪卡添加 | 显式 | 用户点击添加 |
| 记忆确认 | 显式 | 用户确认后写入 |
| 笔记保存 | 显式 | 用户选择保存 |
| 计划导入 | 显式 | 用户点击加入计划 |
| 掌握度写回 | 自动但有条件 | 必须发生真实作答与模型评分 |
| 课程生成 | 自动 | 教学意图命中后执行 |
| 课程作业写回计划 | 显式 | 用户点击导入 |
| 课程 quiz 判分 | 当前不自动 | 仅记录完成事件 |

### 12.2 数据所有权

| 数据 | 所有者 | 存储位置 |
| --- | --- | --- |
| 云端用户文档 | Qoder 用户 | `coisle_docs` |
| API 用量 | Qoder 用户 + 周期 | `coisle_api_usage` |
| 站点公共 API 配置 | 站点文档 | 特殊 owner `__coisle_site__` |
| 站长配置 | 站点文档 | 特殊 owner `__coisle_site__` |
| 站点日志 | 站点文档 | 特殊 owner `__coisle_site__` |
| 本地数据 | 本机用户 | `data/` |
| 掌握学习进度 | 当前浏览器用户 | localStorage |
| 侧栏对话 | 当前浏览器 | localStorage |

### 12.3 学习闭环

```mermaid
flowchart LR
    accTitle: COISLE Learning Feedback Loop
    accDescr: 学习行为产生回答、课程和练习，练习结果更新掌握度，掌握度影响后续计划、复习和教学姿态，形成闭环。

    question["提问 / 学习任务"] --> answer["回答或课程"]
    answer --> interaction["实验 / 复述 / 练习"]
    interaction --> grade["评分与反馈"]
    grade --> mastery["掌握度"]
    mastery --> plan["计划与先修解锁"]
    plan --> review["闪卡与定向复习"]
    review --> question
    answer --> notes["笔记与记忆"]
    notes --> question
```

---

## 13. 异常、重试、取消与降级

### 13.1 普通聊天重试

服务端最多尝试 2 次。

可重试情况通常包括：

- 超时。
- 429。
- 5xx。
- 网络错误。
- 空响应。

不重试情况通常包括：

- 用户中止。
- 鉴权失败。
- 多数 4xx。
- 未知错误。
- 已经输出正文。

如果已经输出正文，前端保留内容，不会重置后重试，避免重复回答。

### 13.2 参数兼容回退

如果上游返回 400，并明确提及：

- `max_completion_tokens`
- `temperature`

供应商适配层会做一次参数等价回退。

### 13.3 安全拦截回退

如果普通聊天在尚未输出正文时遇到疑似安全拦截，前端会：

1. 只保留最后一条用户消息。
2. 使用最小 system。
3. 降低温度。
4. 限制最大 Token。
5. 再请求一次。

这用于缓解长系统提示被上游误判的情况。

### 13.4 停止与超时

| 情况 | 行为 |
| --- | --- |
| 用户点击停止 | abort 请求，保留部分内容 |
| 90 秒无 SSE 数据 | 标记 `STALLED` |
| 未收到 `done` | 标记 `partial` |
| 模型正常结束 | 发送 `done` |
| 上游错误 | 发送 `error` |

### 13.5 完整课程降级

完整课程不会轻易失败：

- 单章失败继续后续章节。
- 全章失败尝试大纲恢复。
- 质量不足重写。
- 缺块补块。
- 最终 fallback。

如果接口本身失败，前端回退普通聊天。

### 13.6 掌握学习错误

掌握学习把错误分为：

- `diagnose`
- `teach`
- `practice`
- `grade`
- `record`
- `verification`
- `reteach`
- `limit`
- `expired`

评分失败不会记录答案；写回失败不会标记成功；可重试错误会显示“重试此步骤”。

### 13.7 离线降级

前端启动请求失败时：

- 进入 `offline` 状态。
- 从浏览器本地恢复数据。
- 如果是鉴权失败，提示登录。
- 如果是云端服务不可用，提示当前为本地降级数据。
- 降级状态下的写操作主要保存在浏览器本地。

---

## 14. 安全、权限与隐私边界

### 14.1 密钥边界

- 模型 Key 只保存在服务端。
- 前端读取配置时脱敏。
- 本地配置文件权限为 `0600`。
- 公共 API Key 不返回明文。
- 源码审计会扫描常见密钥模式。

### 14.2 用户隔离

云端业务接口从 Qoder 认证用户得到 `ownerId`，所有用户文档读写都按该 ID 过滤。

当前 schema 没有启用数据库 RLS，隔离依赖应用层正确使用 `owner_id`。

### 14.3 站点公共 API 权限

站点公共 API 支持：

- 站长认领。
- 仅站长修改。
- 启用开关。
- 日/月请求与 Token 配额。
- 站长绕过。
- 用量统计。

### 14.4 出站请求安全

网页与 MCP 出站请求会拦截：

- 私网地址。
- 本地回环。
- 云元数据地址。
- 非允许协议。
- 非白名单主机。

网页重定向会逐跳校验。

### 14.5 不执行任意代码

- 技能与插件是文本能力包。
- COISLE 不执行插件仓库代码。
- 云端与本地服务端都不执行 stdio MCP。
- MCP 仅支持远程 HTTP/SSE。

### 14.6 外部数据流

| 操作 | 数据去向 |
| --- | --- |
| 模型对话 | 用户配置的模型供应商 |
| 文献检索 | Crossref / OpenAlex / Semantic Scholar / arXiv |
| 网页读取 | 目标网页或允许的代理 |
| 语音转写 | 配置的 OpenAI 兼容转写端点 |
| MCP 调用 | 配置的远程 MCP Server |

语音音频只在内存中转发，不写入云端文档或本地 `data/`。

### 14.7 Qoder 鉴权黑盒

`functions/_qoder/backend.mjs` 由平台提供，不在仓库中。因此以下细节无法从当前代码确认：

- 会话签名校验细节。
- Token 刷新机制。
- 过期策略。
- 平台侧 Cookie 属性。
- 平台内部审计日志。

---

## 15. 测试、审计与发布验证

### 15.1 审计脚本

`dev/audit.mjs` 是仓库的标准审计闸门，包含：

1. 仓库同步检查。
2. 密钥与隐私扫描。
3. 本地数据未入库检查。
4. 前后端接口兼容。
5. React Hook 导入检查。
6. 数据库结构检查。
7. 依赖声明检查。
8. 版本号检查。
9. UI 契约与审计基线检查。
10. 生产构建。
11. 云端接口与调度 harness。

运行方式：

```bash
npm run audit
node dev/audit.mjs --full
```

### 15.2 当前测试规模

本次融合后：

```text
接口与调度测试：246/246
新增课程顺序测试：3/3
新增记忆测试：9/9
新增提醒测试：6/6
新增分享链接测试：5/5
总计：269/269
```

### 15.3 发布流程

既有站点的标准更新流程：

```text
修改源码
→ 递增运行时版本
→ 运行审计
→ 构建 app/dist
→ prepare_site
→ 等待校验
→ publish_site
→ 确认 published=true
→ 验证 /api/health 版本
→ 浏览器进入工作台验收
```

### 15.4 本次发布验证证据

| 层级 | 证据 |
| --- | --- |
| 本地源码 | `git status` 与 `origin/main` 一致 |
| 构建 | Vite 构建成功 |
| 协议测试 | 246/246 |
| 新增测试 | 23/23 |
| 发布状态 | `published: true`，操作成功 |
| 站点状态 | `active`，访问模式 `selected` |
| 线上健康 | HTTP 200，`ok: true`，`version: 5.99.0` |
| 浏览器 | 成功进入云端工作台 |

---

## 16. 当前限制与未知

### 16.1 教学链路限制

| 限制 | 影响 |
| --- | --- |
| 没有独立实时课堂页面 | 完整课程仍是聊天中的交互文档 |
| 完整课程不是流式生成 | 用户等待时间集中在一次 JSON 请求 |
| 课程 quiz 不自动判分 | 课程完成不等于掌握度提升 |
| 没有后台自动续课 | 学习推进依赖用户操作 |
| 没有教师在线状态 | “老师状态感知”主要感知学习者状态 |
| 课本章节入口未完全打通 | 专用章节讲解接口存在，但部分 UI 仍跳回普通聊天 |

### 16.2 数据与一致性限制

| 限制 | 影响 |
| --- | --- |
| 无跨文档事务 | 多文档更新可能出现部分成功 |
| 无数据库 RLS | 隔离依赖应用层 |
| 本地与云端不自动同步 | 切换环境需分别备份 |
| 掌握学习进度在 localStorage | 清浏览器数据可能丢失当前会话 |
| 会话有数量限制 | 云端最多保留约 200 条消息、200 个会话 |

### 16.3 平台与外部能力限制

| 限制 | 影响 |
| --- | --- |
| Qoder 鉴权内部实现不可见 | 无法从仓库确认全部会话细节 |
| 云端 PDF 解析未完成 | PDF 能力受限 |
| DOCX 依赖浏览器本地解析 | 云端行为与本地不完全一致 |
| MCP 仅远程 HTTP/SSE | 不支持本地 stdio 工具 |
| 跨站 iframe 点击受同源策略限制 | 浏览器页内交互有限 |
| 没有多人实时共同编辑 | 分享链接主要用于导入协作 |

### 16.4 代码层面的待关注点

| 问题 | 证据 | 建议 |
| --- | --- | --- |
| `SideAI` 可能重复追加当前问题 | `prior` 已含当前 user 消息，又追加 question | 后续用测试确认并修复 |
| 课程 quiz 提示与实现不一致 | toast 提到等待判分，但 Questionnaire 不自动判分 | 修正文案或接入 assessment |
| 双运行时路由并不完全同源 | 云端与本地分别实现 | 为关键路由增加契约测试 |
| 版本号漂移 | V13.2、5.99.0、package 版本不一致 | 建立统一版本来源 |
| README 新提交尚未重新部署 | 仅文档变化，无运行时代码差异 | 下一次功能部署时自然带上 |

---

## 17. 源码索引

### 17.1 前端入口与状态

| 文件 | 关键内容 |
| --- | --- |
| [app/src/main.jsx](../app/src/main.jsx) | React 入口 |
| [app/src/App.jsx](../app/src/App.jsx) | 启动页与工作台 |
| [app/src/lib/app-context.jsx:312](../app/src/lib/app-context.jsx#L312) | 初始化数据加载 |
| [app/src/lib/app-context.jsx:345](../app/src/lib/app-context.jsx#L345) | 离线与鉴权降级 |
| [app/src/lib/api.js:4](../app/src/lib/api.js#L4) | 云端/本地模式选择 |
| [app/src/views/Shell.jsx](../app/src/views/Shell.jsx) | 工作台外壳 |
| [app/src/views/chat/ChatView.jsx:1378](../app/src/views/chat/ChatView.jsx#L1378) | 聊天发送入口 |
| [app/src/views/chat/ChatView.jsx:1515](../app/src/views/chat/ChatView.jsx#L1515) | 完整课程入口 |
| [app/src/components/chat/chat-stream.js:8](../app/src/components/chat/chat-stream.js#L8) | SSE 解析 |
| [app/src/components/LessonSession.jsx:17](../app/src/components/LessonSession.jsx#L17) | 掌握学习持久化 |
| [app/src/components/LessonSession.jsx:254](../app/src/components/LessonSession.jsx#L254) | 讲解点复述 |
| [app/src/components/ui/UiDocument.jsx:467](../app/src/components/ui/UiDocument.jsx#L467) | 生成式 UI 分发 |
| [app/src/components/ai/Questionnaire.jsx:8](../app/src/components/ai/Questionnaire.jsx#L8) | 课程 quiz 边界 |

### 17.2 云端与本地后端

| 文件 | 关键内容 |
| --- | --- |
| [functions/index.ts](../functions/index.ts) | Deno Edge Function 入口 |
| [functions/routes.mjs:531](../functions/routes.mjs#L531) | 普通聊天 SSE |
| [functions/routes.mjs:909](../functions/routes.mjs#L909) | 全局 Agent 工具循环 |
| [functions/routes.mjs:1842](../functions/routes.mjs#L1842) | 统一路由与鉴权 |
| [functions/routes.mjs:2778](../functions/routes.mjs#L2778) | 完整课程接口 |
| [functions/routes.mjs:3664](../functions/routes.mjs#L3664) | 掌握度幂等写回 |
| [functions/cloud-docs.mjs:15](../functions/cloud-docs.mjs#L15) | 文档类型 |
| [functions/cloud-docs.mjs:43](../functions/cloud-docs.mjs#L43) | 运行时版本 |
| [functions/providers.mjs:254](../functions/providers.mjs#L254) | 供应商适配 |
| [functions/agent-runtime.mjs:202](../functions/agent-runtime.mjs#L202) | Agent 工具循环 |
| [functions/team-runner.mjs:35](../functions/team-runner.mjs#L35) | 团队调度与汇总 |
| [functions/lesson-prompt.mjs:17](../functions/lesson-prompt.mjs#L17) | 课程提示词 |
| [functions/lesson.mjs:2325](../functions/lesson.mjs#L2325) | 完整课程生成 |
| [functions/lesson.mjs:1459](../functions/lesson.mjs#L1459) | 作业排程 |
| [functions/ui-protocol.mjs:16](../functions/ui-protocol.mjs#L16) | `coisle.ui/v1` |
| [functions/director.mjs:66](../functions/director.mjs#L66) | 学习者状态判断 |
| [server/index.js:23](../server/index.js#L23) | 本地服务入口 |
| [server/index.js:3849](../server/index.js#L3849) | 本地静态与 API |
| [server/index.js:4064](../server/index.js#L4064) | 本地路由分发 |

### 17.3 数据与测试

| 文件 | 关键内容 |
| --- | --- |
| [schema.sql](../schema.sql) | 云端数据库 schema |
| [dev/audit.mjs](../dev/audit.mjs) | 审计闸门 |
| [dev/cloud-harness.mjs](../dev/cloud-harness.mjs) | 云端接口与调度测试 |
| [dev/lesson-order-test.mjs](../dev/lesson-order-test.mjs) | 课程顺序测试 |
| [dev/memory-system-test.mjs](../dev/memory-system-test.mjs) | 记忆系统测试 |
| [dev/reminders-test.mjs](../dev/reminders-test.mjs) | 提醒测试 |
| [dev/share-link-test.mjs](../dev/share-link-test.mjs) | 分享链接测试 |
| [AGENTS.md](../AGENTS.md) | 协作与部署约定 |
| [README.md](../README.md) | 当前产品说明 |

---

## 18. 术语表

| 术语 | 含义 |
| --- | --- |
| AppProvider | 前端全局状态与数据加载容器 |
| Director | 普通聊天的规则式教学姿态与动作选择器 |
| SSE | Server-Sent Events，用于普通聊天流式输出 |
| `coisle.ui/v1` | COISLE 生成式交互界面协议 |
| UiDocument | 生成式界面 block 渲染器 |
| LessonSession | 掌握学习前端状态机 |
| Mastery | 概念掌握度与先修解锁状态 |
| AgentRun | 一次 Agent 或学习任务的运行回执 |
| Sediment | 聊天后生成的待确认沉淀建议 |
| TOOL_CALL | Agent Runtime 的文本工具调用协议 |
| run_team | 全局 Agent 触发专家团的 JSON 动作 |
| Owner | 云端数据所属的 Qoder 用户 |
| CAS | Compare-and-Swap，基于 `updated_at` 的乐观并发控制 |
| MCP | Model Context Protocol，当前仅执行远程 HTTP/SSE |
| RLS | Row Level Security，当前 schema 未启用 |
| Fallback | 模型或主路径失败后的确定性降级方案 |

---

## 19. 全功能导航总表

本节是文档的“功能完整性”部分。前面的章节解释系统骨架与三条教学主线，本节逐个展开 COISLE 的真实工作区、工具、自动化、学习科学、个人生产力和站长管理能力。

### 19.1 一级导航与常驻入口

主导航定义在 [app/src/views/Shell.jsx:50](../app/src/views/Shell.jsx#L50)，侧栏项目定义在 [app/src/views/Shell.jsx:354](../app/src/views/Shell.jsx#L354)。

| 一级入口 | 视图 ID | 主要功能 |
| --- | --- | --- |
| 新对话 | `new` | 清空当前线程并开始新对话 |
| 对话 | `chat` | 主聊天、完整课程、侧栏 AI、研究面板、掌握学习入口 |
| 笔记与图谱 | `vault` | Markdown 笔记、双链、标签、图谱、导入、AI 闪卡 |
| 知栖 | `palace` | 记忆宫殿、房间、Forge、阅读进度、卡片与灵感 |
| 画布 | `canvas` | 多房间画布、节点、边、传送门、AI 整理 |
| 浏览器 | `browser` | 站内搜索、标签页、阅读模式、AI 浏览、任务模式、伴学 |
| 思维导图 | `mindmap` | 大纲、脑图、自由画布、Mermaid、Excalidraw、分屏 |
| 工作流 | `workflows` | 步骤编排、真实运行、停止、报告保存 |
| 闪卡 | `cards` | 复习、卡片墙、卡片库、牌组、热力图、卡面皮肤 |
| 伴学计划 | `plan` | 今日、课程表、作业、待办、课本、观看、掌握度、导入 |
| 专家团 | `teams` | 团队地图、收件箱、运行记录、群聊、私聊、沙箱、浏览器 |
| 经验 | `commons` | 经验卡生命周期、反馈、导入导出、脱敏 |
| 梦境 | `dream` | 跨笔记双概念联想 |
| 知识社区 | `community` | 发布、投票、导入、社区内容 |
| 学习回执 | `receipt` | 学习与 Agent 运行回执 |
| 设置 | `settings` | 模型、语音、记忆、技能、插件、MCP、数据等 |
| 站长管理 | `admin` | 公共 API、用户、限额、封禁、TOTP、日志、用量 |
| 个人主页 | `profile` | 成长、身份、数据、成就、记录、周检、承诺、种子、项目、双生、社交 |

常驻能力：

- 全局助手 `GlobalAssistant`。
- 全局大总管 `SupervisorChat`。
- 灵动岛 `IslandBar`。
- 通知中心 `NotificationBell`。
- 承诺锁与严格学习锁 `StudyLock`。
- 移动端 Dock。
- 全局搜索快捷键 `⌘K`。
- 侧栏 AI 快捷键 `⌘⇧I`。
- 新对话快捷键 `⌘⇧K`。

### 19.2 后端 API 域总表

下表按业务域汇总当前路由，不是把每个 CRUD 细节展开，但覆盖所有主要 API 面。

| 业务域 | 代表路由 | 能力 |
| --- | --- | --- |
| 健康与契约 | `/api/health`、`/api/openapi` | 版本、公开配置、接口目录 |
| 身份 | `/api/me` | 当前用户与 owner scope |
| 配置与模型 | `/api/config`、`/api/config/test`、`/api/config/models` | 模型配置、连接测试、模型列表 |
| 静态资源 | `/api/assets`、`/api/assets/:id` | 图片与附件资源 |
| 笔记 | `/api/vault`、`/api/vault/note`、`/api/vault/import` | 笔记列表、读写、批量导入 |
| 信号 | `/api/signals` | 主动发现、学习路径、处方 |
| 闪卡 | `/api/cards`、`/api/cards/review`、`/api/cards/import`、`/api/cards/export` | 卡片 CRUD、复习、导入导出 |
| 对话 | `/api/chat`、`/api/conversations`、`/api/conversations/:id` | SSE 聊天、会话保存与删除 |
| Agent | `/api/agent`、`/api/ai/json` | 工具循环、通用 JSON 模型边界 |
| 语音 | `/api/transcribe` | OpenAI 兼容语音转写 |
| 运行与事件 | `/api/runs`、`/api/runs/:id`、`/api/events` | AgentRun、事件队列 |
| 学习者画像 | `/api/twin`、`/api/twin/recompute` | BKT-lite 画像与重算 |
| 教练 | `/api/coach/today`、`/api/coach/:id/act`、`/api/coach/:id/dismiss` | 今日建议、接受、忽略 |
| 记忆 | `/api/memory`、`/api/memory/:id` | 记忆 CRUD |
| 网页与技能发现 | `/api/web/search`、`/api/web/read`、`/api/wiki`、`/api/skills/discover` | 搜索、读页、维基、GitHub 技能发现 |
| 课程 | `/api/teach/lesson` | 完整课程生成 |
| 梦境 | `/api/dream` | 跨笔记联想 |
| 技能 | `/api/skills`、`/api/skills/:id` | 技能 CRUD |
| 市场 | `/api/market/skills`、`/api/market/plugins`、`/api/market/catalog`、`/api/market/*/install` | 市场浏览与安装 |
| 插件 | `/api/plugins`、`/api/plugins/import`、`/api/plugins/:id` | 插件清单与导入 |
| MCP | `/api/mcp`、`/api/mcp/catalog`、`/api/mcp/import`、`/api/mcp/:id/test`、`/tools`、`/call` | 远程 MCP 配置、目录与执行 |
| 经验 | `/api/experiences`、`/api/experiences/:id/feedback`、`/desensitize`、`/import`、`/export` | 经验卡生命周期 |
| 社区 | `/api/community`、`/api/community/publish`、`/api/community/:id/vote`、`/import` | 社区发布、投票、导入 |
| 计划 | `/api/plan`、`/api/plan/import`、`/api/plan/mastery` | 计划、任务导入、掌握度保存 |
| 考核 | `/api/assessment/pending`、`/create`、`/next`、`/due`、`/answer` | 主动考核、TTL、提交与判分 |
| 专注 | `/api/focus/session` | 专注会话记录 |
| 承诺 | `/api/commitment`、`/api/commitment/session` | 承诺偏好与会话 |
| 种子与项目 | `/api/seeds`、`/api/seeds/:id/promote`、`/api/projects`、`/api/projects/:id` | 种子、项目、任务与产出 |
| 周回顾 | `/api/review/weekly` | 每周统计与建议 |
| 课本 | `/api/textbook`、`/ingest`、`/:id/chapter/:chapterId`、`/:id/lesson` | 课本导入、拆章、章节读取与讲解 |
| 用量 | `/api/usage/me` | 当前用户用量 |
| 掌握度 | `/api/mastery/attempt` | 幂等写回掌握度 |
| 团队 | `/api/teams`、`/api/teams/run`、`/api/teams/:id` | 团队 CRUD 与执行 |
| 团队任务 | `/api/teams/:id/tasks`、`/tasks/:taskId` | 任务审批与状态 |
| 团队来源 | `/api/teams/:id/sources`、`/sources/:sourceId` | 来源入库与管理 |
| 团队聊天 | `/api/teams/:id/chat`、`/chat/stream` | 群聊、私聊、SSE 事件 |
| 团队应用 | `/api/teams/:id/apps` | 模型、技能、插件、MCP、记忆目录 |
| 团队浏览器 | `/api/teams/:id/browser` | Bot 检索、读页、来源入库 |
| 社交 | `/api/social`、`/star`、`/rating`、`/donate` | 站点社交主页、星标、评分、捐赠入口 |
| 画布 | `/api/canvas` | 多房间画布文档 |
| 工作流 | `/api/workflows` | 工作流定义与运行 |
| 学习资源 | `/api/learn/github` | GitHub 学习资源 |
| 研究 | `/api/research/search`、`/status`、`/summarize` | 四库检索、快照状态、证据综合 |
| 证据 | `/api/evidence/claims`、`/api/evidence/check` | 主张核验、网页证据检查 |
| 阅读器 | `/api/reader` | 网页正文与媒体元数据 |
| 媒体 | `/api/media/netease/search`、`/resolve`、`/stream`、`/api/media/link/resolve` | 多源音乐搜索、解析、转发 |
| 对抗核验 | `/api/verify/adversarial` | 对抗式证据核验 |
| 文件提取 | `/api/extract` | 文本、PDF、DOCX 等提取 |
| 本地系统 | `/api/system/pick-folder`、`/api/system/reveal` | 本地选择文件夹、Finder 定位 |
| 站长身份 | `/api/admin/identity`、`/api/admin/auth`、`/login`、`/password` | 身份、登录、密码 |
| 站长名单 | `/api/admin/owners`、`/api/admin/owners/:id` | 站长名单管理 |
| 安全 | `/api/admin/totp/setup`、`/enable`、`/disable` | TOTP 两步验证 |
| 日志 | `/api/admin/logs`、`/api/admin/cache/clear` | 哈希链日志、缓存清理 |
| 站点配置 | `/api/admin/site`、`/test`、`/policy` | 公共 API、配额、连接测试 |
| 用户管理 | `/api/admin/users`、`/api/admin/users/:id` | 用户列表与详情 |
| 限制 | `/api/admin/restrictions`、`/api/admin/users/:id/restriction` | 限额、警告、封禁 |
| 诊断 | `/api/admin/diagnose`、`/api/admin/usage/series` | 系统诊断、用量序列 |

路由证据见 [functions/routes.mjs:1852](../functions/routes.mjs#L1852) 至 [functions/routes.mjs:4170](../functions/routes.mjs#L4170)。

---

## 20. 对话、全局助手与研究功能

### 20.1 主对话模式

`app/src/lib/ai.js` 定义多种对话模式：

| 模式 | 目标 |
| --- | --- |
| `teach` | 先讲原理，再给例子 |
| `guide` | 一步一步，留出用户动手位置 |
| `execute` | 直接完成并说明依据 |
| `cocreate` | 共同构思与推进 |
| `solve` | 分步求解并校验 |
| `visualize` | 把抽象关系画出来 |
| `peer` | 同伴式追问，不替用户思考 |

见 [app/src/lib/ai.js:14](../app/src/lib/ai.js#L14)。

### 20.2 输入框能力

`Composer` 不只是文本框，它包含：

- 文本输入与多行换行。
- 文件附件。
- `@` 提及专家或 Agent。
- 斜杠命令。
- 技能、插件、MCP 工具芯片。
- 计划模式。
- 严格模式。
- 模型选择与模型管理。
- 推理强度选择。
- 语音输入与录音回退。
- 引用内容。
- 上下文条目。
- 研究、实验、计时器快捷入口。
- 队列消息发送与移除。
- 生成中停止。

见 [app/src/views/chat/Composer.jsx:31](../app/src/views/chat/Composer.jsx#L31)。

### 20.3 对话历史、归档、分享与批注

聊天顶栏提供：

- 对话历史。
- 全局搜索。
- 侧栏 AI。
- 分享当前对话。
- 专注模式。
- 归档当前对话。
- 清空引用。
- 本机批注。
- 新对话。
- 折叠或展开侧栏。

见 [app/src/views/chat/ChatView.jsx:3228](../app/src/views/chat/ChatView.jsx#L3228)。

分享链接会把摘要编码进 URL，打开后导入协作上下文，不等于多人实时共同编辑。

### 20.4 消息内操作

一条回答可以延伸出多种操作：

- 复制。
- 重新生成。
- 停止。
- 记住为长期记忆。
- 保存为笔记。
- 添加闪卡。
- 加入计划。
- 发起掌握检查。
- 查看引用。
- 查看执行 trace。
- 对实验交互。
- 对课程分段浏览。
- 把内容交给专家团。
- 沉淀为技能。

### 20.5 Sediment 沉淀

聊天结束后可生成 `sediment` 待确认建议：

- 记忆。
- 技能。
- 忽略或关闭。

用户点击后才写入，见 [app/src/views/chat/ChatView.jsx:3195](../app/src/views/chat/ChatView.jsx#L3195)。

### 20.6 侧栏 AI

侧栏 AI 是独立线程：

- 可携带笔记和闪卡上下文。
- 可把回答插入主对话引用。
- 不写主会话。
- 只保存到浏览器本地。
- 使用同一 `/api/chat` SSE 通道。

### 20.7 全局助手

全局助手跨视图常驻，能够：

- 理解当前视图上下文。
- 跳转到其他工作区。
- 搜索知识。
- 检索文献。
- 读取网页。
- 调用 MCP。
- 触发专家团。
- 维护全局 AI 历史。
- 在离线或 404 时回退 `/api/ai/json`。

服务端工具循环见 [functions/routes.mjs:909](../functions/routes.mjs#L909)。

### 20.8 研究面板

研究面板支持：

- 四库文献检索。
- 来源标签。
- 证据级别。
- 跨库冲突。
- 选择文献。
- 附加到对话。
- 保存到笔记。
- 进入伴读。
- 多模型独立输出。
- 服务端快照绑定。
- 证据不足时拒绝生成结论。

证据规则见 [functions/routes.mjs:689](../functions/routes.mjs#L689)。

### 20.9 对话中的自动工具

普通聊天可触发：

- 文献检索。
- 交互实验。
- 专注计时。
- 本机提醒。
- 课程生成。
- 掌握学习。
- 团队路由。

这些能力由前端规则、意图识别或模型协议块触发，不等于普通聊天拥有完整服务端工具代理。

---

## 21. 笔记、图谱、思维导图与画布

### 21.1 笔记库

笔记库支持：

- Markdown 编辑。
- 实时预览。
- 编辑/预览/分屏。
- 沉浸阅读。
- 标题、加粗、斜体、代码、双链快捷插入。
- 文件夹与笔记树。
- 搜索。
- 收藏。
- 标签。
- frontmatter。
- 反向链接。
- 复制双链。
- 局部图谱。
- Finder 定位，仅本地模式。
- AI 生成闪卡。
- 多格式导入。
- OCR 图片文字识别。
- 来源文档查看。
- 删除与回收站语义。

编辑器证据见 [app/src/views/vault/VaultView.jsx:187](../app/src/views/vault/VaultView.jsx#L187)，导入入口见 [app/src/views/vault/VaultView.jsx:818](../app/src/views/vault/VaultView.jsx#L818)。

### 21.2 支持的文件导入

导入入口接受：

```text
.md .markdown .txt .csv .tsv .json
.pdf .docx .html .htm
.png .jpg .jpeg .webp
```

云端 PDF 解析仍未完成，DOCX 主要依赖浏览器本地解析。

### 21.3 双链、标签与 frontmatter

服务端笔记模块会：

- 解析 frontmatter。
- 提取标签。
- 抽取 `[[双链]]`。
- 按路径、文件名、标题解析链接。
- 改名或移动时重写其他笔记中的反链。
- 将删除笔记放入 `trash` 字段。
- 限制 trash 数量。
- 对超大笔记列表做内容预算控制。

核心实现见 [functions/notes.mjs:4](../functions/notes.mjs#L4)。

### 21.4 图谱

图谱不是服务端图数据库，而是前端从真实双链构建：

- 全库图。
- 当前笔记局部图。
- BFS 邻居扩展。
- 节点度统计。
- 文件夹着色。
- 未解析链接统计。
- 确定性力导向布局。
- 约 240 次迭代。
- 不依赖 d3。

实现见 [app/src/lib/graph-layout.js:1](../app/src/lib/graph-layout.js#L1)。

### 21.5 思维导图工作区

思维导图包含五种工作区：

| 工作区 | 作用 |
| --- | --- |
| 大纲 | 层级文本编辑 |
| 脑图 | 逻辑结构图 |
| 画布 | 自由布局与手绘 |
| Mermaid | 文本生成图表 |
| Excalidraw | 自由画布 |
| 分屏 | 两种视图同步查看 |

布局包括：

- 向右逻辑图。
- 平衡思维导图。
- 向下树图。
- 组织架构。
- 放射图。
- 左向图。
- 时间线。
- 鱼骨图。

见 [app/src/views/mindmap/MindMapView.jsx:37](../app/src/views/mindmap/MindMapView.jsx#L37)。

### 21.6 Excalidraw

Excalidraw 视图支持：

- 场景读取。
- 场景序列化。
- 节点编辑。
- PNG 导出。
- SVG 导出。
- JSON 导出。
- 与大纲或分屏视图配合。

实现见 [app/src/views/mindmap/ExcalidrawCanvas.jsx:106](../app/src/views/mindmap/ExcalidrawCanvas.jsx#L106)。

### 21.7 Mermaid Studio

Mermaid Studio 支持：

- Mermaid 源码编辑。
- 实时渲染。
- 多类图形。
- 错误提示。
- 导出。
- 与脑图节点互相转换。

实现见 [app/src/views/mindmap/MermaidStudio.jsx:393](../app/src/views/mindmap/MermaidStudio.jsx#L393)。

### 21.8 多房间画布

当前画布是“一个 v2 画布文档内的多房间”，不是多个独立画布文档。

支持：

- 创建房间。
- 房间重命名。
- 传送门。
- 笔记节点。
- 文字节点。
- 图片节点。
- 附件节点。
- 节点间双向边。
- 节点移动到房间。
- AI 整理。
- 智能连线。
- 视口快照。
- 导出。

限制：

- 最多约 40 个房间。
- 每房间约 120 个节点。
- 总节点约 600。
- 总边约 1200。
- 传送门必须指向有效房间。
- 保存使用队列与防抖。
- 不支持实时协作。

实现见 [functions/canvas.mjs:1](../functions/canvas.mjs#L1) 和 [app/src/views/canvas/CanvasView.jsx:22](../app/src/views/canvas/CanvasView.jsx#L22)。

---

## 22. 记忆、Twin 与学习者模型

### 22.1 四层记忆

记忆模块将记忆分为：

| 层 | 类型 |
| --- | --- |
| 工作记忆 | 当前任务上下文，不持久化 |
| 情景记忆 | 事件、经历、来源 |
| 语义记忆 | 事实、概念、课程结论 |
| 程序记忆 | 方法、流程、可复用策略 |

实现见 [functions/memory-system.mjs:7](../functions/memory-system.mjs#L7)。

### 22.2 记忆条目字段

记忆条目包含：

- 类型。
- 文本。
- 来源。
- 证据。
- 置信度。
- 新鲜度。
- 是否允许 AI 引用。
- 是否置顶。
- 成员或团队归属。
- 创建与更新时间。

### 22.3 记忆检索

检索综合：

- 词法相关性。
- 置信度。
- 新鲜度。
- 置顶权重。
- 来源多样性。
- 去重。

新鲜度采用约 30 天半衰期，低于阈值或不可引用的记忆不会进入上下文。

### 22.4 记忆写入计划与健康检查

记忆模块提供：

- 创建计划。
- 合并计划。
- 拒绝计划。
- 密钥检测。
- 提示注入检测。
- 长度限制。
- 重复检测。
- 超过 90 天未更新检查。
- 低置信度检查。
- 归档建议。

但当前服务端 `/api/memory` 写接口更直接，主要依赖前端显式确认，并没有强制所有写入都经过完整审校计划。

### 22.5 记忆保险箱

设置页的记忆保险箱支持：

- 添加记忆。
- 编辑记忆。
- 删除记忆。
- 允许或禁止 AI 引用。
- 查看来源与置信度。

对话上下文会过滤 `quotable === false` 的条目。

### 22.6 Twin 学习者画像

Twin 是独立于掌握度的学习者模型，采用 BKT-lite：

- 概念掌握概率。
- 约 120 天衰减。
- K1–K8 误解码。
- 事件序号归并。
- 最多约 200 条事件。
- 信心校准。
- 平均信心。
- 实际正确率。
- Brier 分数。
- 最薄弱概念。
- 误解计数。

实现见 [functions/twin.mjs:1](../functions/twin.mjs#L1)。

### 22.7 Twin 与掌握度的区别

| 模型 | 算法 | 主要输入 | 输出 |
| --- | --- | --- | --- |
| Twin | BKT-lite | 答题、测验、自评闪卡 | 学习者画像、误解、校准 |
| 掌握度 | Beta 后验 | 有效作答、闪卡桥接 | 概念掌握概率、先修解锁、考试目标 |

两套模型可能给出不同判断，当前没有完全统一。

---

## 23. 掌握度、闪卡、计划与考核

### 23.1 掌握度模型

掌握度使用 Beta 后验：

- 先验与有效作答共同更新。
- 约 120 天保持衰减。
- 默认考试目标 `0.8`。
- 历史尝试上限约 200 条。
- 前置关系支持 DAG 校验。
- 检测自依赖、缺失前置、重复和环。
- 按拓扑顺序、考试日期和掌握度生成学习路径。

实现见 [functions/mastery.mjs:6](../functions/mastery.mjs#L6)。

### 23.2 掌握度面板

用户可以：

- 添加概念。
- 设置前置概念。
- 设置考试名称。
- 设置考试日期。
- 设置目标掌握度。
- 从闪卡标签批量纳入概念。
- 查看可学习、被阻塞、薄弱和已掌握状态。
- 启动掌握学习。
- 手动保存掌握度补丁。

### 23.3 闪卡系统

闪卡页包含三个主标签：

| 标签 | 功能 |
| --- | --- |
| 复习 | 到期卡队列、翻卡、四档评分、结果统计 |
| 卡片墙 | 卡片视觉墙、快速浏览 |
| 卡片库 | 搜索、牌组、标签、编辑、删除、AI 生成 |

见 [app/src/views/cards/CardsView.jsx:654](../app/src/views/cards/CardsView.jsx#L654)。

### 23.4 牌组与筛选

牌组支持：

- 全部卡片。
- 按笔记。
- 按标签。
- 到期卡。
- 搜索。
- 分页加载。

### 23.5 四档评分与调度

闪卡使用四档简化 SM-2 风格调度：

- 新卡初始难度约 2.5。
- 失败会缩短间隔、降低难度并记 lapse。
- 成功会按间隔和难度推进。
- 复习日志进入卡片文档。
- 提交带 requestId 幂等。
- 复习结果桥接到计划掌握度。

实现见 [functions/cards.mjs:17](../functions/cards.mjs#L17) 与 [functions/card-review.mjs:1](../functions/card-review.mjs#L1)。

### 23.6 热力图与统计

闪卡统计包括：

- 到期数量。
- 今日复习量。
- 保持率。
- 84 天热力图。
- 连续学习。
- 失误卡。
- 牌组分布。

热力图主要反映复习量，不等于学习质量。

### 23.7 卡面皮肤

成就达成后解锁卡面皮肤，用户可随时切换。皮肤资格由真实学习计数派生。

### 23.8 AI 生成闪卡

用户可以从笔记生成闪卡：

- 选择笔记。
- 指定数量。
- 模型生成正面与背面。
- 预览后添加。
- 不生成虚假来源。

### 23.9 伴学计划

计划页有八个分区：

| 分区 | 功能 |
| --- | --- |
| 今日 | 今日课程、作业、待办、复习、教练 |
| 课程表 | 周课程安排 |
| 作业 | 截止、逾期、完成状态 |
| 待办 | 任务清单 |
| 课本 | 课本与章节 |
| 观看 | 视频学习队列 |
| 掌握度 | 概念、先修、考试目标 |
| 导入 | 快速导入任务与材料 |

见 [app/src/views/plan/PlanView.jsx:818](../app/src/views/plan/PlanView.jsx#L818)。

### 23.10 学习方法

计划页集成：

- 学习方法选择器。
- 学习方法流程。
- 学习处方。
- 自定义方法。
- 方法使用统计。

### 23.11 主动考核

主动考核不是普通 quiz，而是带防重复与节奏控制的探针：

- 一道题恰好一个正确选项。
- 约 30 分钟 TTL。
- 阅读宽限。
- 服务端截止时间。
- 可选答题时限。
- 提交前不显示解析。
- 提交后显示对错、反馈与解析。
- 约 12 分钟冷却。
- 每天最多 6 次。
-  Asia/Shanghai 日边界。
- requestId 幂等。
- 答案进入掌握度链路。

实现见 [functions/assessment.mjs:88](../functions/assessment.mjs#L88)。

### 23.12 主动考核的证据优先级

考核题优先从以下来源选择：

1. 到期闪卡。
2. 薄弱概念。
3. 文献。
4. 近期笔记。

它不是监考系统，没有摄像头、切屏检测或身份核验。

---

## 24. 教练、成长、承诺与成就

### 24.1 今日教练

今日教练在服务端计算一个“最值得做的下一步”。

候选来源：

- 到期闪卡。
- 薄弱概念。
- 失误卡。
- 近期笔记。
- 逾期作业。
- 闲置恢复。
- 周回顾。

打分因素：

- 收益。
- 紧迫度。
- 置信度。
- 时间成本。
- 忽略惩罚。
- Twin 证据。

限制：

- 每日建议数量有限。
- 24 小时冷却。
- 夜间静默。
- 页面打开时才出现。
- 没有后台推送。

实现见 [functions/coach.mjs:369](../functions/coach.mjs#L369)。

### 24.2 成长系统

成长系统包含：

- 种子。
- 项目。
- 主张。
- 任务。
- 产出物。
- 承诺。
- 周回顾。

种子可以：

- 记录灵感。
- 添加来源。
- 提升为项目。
- 写入笔记 frontmatter。
- 关联后续任务。

项目可以：

- 设定目标。
- 拆任务。
- 记录产出。
- 追踪状态。

实现见 [functions/growth.mjs:62](../functions/growth.mjs#L62)。

### 24.3 承诺等级

承诺模块提供：

- 承诺偏好。
- 今日承诺。
- 专注会话。
- 紧急退出。
- 周回检。

承诺锁在界面层生效：

- 承诺模式锁定娱乐与非学习入口。
- 严格模式只放行学习入口。
- 被锁定入口显示锁定状态。
- 严格模式可能要求通过练习题解锁。

见 [app/src/views/Shell.jsx:260](../app/src/views/Shell.jsx#L260)。

### 24.4 周回顾

周回顾聚合真实记录：

- 学习次数。
- 笔记增长。
- 闪卡复习。
- 掌握度变化。
- 专注时长。
- 项目产出。
- 承诺完成情况。
- 建议动作。

接口见 [functions/routes.mjs:3392](../functions/routes.mjs#L3392)。

### 24.5 成就系统

成就完全在前端派生：

- 九类静态成就。
- 八类动态系列。
- 真实计数自动解锁。
- 首次加载静默。
- 之后排队展示。
- 可收集或关闭。
- 状态写 localStorage。
- 不同设备不共享。

动态里程碑系列每类最多扩展到 12 档，因此“无限里程碑”是产品表达，不是代码中的无限数组。

实现见 [app/src/components/AchievementLayer.jsx:22](../app/src/components/AchievementLayer.jsx#L22)。

### 24.6 成就墙与能力标签

个人主页展示：

- 已解锁成就。
- 未解锁成就。
- 真实能力标签。
- 学习统计。
- 记录时间线。

能力标签来自笔记、闪卡、对话、记忆、经验、专注等真实行为，不是手工填写。

---

## 25. 知栖宫殿、梦境与学习空间

### 25.1 知栖宫殿

宫殿把学习材料映射为空间：

- 笔记映射为格子。
- 文件夹映射为房间。
- 课程映射为章节格子。
- 双链映射为房间连线。
- 闪卡映射为房间卡片。
- 灵感映射为房间内容。

见 [app/src/views/palace/model.js:1](../app/src/views/palace/model.js#L1)。

### 25.2 宫殿布局

宫殿布局：

- 保存在 localStorage。
- 按 owner 隔离。
- 自动增删格子。
- 不自动重排。
- 最多六个房间。
- 跨设备不同步。

实现见 [app/src/views/palace/store.js:1](../app/src/views/palace/store.js#L1)。

### 25.3 宫殿内容

房间内容包含：

- 摘录。
- 想法。
- 错题。
- 灵感。
- 阅读进度。
- 卡片。
- 章节完成状态。
- 目标日期。

内容也保存在 localStorage，见 [app/src/views/palace/content.js:1](../app/src/views/palace/content.js#L1)。

### 25.4 格子进度

格子进度由以下因素合成：

- 闪卡复习。
- 未到期比例。
- 成熟卡比例。
- 阅读进度。

它不是单一“完成百分比”，而是多种学习证据的组合。

### 25.5 Palace Forge

Forge 使用“记忆宫殿 / 位置法”提示生成房间：

- 输入主题。
- 生成房间结构。
- 生成格子。
- 失败时回退四个基础房间。
- 新笔记写入“知栖宫殿”目录。
- 卡片与灵感留在本地内容库。

实现见 [app/src/views/palace/PalaceForge.jsx:10](../app/src/views/palace/PalaceForge.jsx#L10)。

### 25.6 梦境联想

梦境联想从真实笔记中挑选两条相距较远的笔记：

- 按日期确定性选种。
- 最多读取约 140 篇笔记。
- 图深度最多 7。
- 不同文件夹。
- 图距至少 3。
- 一次最多一次模型调用。
- 失败时使用三条规则模板。

结果用于启发，不自动写入长期记忆。

实现见 [functions/dream.mjs:147](../functions/dream.mjs#L147)。

---

## 26. 浏览器、任务模式与伴学

### 26.1 浏览器工作区

浏览器不是通用无头浏览器，而是 COISLE 内的阅读与研究工作台。

支持：

- 多标签页。
- 地址栏。
- 前进后退。
- 站内搜索。
- 收藏。
- 历史。
- 阅读模式。
- 官方视频播放器。
- 来源保存。
- AI 浏览。
- 当前页 AI 问答。
- 任务模式。
- 伴学面板。

标签页状态见 [app/src/views/browser/BrowserView.jsx:23](../app/src/views/browser/BrowserView.jsx#L23)。

### 26.2 站内搜索

搜索结果留在 COISLE：

- 不跳到外部搜索引擎。
- 结果用阅读模式打开。
- 第三方脚本不在 COISLE 页面运行。
- 可把结果交给 AI 浏览。

见 [app/src/views/browser/SearchView.jsx:16](../app/src/views/browser/SearchView.jsx#L16)。

### 26.3 AI 浏览阶段

AI 浏览按阶段推进：

```text
planning
→ searching
→ reading
→ summarizing
→ done
```

也可以：

- 暂停。
- 接管。
- 继续。
- 只读当前页。
- 打开来源。

通常只读取 1–2 页，不假装读过全部互联网。

### 26.4 任务模式

任务模式面向“帮我查并整理”的任务：

1. 拆解任务。
2. 站内检索。
3. 读取排名靠前的页面。
4. 模型输出结构化结果。

输出包含：

- `goal`
- `findings`
- `steps`
- `caveats`
- `followups`

限制：

- 最多约 6 个搜索查询。
- 读取前 3 个页面。
- 不编造来源。
- 材料不足时明确说明。

见 [app/src/views/browser/TaskMode.jsx:9](../app/src/views/browser/TaskMode.jsx#L9)。

### 26.5 伴学面板

伴学面板可以：

- 读取当前页面。
- 读取选中文本。
- 读取视频字幕。
- 生成检查点。
- 回答用户问题。
- 记录高亮。
- 跳转视频时间点。
- 导入本地字幕。
- 缓存字幕到本机。

实现见 [app/src/views/browser/CompanionPanel.jsx:49](../app/src/views/browser/CompanionPanel.jsx#L49)。

### 26.6 网页读取安全

服务端阅读器：

- 只接受 HTTP(S)。
- 拒绝私网。
- 拒绝本地回环。
- 拒绝云元数据地址。
- 限制正文大小。
- 限制超时。
- 返回最终 URL 与媒体元数据。

接口见 [functions/routes.mjs:1660](../functions/routes.mjs#L1660)。

### 26.7 浏览器能力边界

当前不支持或受限：

- 登录态网页。
- 验证码。
- 付费墙。
- 强反爬页面。
- 任意页面自动点击。
- 自动填表。
- 跨站 iframe 任意 DOM 操作。
- 多人实时共同浏览。

---

## 27. 实验、游戏与课本

### 27.1 实验注册表

实验系统包含四类内置实验：

- 中心极限定理。
- 线性回归。
- 贝叶斯更新。
- 抛体运动。

另有：

- 参数模拟。
- 交互图表。
- HTML 游戏。
- 实验库条目。

见 [app/src/components/labs/registry.js:1](../app/src/components/labs/registry.js#L1)。

### 27.2 交互实验流程

实验鼓励科学探索：

1. 调参数。
2. 先预测。
3. 运行模拟。
4. 揭晓结果。
5. 回答问题。
6. 记录实验事件。

实验事件本身不等于掌握度提升，除非关联到具体 concept 和评分链路。

### 27.3 HTML 游戏沙箱

HTML 游戏通过固定沙箱组件运行：

- 不同源 iframe。
- 不访问父页面 DOM。
- 不允许网络请求。
- CSP 禁止默认资源。
- 只接收固定游戏字符串。
- 不接收模型任意 HTML。
- 子页通过消息上报就绪、高度与事件。
- 父页夹取高度。
- 超时显示可重试回退。

实现见 [app/src/components/labs/SandboxFrame.jsx:1](../app/src/components/labs/SandboxFrame.jsx#L1)。

### 27.4 游戏库

游戏库包含：

- 2048。
- 汉诺塔。
- Nim。
- 生命游戏。
- 其他带来源与概念映射的教育游戏。

游戏带概念映射，但当前不自动作为评分证据。

### 27.5 课本导入

用户可以：

- 导入 PDF。
- 导入 Word。
- 导入 PPT。
- 粘贴讲义。
- 按章节阅读。
- 请求逐章讲解。
- 删除课本。

### 27.6 课本拆章限制

| 限制 | 值 |
| --- | ---: |
| 最大课本数 | 约 24 |
| 总字符 | 约 40 万 |
| 最大章节数 | 80 |
| 每章字符 | 约 3 万 |
| 每章概念 | 8 |
| 最少正文 | 200 字符 |

优先按标题拆章，没有标题时按约 8000 字符切分。

实现见 [functions/textbook.mjs:23](../functions/textbook.mjs#L23)。

### 27.7 课本章节讲解

章节讲解接口：

```text
POST /api/textbook/:id/lesson
```

返回：

```json
{
  "lesson": "...",
  "chapter": {}
}
```

当前课本文档没有学习进度字段，讲章结果不自动持久化掌握进度，也不自动生成测验或闪卡。

---

## 28. 专家团、大总管与 SuperAgent

### 28.1 预设团队

系统预置：

| 团队 | 目标 | 成员 |
| --- | --- | --- |
| 考研攻坚组 | 拆薄弱科目、用真题与错题验证 | 知识架构师、错题诊断师、训练规划师 |
| 论文精读组 | 还原问题、检查方法、延伸研究 | 问题拆解者、方法审稿人、延伸研究员 |
| 产品冲刺组 | 场景、最小方案、风险挑战 | 用户代言人、方案设计师、风险审查员 |

见 [functions/teams.mjs:13](../functions/teams.mjs#L13)。

### 28.2 团队与成员上限

| 项目 | 上限 |
| --- | ---: |
| 团队数 | 40 |
| 每团队成员 | 5 |
| 每成员技能 | 8 |
| 每成员插件 | 8 |
| 每成员 MCP | 8 |
| 运行记录 | 30 |
| 团队任务 | 60 |
| 团队来源 | 40 |
| 聊天线程 | 80 |
| 每线程消息 | 120 |
| 单条消息 | 4000 字符 |

### 28.3 团队地图

团队页提供：

- 团队列表。
- 团队成员。
- 主 Agent。
- 大总管。
- 团队目标。
- 团队指令。
- 独立沙箱配置。
- 运行记录。
- 收件箱。
- 未读消息。

### 28.4 群聊与私聊

团队聊天支持：

- 群聊。
- 成员私聊。
- 大总管独立线程。
- 引用回复。
- 工具调用记录。
- 来源。
- 已读状态。
- 未读计数。
- 清空聊天。
- SSE 流式状态。

消息模型见 [functions/teamchat.mjs:44](../functions/teamchat.mjs#L44)。

### 28.5 团队任务

团队任务支持状态：

```text
pending
approved
rejected
running
done
failed
```

任务可以分配给具体成员，并记录说明。

### 28.6 团队来源

成员可以把网页、文献和搜索结果存入团队来源：

- 按团队隔离。
- 按成员归属。
- 保存 URL。
- 保存标题。
- 保存正文。
- 供后续聊天检索。

### 28.7 独立 Bot 沙箱

每个 Bot 可配置：

- 模型。
- 指令。
- 技能。
- 插件。
- MCP。
- 浏览器开关。
- 记忆共享策略。
- 私有记忆数量。

团队应用目录接口见 [functions/routes.mjs:3861](../functions/routes.mjs#L3861)。

### 28.8 团队浏览器

每个 Bot 有轻量浏览器：

- 站内检索。
- 读取网页。
- 保存来源。
- 把来源带入群聊。

它不是完整浏览器自动化，只执行检索、读页和来源入库。

### 28.9 大总管

大总管是团队默认存在的主管 Agent：

- 不占成员席位。
- 可独立配置模型与指令。
- 接收顶层任务。
- 拆子任务。
- 跨团队派单。
- 收回成员结果。
- 做验收合并。
- 写回同一条对话。
- 汇总失败时保留派单回执。

服务端大总管链路见 [functions/routes.mjs:1190](../functions/routes.mjs#L1190)。

### 28.10 SuperAgent 任务模式

SuperAgent 任务模式面向复杂研究或批量任务：

- 批量待办进入计划。
- 自动拆解。
- 站内检索。
- 读取网页。
- 模型判断。
- 自动追问。
- 连续执行 2–4 轮。
- 实时显示步骤。
- 展示来源。
- 展示当前轮次。
- 可随时停止。

它不是无边界自主 Agent，轮次和工具范围都有限制。

---

## 29. 技能、插件、MCP 与工作流

### 29.1 技能

技能是文本能力包：

- 名称。
- 描述。
- 指令。
- 来源。
- 启用状态。
- 团队共享。
- 成员独立配置。
- 对话沉淀。
- GitHub 发现。
- 市场安装。

接口见 [functions/routes.mjs:2847](../functions/routes.mjs#L2847)。

### 29.2 插件

插件当前主要是连接器与文本清单：

- 插件清单。
- 导入。
- 启用与停用。
- 市场候选。
- 市场安装。
- 按 Bot 配置。

COISLE 不执行插件仓库中的任意代码。

### 29.3 市场

市场支持：

- 技能候选。
- 插件候选。
- 同步市场与工作区目录。
- 从公开仓库安装技能。
- 从公开仓库安装插件。

见 [functions/routes.mjs:2867](../functions/routes.mjs#L2867)。

### 29.4 MCP 配置

MCP 配置支持：

- Server 名称。
- 传输类型。
- 地址。
- 启用状态。
- 工具目录。
- 连接测试。
- 单工具调用。
- 导入。

当前只执行远程 HTTP/SSE，拒绝 stdio。

### 29.5 MCP 目录缓存

MCP 工具目录：

- 最多发现 10 个 Server。
- 每个 Server 最多 20 个工具。
- 缓存 15 分钟。
- 配置指纹变化时刷新。
- 不可用时明确返回错误。

实现见 [functions/routes.mjs:807](../functions/routes.mjs#L807)。

### 29.6 MCP 执行安全

MCP 执行会：

- 校验工具目录。
- 校验 Server 启用状态。
- 校验参数。
- 限制超时。
- 拦截私网与元数据地址。
- 不执行本地命令。
- 返回明确错误，不伪造成功。

### 29.7 工作流

工作流是一套可编排的自动步骤：

- 触发条件。
- 模型调用。
- 知识检索。
- 文献检索。
- 网页读取。
- 记忆读写。
- 计划写入。
- 输出报告。

前端工作流页支持：

- 可视化编排。
- 真实运行。
- 停止。
- 查看步骤。
- 保存报告。
- 复制报告。
- 预置模板。

工作流执行器在前端，持久化定义在服务端，见 [functions/routes.mjs:4071](../functions/routes.mjs#L4071)。

---

## 30. 个人生产力：专注、提醒、音乐、视频与语音

### 30.1 专注计时

专注计时器支持：

- 开始。
- 暂停。
- 继续。
- 完成。
- 任务关联。
- 时长设置。
- owner 隔离。
- 每秒刷新。
- 完成事件。
- 成就统计。

计时主要在前端本地执行，关闭页面后不会后台继续。

实现见 [app/src/lib/focus-timer.js:50](../app/src/lib/focus-timer.js#L50)。

### 30.2 专注会话

服务端专注接口可保存：

- 开始时间。
- 结束时间。
- 时长。
- 任务。
- 来源。

限制：

- 最多约 200 条。
- 单次 1–240 分钟。

### 30.3 本机提醒

提醒完全在本机：

- localStorage 保存。
- 按 owner 隔离。
- 中文时间解析。
- 每 20 秒检查一次。
- 到期响铃。
- 应用内 toast。
- 最多约 80 条。

页面关闭后不会提醒，没有系统推送或 Service Worker。

实现见 [app/src/lib/reminders.js:1](../app/src/lib/reminders.js#L1) 与 [app/src/views/Shell.jsx:118](../app/src/views/Shell.jsx#L118)。

### 30.4 灵动岛

灵动岛聚合：

- 当前模型。
- 当前 Agent。
- 计时器。
- 提醒。
- 音乐。
- 视频。
- 全局助手入口。
- 浏览器入口。
- 离线状态。

### 30.5 多源音乐

音乐支持：

- 网易云搜索。
- 网易云音频解析。
- Range 音频转发。
- Spotify、QQ、酷狗、网易云官方链接识别。
- 播放列表。
- 音量。
- 专注场景联动。

媒体代理只允许固定主机，风控时返回明确错误。

接口见 [functions/routes.mjs:4127](../functions/routes.mjs#L4127)。

### 30.6 视频伴看

视频伴看支持：

- 官方播放器。
- 字幕。
- 本地字幕导入。
- AI 检查点。
- 选中文本提问。
- 高亮。
- 时间点跳转。
- 视频笔记。

受同源策略限制，不能对任意跨站播放器做完整 DOM 控制。

### 30.7 语音输入与 STT

语音输入支持：

- 浏览器原生语音识别。
- 不可用时回退录音。
- 调用 `/api/transcribe`。
- 只支持 OpenAI 兼容端点。
- 默认 `whisper-1`。
- 音频内存转发。
- 不写入云端文档。
- 单次上限 12MB。
- 上游超时 60 秒。
- 转写结果写回输入框，不自动发送。

### 30.8 全局 AI 历史

全局助手保存跨视图历史，方便继续之前的研究、浏览或团队任务。

---

## 31. 社交、分享、个人主页与学习回执

### 31.1 个人主页

个人主页包含：

- 身份信息。
- 真实能力标签。
- 成长统计。
- 数据管理。
- 成就墙。
- 学习记录。
- 周回顾。
- 承诺。
- 种子。
- 项目。
- Twin。
- 社交。
- 用量。

### 31.2 站内分享

分享链接把摘要编码进 URL：

- 标题。
- 摘要。
- 密码。
- 邀请对象。
- 协作上下文。

打开后：

1. 解析链接片段。
2. 从地址栏移除。
3. 导入聊天提示。
4. 跳转对话。
5. 提示已导入。

它不是多人实时共同编辑。

### 31.3 社交主页

站点社交包含：

- 用户公开资料。
- 星标。
- 评分。
- 捐赠入口。
- 社区互动。

接口见 [functions/routes.mjs:3986](../functions/routes.mjs#L3986)。

### 31.4 知识社区

社区支持：

- 浏览内容。
- 发布。
- 投票。
- 导入到自己的空间。
- 来源与作者信息。

接口见 [functions/routes.mjs:3112](../functions/routes.mjs#L3112)。

### 31.5 经验卡

经验卡是独立于长期记忆和闪卡的能力沉淀：

- 创建经验。
- 编辑。
- 反馈。
- 脱敏。
- 导入。
- 导出。
- 检索。
- 注入对话上下文。
- 生命周期管理。

接口见 [functions/routes.mjs:3053](../functions/routes.mjs#L3053)。

### 31.6 学习回执

学习回执记录：

- 对话。
- 课程。
- 练习。
- 实验。
- 研究。
- AgentRun。
- 工具调用。
- 来源。
- 结果。
- 时间。

回执用于回顾“学过什么、做过什么、证据是什么”。

---

## 32. 设置、模型与站长管理

### 32.1 设置页

设置页包含多个分区：

- 通用。
- 模型与 API。
- 语音。
- 学习方法。
- 记忆。
- 技能。
- 插件。
- MCP。
- 数据。
- 高级。

### 32.2 模型配置

用户可以：

- 添加多个模型配置。
- 选择供应商类型。
- 填写 Base URL。
- 填写 API Key。
- 填写模型名。
- 测试连接。
- 获取模型列表。
- 设置默认模型。
- 设置温度。
- 设置最大 Token。
- 配置站点公共 API。

### 32.3 站点公共 API

站长可配置：

- Base URL。
- API Key。
- 模型。
- 启用开关。
- 站长绕过。
- 日请求数。
- 日 Token。
- 月 Token。
- 用户聚合用量。

默认策略见 [functions/usage.mjs:4](../functions/usage.mjs#L4)。

### 32.4 站长身份与权限

站长入口只有 `isOwner === true` 才显示，见 [app/src/views/Shell.jsx:206](../app/src/views/Shell.jsx#L206)。

站长认证包括：

- 密码。
- PBKDF2。
- HMAC Token。
- 12 分钟 Token TTL。
- 登录失败限流。
- TOTP。
- 站长名单。

实现见 [functions/site-admin.mjs:1](../functions/site-admin.mjs#L1)。

### 32.5 用户管理

站长可以查看：

- 用户列表。
- 用户详情。
- 用量。
- 限制状态。
- 最近活动。

### 32.6 限制与封禁

用户限制状态：

```text
active
warned
limited
banned
```

可设置：

- 每日请求上限。
- 备注。
- 状态。
- 更新时间。

服务端在关键模型接口前检查限制，见 [functions/routes.mjs:514](../functions/routes.mjs#L514)。

### 32.7 日志

站点日志具有：

- 级别。
- 类型。
- 用户。
- 路径。
- 状态码。
- 耗时。
- 消息。
- 前哈希。
- 当前哈希。
- 哈希链校验。

实现见 [functions/site-logs.mjs:79](../functions/site-logs.mjs#L79)。

### 32.8 缓存与诊断

站长可：

- 清理站点缓存。
- 运行系统诊断。
- 测试公共 API。
- 修改配额策略。
- 查看用量序列。

---

## 33. 全功能数据、状态与限制矩阵

### 33.1 数据保存位置

| 功能 | 主要保存位置 | 是否跨设备 |
| --- | --- | --- |
| 笔记 | 云端 vault 文档 / 本地 vault | 是，按运行环境 |
| 闪卡 | 云端 cards / 本地 cards.json | 是，按运行环境 |
| 会话 | 云端 conversations / 本地 conversations.json | 是，按运行环境 |
| 记忆 | 云端 memory / 本地 memory.json | 是，按运行环境 |
| 计划 | 云端 plan / 本地 plan | 是，按运行环境 |
| 掌握度 | plan 文档 | 是，按运行环境 |
| Twin | twin 文档 | 是，按运行环境 |
| 教练 | coach 文档 | 是，按运行环境 |
| 考核 | assessment 文档 | 是，按运行环境 |
| 成长 | seeds / projects / commitment | 是，按运行环境 |
| 画布 | canvas 文档 | 是，按运行环境 |
| 课本 | textbook 文档 | 是，按运行环境 |
| 团队 | teams 文档 | 是，按运行环境 |
| 工作流 | workflows 文档 | 是，按运行环境 |
| 技能 / 插件 / MCP | 对应文档 | 是，按运行环境 |
| 宫殿布局与内容 | localStorage | 否 |
| 成就 | localStorage | 否 |
| 专注计时器 | localStorage | 否 |
| 本机提醒 | localStorage | 否 |
| 侧栏 AI | localStorage | 否 |
| 掌握学习进度 | localStorage | 否 |
| 字幕缓存 | localStorage / 浏览器缓存 | 否 |
| 画布视口 | 画布文档 + 本地交互状态 | 部分 |

### 33.2 本地能力的共同限制

以下功能主要依赖浏览器本地状态：

- 宫殿。
- 成就。
- 专注计时。
- 本机提醒。
- 侧栏 AI。
- 掌握学习进度。
- 字幕缓存。
- 部分 UI 偏好。

共同限制：

- 清除浏览器数据后可能丢失。
- 不同设备不同步。
- 隐私模式可能受限。
- localStorage 有容量上限。
- 页面关闭后本地轮询停止。

### 33.3 自动与手动边界

| 能力 | 自动部分 | 手动部分 |
| --- | --- | --- |
| 对话 | 检索、姿态、流式生成、保存 | 用户提问、停止、确认沉淀 |
| 课程 | 大纲、章节、质量门、UI 生成 | 用户触发、浏览、导入计划 |
| 掌握学习 | 诊断、出题、评分、写回 | 用户复述、作答、继续 |
| 闪卡 | 调度、统计、热力图 | 用户评分、编辑、生成 |
| 教练 | 候选、打分、冷却 | 用户接受或忽略 |
| 考核 | 生成、TTL、判分、写回 | 用户阅读、作答 |
| 团队 | 路由、并行、汇总、保存 | 用户建团、派单、审批 |
| 工作流 | 按定义执行 | 用户编排、启动、停止 |
| 宫殿 | 格子映射、进度合成 | 用户生成、整理、阅读 |
| 成就 | 计数、解锁、展示 | 用户查看、收集 |
| 提醒 | 轮询、到期提示 | 用户创建、完成、删除 |

### 33.4 当前文档已修正的表述

| 旧表述 | 修正后的准确表述 |
| --- | --- |
| 单文档多房间画布 | 单个 v2 画布文档内的多房间 |
| 课本章节与进度 | 支持课本与章节，但没有学习进度字段 |
| 无限里程碑 | 动态成就系列每类最多 12 档 |
| 记忆确认是服务端不变量 | 显式确认主要是 UI 约定，写接口未强制审校 |
| 宫殿是云端文档 | 宫殿布局与内容在 localStorage，笔记本体走 vault |
| 普通聊天自动调用工具循环 | 普通聊天直连模型；完整工具循环主要在 `/api/agent` |
| 课程 quiz 自动判分 | 完整课程 quiz 当前不自动判分 |
| 掌握度与 Twin 是同一模型 | Twin 使用 BKT-lite，掌握度使用 Beta 后验 |

---

## 34. 最终结论

COISLE 的完整功能版图由五层组成：

1. **学习与对话层**：普通聊天、完整课程、掌握学习、主动考核、今日教练。
2. **知识与研究层**：笔记、双链、图谱、思维导图、画布、文献、网页、证据核验。
3. **记忆与成长层**：四层记忆、Twin、掌握度、闪卡、计划、种子、项目、承诺、宫殿、梦境、成就。
4. **协作与自动化层**：专家团、大总管、SuperAgent、工作流、技能、插件、MCP、团队浏览器。
5. **个人与平台层**：专注、提醒、音乐、视频、语音、分享、社区、个人主页、站长管理。

本次文档不再只描述“聊天如何工作”，而是逐个展开所有工作区、核心算法、数据归属、自动/手动边界和实现限制。


COISLE 的核心不是“模型 + 聊天框”，而是三层学习闭环：

1. **普通对话教学**：浏览器先理解学习者状态并检索上下文，后端流式调用模型，回答回到会话。
2. **完整课程讲授**：教学意图触发一次性课程生成，经过大纲、章节、质量门和交互 UI，形成可浏览的课程文档。
3. **掌握学习**：通过诊断、复述、练习、评分和幂等写回，把学习行为转化为掌握度与后续计划。

三者共享同一套前端状态、云端/本地双运行时、模型供应商、工具层和用户文档库，但拥有不同的执行协议：

| 链路 | 协议 | 推进方式 |
| --- | --- | --- |
| 普通对话 | SSE | 模型流式推进 |
| 完整课程 | JSON + `coisle.ui/v1` | 一次生成，用户浏览 |
| 掌握学习 | 多次 JSON + 状态机 | 用户动作推进 |

本次融合部署已经把 GitHub 上 19 个 远端 提交完整合并到本地 `main`，通过 269 项测试，并发布、验证线上运行 `5.99.0`。当前仓库后续仅增加 README 文档提交，没有新的运行时代码差异。
