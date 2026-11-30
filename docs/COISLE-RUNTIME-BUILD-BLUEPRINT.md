# COISLE 新底层施工图（Build Blueprint v1）

> ⚠️ **已被取代（2026-12-01）**：本文件按“一次性全量替换”写就，实际执行改为不停机增量改造，顺序与不变式见 [`COISLE-PROBLEM-LEDGER-AND-FIX-PLAN.md`](./COISLE-PROBLEM-LEDGER-AND-FIX-PLAN.md) §4。下面保留作为目标架构的参考（表结构、契约、验收门），**不要照它删现有路由或一次性切换**。

> 定稿日期：2026-11-30
> 需求基线：`COISLE-最终总体方案 Final 1.3`
> 本文件是**工程基线**，不是需求文档。1.3 决定“做什么”，本文件决定“建哪些表、哪些文件、什么接口、怎么验收”。
>
> 三条边界：
> 1. 推倒重来：链路、状态、存储、协议。
> 2. 整体搬运：labs、games、media-proxy、Excalidraw、assessment、notes、plan、cards、teams、research、browser。
> 3. 不新增：Agent 框架、数据库引擎、前端框架。
>
> 当前仓库事实以本文件为准：115 个 `/api/*` 分支、24 个 `DOC_KEYS`、`npm test` 246 项。1.3 引用的 269 项来自外部文档，不作为验收数字。

---

## 1. 目标架构

```mermaid
flowchart TB
  subgraph CLIENT["客户端 app/"]
    UI["现有界面<br/>ChatView / Lesson / Teams / Map"]
    RT["运行时适配层<br/>app/src/runtime/"]
    REN["ActionRenderer<br/>复用现有组件"]
    UI --> RT
    RT --> REN
  end

  subgraph EDGE["云端 functions/"]
    IDX["index.ts"]
    TURN["/api/turn<br/>runtime/turn"]
    EXEC["执行器<br/>chat / lesson / exam / media / lab / team / research"]
    REPO["Repository<br/>Postgres 适配器"]
    IDX --> TURN
    TURN --> EXEC
    TURN --> REPO
  end

  subgraph LOCAL["本地 server/"]
    NODE["Node 入口"]
    JSONREPO["Repository<br/>JSON 适配器"]
    NODE --> JSONREPO
  end

  RT -->|"SSE /api/turn"| TURN
  RT -->|"SSE ?local"| NODE
  EXEC --> MODEL["模型供应商"]
  EXEC --> MEDIA["B站 / 网易云 / 网页 / 论文"]
  TURN -->|"local_only 事件不出本机"| JSONREPO
```

原则：

- 云端和本地共用 `runtime/` 契约与执行器接口，只换 Repository 适配器。
- 客户端只做三件事：发事件、渲染 Action、回报 Outcome。
- 所有模型调用都在执行器里，`/api/turn` 本身不做内容生成。

---

## 2. 新链路

### 2.1 一轮对话的完整时序

```mermaid
sequenceDiagram
  autonumber
  participant C as 客户端
  participant T as /api/turn
  participant W as WorkingSet
  participant D as Director
  participant A as Arbiter
  participant X as Executor
  participant S as StateWriter

  C->>T: requestId + event + stateRevisionSeen
  T->>T: 校验、幂等、追加事件
  T->>W: 组装最小上下文
  W-->>T: manifest + LearnerState 快照
  T->>D: 生成候选动作
  D-->>T: candidates（含 WAIT）
  T->>A: 仲裁 ACT / ASK / DEFER / WAIT
  A-->>T: 一个 action
  T-->>C: SSE manifest + decision + action
  T->>X: 执行 action
  X-->>C: SSE delta / artifact
  C->>T: outcome（作答、跳过、拒绝、关闭）
  T->>S: 写入 Outcome
  S->>S: CAS 更新 mastery 与 LearnerState
  S-->>C: stateRevision
```

### 2.2 仲裁规则

```mermaid
flowchart TB
  A["候选动作集合"] --> B{"证据足够判断?"}
  B -->|"否"| W["WAIT<br/>记录但不动作"]
  B -->|"是"| C{"需要学生授权或目标冲突?"}
  C -->|"是"| ASK["ASK<br/>给 2-3 个选项"]
  C -->|"否"| D{"现在适合打扰?"}
  D -->|"否"| DEF["DEFER<br/>排到下次打开"]
  D -->|"是"| ACT["ACT<br/>只执行一个动作"]
```

