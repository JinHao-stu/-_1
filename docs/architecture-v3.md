# COISLE 共屿 · 架构蓝图 V3.0

> 作者：C-01（首席架构师） · 基线日期：2026-11-21
> 上位文件：`docs/PLAN-V3.md`（唯一基线）、`docs/TEAM_DISCIPLINE.md`（八条纪律）
> 机制内核继承 V1.0/V2.0 原文并按 V3 修订令全面现代化表达。**全文不使用已弃用的隐喻词汇体系**（纪律 D2）。
> 状态纪律（D4）：本文档是架构设计，不是实现证明。所有模块在 MVP 映射表中如实标注 Real / Minimal / Planned。

---

## 0. 文档定位与基线声明

**定位（PLAN-V3 锁定）**：COISLE 共屿是全智能学习与科研 harness。一个简洁的输入框，展开为一个懂你卡点、沉淀你经验、证明你成长的智能工作台。

**差异化三件事（锁定，不可改语义）**：
1. **Why-Stuck 卡点诊断**——不只回答"问什么"，更知道你"为什么"不懂；
2. **Inherit 经验遗传**——你的有效解法经授权传给后来者，被真实复用且反馈有效才升级；
3. **Auditable Growth 可审计成长**——成长记录透明、可改、可出具学习回执。

**本蓝图的调研基础**：2026-11-21 对顶尖 Agent 产品 harness 模式（OpenAI Agents SDK / AgentKit、Anthropic Building Effective Agents / Claude Code、LangGraph、Temporal、MCP、Mem0 / Letta、ChatGPT Agent / Gemini Deep Research / Manus）与学习科学关键文献（BKT、检索练习、间隔效应、学习者教授效应、k-匿名）逐一核实，来源见各章末尾（纪律 D3）。

---

## 1. 总体架构：一个内核、三个引擎、工程四层、三数据域

### 1.1 一句话架构

> **一个内核（Agent Harness + Memory + Policy）承载全部智能；三个引擎（学习 / 经验流转 / 科研）产出全部价值；工程上分四层、数据上分三域。**

不盲目堆多 Agent（纪律 D1）：**单主 Agent + 按需专业子 Agent**。这与 Anthropic 的工程建议一致——从最简单的组合式方案开始，只在任务确实需要并行研究、独立反证或不同专业能力时才启动子 Agent，因为多 Agent 会增加 Token 成本、上下文同步成本、错误传播风险与调试难度。

### 1.2 工程四层

| 层级 | 名称 | 核心职责 | 关键构件 |
|---|---|---|---|
| **L1 Agent 层** | Personal Agent Layer | 理解用户、意图路由、上下文最小化、任务编排、记忆调度 | 意图路由、上下文构建器、规划器、执行器、AgentRun 记录器 |
| **L2 能力层** | Capability Layer | 教学、科研、数据分析、代码执行、检索、协作 | 卡点诊断引擎、教学引擎、科研链 S0–S6、Skill Registry、MCP Connector、沙箱 |
| **L3 知识记忆层** | Knowledge & Memory Layer | 个人记忆、掌握图谱、团队知识、公共经验资产 | Fact/Lesson/Pattern 记忆库、知识图谱（掌握三态）、经验卡 Commons、版本库 |
| **L4 治理层** | Governance & Infrastructure Layer | 权限、安全、验证、审计、持久化、恢复 | 律令器典规则体系、L0–L4 自治等级、k-匿名检查、学习回执、状态持久化 |

### 1.3 三数据域（权限即边界）

| 数据域 | 内容 | 进入条件 |
|---|---|---|
| **Private 个人私有域** | 原始对话、学习画像、个人记忆、个人项目文件 | 默认归属用户，永不出域 |
| **Team 团队共享域** | 项目文件、协作笔记、审议记录 | 项目成员授权范围内访问 |
| **Public 公共域** | 经验卡、公共 Skill、科研方法资产、社区验证结果 | 用户逐条授权 + 脱敏 + 质量审查 |

**铁律**：原始对话永不在未授权情况下进入 Team/Public 域；Private→Public 的唯一通道是"授权共享"（第 5 章）；聚合展示必须过 k-匿名阈值（第 5.4 节）。

### 1.4 治理体系：律令器典（继承 DeepSeek Bot 工程治理，语义锁定）

| 层 | 含义 | COISLE 示例 |
|---|---|---|
| **律**（不可违反的原则） | 安全、隐私、权限、用户控制 | 未经用户授权不得公开个人知识；作业场景默认 Guide 模式 |
| **令**（执行流程与阈值） | Agent 工作流与授权规则 | L0–L4 自治等级对应的审批阈值；k≥5 才允许聚合展示 |
| **器**（工具与脚本） | MCP、API、沙箱、数据库工具 | Skill Registry、Python 沙箱、检索工具、图表工具 |
| **典**（细则、案例、验收清单） | 知识库、操作手册、历史案例 | 失败案例库、Skill 验证标准、学习回执模板 |

不把所有规则塞进一个巨型 System Prompt：律与令编译进 Policy 引擎硬编码检查，典按需检索加载。

### 1.5 总体架构图

```mermaid
flowchart TB
    U["用户：学生 / 研究者 / 团队"]

    subgraph L1["L1 · Agent 层（一个内核）"]
        H["Agent Harness<br/>意图路由 → 上下文最小化 → Policy 检查<br/>→ 计划 → Skill 发现 → 工具选择<br/>→ 执行 → 证据核验 → 结果评估<br/>→ 记忆更新 → 交付"]
        SA["专业子 Agent（按需）<br/>检索 / 数据 / 审查 / 诊断"]
        AR["AgentRun 全量记录<br/>状态机 + 四级完成判定"]
    end

    subgraph L2["L2 · 能力层（三个引擎）"]
        E1["学习引擎<br/>卡点诊断 + 四模式教学<br/>+ 反向教学 + 掌握追踪"]
        E2["经验流转引擎<br/>经验抽取 + 授权共享<br/>+ Commons + 反馈升级"]
        E3["科研引擎<br/>科研链 S0–S6 + 证据分级 L1–L5<br/>+ 同行互评 + 预答辩训练"]
        SK["Skill Registry（五件套）"]
        MC["MCP Connector + 沙箱"]
    end

    subgraph L3["L3 · 知识记忆层（三数据域）"]
        M1["Private：Fact/Lesson/Pattern 记忆<br/>知识图谱（掌握三态）"]
        M2["Team：项目知识 / 审议记录"]
        M3["Public：经验卡 Commons<br/>公共 Skill / 科研资产"]
    end

    subgraph L4["L4 · 治理层"]
        P["Policy：律令器典<br/>L0–L4 自治等级"]
        G["治理：k-匿名 · 记忆保险箱<br/>学习回执 · 审计 · 版本"]
        PS["持久化：状态检查点<br/>Event History · 恢复"]
    end

    U --> H
    H --> SA
    H --> E1 & E2 & E3
    E1 & E2 & E3 --> SK
    SK --> MC
    E1 -- 写入门/三阶段管道 --> M1
    M1 -- 逐条授权+脱敏+质量门 --> M3
    M3 -- 按需拉取+推荐理由 --> H
    M2 -.成员授权.-> H
    P -.约束.-> H
    G -.约束.-> M3
    PS -.支撑.-> H
    H --> RC["学习回执（可导出 PDF）"]
```

### 1.6 三个进化回路（继承 V1.0 第十一节，语义锁定）

- **个人回路**：使用 → 发现卡点 → 解决 → 记忆写入门入册 → 个人能力 → 新任务；
- **群体回路**：多人经验 → 共性抽取 → 用户逐条授权 → 社区验证 → 公共经验卡/Skill → 更多复用 → 反馈升级；
- **科研回路**：选题 → 协作 → 研究 → 互评 → 科研资产版本化 → 授权沉淀 → 他人复用。

三回路共享同一套 Harness、Policy、记忆与版本体系——这是"一个内核"的直接收益。

### 1.7 本章来源（已核实）

- Anthropic – Building Effective Agents（组合式工作流优先、按需增加自主性）: https://www.anthropic.com/engineering/building-effective-agents
- OpenAI – Building agents track（Agent loop / guardrails / tracing）: https://developers.openai.com/tracks/building-agents
- Anthropic – Equipping agents for the real world with Agent Skills: https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
- MCP – Specification（JSON-RPC 2.0，Hosts/Clients/Servers）: https://modelcontextprotocol.io/specification/draft/index

---

## 2. Agent Harness 执行链：从意图到交付的严谨化管线

### 2.1 十二步执行链（机制内核，语义锁定）

```
输入 → 权限验证 → 意图路由 → 上下文最小化构建 → Policy 检查 → 计划
    → Skill 发现 → 工具选择 → 执行 → 证据核验 → 结果评估 → 记忆更新 → 交付
```

| # | 步骤 | 严谨化要求 | 借鉴来源 |
|---|---|---|---|
| 1 | **输入接收** | 会话/工件/模式开关（Teach/Guide/Execute/Co-create + "带我做 vs 帮我做"显式开关）一并捕获 | — |
| 2 | **权限验证** | 用户身份 + 当前自治等级 L0–L4 + 工具白名单核验 | Claude Code permission modes |
| 3 | **意图路由**（Intent Router） | 分类：学习 / 科研 / 执行 / 协作 / 问答；路由到对应引擎或工作流 | Anthropic "routing" 模式 |
| 4 | **上下文最小化构建**（Context Builder） | **只注入**：当前任务直接相关的记忆条目（带置信度）、最近学习信号摘要、任务文件；全部注入项记入 `context_manifest`；保持 prompt 前缀稳定、上下文只追加（保护 KV-cache）；大工件外置到文件系统按需读取 | Manus 上下文工程；Mem0 检索式记忆 |
| 5 | **Policy 检查** | 律令器典硬编码校验：是否需要授权、是否触及隐私边界、自治等级是否匹配 | OpenAI guardrails |
| 6 | **计划**（Planner） | 生成结构化计划（步骤、工具、预估风险点）；长任务计划先展示给用户（Co-create 模式可编辑） | Gemini Deep Research 先计划后执行 |
| 7 | **Skill 发现**（Skill Discovery） | 按任务匹配 Skill 元数据（name/description），命中才加载全文——渐进式披露，保护上下文窗口 | Anthropic Agent Skills |
| 8 | **工具选择**（Tool Selection） | 本地 Skill → MCP 工具 → 沙箱（代码执行）三级选择；MCP 工具来源须已通过注册审查（协议≠可信） | MCP 规范 + 安全研究 |
| 9 | **执行**（Execution） | 工具调用逐条记录；子 Agent 隔离上下文（只回传相关结果）；失败信息**保留原文**作为学习信号而非静默吞掉 | Claude Code subagents；Manus |
| 10 | **证据核验**（Evidence Verification） | 引用逐条核验（元数据存在性/摘要一致性/全文比对），标注 L1–L5 证据等级；定量结论重算 | COISLE 证据分级（锁定） |
| 11 | **结果评估**（Result Evaluation） | evaluator-optimizer 循环：有明确验收标准时由评估器复核产出，不达标带反馈重做（有界迭代） | Anthropic evaluator-optimizer |
| 12 | **记忆更新 + 交付** | 过写入门的候选记忆入册；学习回执片段生成；交付物 + 验证状态一并呈现 | COISLE（锁定） |

### 2.2 Agent 状态机（11 态，锁定）

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> AUTHORIZING: 需 L3/L4 授权
    CREATED --> PLANNING: 权限满足
    AUTHORIZING --> PLANNING: 批准
    AUTHORIZING --> CANCELED: 拒绝
    PLANNING --> RETRIEVING: 计划就绪
    RETRIEVING --> EXECUTING: 上下文/资料就绪
    EXECUTING --> VERIFYING: 工具执行完成
    EXECUTING --> WAITING_APPROVAL: 中途需用户确认（发布/外发/高危）
    EXECUTING --> FAILED: 不可恢复错误
    VERIFYING --> WAITING_APPROVAL: 验证通过待确认交付
    VERIFYING --> EXECUTING: 验证不达标带反馈重做
    VERIFYING --> FAILED: 验证失败
    WAITING_APPROVAL --> EXECUTING: 用户批准
    WAITING_APPROVAL --> PAUSED: 用户延迟决定
    WAITING_APPROVAL --> CANCELED: 用户拒绝
    PAUSED --> EXECUTING: 恢复
    PAUSED --> CANCELED: 放弃
    FAILED --> EXECUTING: 重试（有界）
    WAITING_APPROVAL --> SUCCEEDED: 用户确认交付
    VERIFYING --> SUCCEEDED: 低风险任务免确认（≤L2 且用户开启）
    FAILED --> [*]
    SUCCEEDED --> [*]
    CANCELED --> [*]