硬规则：

- 一轮最多一个 `ACT`；文本、图、测验可以作为同一 Action 的产物，但主交互焦点只有一个。
- `WAIT` 是正式结果，必须写 DecisionRecord，不产生 Action。
- 一次答对不写 `confirmed misconception`；一次视频回退不自动再推视频。
- 学生两次拒绝同类干预后进入冷却。

### 2.3 新旧链路对照

```mermaid
flowchart LR
  subgraph OLD["现状"]
    O1["消息"] --> O2["ChatView 正则 / 关键词"]
    O2 --> O3["director 只塞提示词"]
    O3 --> O4["模型自由输出 ui 块"]
    O4 --> O5["各文档各存一份产物"]
    O5 --> O6["答对即写 mastery"]
  end
  subgraph NEW["目标"]
    N1["事件"] --> N2["WorkingSet"]
    N2 --> N3["候选 + 仲裁"]
    N3 --> N4["一个 Action"]
    N4 --> N5["Artifact ID + 版本"]
    N5 --> N6["Outcome 分账"]
    N6 --> N7["CAS 写 LearnerState"]
  end
  OLD -.->|"一次性切换"| NEW
```

---

## 3. 核心契约

全部放在 `runtime/contracts/`，前后端同源引用。字段命名冻结，后续只加不改。

### 3.1 EventEnvelope

```ts
type EventEnvelope = {
  eventId: string
  type: string
  at: string
  source: 'chat' | 'lesson' | 'focus' | 'artifact' | 'media' | 'exam' | 'system'
  runtime: 'cloud' | 'local'
  requestId: string
  conversationId?: string
  conceptId?: string
  artifactId?: string
  privacyScope: 'private' | 'local_only' | 'shareable'
  payload: Record<string, unknown>
}
```

### 3.2 DecisionRecord

```ts
type Candidate = {
  action: ActionKind
  why: string
  expectedEvidence: string[]
  cost: 'low' | 'medium' | 'high'
  risk: 'low' | 'medium' | 'high'
  fallback: ActionKind
}

type DecisionRecord = {
  decisionId: string
  eventId: string
  stateRevision: number
  candidates: Candidate[]
  chosen: ActionKind | 'WAIT'
  rationale: string
  evidenceEventIds: string[]
  arbitration: 'rule' | 'model' | 'rule+model'
  consent: 'not_required' | 'granted' | 'declined'
}
```

### 3.3 ActionEnvelope

```ts
type ActionEnvelope = {
  actionId: string
  decisionId: string
  kind: ActionKind
  idempotencyKey: string
  artifactId?: string
  baseVersion?: number
  payload: Record<string, unknown>
  fallback: ActionKind
}
```

`ActionKind` 固定为：`respond.text | lesson.start | lesson.step | artifact.video | artifact.audio | artifact.webpage | artifact.game | artifact.experiment | artifact.simulation | artifact.diagram | artifact.drawing | artifact.exam | artifact.quiz | artifact.note | research.team | research.query | ask.choice | wait`

### 3.4 OutcomeRecord

```ts
type OutcomeRecord = {
  outcomeId: string
  actionId: string
  type: 'answered' | 'skipped' | 'dismissed' | 'completed' | 'failed' | 'regretted'
  unaided: boolean
  novelContext: boolean
  delayed: boolean
  value: Record<string, unknown>
  occurredAt: string
}
```

### 3.5 LearnerState

```ts
type LearnerState = {
  ownerId: string
  revision: number
  reducedThroughEventId: string
  concepts: Record<string, { mastery: number; uncertainty: number; lastEvidenceAt: string }>
  misconceptions: Array<{ conceptId: string; hypothesis: string; confidence: number; evidenceIds: string[]; expiresAt: string }>
  retention: Record<string, { dueAt: string; intervalDays: number; lastReviewedAt: string }>
  transfer: Array<{ conceptId: string; unaided: boolean; novelContext: boolean; delayed: boolean; at: string }>
}
```

### 3.6 InteractiveArtifactEnvelope