```

设计依据：
- **AUTHORIZING / WAITING_APPROVAL 分离**：前者是任务开始前的权限闸门，后者是执行流中途的人工中断——对应 LangGraph `interrupt()` 模式（暂停、保存精确状态、恢复）；
- **PAUSED + Event History**：长时间科研任务（数小时的文献处理、数据管线）挂起后必须可从检查点恢复——对应 Temporal Durable Execution（Worker 崩溃后从 Event History 重放恢复）；
- **SUCCEEDED 的唯一入口**是四级完成判定通过（见 2.4）。

### 2.3 AgentRun 数据结构（每次执行必产生，全量记录）

AgentRun 是 COISLE 的"执行账本"，设计上融合 Temporal Event History（事件溯源、可重放）、OpenAI Tracing（span 分层观测）与 COISLE 自身的回执需求：

```json
{
  "run_id": "uuid",                    // 运行标识（稳定 UUID）
  "user_id": "uuid", "session_id": "uuid", "task_id": "uuid",
  "intent": "learn | research | execute | collaborate | ask",
  "mode": "Teach | Guide | Execute | Co-create",
  "mode_switch": {"explicit_switch": "guide_do_together", "recorded": true},
  "autonomy_level": "L0 | L1 | L2 | L3 | L4",
  "state": "CREATED | AUTHORIZING | PLANNING | RETRIEVING | EXECUTING | VERIFYING | WAITING_APPROVAL | SUCCEEDED | FAILED | PAUSED | CANCELED",
  "plan": [{"step_id": "s1", "goal": "...", "tool": "...", "risk": "low"}],
  "context_manifest": {               // 上下文最小化的可审计清单
    "memory_items_used": [{"memory_id": "...", "confidence": 0.82, "reason": "..."}],
    "signals_used": ["recent_3_errors_in_chapter_4"],
    "files_used": ["project/data.csv"],
    "prefix_hash": "sha256:..."        // KV-cache 前缀稳定性校验
  },
  "steps": [                           // Event History：追加式、不可改写
    {"step_id": "s1#1", "type": "tool_call", "tool": "python_sandbox",
     "input_ref": "s3://...", "output_ref": "s3://...", "exit_code": 0,
     "skill_versions": {"assumption-check": "1.3.0"},
     "evidence_refs": ["ev_001"], "started_at": "...", "ended_at": "...", "status": "done"}
  ],
  "evidence": [{"ev_id": "ev_001", "claim": "...", "source": "doi:...", "level": "L3", "verified": true}],
  "approvals": [{"what": "publish_experience_card", "granted_at": "...", "scope": "one_item"}],
  "verification": {                    // 四级完成判定
    "c1_model_claimed_done": true,
    "c2_tool_executed": true,
    "c3_verified": true,
    "c4_user_confirmed": false
  },
  "memory_writes": [{"memory_id": "...", "gate_passed": true, "user_confirmed": true}],
  "receipt_fragment": {"questions_i_asked": [...], "ai_did": [...], "i_did_myself": [...], "citations_verified": "12/12"},
  "error": null, "retry_count": 0,
  "token_usage": {"input": 0, "output": 0, "cache_hit_rate": 0.71},
  "trace": ["span tree, OpenTelemetry 兼容"]
}
```

要点：
- `context_manifest` 使"上下文最小化"从口号变成可审计对象——回执可以说明"AI 用了你哪条记忆、为什么"；
- `steps` 是**只追加**的事件历史（配合稳定前缀保护 KV-cache，吸取 Manus 教训：单一 token 差异即可使缓存失效）；
- 一切状态可从 `steps` 重放重建——这是暂停/恢复/失败重试的基础。

### 2.4 四级"完成"判定（锁定）

| 级 | 判定 | 含义 | 证据 |
|---|---|---|---|
| **C1** | 模型认为完成 | LLM 声称任务完成 | 生成文本 |
| **C2** | 工具真实执行完成 | 工具调用有真实退出码与产物 | AgentRun.steps |
| **C3** | 结果通过验证 | 引用核验通过（L1–L5 标注）/ 定量结论重算一致 / 探针确认 | evidence + verification |
| **C4** | 用户确认交付 | 用户点击确认（低风险任务可按自治等级豁免） | approvals |

**只有 C4（或满足豁免条件的 C3）才允许将 run 置为 SUCCEEDED。** 这是"不许假进度"（纪律 D4）在运行时的技术形态：模型说"我做完了"永远不等于完成。

### 2.5 本章来源（已核实）

- LangGraph – Interrupts（人工中断、检查点恢复）: https://docs.langchain.com/oss/python/langgraph/interrupts
- LangGraph – Checkpointers（HITL 工作流的持久化基础）: https://docs.langchain.com/oss/python/langgraph/checkpointers
- Temporal – Understanding Temporal（Event History 重放恢复）: https://docs.temporal.io/evaluate/understanding-temporal
- Temporal – Events and Event History: https://docs.temporal.io/workflow-execution/event
- Manus – Context Engineering for AI Agents（KV-cache 前缀稳定、只追加上下文、文件系统外部记忆、保留错误信息）: https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus
- OpenAI Agents SDK – Running agents（agent loop、max_turns、guardrails、handoffs）: https://openai.github.io/openai-agents-python/running_agents/
- Claude Code Docs – Create custom subagents（子代理权限限制）: https://code.claude.com/docs/en/sub-agents
- Anthropic – Claude Code auto mode（双阶段分类器替代人工审批的分级设计）: https://www.anthropic.com/engineering/claude-code-auto-mode

---

## 3. 卡点诊断引擎（Why-Stuck）：假设-探针-更新 + 轻量 BKT

### 3.1 设计原则

不由 LLM 一次性贴标签。诊断是一个**可展示、可复现、可评测**的循环：

1. **假设（Hypothesize）**：从学习信号生成 1–2 个困难假设（K1–K8 + 置信度）；
2. **探针（Probe）**：用 1–2 个**最小探针**（一道小题 / 一个反问）验证假设——探针本身是一次检索练习，兼具诊断与巩固双重收益（Roediger & Karpicke 2006：测试即学习，测试组一周后保留率显著高于重读组）；
3. **更新（Update）**：按探针结果做贝叶斯式置信度更新；证据不足→继续观察，**不强行贴标签**（K8）。

**一次只修一件事**：诊断后只推荐下一步最小行动，避免信息过载。

### 3.2 K1–K8 困难分类（语义锁定）

| 类型 | 表现 | 干预策略 |
|---|---|---|
| **K1 知识遗忘** | 学过但无法回忆 | 触发智能复习（检索练习） |
| **K2 先修知识缺失** | 前置概念未掌握 | 回溯先修链，补齐再返回 |
| **K3 概念理解困难** | 知道定义但不能解释 | 换解释 / 举例 / 概念图 |
| **K4 逻辑推理困难** | 推理跳步或前提不充分 | 拆解推理、追问依据 |
| **K5 方法选择困难** | 知道多个方法却不知何时用 | 比较适用条件与反例 |
| **K6 知识迁移困难** | 原题会做、换情境不会 | 跨情境练习 + 迁移小测 |
| **K7 题意理解困难** | 未正确理解问题要求 | 重新表述问题、确认条件 |
| **K8 暂不能判断** | 证据不足 | 继续观察，不贴标签 |

**分流机制**：K1/K2/K3 为知识型→走"检索补先修换解释"；K4/K5/K6 为策略型→走"拆推理引导"；K7 先重新表述问题；两者并存则双机制并行。所有判断都是**带证据、带置信度、带适用情境、允许用户否认的可修正假设**——不是永久人格标签（纪律 D8）。

### 3.3 轻量 BKT 掌握追踪（可评测、可复现）

采用 Corbett & Anderson (1994) 的贝叶斯知识追踪（BKT）作为掌握度内核，四参数模型：

- `P(L0)` 初始掌握概率（新知识点默认 0.1–0.3，有过正确作答记录则上调）
- `P(T)` 学习转移概率（一次成功教学后掌握的概率，默认 0.2）
- `P(G)` 猜对概率（默认 0.15）
- `P(S)` 失误概率（默认 0.1）

**更新公式**（每有一次作答观察 O ∈ {correct, incorrect}）：

```
答对：P(L|O) = P(L)·(1−P(S)) / [ P(L)·(1−P(S)) + (1−P(L))·P(G) ]
答错：P(L|O) = P(L)·P(S)    / [ P(L)·P(S)     + (1−P(L))·(1−P(G)) ]
教学后：P(L) ← P(L|O) + (1−P(L|O))·P(T)
```

**三态映射到知识图谱**（掌握度以 0–1 数值 + 三态呈现）：

| 条件 | 图谱状态 | 说明 |
|---|---|---|
| P(L) ≥ 0.95 且反向教学通过 | **已掌握** | 用户可否认，否认即回退 |
| 0.40 ≤ P(L) < 0.95 | **学习中 / 证据不足** | 纳入智能复习队列 |
| P(L) < 0.40 | **未掌握** | 候选卡点，进入诊断循环 |

**参数可评测性**：四参数从用户作答序列用极大似然估计离线拟合（夜间整理任务），在标注集上计算预测 AUC 与校准曲线——诊断引擎不依赖 LLM 的"感觉"，LLM 只负责信号解释与探针生成，掌握度数值由 BKT 计算，保证可复现。

**智能复习调度**：复习优先级 = f(P(L) 衰减后的回退概率, 距上次练习的时间间隔, 历史错误密度)。间隔安排遵循间隔效应元分析结论（Cepeda et al. 2006：839 项评估一致支持分散练习优于集中练习，且最优间隔随保持期拉长而增长）。掌握条目附 `expires_at`，超期未练习由夜间整理降置信度（应对 BKT 原模型不含遗忘的已知局限）。

### 3.4 假设-探针-更新循环：数据结构与算法

```json
// DifficultyHypothesis（困难假设）
{
  "hypothesis_id": "hyp_001",
  "knowledge_node": "线性回归.残差假设",        // 关联知识点（图谱节点）
  "signal_refs": ["sig_012", "sig_013"],        // 支撑信号（引用 AgentRun 步骤，可溯源）
  "type": "K2",                                  // K1–K8
  "confidence": 0.72,                            // 初始由 LLM 依据信号给出
  "prior_beliefs": {"K2": 0.72, "K4": 0.18, "K8": 0.10},
  "probes": [{
    "probe_id": "p1",
    "kind": "minimal_question",                  // 最小探针：一道题/一个反问
    "question": "残差图出现喇叭形开口，说明哪个假设被违反？",
    "discriminates": "K2 vs K4",                 // 探针的判别力声明
    "result": null, "answered_at": null
  }],
  "user_acknowledged": null,                     // 用户可否认
  "outcome": "open | confirmed | refuted | expired",
  "created_at": "...", "expires_at": "..."
}
```

**算法流程**（伪码）：

```
function diagnose(signals):
  hypotheses = LLM.generate_hypotheses(signals, K1..K8)   // 带置信度，证据不足→K8
  top = argmax(hypotheses.confidence)
  if top.confidence < θ_confirm (0.75):
      probe = LLM.generate_min_probe(top, runner_up)     // 生成最小判别探针（≤2 个）
      answer = await user(probe)                          // 用户作答，记作练习事件
      top.confidence = bayesian_update(top, answer, BKT_params)
  if top.confidence < θ_confirm: return keep_observing()  // 仍不足→继续观察，不贴标签
  route(top.type):                                        // K1-K3→知识型干预；K4-K6→策略型
  teach_back_check(user_explains, knowledge_node)         // 反向教学验证（第 3.5 节）
  transfer_quiz(generate_isomorphic_variant)              // 迁移小测（换情境）
  BKT.update(knowledge_node, observations)
  generate_candidate_lesson(...)                          // 候选经验 → 第 4 章写入门
```

**可评测性承诺**：诊断的输入（信号）、中间产物（假设、探针）、输出（干预选择）全部结构化落库，支撑第 8 章的标注集评测（分类一致率 + 置信度校准）。

### 3.5 反向教学（Teach-Back）：教不清，不算掌握

用户向"AI 学员"讲解知识点，AI 学员按理解程度追问（"为什么这里要除以 n−1？"）。判定标准：AI 学员从讲解中"学会"（能通过同层小测）且追问全部被合理回答，才把该知识点标记为已掌握。机制依据是学习者教授效应（protégé effect）：Chase et al. (2009) 在 Betty's Brain 环境中用两项研究证明，向可教学 Agent 讲授显著提升学习投入与元认知监测（学生因担心"教错"而更主动核查）；Fiorella & Mayer (2013) 进一步区分了实际教学与教学预期的收益，实际承担教师角色并组织讲解的收益更大。COISLE 的反向教学要求**真实输出讲解**而非"阅读式确认"，正是利用这一效应将"懂了的错觉"暴露出来。

### 3.6 本章来源（已核实）

- Corbett, A. T., & Anderson, J. R. (1994). Knowledge tracing: Modeling the acquisition of procedural knowledge. *User Modeling and User-Adapted Interaction, 4*(4), 253–278. **DOI: 10.1007/BF01099821**
- Roediger, H. L., & Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. *Psychological Science, 17*(3), 249–255. **DOI: 10.1111/j.1467-9280.2006.01693.x**
- Cepeda, N. J., Pashler, H., Vul, E., Wixted, J. T., & Rohrer, D. (2006). Distributed practice in verbal recall tasks: A review and quantitative synthesis. *Psychological Bulletin, 132*(3), 354–380. **DOI: 10.1037/0033-2909.132.3.354**
- Chase, C., Chin, D., Oppezzo, M., & Schwartz, D. (2009). Teachable agents and the protégé effect: Increasing the effort towards learning. *Journal of Science Education and Technology, 18*(4), 334–352. **DOI: 10.1007/s10956-009-9180-4**
- Fiorella, L., & Mayer, R. E. (2013). The relative benefits of learning by teaching and teaching expectancy. *Contemporary Educational Psychology, 38*(4), 281–288. **DOI: 10.1016/j.cedpsych.2013.06.001**

---

## 4. 记忆系统：写入门、三阶段管道、夜间整理与检索门控

### 4.1 三类记忆（Fact / Lesson / Pattern，语义锁定）

| 类型 | 含义 | 示例 | 关键属性 |
|---|---|---|---|
| **Fact** | 相对稳定的事实与状态 | "本学期在修《统计学基础》" | 需定期核对，会过期 |
| **Lesson** | 已验证的教训：遇到的问题 + 验证有效的改进方式 | "我曾把 R² 当作模型适用性指标，后来学会了先检查残差图" | 带验证次数与适用边界 |
| **Pattern** | 多次出现、跨任务验证的思维规律 | "我在开始计算前经常不检查前提条件" | 由夜间整理从多条 Lesson 归纳，置信度最高也最敏感 |

所有画像条目一律为**可修正假设**：用户可查看、修改、删除（记忆保险箱，纪律 D8）。

### 4.2 写入门（Write Gate）——防记忆污染的第一道关卡

一条候选记忆必须**同时**满足四条件才允许入长期记忆：

```
① 证据 evidence      —— 有可溯源的 AgentRun 步骤/信号引用（拒绝无出处的推断）
② 置信度 confidence  —— LLM 判别阶段给出 ≥ 0.7（不足则进暂存区待夜间整理复核）
③ 用户确认 confirm   —— 关键记忆（Pattern、涉及思维画像的 Lesson）须用户确认；
                        次要 Fact 可默认入册但记忆保险箱中一键可撤
④ 过期时间 expires_at —— 每条记忆必有 TTL；Fact 类默认 90 天，
                        Lesson 类默认 180 天，Pattern 类 365 天，到期进衰减复核
```

### 4.3 三阶段管道（采集 → 判别 → 入册）

```mermaid
flowchart LR
    A["采集 Capture<br/>会话/做题/科研交互中<br/>产生记忆候选"] --> B["判别 Evaluate<br/>小模型初筛 + LLM 决策<br/>ADD / UPDATE / DELETE / NOOP<br/>写入门四条件校验"]
    B -->|通过| C["入册 Consolidate<br/>结构化存储 + 向量索引<br/>置信度 + TTL + 溯源"]
    B -->|不通过| D["暂存区<br/>夜间整理复核或淘汰"]
    C --> E["夜间整理<br/>合并去重 · 置信度衰减<br/>BKT 参数拟合 · 归纳 Pattern"]
    E --> C