```ts
type InteractiveArtifactEnvelope = {
  schemaVersion: 'coisle.artifact/v2'
  artifactId: string
  kind: 'webpage_snapshot' | 'video' | 'audio_preview' | 'html_game' | 'experiment' | 'diagram' | 'drawing' | 'exam' | 'simulation' | 'note' | 'plot' | 'quiz'
  version: number
  title: string
  conversationId: string
  messageId: string
  conceptIds: string[]
  source: { type: string; uri?: string; capturedAt?: string; rightsStatus: string }
  preview: { summary: string; status: 'ready' | 'processing' | 'degraded' | 'failed' }
  runtime: { mode: 'native_inline' | 'sandboxed_iframe' | 'official_embed' | 'static_snapshot'; permissions: string[] }
  persistence: { artifactStore: boolean; draftState: boolean; localOnly: boolean; resumable: boolean }
  outcomePolicy: { behaviorOnlyEvents: string[]; learningEvidenceEvents: string[]; masteryWriteAllowed: boolean }
  fallback: { kind: 'snapshot' | 'static_image' | 'text' | 'native_form'; reason?: string }
}
```

---

## 4. 数据模型

### 4.1 实体关系

```mermaid
erDiagram
  EVENTS ||--o{ DECISIONS : "触发"
  DECISIONS ||--o| ACTIONS : "产生"
  ACTIONS ||--o{ OUTCOMES : "回收"
  ARTIFACTS ||--o{ ARTIFACT_VERSIONS : "版本"
  SESSIONS ||--o{ ACTIONS : "承载"
  JOBS ||--o{ ARTIFACTS : "生成"

  EVENTS {
    text event_id PK
    uuid owner_id
    text type
    text request_id
    jsonb payload
    text hash
  }
  DECISIONS {
    text decision_id PK
    uuid owner_id
    text event_id
    int state_revision
    jsonb candidates
    text chosen
  }
  ACTIONS {
    text action_id PK
    uuid owner_id
    text decision_id
    text kind
    text status
    text idempotency_key
  }
  OUTCOMES {
    text outcome_id PK
    uuid owner_id
    text action_id
    text type
    bool unaided
    bool novel_context
    bool delayed
  }
  LEARNER_STATE {
    uuid owner_id PK
    int revision
    jsonb concept_state
    jsonb misconception_state
    jsonb retention_state
    jsonb transfer_state
  }
  ARTIFACTS {
    text artifact_id PK
    uuid owner_id
    text kind
    text title
    int current_version
  }
  ARTIFACT_VERSIONS {
    text artifact_id PK
    uuid owner_id PK
    int version PK
    int base_version
    jsonb content_ref
    text content_hash
  }
  SESSIONS {
    text session_id PK
    uuid owner_id
    text kind
    int revision
    jsonb state
  }
  JOBS {
    text job_id PK
    uuid owner_id
    text job_type
    text status
    text result_artifact_id
  }
```

### 4.2 表定义

物理外键不加，全部逻辑外键，由 StateWriter 校验；跨表写放大和迁移成本不值得。

| 表 | 主键 | 关键字段 | 索引 | 用途 |
|---|---|---|---|---|
| `runtime_events` | `(owner_id, event_id)` | type, request_id, payload, prev_hash, hash | `(owner_id, occurred_at)`、唯一 `(owner_id, type, request_id)` | 唯一事实来源，只追加 |
| `runtime_decisions` | `(owner_id, decision_id)` | event_id, state_revision, candidates, chosen, rationale | `(owner_id, created_at)` | 可解释、可回放 |
| `runtime_actions` | `(owner_id, action_id)` | decision_id, kind, payload, status | 唯一 `(owner_id, idempotency_key)` | 幂等执行 |
| `runtime_outcomes` | `(owner_id, outcome_id)` | action_id, type, unaided, novel_context, delayed | `(owner_id, action_id)` | 学习结果分账 |
| `runtime_learner_state` | `owner_id` | revision, 四类 state, reduced_through_event_id | 主键 | 只读投影，CAS 写 |
| `runtime_artifacts` | `(owner_id, artifact_id)` | kind, title, conversation_id, message_id, source | `(owner_id, conversation_id)` | 产物身份 |
| `runtime_artifact_versions` | `(owner_id, artifact_id, version)` | base_version, content_ref, content_hash, created_by | 主键 | 版本与冲突 |
| `runtime_sessions` | `(owner_id, session_id)` | kind, state, revision, expires_at | `(owner_id, updated_at)` | 课程/考试/专注恢复 |
| `runtime_jobs` | `(owner_id, job_id)` | job_type, status, input_hash, result_artifact_id | `(owner_id, status)` | 后台研究/模拟/索引 |