```

- **采集**：随 AgentRun 的 `memory_writes` 阶段产出候选，不阻塞主任务（低延迟）；
- **判别**：对每条候选，LLM 以工具调用方式决定操作——该设计直接对标 Mem0 论文的两阶段管道（extraction + update，LLM 在 ADD/UPDATE/DELETE/NOOP 四操作中选择），并加上 COISLE 特有的写入门四条件与用户确认；
- **入册**：结构化落库 + 向量索引（PostgreSQL + pgvector），每条记忆携带 `evidence_refs` / `confidence` / `user_confirmed` / `expires_at`。

### 4.4 夜间整理（离线维护任务）

| 任务 | 内容 | 用什么模型 |
|---|---|---|
| 合并去重 | 语义等价记忆合并（保留证据链最全的版本） | 小模型（Embedding 相似度 + 聚类） |
| 置信度衰减 | 按 TTL 与最近被验证时间衰减，过期未复验的降级或删除 | 规则引擎 |
| Pattern 归纳 | 跨任务反复出现的 Lesson → 候选 Pattern（**必须再过写入门 + 用户确认**） | 大模型（低频、离线） |
| BKT 参数拟合 | 从作答序列极大似然估计 P(L0)/P(T)/P(G)/P(S)，评估拟合 AUC | 统计计算 |
| 掌握度回退 | `expires_at` 到期的已掌握知识点重新评估，降入复习队列 | 规则引擎 |

**成本纪律**：信号检测与判别初筛用小模型，教学与归纳用大模型——控制单位会话成本与延迟。

### 4.5 检索置信度门控

检索阶段（Context Builder 从记忆库取条目注入上下文时）：

```
注入条件：relevance_score ≥ θ_rel  AND  confidence ≥ θ_conf（默认 0.7）
低置信记忆 → 不用于个性化（可展示为"待确认的观察"，绝不驱动干预决策）
每次注入 → 记入 context_manifest（回执可见"AI 用了你的哪些记忆、为什么"）
```

**设计动机**：MemGPT/Letta 证明分层记忆（上下文窗口 vs 外部存储）能让 Agent 有效管理有限上下文；COISLE 在此之上加"置信度门控"，防止低质量记忆污染个性化——画像条目在低置信阶段对用户呈现为"AI 最近的观察（可纠正）"，而不是既成事实（对标"贴标签"伤害用户的风险）。

### 4.6 与顶尖记忆系统的差异定位

| 系统 | 组织方式 | 更新语义 | COISLE 差异 |
|---|---|---|---|
| MemGPT/Letta | 分层记忆（主上下文/外部存储），Agent 自管理 | Agent 自编辑 | COISLE：写入须经**用户确认门**，强调可审计 |
| Mem0 | 扁平抽取事实（+图变体 Mem0g） | ADD/UPDATE/DELETE/NOOP | COISLE：借其操作语义，但加**证据链与 TTL 强制** |
| COISLE | Fact/Lesson/Pattern 三类 + 图谱节点 | 写入门 + 三阶段 + 夜间整理 | 教学专用：Lesson 结构含"误解/解法/反例/边界"，直接喂诊断引擎 |

### 4.7 本章来源（已核实）

- Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory（两阶段管道、ADD/UPDATE/DELETE/NOOP、图记忆变体）: https://arxiv.org/abs/2504.19413
- MemGPT: Towards LLMs as Operating Systems（分层记忆、虚拟上下文管理）: https://arxiv.org/abs/2310.08560
- Letta – Agent Memory: https://www.letta.com/blog/agent-memory/
- Letta – Context Constitution（上下文层级与记忆块）: https://www.letta.com/constitution/

---

## 5. 经验卡与 Skill 生命周期：质量门与跨域验证

### 5.1 经验卡（Experience Card）数据结构

```json
{
  "card_id": "exp_001",
  "title": "回归诊断三步法",
  "trigger_signal": "残差图出现模式化形状 / 用户直接跳到系数解读",
  "common_misconception": "把 R² 高等价于模型假设满足",
  "effective_solution": "① 先画残差图 ② 逐条核对四个假设 ③ 再解释系数",
  "counter_example": "R²=0.97 但残差呈喇叭形开口——异方差下系数推断失效",
  "applicability": {"domains": ["统计学入门", "计量经济学"], "boundary": "仅适用 OLS 一元/多元线性模型"},
  "verification": {"reuse_count": 3, "positive_feedback": 3, "version": "1.2.0"},
  "provenance": {"author": "user_012 (脱敏署名)", "source_run": "run_8871 (脱敏)", "license": "CC-BY-NC"},
  "quality_gate_passed": true, "status": "published | canary | candidate | retired"
}
```

一张卡 = 触发信号 / 常见误解 / 有效解法 / 反例 / 适用边界 / 验证次数。**结构化而非自由文本**，使他人 Agent 可以按"当前任务上下文匹配触发信号"来检索，而非关键词搜索。

### 5.2 生命周期（capture → validate → canary → observe → promote → rollback，语义锁定）

```mermaid
flowchart TB
    A["capture 捕获<br/>AgentRun 中抽取候选经验<br/>（来自真实任务，非凭空生成）"] --> B["validate 验证<br/>① 写入门四条件<br/>② 评测集先行：发布前必须有<br/>'有卡 vs 无卡'对照评测<br/>③ 脱敏 + 隐私/版权检查"]
    B -->|用户逐条预览并授权| C["canary 灰度<br/>小范围（本人+邀请者）使用<br/>带推荐理由展示"]
    C --> D["observe 观察<br/>真实复用反馈：<br/>解决用时 / 正确率 / 用户评价"]
    D -->|反馈有效且复用≥阈值| E["promote 升级<br/>验证次数+1<br/>进入更大分发范围"]
    D -->|反馈无效或负面| F["rollback 回滚<br/>降级/退休，保留死因记录"]
    E -->|新一轮反馈| D
    B -->|评测不过| G["拒绝发布"]
```

**质量门核心规则**：
1. **先写评测集再发布**：任何公共经验卡/Skill 在 canary 之前必须有明确验收标准（"使用该卡后同类题正确率 ≥ 基线 +X%"），无评测集不得进入灰度；
2. **被真实复用并反馈有效才升级**：`reuse_count` 与 `positive_feedback` 只能由真实复用 AgentRun 产生，禁止自评；
3. **跨域分域验证**：一张在"统计学入门"验证有效的卡，迁移到"计量经济学"时**重新从 canary 开始**——表面相似不等于机制相同（V1.0 的"Assumption Check"案例：数学、物理建模、科研统计表面相似，仍须各域独立测试）；
4. **数量≠能力**：DeepSeek Bot 审计的教训（161 张策略卡修订后仅 77 种精确内容，标题变化造成的重复不算有效差异）——质量门以"评测通过且不可与其他卡语义合并"为发布前提。

### 5.3 授权共享（Share Grant）：Private→Public 的唯一通道

流程：AI 抽取候选 → **用户逐条预览（脱敏后）** → **逐条显式授权**（granular consent，禁止"一键全授权"作为默认） → 质量审查 → 发布。撤回贡献时，已被他人复用的版本保留清晰来源与依赖关系（避免知识断链），但可脱离作者署名。

### 5.4 k-匿名聚合阈值

聚合展示（如"本课程卡点热力图""常见误解集合"）必须满足：**同一聚合单元内至少 k 个（默认 k=5）独立用户出现才展示**，且不展示可识别细节。机制依据 Sweeney (2002) 的 k-匿名模型：发布数据中任一个人的信息须无法与至少 k−1 个其他人的信息区分，否则存在重标识风险。教师视角的班级卡点热力图同样受此约束（不暴露个人）。

### 5.5 Skill 五件套（继承 DeepSeek Bot 结构）

每个 Skill = `SKILL.md`（索引：何时调用、适用领域）+ `strategy_cards.json`（策略卡）+ `exemplars.json`（真实范例）+ `verification.md`（验证标准）+ `integration.md`（触发条件、输入输出、权限、预算、停止条件）。与 Anthropic Agent Skills 的渐进式披露一致：运行时只暴露 name/description 元数据，命中才加载全文。Skill 的进化同样走 5.2 的生命周期管线。

### 5.6 本章来源（已核实）

- Sweeney, L. (2002). k-anonymity: A model for protecting privacy. *International Journal of Uncertainty, Fuzziness and Knowledge-Based Systems, 10*(5), 557–570. **DOI: 10.1142/S0218488502001648**
- Anthropic – Agent Skills（渐进式披露、SKILL.md 结构）: https://console.anthropic.com/docs/en/agents-and-tools/agent-skills/overview
- Claude API Docs – Skill authoring best practices（SKILL.md 体量上限、文件分层）: https://console.anthropic.com/docs/en/agents-and-tools/agent-skills/best-practices
- Claude Blog – Lessons from building Claude Code: How we use skills（文件系统作为渐进式披露）: https://claude.com/blog/lessons-from-building-claude-code-how-we-use-skills

---

## 6. RSI 自进化回路：Agent 团队的自我改进机制

RSI（自进化）不是"Agent 自己改自己代码"的浪漫叙事，而是**有评测护栏的运营化闭环**。三条输入流、一条质量管线、一个发布闸门。

### 6.1 三条改进输入流

```mermaid
flowchart LR
    subgraph I1["输入流①：Agent 团队自我计划"]
        A1["每周：聚合分析全部 AgentRun<br/>失败模式聚类 / 高频卡点 /<br/>经验卡命中率 / 探针命中率"] --> A2["主 Agent 生成改进 Backlog<br/>（候选策略卡变更 / 新 Skill 需求 /<br/>Prompt 修订建议）"]
    end
    subgraph I2["输入流②：审计反馈回流"]
        B1["grill-me 质询记录（D5）<br/>show-me 验收发现（D6）"] --> B2["每个审计问题<br/>转化为评测集的一条回归用例"]
    end
    subgraph I3["输入流③：技能生态学习"]
        C1["监控外部 Skill 生态<br/>Anthropic Agent Skills / MCP 服务器 /<br/>开源 skill 仓库"] --> C2["外源候选：<br/>能力缺口匹配 → 引入提案"]
    end
    A2 --> P["统一质量管线<br/>capture → validate → canary →<br/>observe → promote / rollback<br/>（与经验卡同一条管线）"]
    B2 --> P
    C2 --> P
    P --> G["发布闸门：先评测集、后发布<br/>跨域分域验证 · promote 需真实使用反馈"]
```

### 6.2 从审计反馈改进（grill-me / show-me 的运营化）

TEAM_DISCIPLINE 的审计门是"交付前"机制；RSI 将其延伸为"交付后"机制：
1. 审计官每次 grill-me 质询的问题、show-me 验收不通过的项，**强制结构化落库**（问题、证据、修复方案）；
2. 每条问题在下一轮迭代前转化为**回归评测用例**（"这个 prompt 修订是否让该失败模式消失？"）；
3. 修复方案本身作为候选变更走第 5.2 章生命周期——审计发现是最高优先级的改进输入，但不豁免质量门。

### 6.3 从 GitHub 技能生态学习的机制设计

| 环节 | 机制 | 护栏 |
|---|---|---|
| **发现** | 定期检索开源 skill 仓库与官方 Skills 生态（如社区维护的 awesome Claude Skills 目录收录的技能合集），按"系统当前能力缺口清单"（来自输入流①）匹配候选 | 只引入有明确能力缺口对应的候选，不因"看起来酷"而引入 |
| **评估** | 外源 Skill 视为**不可信输入**：先静态审查（权限声明、外部调用、数据外发路径），再在隔离沙箱跑评测集 | MCP 生态的安全研究已表明：协议标准化不等于工具可信，服务端实现质量参差 |
| **适配** | 重写为 COISLE 五件套格式 + 接入 COISLE Policy（律令器典约束其权限范围） | 外源 Skill 的权限默认从 L0 起步 |
| **引入** | 走统一质量管线，**不因来源是知名仓库而豁免 canary** | 与内部变更同一把尺子 |
| **回馈** | COISLE 内部 promote 的 Skill 经用户授权后可回馈开源生态 | 逐条授权，尊重许可 |

### 6.4 防自嗨机制（RSI 的边界）

- **评测集先行**是硬约束：没有"改进前 vs 改进后"的对照评测，任何变更最多停留在私有域，不得 promote；
- **跨域分域验证**：一个 prompt 修订在"数学辅导"评测集上提升，不代表在"科研文献"域也提升——分域评测全部通过才允许全局 promote；
- **自主性上限**：RSI 回路只能改进"策略卡、Skill、prompt、评测集"，**不能修改律（安全原则）与 Policy 引擎本身**——治理层对 RSI 回路只读；
- **人工闸门**：promote 级别的变更最终由人类维护者批准（借鉴 Claude Code auto mode 的分级思想：低风险动作可由分类器自动放行，高风险动作必须升级到人工）。

### 6.5 本章来源（已核实）

- Anthropic – Claude Code auto mode（双阶段分类器、风险分级审批）: https://www.anthropic.com/engineering/claude-code-auto-mode
- OpenAI – Introducing AgentKit, new Evals, and RFT for agents（agent 专用评测与强化微调的行业印证：评测驱动 Agent 进化）: https://openai.com/index/introducing-agentkit/
- MCP – Tools 规范: https://modelcontextprotocol.io/specification/draft/server/tools
- MCP servers 安全与可维护性研究（协议≠可信的实证）: https://arxiv.org/abs/2506.13538
- Awesome Claude Skills（社区技能目录，外部生态示例）: https://awesomeclaudeskills.com/browse

---

## 7. 前端 Harness：Spotlight 到工作台的会话与生成式 UI 协议

### 7.1 会话/状态模型：输入框如何"生长"为工作台

**招牌时刻（PLAN-V3 锁定）**：Spotlight 简洁输入框 → 打开 → 输入框生长展开为完整 harness 工作台（侧栏滑入、内容浮出、分镜化）。

前端不是一个"聊天页面"，而是 **AgentRun 的实时视图**。会话模型如下：

```mermaid
flowchart LR
    S0["Spotlight 态<br/>轻量输入框<br/>（无 Run，仅 intent draft）"] -->|"用户提交<br/>前端预创建 AgentRun"| S1["展开动画（分镜化）<br/>并行：POST /runs 创建<br/>意图路由 + 计划生成"]
    S1 --> S2["工作台态<br/>Run 详情视图<br/>左侧：项目/任务/历史/知识图谱<br/>中间：对话流 + 生成式卡片<br/>右侧：Agent 状态/记忆调用/证据/建议"]
    S2 -->|"run.state 变化<br/>SSE 流式推送"| S3["状态驱动渲染<br/>PLANNING→展示计划<br/>EXECUTING→活动流<br/>WAITING_APPROVAL→授权卡<br/>VERIFYING→核验面板<br/>SUCCEEDED→交付 + 回执片段"]