核心 DDL：

```sql
create table if not exists runtime_events (
  owner_id uuid not null,
  event_id text not null,
  type text not null,
  surface text not null,
  request_id text not null,
  conversation_id text,
  concept_id text,
  artifact_id text,
  privacy_scope text not null default 'private',
  payload jsonb not null default '{}'::jsonb,
  prev_hash text,
  hash text not null,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, event_id)
);
create index if not exists runtime_events_owner_time on runtime_events (owner_id, occurred_at);
create unique index if not exists runtime_events_request on runtime_events (owner_id, type, request_id) where request_id <> '';

create table if not exists runtime_decisions (
  owner_id uuid not null,
  decision_id text not null,
  event_id text not null,
  state_revision int not null,
  candidates jsonb not null,
  chosen text not null,
  rationale text not null default '',
  evidence_ids jsonb not null default '[]'::jsonb,
  arbitration text not null default 'rule',
  action_id text,
  model text,
  created_at timestamptz not null default now(),
  primary key (owner_id, decision_id)
);

create table if not exists runtime_actions (
  owner_id uuid not null,
  action_id text not null,
  decision_id text not null,
  kind text not null,
  idempotency_key text not null,
  payload jsonb not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, action_id),
  unique (owner_id, idempotency_key)
);

create table if not exists runtime_outcomes (
  owner_id uuid not null,
  outcome_id text not null,
  action_id text not null,
  type text not null,
  unaided boolean not null default false,
  novel_context boolean not null default false,
  delayed boolean not null default false,
  value jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null,
  primary key (owner_id, outcome_id)
);
create index if not exists runtime_outcomes_action on runtime_outcomes (owner_id, action_id);

create table if not exists runtime_learner_state (
  owner_id uuid primary key,
  revision int not null default 0,
  reduced_through_event_id text,
  concept_state jsonb not null default '{}'::jsonb,
  misconception_state jsonb not null default '[]'::jsonb,
  retention_state jsonb not null default '{}'::jsonb,
  transfer_state jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists runtime_artifacts (
  owner_id uuid not null,
  artifact_id text not null,
  kind text not null,
  title text not null default '',
  conversation_id text,
  message_id text,
  concept_ids jsonb not null default '[]'::jsonb,
  source jsonb not null default '{}'::jsonb,
  preview jsonb not null default '{}'::jsonb,
  runtime jsonb not null default '{}'::jsonb,
  status text not null default 'ready',
  current_version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, artifact_id)
);

create table if not exists runtime_artifact_versions (
  owner_id uuid not null,
  artifact_id text not null,
  version int not null,
  base_version int,
  content_ref jsonb not null,
  content_hash text not null,
  created_by text not null default 'agent',
  created_at timestamptz not null default now(),
  primary key (owner_id, artifact_id, version)
);

create table if not exists runtime_sessions (
  owner_id uuid not null,
  session_id text not null,
  kind text not null,
  state jsonb not null default '{}'::jsonb,
  revision int not null default 0,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (owner_id, session_id)
);

create table if not exists runtime_jobs (
  owner_id uuid not null,
  job_id text not null,
  job_type text not null,
  status text not null default 'queued',
  input_hash text not null,
  result_artifact_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, job_id)
);
```

迁移文件放 `docs/sql/runtime-schema.sql`，云端用 Qoder Sites 数据库迁移执行；本地用 `runtime/stores/json.mjs`，同一套接口写本地文件。

---

## 5. runtime 目录

```
runtime/
  contracts/
    events.mjs          EventEnvelope 与事件类型白名单
    decision.mjs        Candidate / DecisionRecord
    action.mjs          ActionEnvelope / ActionKind / fallback 表
    outcome.mjs         OutcomeRecord
    artifact.mjs        InteractiveArtifactEnvelope 与七类 Spec
    state.mjs           LearnerState / Patch
  stores/
    repository.mjs      接口定义
    pg.mjs              Postgres 适配器
    json.mjs            本地 JSON 适配器
  events/
    append.mjs          校验、幂等、哈希链、容量
  turn/
    gateway.mjs         /api/turn 编排
    working-set.mjs     最小上下文 + manifest
    candidates.mjs      director 规则 + 模型补候选
    arbiter.mjs         ACT / ASK / DEFER / WAIT
    dispatch.mjs        Action -> 执行器
  state/
    project.mjs         事件归约到 LearnerState
    writer.mjs          Outcome -> mastery / state CAS
  artifacts/
    registry.mjs        kind -> 渲染器与 Spec 校验
    versions.mjs        Patch / baseVersion 冲突
  executors/
    chat.mjs
    lesson.mjs
    exam.mjs
    media.mjs
    lab.mjs
    team.mjs
    research.mjs
  eval/
    replay.mjs
    shadow.mjs
    metrics.mjs
```

前端：

```
app/src/runtime/
  turn-client.js        发事件、消费 SSE、断线重连
  action-renderer.jsx   ActionKind -> 现有组件
  artifact-shell.jsx    标题/来源/控制/状态/回退外壳
  outcome-reporter.js   点击、作答、拖动、关闭 -> 事件
```

---

## 6. `/api/turn` 协议

请求：

```json
{
  "requestId": "req_...",
  "surface": "chat",
  "conversationId": "conv_...",
  "stateRevisionSeen": 12,
  "event": { "type": "message.submitted", "payload": { "text": "..." } },
  "conceptId": "concept_...",
  "artifactId": "art_...",
  "client": { "locale": "zh-CN", "timeBudgetSec": 900, "viewport": "desktop" }
}
```

SSE 事件：

| event | 内容 | 说明 |
|---|---|---|
| `manifest` | workingSet、used/dropped、budget | 这次带了什么，可审计 |
| `decision` | decisionId、candidates、chosen | 先到，便于前端显示“正在做什么” |
| `action` | actionId、kind、payload、fallback | 只一条 |
| `delta` | text | 流式文本 |
| `artifact` | InteractiveArtifactEnvelope | 可多条，但只有一个主焦点 |
| `outcome_request` | actionId、expect | 前端回报什么 |
| `done` | outcomeIds、stateRevision | 收尾 |
| `error` | code、message、retryable | 统一错误码 |

约束：

- `requestId` 必填；重复请求返回原结果，不重复写事件。
- `stateRevisionSeen` 落后时，服务端返回 `409 STATE_STALE` 并附最新 revision，客户端重放未提交操作。
- `privacyScope=local_only` 的事件只在本地 Repository，云端 `/api/turn` 拒收。
- 一次请求最多一个 `ACT`；`WAIT` 没有 `action` 事件。
- 执行器失败必须发 `error` 并带 `fallback`，不能挂起。

---

## 7. 执行器

| 执行器 | 处理 Action | 现有代码 | 新文件 |
|---|---|---|---|
| chat | `respond.text` | `functions/routes.mjs` 的 `handleChat`、`functions/providers.mjs` | `runtime/executors/chat.mjs` |
| lesson | `lesson.start`、`lesson.step` | `functions/lesson.mjs`、`functions/lesson-prompt.mjs` | `runtime/executors/lesson.mjs` |
| exam | `artifact.exam` | `functions/assessment.mjs` | `runtime/executors/exam.mjs` |
| media | `artifact.video`、`artifact.audio`、`artifact.webpage` | `app/src/components/ui/UiDocument.jsx`、`functions/media-proxy.mjs`、`app/src/views/browser/PageFrame.jsx` | `runtime/executors/media.mjs` |
| lab | `artifact.experiment`、`artifact.simulation` | `app/src/components/labs/registry.js`、`InteractiveLab.jsx` | `runtime/executors/lab.mjs` |
| team | `research.team` | `functions/team-runner.mjs` | `runtime/executors/team.mjs` |
| research | `research.query` | `functions/research.mjs` | `runtime/executors/research.mjs` |

统一接口：

```js
// 返回 AsyncIterable<{ type: 'delta'|'artifact'|'error', ... }>
export async function* execute(action, ctx) { ... }
```