```

工程含义：
1. **URL 与路由**：每个 AgentRun 是可分享、可恢复的资源（`/runs/:run_id`），刷新页面=重连 run 状态流，而不是丢会话；
2. **状态即真相**：前端渲染完全由 `run.state` + `steps` 流驱动（同 ChatGPT Agent 的活动流 / Gemini Deep Research 的推理面板模式：计划先行、过程可见、用户始终能接管）；
3. **六大视图**（PLAN-V3 交付物）：首页（Spotlight）/ 知识图谱 / 对话（=Run 视图）/ 经验卡 Commons / 学习回执 / 设置 + 个人主页（贡献护照）——全部读同一数据层的不同切面；
4. **用户掌控（D8）**：WAITING_APPROVAL 时用户可编辑、批准、拒绝；"帮我做 vs 带我做"开关在执行流中可见且记入回执；订阅提醒默认关闭；
5. **焦虑控制（D8）**：思考可视化用 thinking-orbs 等克制动效，不用逼进度的进度条，不出现打卡式施压文案。

### 7.2 生成式 UI 组件协议（JSON Schema）

对话内嵌卡片是**结构化协议**，由 harness 的执行链步骤产出，前端按 `type` 注册的渲染器渲染。协议三原则：**协议化**（卡片是数据不是截图）、**可交互**（卡片动作回写 AgentRun）、**可降级**（未知 type 渲染为摘要文本，保证向后兼容）。

```json
{
  "protocol": "coisle.ui-card/v1",
  "card": {
    "card_id": "ui_0042",
    "run_id": "run_8871",
    "type": "ui.card.diagnosis",
    "version": "1.0",
    "props": {
      "hypothesis": {
        "code": "K2",
        "label": "先修知识缺失",
        "confidence": 0.72,
        "target_concept": "线性回归.残差假设",
        "missing_prereq": "方差与标准差",
        "evidence_refs": ["sig_012"]
      },
      "probes": [{"probe_id": "p1", "question": "残差图喇叭形开口违反哪个假设？", "kind": "minimal"}],
      "actions": ["run_probe", "show_evidence", "user_disagree"]
    },
    "audit": {"produced_by_step": "s4#2", "user_visible": true}
  }
}
```

**核心卡片类型注册表（与 PLAN-V3 生成式 UI 要求对齐）**：

| type | 卡片 | 关键 props | 来源机制 |
|---|---|---|---|
| `ui.card.knowledge_map_snapshot` | 知识图谱快照 | nodes（三态+掌握度数值）、edges（先修关系）、delta（本次变化） | 第 3 章 BKT |
| `ui.card.quiz` | 小测卡 | question、options、answer、explanation、kind=probe/transfer | 假设-探针 + 迁移小测 |
| `ui.card.diagnosis` | 诊断结果卡 | hypothesis、probes、actions（含"我不认同"） | 第 3 章诊断循环 |
| `ui.card.citation` | 引用卡 | claim、source、level（L1–L5 徽章）、verified、核验时间 | 第 2 章证据核验 |
| `ui.card.chart` | 图表卡 | spec（图表类型/数据引用）、data_ref、可交互筛选 | L2 数据分析 |
| `ui.card.experience_preview` | 经验卡脱敏预览 | 脱敏后内容、diff（删除了什么类型的信息）、逐条授权开关 | 第 5 章授权共享 |
| `ui.card.approval` | 授权请求卡 | scope（单条/单次）、risk_level、grant/deny/edit | WAITING_APPROVAL 态 |
| `ui.card.receipt_fragment` | 回执片段卡 | 我问了什么/AI 做了什么/我自己完成了什么/引用核验状态 | 学习回执链 |
| `ui.card.teachback` | 反向教学卡 | ai_student_avatar、追问队列、掌握判定结果 | 第 3.5 节 |

### 7.3 组件清单的架构含义（纪律 D7 预留接口）

PLAN-V3 的必用组件清单（ReactBits 38 项、aiuxplayground 灵感、prompt-kit/assistant-ui 对话气质、loading-motion-skill 等）由 C-03 的 design-system.md 做全映射。架构侧的契约是：**渲染器注册表机制**——每种卡片 type 允许挂多个视觉实现（如 citation 卡的 hover 展开动画），动画层与数据协议层解耦，使组件升级不动 harness 协议。

### 7.4 本章来源（已核实）

- OpenAI – ChatGPT agent release notes（2025-07-17 发布；推理与行动无缝切换、用户保持掌控）: https://help.openai.com/en/articles/11794368-chatgpt-agent-release-notes
- OpenAI – Introducing ChatGPT agent（浏览器/虚拟机/连接器工具集，用户可接管）: https://openai.com/index/introducing-chatgpt-agent/
- Gemini – Deep Research overview（先计划、推理面板可视化、分阶段综合报告）: https://gemini.google/overview/deep-research/
- OpenAI – Agents（Agents API vs Agents SDK 的 harness 分工）: https://developers.openai.com/api/docs/guides/agents

---

## 8. 评测体系与 MVP P0–P8 阶段映射

### 8.1 三层对照评测（锁定）

| 层 | 评测 | 设计 | 主指标 |
|---|---|---|---|
| **① 学习效果对照试验** | 小规模 RCT（20–40 名学生） | A 组：普通对话式 AI；B 组：COISLE（卡点诊断+反向教学+智能复习）。前后测 + 一周后延迟测 + 迁移题 | 前后测差异、一周保留率、迁移题正确率 |
| **② 诊断质量标注集** | 人工标注 100–200 条学习片段 | 两名标注者独立标 K 分类，算一致率；探针前后置信度对比校准曲线 | 分类一致率（Cohen's κ）、置信度校准（ECE）、"诊断后下一步被用户认为有帮助"比例 |
| **③ 经验遗传 A/B** | 跨账号对照 | 账号 B 使用 vs 不使用账号 A 的经验卡解决同类问题 | 解决用时、一次通过率、主观有用性评分 |

补充维度：记忆质量（检索命中率、错误记忆率）、Agent 执行（真实完成率= C4 占比、失败恢复率）、经验卡质量（canary 通过率、promote 后正向反馈率）。

**诚实纪律**：样本量小就在报告中如实标注"探索性"。设计依据来自行业教训——Khan Academy 公布的数据表明向辅导注入学生最近解题历史使下一题正确率 +3.4%（60.8 万辅导线程、97.5% 置信优于对照），但一项对照研究发现 Khanmigo 组与 Google 检索组、纯纸质组的学习增益**无统计显著差异**：AI 导师不会自动优于基线，**必须预设主指标、做功效分析、跑对照**，这正是 COISLE 坚持三层评测而非自夸式演示的原因。

### 8.2 MVP P0–P8 阶段映射（Real / Minimal / Planned）

> 当前项目状态：架构设计阶段（本文档）。**截至 2026-11-21，无任何模块达到 Real 或 Minimal**——app/ 尚未创建。以下按计划阶段标注目标状态与验收证据（纪律 D4/D6：架构图不是实现证明）。

| 阶段 | 交付内容 | 目标状态（当前均为 Planned） | 验收证据（show-me 门） |
|---|---|---|---|
| **P0** | 统一 Agent Harness、权限（L0–L4）、数据库、AgentRun 记录 | Planned → 首个 Real 目标 | 一条完整 AgentRun JSON 落库 + 状态机全迁移演示 |
| **P1** | 卡点诊断（假设-探针-更新）、知识检索、四模式教学 | Planned | 探针触发率、诊断卡渲染、Guide 模式开关记入回执 |
| **P2** | 个人记忆（Fact/Lesson/Pattern + 写入门 + 三阶段管道）、知识图谱三态、BKT 掌握追踪 | Planned | 写入门拒绝无证据记忆的测试用例 + BKT 更新数值复现 |
| **P3** | 经验卡 Commons、版本、逐条授权发布 | Planned | 双账号演示：A 授权→脱敏→B 拉取带推荐理由 |
| **P4** | Skill 生命周期管线（capture→…→rollback）+ 自动质量评测 | Planned | 评测集先行：一张卡从 canary 到 promote 的全程记录 |
| **P5** | 科研链 S0–S6、证据分级 L1–L5 核验、数据分析 | Planned | 引用核验演示：L2 摘要不一致被标红 |
| **P6** | 团队空间、匹配、同行互评 | Planned（Minimal 演示可接受） | 双向同意流程走通 |
| **P7** | 预答辩训练（AI 评委 + 跨校区同伴） | Planned（Minimal 演示可接受） | AI 评委追问链 + 真人/AI 明确标注 |
| **P8** | 群体认知模式发现、个性化推荐 | Planned（长期） | k-匿名聚合达标展示 |

**演示链路原则**（继承 V1.0）：先跑通一条真实任务链（P0→P3 的学习-经验沉淀闭环：A 提问 → 诊断 → 教学 → 掌握更新 → 候选经验 → 授权发布 → B 复用 → 反馈升级），胜过十个不能运行的静态模块。每个展示功能必须现场可运行（Real）；P6/P7 可 Minimal 演示；其余标 Planned——**Real/Minimal/Planned 状态标签对评委透明展示，本身就是可信度加分项**。

### 8.3 科研链与证据分级（P5 的机制锁定，此处一并记录）

- **证据等级 L1–L5**：L1 文献元数据 / L2 摘要 / L3 全文 / L4 定量主张核对 / L5 独立复现。引用卡逐条展示等级徽章，LLM 声称的定量结论须 L4（重算）以上才允许进入交付物；
- **科研流程 S0–S6**：S0 问题边界 → S1 文献地图 → S2 多假设与反证 → S3 可行性 → S4 数据获取日志 → S5 实际执行与诊断 → S6 结论、限制与反例。普通绘图、写作、简单作业**不强制**走全链；
- **选题链**：项目兴趣 → 问题搁置架 → 课程基础 → 方法能力 → 候选问题 → 文献反例 → 数据可得性 → 伦理可行性 → 小规模试验 → 重新评估；
- **同行互评三层**：AI 自检（逻辑/引用/方法/数据/结论-证据匹配）→ 真人互评（领域相关、自愿、利益冲突声明、匿名选项）→ AI 辅助整理（分歧发现、修改清单、版本记录）。AI 模拟评委 ≠ 真实专家评审，界面必须明确标注（纪律 D8）。

### 8.4 本章来源（已核实）

- Khan Academy Blog – How Khan Academy Is Building a Better AI Tutor（注入最近解题历史使 next-item correctness +3.4%，608,000 线程）: http://blog.khanacademy.org/how-khan-academy-is-building-a-better-ai-tutor-our-most-recent-learnings/
- Sal Khan – Khanmigo's First Chapter Changed How I Think About AI（对照研究中学习增益持平的教训）: http://blog.khanacademy.org/khanmigos-first-chapter-changed-how-i-think-about-ai-a-note-from-sal-khan/
- Khanmigo 对照研究（ERIC 全文，Khanmigo/Google/纸面组无显著差异）: https://files.eric.ed.gov/fulltext/EJ1487444.pdf

---

## 9. D5 Grill-Me 自审记录（纪律 D5，交付前必过）

> 自问自答一轮对抗性质询：这个结论的证据是什么？失败模式是什么？哪个环节最脆弱？

### 9.1 证据链检查（哪些结论有硬证据，哪些是设计假设）

| 结论 | 证据强度 | 说明 |
|---|---|---|
| BKT 掌握追踪可评测可复现 | **硬**（Corbett & Anderson 1994，30 年引用基础） | 但**四参数默认值是否适配本产品人群未验证**——P2 阶段须用真实作答数据拟合 |
| 检索练习/间隔复习有效 | **硬**（Roediger & Karpicke 2006；Cepeda et al. 2006 元分析 839 项） | 但效应量在"AI 探针题"这一新形态上的迁移**未验证**——探针设计质量是关键变量 |
| 反向教学提升学习投入 | **中硬**（Chase et al. 2009；Fiorella & Mayer 2013） | 原研究在受控课堂/实验室环境；COISLE 的 AI 学员追问质量决定效果，**追问生成是 P1 的最难点** |
| 经验卡跨用户复用有增益 | **设计假设**（无文献直接支撑"结构化经验卡"形态） | 这正是评测层③（经验遗传 A/B）存在的理由；P3 前不得对外宣称有效 |
| AI 导师自动优于基线 | **已被反例警示**（Khanmigo 对照研究无显著差异） | 已转化为"必须预设对照"的设计约束，写进 8.1 |
| k-匿名保护聚合隐私 | **硬**（Sweeney 2002），但 k=5 的阈值选择 | 阈值是工程默认值，需按数据敏感度复审；k-匿名本身对同质性攻击/背景知识攻击不免疫，敏感域需补充 l-多样性类约束 [未核实——此为已知限制方向，实施前需补充调研] |

### 9.2 失败模式分析（最可能坏在哪）

1. **诊断循环的冷启动**：早期信号稀少时假设置信度普遍低，K8（暂不能判断）占比可能过高→用户体验像"AI 不上道"。**缓解**：种子题库 + 课程先修图内置，保证探针在没有个人历史时也能给出有意义的判别；
2. **探针被当成考试**（用户心理成本）：探针题过密→焦虑（违反 D8）。**缓解**：探针频率上限（每个卡点 ≤2 个）、措辞非评判化、用户可跳过（跳过=证据不足，不是错误）；
3. **写入门饿死记忆库**：四条件过严→入册率过低→个性化无从谈起。**缓解**：分级确认（Fact 低摩擦、Pattern 高摩擦）+ 暂存区给夜间整理二次机会；上线后监控"候选→入册转化率"作为健康指标；
4. **经验卡 Commons 冷启动**：早期没有卡可拉→推荐理由空洞。**缓解**（继承 V2.0）：单人模式先有价值；官方种子卡（团队标注课程高频卡点）冷启动，但**种子卡必须同样标注来源为"官方种子"**，不得伪装成用户贡献（纪律 D4）；
5. **RSI 回路自我循环**：改进 backlog 由自己系统的失败分析生成→可能陷入"修复自己造的评测"的闭环漂移。**缓解**：评测集中至少 30% 用例来自**真实用户标注**（第 8.1 层②），外部锚点不可被内部迭代污染；
6. **多记忆源冲突**：Fact 与新信号矛盾时的 UPDATE/DELETE 决策错误→错误记忆固化。**缓解**：Mem0 式操作语义 + 证据链强制 + 用户否认通道；夜间整理做一次冲突扫描。

### 9.3 最脆弱环节（三处）

1. **探针生成质量**（第 3.4 节）：整个诊断引擎的判别力上限由"最小探针"的区分度决定。LLM 生成的探针可能不构成真正的判别（两个假设下答案相同）。**强化计划**：P1 先建 30–50 个手工精标探针模板做 few-shot 底座，再放开生成；
2. **C3 证据核验的自动化边界**（第 2.1 步骤 10）：L1–L3 可程序化核验，但"L4 定量主张核对"要求可执行重算——对非代码类作业（论述、证明）自动核验不可靠。**强化计划**：L4 自动核验仅限数值类主张；论述类降级为"引用一致性核验 + 用户确认"组合，并在回执中如实标注核验深度，不夸大；
3. **六级视图与 11 态状态机的映射一致性**（第 7 章）：前端任何"看起来完成了"的渲染都必须严格绑定 `verification.c4_user_confirmed`——一旦 UI 在 C2 就渲染成功样式，就是系统性造假。**强化计划**：把"渲染成功态 ↔ run.state==SUCCEEDED"写入前端测试断言，作为 show-me 门的固定检查项。

### 9.4 自审结论

本蓝图所有机制均继承已锁定的 V1.0/V2.0 内核（纪律 D1），表达层完成现代化（纪律 D2），全部技术/科学结论附核实来源（纪律 D3），全部模块状态如实标注（纪律 D4），并对最脆弱环节给出强化计划。**遗留开放问题**：k-匿名的补充约束（l-多样性等）需在 P3 实施前补充调研；BKT 参数的人群适配需 P2 真实数据。这两项已列入 RSI 改进 backlog（输入流②）。

---

## 附：全文核实来源总索引

**学习科学文献（5 篇 + 隐私 1 篇）**
1. Corbett & Anderson 1994 · DOI: 10.1007/BF01099821
2. Roediger & Karpicke 2006 · DOI: 10.1111/j.1467-9280.2006.01693.x
3. Cepeda et al. 2006 · DOI: 10.1037/0033-2909.132.3.354
4. Chase et al. 2009 · DOI: 10.1007/s10956-009-9180-4
5. Fiorella & Mayer 2013 · DOI: 10.1016/j.cedpsych.2013.06.001
6. Sweeney 2002 · DOI: 10.1142/S0218488502001648

**Agent 工程官方文档与论文（16 项）**
7. Anthropic – Building Effective Agents: https://www.anthropic.com/engineering/building-effective-agents
8. Anthropic – Equipping agents with Agent Skills: https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
9. Claude API Docs – Agent Skills: https://console.anthropic.com/docs/en/agents-and-tools/agent-skills/overview
10. Claude API Docs – Skill best practices: https://console.anthropic.com/docs/en/agents-and-tools/agent-skills/best-practices
11. Claude Blog – Lessons from building Claude Code (skills): https://claude.com/blog/lessons-from-building-claude-code-how-we-use-skills
12. Claude Code Docs – Subagents: https://code.claude.com/docs/en/sub-agents ；https://claude.com/blog/subagents-in-claude-code
13. Anthropic – Claude Code auto mode: https://www.anthropic.com/engineering/claude-code-auto-mode
14. OpenAI Agents SDK – Running agents: https://openai.github.io/openai-agents-python/running_agents/
15. OpenAI – Building agents track: https://developers.openai.com/tracks/building-agents
16. OpenAI – Agents (API vs SDK): https://developers.openai.com/api/docs/guides/agents
17. OpenAI – ChatGPT agent release notes: https://help.openai.com/en/articles/11794368-chatgpt-agent-release-notes ；https://openai.com/index/introducing-chatgpt-agent/
18. OpenAI – Introducing AgentKit, new Evals, and RFT for agents: https://openai.com/index/introducing-agentkit/
19. LangGraph – Interrupts: https://docs.langchain.com/oss/python/langgraph/interrupts ；Checkpointers: https://docs.langchain.com/oss/python/langgraph/checkpointers
20. Temporal – Understanding Temporal: https://docs.temporal.io/evaluate/understanding-temporal ；Event History: https://docs.temporal.io/workflow-execution/event
21. MCP – Specification: https://modelcontextprotocol.io/specification/draft/index ；Architecture: https://modelcontextprotocol.io/docs/draft/learn/architecture ；Tools: https://modelcontextprotocol.io/specification/draft/server/tools ；安全研究: https://arxiv.org/abs/2506.13538
22. Manus – Context Engineering for AI Agents: https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus
23. Mem0 论文: https://arxiv.org/abs/2504.19413 ；MemGPT 论文: https://arxiv.org/abs/2310.08560 ；Letta: https://www.letta.com/blog/agent-memory/ ；https://www.letta.com/constitution/
24. Gemini – Deep Research: https://gemini.google/overview/deep-research/
25. Khan Academy 数据与对照研究: http://blog.khanacademy.org/how-khan-academy-is-building-a-better-ai-tutor-our-most-recent-learnings/ ；http://blog.khanacademy.org/khanmigos-first-chapter-changed-how-i-think-about-ai-a-note-from-sal-khan/ ；https://files.eric.ed.gov/fulltext/EJ1487444.pdf
26. Awesome Claude Skills（技能生态示例）: https://awesomeclaudeskills.com/browse

（以上来源均于 2026-11-21 通过检索核实可达；无来源结论已在正文中标注或删除。）