`ctx` 包含：`ownerId`、`profile`（模型）、`learnerState`、`repository`、`signal`、`budget`。

---

## 8. Artifact 分发

```mermaid
flowchart TB
  A["Action: artifact.*"] --> B["registry 按 kind 分发"]
  B --> C["video → VideoBlock"]
  B --> D["html_game → MiniGame + SandboxFrame"]
  B --> E["experiment → InteractiveLab"]
  B --> F["diagram / drawing → Mermaid / Excalidraw"]
  B --> G["exam → ExamRunner + assessment"]
  B --> H["webpage_snapshot → SnapshotCard"]
  B --> I["audio_preview → AudioCard + media-proxy"]
  C --> J["统一外壳<br/>标题 / 来源 / 控制 / 状态 / 回退"]
  D --> J
  E --> J
  F --> J
  G --> J
  H --> J
  I --> J
  J --> K["Outcome 回报<br/>行为 vs 学习证据分开"]
```

映射：

| kind | 现有组件 | 需要新增 | 回退 |
|---|---|---|---|
| `video` | `UiDocument.jsx` VideoBlock | 时间点锚点、伴看开关 | 封面 + 文字 |
| `audio_preview` | `SoundPane` / `media-proxy` | 对话内卡片、Range 状态 | 曲名 + 来源链接 |
| `webpage_snapshot` | `browser/PageFrame.jsx` | 快照卡、阅读模式 | 原站链接 + 摘要 |
| `html_game` | `MiniGame.jsx` + `SandboxFrame` | 模型生成 HTML 的审核与版本通道 | 首屏截图 + 规则说明 |
| `experiment` | `labs/InteractiveLab.jsx` | 对话内卡片、运行记录 | 静态图 + 数据表 |
| `diagram` / `drawing` | Mermaid 组件、`ExcalidrawCanvas` | 轻量编辑外壳 | 静态 SVG |
| `exam` | `assessment.mjs` + 新 `ExamRunner` | 组卷、草稿、主观题 rubric | 普通 quiz |

安全边界：

- 游戏、实验、开放模拟一律 `sandbox="allow-scripts"`，不加 `allow-same-origin`。
- 第三方视频/音乐用官方嵌入或代理，允许其自身所需权限，但与本地沙盒分开标记。
- 任意生成的 HTML 必须经过审核、性质测试、版本签名后才可运行。
- 普通聊天不执行任意 JS。

---

## 9. 前端改造

保留：

- `app/src/views/Shell.jsx` 导航与布局；
- 所有现有视图作为 ActionRenderer 的叶子组件；
- `UiDocument` 的块渲染能力；
- Excalidraw、labs、MiniGame、assessment 的前端交互。

替换：

| 现状 | 新做法 |
|---|---|
| `ChatView.jsx` 的 `figureGateRef` 图闸门 | 删除，改由服务端 Action + Artifact 决定 |
| 关键词触发完整课（[ChatView.jsx:1520](../app/src/views/chat/ChatView.jsx#L1520)） | 删除，走 `lesson.start` 候选与仲裁 |
| director 只注入 `directionPrompt` | 改为 `/api/turn` 里真实候选 |
| 客户端自算检索预算 | 以服务端 `manifest` 为准 |
| 消息内自由 `ui` 块 | 统一 `InteractiveArtifactEnvelope` + 版本 |
| `lesson-session.js` 无 revision | `runtime_sessions` + revision |

`ChatView` 不整体重写，先拆出：发送、路由、附件、流式、消息渲染、产物渲染六块，逐块接 `turn-client`。

---

## 10. 数据迁移

```mermaid
flowchart LR
  A["旧库 24 个文档键"] --> B{"导入范围"}
  B -->|"用户内容"| C["conversations / vault / cards / plan 课程 / teams / experiences / textbook / canvas / projects"]
  C --> D["一次性导入脚本"]
  B -->|"状态与日志"| E["不导入<br/>events / mastery / twin / coach / runs / assessment probes"]
  E --> F["从零重建"]
  D --> G["影子对比 1 周"]
  F --> G
  G --> H["一次性切换"]
  H --> I["旧入口下线"]
  H --> J["旧库只读保留 30 天"]
```

| 数据 | 处理 | 原因 |
|---|---|---|
| 会话、笔记、卡片、课程、团队、经验、课本、画布、项目 | 导入 | 用户创作，不能丢 |
| `plan` 的 mastery | 不导入 | 旧公式不可信，按新 Outcome 重建 |
| events | 不导入 | 从切换日开始记账 |
| twin、coach、runs | 不导入 | 旧推断过期，重新生成 |
| assessment probes | 不导入 | 带 TTL，已过期 |
| config 的 API Key | 不导入 | 用户重新填写，禁止写库导出 |

---

## 11. 验收门

| 门 | 范围 | 必须通过 |
|---|---|---|
| G0 工程门 | schema、幂等、CAS、revision | 重复提交只写一次；旧会话不能覆盖新状态；`plan/import` 冲突返回 409；事件容量与恢复测试 |
| G1 影子门 | DecisionRecord、回放 | 同一事件重放得到同一决策；候选差异有证据；不改变现有体验 |
| G2 学习门 | 单课试点 | 15–30 概念；无辅助迁移不下降；提示依赖与错误干预受控；3/7 日复测可分账 |
| G3 产物门 | Artifact Registry | 七类产物可渲染；失败有回退；学生编辑不被 AI 覆盖；同消息只有一个主焦点 |
| G4 能力门 | 媒体、实验、游戏、考试 | 本地操作 0 次 LLM；考试可恢复；游戏不靠乱点获胜；实验 seed 可复现 |
| G5 切换门 | 全链路 | 旧入口下线后无断链；云端/本地契约一致；回滚可一键恢复 |

测试映射：

| 门 | 复用现有测试 | 新增 |
|---|---|---|
| G0 | `events-test`、`events-api-test`、`plan-import-test`、`race-safety-test`、`usage-cas-test`、`reliability-test` | `runtime-contracts-test`、`runtime-append-test` |
| G1 | `director-test`、`context-budget-test` | `runtime-replay-test`、`runtime-shadow-test` |
| G2 | `mastery-test`、`lesson-test`、`assessment-test`、`lesson-session-test` | `runtime-outcome-test`、`runtime-transfer-test` |
| G3 | `ui-protocol-test`、`frontend-regressions-test`、`canvas-*-test` | `runtime-artifact-test`、`runtime-version-test` |
| G4 | `math-render-test`、`research-*-test`、`mcp-security-test` | `runtime-media-test`、`runtime-game-sandbox-test` |
| G5 | `runtime-boundaries-test`、`outbound-url-test`、`cloud-harness` | `runtime-cutover-test` |

---

## 12. 工期

| 周 | 交付 | 完成标志 |
|---|---|---|
| 1 | 契约、9 张表、Repository 双适配器、`/api/turn` 骨架 | 契约测试通过，本地可起 |
| 2 | 事件追加、幂等、StateWriter、LearnerState 投影 | G0 通过 |
| 3 | DecisionRecord 影子、WorkingSet、候选与仲裁 | G1 通过 |
| 4 | ChatView 接 `turn-client`，旧聊天链路删除 | 聊天面切换到新链路 |
| 5 | Artifact Registry、七类产物接现有组件 | G3 通过 |
| 6 | 考试、媒体、实验、游戏、画图逐类验收 | G4 通过 |
| 7 | 数据导入脚本、影子对比、单课试点 | G2 部分通过 |
| 8 | 一次性切换、旧入口下线、回滚演练 | G5 通过 |

---

## 13. 不做清单

- 不引入新 Agent 框架、新数据库引擎、新前端框架。
- 不保留旧路由兼容层；切换即删除。
- 不做全局 low/high 分轨，不做固定“先讲后测再掌握”流水线。
- 不在普通聊天执行任意 JS。
- 不上在线自我改写、不在无日志时上 bandit。
- 不用出图率、完播率、游戏积分、即时答对率宣称学习提升。

---

## 14. 定稿后第一件事

按第 1 周开工：先写 `runtime/contracts/` 与 `docs/sql/runtime-schema.sql`，再写 `runtime/stores/` 两个适配器和 `runtime/events/append.mjs`。这四个文件完成并通过契约测试后，才允许动 `routes.mjs` 和 `ChatView.jsx`。
