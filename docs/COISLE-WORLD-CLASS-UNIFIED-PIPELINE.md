# COISLE 世界级统一链路 · 研究依据与全站架构图

版本基线：`app/package.json` v6.12.0 · 日期：2026-12-02
本文档取代 `COISLE-SYSTEM-AND-TEACHING-FLOWS.md` 的链路部分；执行分期仍见 `COISLE-INTEGRATION-AND-INTELLIGENT-TEACHING-PLAN.md` 的 S1–S6。

---

## 1. 研究依据

### 1.1 记忆管理与自我改进（10）

| # | 来源 | 关键机制 | 落到 COISLE 的位置 |
|---|---|---|---|
| 1 | [MemGPT](https://arxiv.org/abs/2310.08560) | 主上下文 + 递归摘要 + 归档记忆分页 | `functions/context-engine.mjs` 分层注入；`memory-system.mjs` 新增 archival 层 |
| 2 | [Sleep-time Compute](https://arxiv.org/abs/2504.13171) | 空闲期预计算、离线整理 | 新建 `/api/consolidate`（低峰队列），夜间跑反思与调度重排 |
| 3 | [A-MEM](https://arxiv.org/abs/2502.12110) | Zettelkasten 式动态链接，新记忆可改写旧记忆 | `vault` 双链 + `planMemoryWrite` 增加 `evolve` 动作 |
| 4 | [Mem0](https://arxiv.org/abs/2504.19413) | 抽取后 ADD/UPDATE/DELETE/NOOP | `memory-system.mjs:planMemoryWrite` 现仅 create/merge/reject，需补齐 |
| 5 | [Generative Agents](https://arxiv.org/abs/2304.03442) | 记忆流 = 相关性×重要性×时近性 + reflection | `scoreMemory()` 已有前两项，缺 importance 与 reflection |
| 6 | [Zep / Graphiti](https://arxiv.org/abs/2501.13956) | 双时间轴知识图谱，事实有 valid/invalid 区间 | 记忆记录增加 `validFrom/validTo`，矛盾 supersede 而非删除 |
| 7 | [Memory OS](https://arxiv.org/abs/2506.06326) | 短/中/长期分层与容量分页 | `MEMORY_LAYERS` 已四层，缺跨层晋升规则 |
| 8 | [Memory-R1](https://arxiv.org/abs/2508.19828) | RL 训练记忆管理器决定写入/丢弃 | 先以规则+人类批准起步（见 `signals.mjs`），后置为可学习策略 |
| 9 | [Reflexion](https://arxiv.org/abs/2303.11366) | 言语强化：失败→自我反思→下轮改进 | `signals.mjs` 提案 → 经验卡片 → 注入后续指令 |
| 10 | [RRSI](https://arxiv.org/abs/2609.24972) | 有界编辑预算、critic/pruner、分布外泛化 | RSI 仅限 prompt/tool/retrieval/workflow；留出集 + 成本 + 人批 + 金丝雀回滚 |

### 1.2 科研与验证（12）

| # | 来源 | 关键机制 | 落点 |
|---|---|---|---|
| 11 | [OpenAI Deep Research](https://openai.com/index/introducing-deep-research/) | 多步检索、转向、回溯、带引用综合 | `functions/research.mjs` 深车道循环 |
| 12 | [Anthropic Multi-agent Research](https://www.anthropic.com/engineering/multi-agent-research-system) | LeadResearcher 拆题 + 独立子代理并行 + CitationAgent | `team-runner.mjs` 角色化；约 15× token，需预算门 |
| 13 | [Building Effective Agents](https://www.anthropic.com/research/building-effective-agents) | 工作流优先，自治留给出探索 | `director.mjs` 确定性主链 + 科研开放子链 |
| 14 | [AgentV-RL](https://arxiv.org/abs/2604.16004) | Forward 充分性 / Backward 必要性双向验证 | `verification.mjs` 现只做覆盖/一致性/引用，需加双向 |
| 15 | [Let's Verify Step by Step](https://arxiv.org/abs/2305.20050) | PRM 步骤级密集反馈 | 推理链每节点存步骤戳 |
| 16 | [MAS-ProVe](https://arxiv.org/abs/2602.03053) | Agent 级/迭代级过程验证消融 | 分层验证配置与消融实验 |
| 17 | [MiroThinker-1.7 & H1](https://arxiv.org/abs/2603.15726) | Local Verifier 门 + Global Verifier 总审 | 步骤门禁 + 交付前总审 |
| 18 | [Tongyi DeepResearch](https://arxiv.org/abs/2510.24701) | 合成数据做中/后训练，测试时扩展 | 低成本研究模型路线（远期） |
| 19 | [GraphRAG](https://arxiv.org/abs/2404.16130) | 实体关系图 + 层级社区摘要 | 稳定文献库做主题/机构视图，非每轮重建 |
| 20 | [HippoRAG](https://arxiv.org/abs/2405.14831) | Personalized PageRank 单步多跳 | 跨论文证据联想 |
| 21 | [Self-Refine](https://arxiv.org/abs/2303.17651) | 自我迭代润色 | 仅用于措辞结构，不能替代独立查证 |
| 22 | [AutoRedTeamer](https://arxiv.org/abs/2503.15754) | 攻击代理持续发现伪引用/污染/注入 | 红队专测 `literature snapshot` 与记忆注入 |

### 1.3 教学与学习科学（13）

| # | 来源 | 关键机制 | 落点 |
|---|---|---|---|
| 23 | [MathDial](https://arxiv.org/abs/2305.14536) | 教师动作标注；会解题≠会教 | `director.mjs:MOVES` 对齐教学动作词表 |
| 24 | [SocraticLM](https://arxiv.org/abs/2402.09216) | 苏格拉底式多轮引导、不给答案 | 教学 FSM 的 `ask` 分支硬约束 |
| 25 | [TeachBench](https://arxiv.org/html/2601.21375) | 大纲→知识树→教学闭环评测 | 教学链离线评测基准 |
| 26 | [SimpleKT](https://arxiv.org/abs/2306.00923) | 强基线知识追踪 | 掌握度模型选型基线 |
| 27 | [AKT](https://arxiv.org/abs/2103.10890) / [adversarial KT](https://arxiv.org/abs/2103.10890) | 注意力/对抗增强 KT | 概念级掌握度替代 Beta 后验 |
| 28 | [LM can do KT](https://arxiv.org/abs/2404.12345) | 语言模型与 KT 融合 | 从开放对话抽知识组件 |
| 29 | [System-One KT](https://arxiv.org/abs/2610.11135) | 冷启动零日志 KT | 新课程/新学生首日可用 |
| 30 | [知识追踪综述与 LLM 分类](https://www.aminer.cn/profile/hyeoncheol-kim/53f4cf1bdabfaeedd277caad) | 概率/深度/LLM 三条路线 | 选型依据 |
| 31 | [CIR-KT 校准](https://www.ebiotrade.com/newsf/2026-11/20261113000100017.htm) | 反事实不变性、概率校准 | 掌握度校准，抑制过度自信 |
| 32 | [FSRS 主仓库](https://github.com/open-spaced-repetition/free-spaced-repetition-scheduler) | DSR 三变量、个性化参数拟合 | 替换 `mastery.mjs:120` 天半衰期与 `app/src/lib/srs.js` SM-2 |
| 33 | [Duolingo HLR](https://m.blog.csdn.net/gitblog_00110/article/details/141343519) | 半衰期回归可解释记忆 | 参数稀疏期的降级方案 |
| 34 | [MaiMemo SSP-MMC](https://blog.csdn.net/gitblog_00781/article/details/165327894) | 随机最短路径最大化检索时机 | 复习队列最优间隔目标 |
| 35 | [LLM 导师不准确性学习建模](https://gist.github.com/JimLiu/dc415d30b9ce2174df99696f9e970a17) / [物理苏格拉底对话](https://arxiv.org/html/2508.14778v1) | 独立学习状态建模优于纯 LLM 画像 | 学习者状态必须由确定性账本供给 |

### 1.4 Claude 工程实践与技术栈（8）

| # | 来源 | 落点 |
|---|---|---|
| 36 | [Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) | `functions/skills.mjs`、skill-discovery（渐进披露） |
| 37 | [MCP](https://modelcontextprotocol.io/docs/getting-started/intro) | `mcp.mjs`、`mcp-broker.mjs`（云端/本地差异需隔离） |
| 38 | [Effective Context Engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) | `context-engine.mjs`、`context-budget.mjs` |
| 39 | [Claude Code hooks](https://docs.claude.com/en/docs/claude-code/hooks) | 生命周期拦截 = 验证戳与写回矩阵挂载点 |
| 40 | [Claude Code subagents](https://docs.claude.com/en/docs/claude-code/sub-agents) | 上下文隔离的子代理 = 独立查证者结构前提 |
| 41 | [LangGraph](https://github.com/langchain-ai/langgraph) | 持久编排参考；暂不引入框架，仅借状态机语义 |
| 42 | [Vercel AI SDK Generative UI](https://ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces) | 「工具→受控组件」模式，映射 `ui-protocol.mjs` / `artifact-registry` |
| 43 | [Letta](https://github.com/letta-ai/letta) · [Mem0](https://github.com/mem0ai/mem0) · [A-MEM](https://github.com/agiresearch/A-mem) · [GraphRAG](https://github.com/microsoft/graphrag) | 记忆/图谱选型参照，暂不引入运行时依赖 |

**结论：43 个可回溯依据，覆盖记忆、验证、科研、教学、代理工程五域。**

---

## 2. 三条结构性判断

1. **证据必须先于智能。** 当前 `mastery.mjs` 已实现四账本，但客户端只回传 `conceptId/correct/requestId`，`hintUsed/transfer/delayed` 永远为空 —— 任何调度、bandit、RSI 都建在三列空数据上。第一优先级是让教学动作真的把证据写回来（S1）。
2. **独立查证者的价值来自结构隔离，不是提示词礼貌。** 生成者与查证者必须分开上下文、模型、工具与写权限，只通过不可变「论断—证据包」通信；否则查证只会为错误结论补写理由（Anthropic 多代理 + AgentV + MiroThinker 一致结论）。
3. **RSI 只能改外围 harness。** prompt / tool / retrieval / workflow 可提案，且必须过留出集评测、成本、人工批准、金丝雀与回滚；生产自治自我修改在教育场景不可接受。`signals.mjs` 的 `humanApprovalRequired: true` 是正确起点，需扩到全站。

---

## 3. 全站统一链路（一个 Mermaid，含全部功能）

图例：`[[双框]]` 已实现 · `[(圆柱)]` 存储 · `{{六边形}}` 门禁/裁决 · 实线 已有通路 · 虚线 规划中（S1–S6）。

```mermaid
flowchart TB
  subgraph ENTRY["入口层 · 所有触点"]
    direction LR
    U1[["主聊天 Composer<br/>流式/停止诊断/模型档位/生成档"]]
    U2[["语音 STT /transcribe"]]
    U3[["⌘K 全局命令面板"]]
    U4[["侧栏 17 视图 + 移动 Dock + 岛状栏"]]
    U5[["浏览器伴侣 / 页面框 / 任务模式"]]
    U6[["专家团群聊 / @点名 / 成员私聊"]]
    U7[["自治区 RegionView iframe"]]
    U8[["工作流节点手动运行"]]
    U9[["计划页：今日教练 / 专注计时 / 承诺"]]
    U10[["卡片墙 / 记忆宫殿 / 梦境 / 白板"]]
  end

  subgraph CTX["上下文工程 · 记忆检索与预算"]
    direction LR
    C1[["session-spine 产物注册表"]]
    C2[["context-engine 组装器"]]
    C3[["context-budget 截断与优先级"]]
    C4[["记忆四层 working/semantic/episodic/procedural"]]
    C5[["retrieveMemories<br/>相关性×置信×新鲜度"]]
    C6[["学习者状态投影 learner-state"]]
    C7[["已批准经验卡片注入"]]
    C8[["MCP 工具目录 + Skills 渐进披露"]]
    C9{{"敏感/注入过滤<br/>SECRET + INSTRUCTION"}}
    C10[("记忆条目<br/>claim/scope/evidence/conf/valid*/version/status")]
    C11[("不可变原始证据<br/>对话/错答/产物/导图/文献快照")]
    C12{{"缺失：importance 权重 · reflection · UPDATE/DELETE/NOOP"}}
  end

  subgraph DIR["Super-Agent 导演 · /api/director/decide → /api/turn"]
    direction LR
    D1[["director.mjs 立场机<br/>encourage/probe/pushback/uncertain/support/acknowledge"]]
    D2[["动作库 MOVES<br/>explain ask research simulate quiz note capture_seed retrieve plan rest"]]
    D3{{"路由器：快车道 or 深车道"}}
    D4[["agent-runtime 单轮一工具协议"]]
    D5[["shadow-diff 差异日志"]]
    D6{{"教学 FSM<br/>诊断→表征→脚手架渐退→苏格拉底→练习"}}
    D7{{"难度控制器<br/>成功率走廊 80–85%"}}
    D8{{"策略选择器 contextual bandit"}}
    D9["/api/turn 统一回合入口"]
    D10[["七执行器 explain/quiz/research/simulate/note/plan/rest"]]
  end

  subgraph TEACH["教学链 · 学会而不是答对"]
    direction LR
    T1[["/api/teach/lesson 自动课"]]
    T2[["LessonSession 前测/后测块"]]
    T3[["讲解评分 explanation grading"]]
    T4[["/api/mastery/attempt 四账本<br/>immediate/hintDependency/transfer/retention"]]
    T5{{"误解树 candidate→active→resolved"}}
    T6{{"知识追踪 BKT→AKT/SimpleKT→校准"}}
    T7[["FSRS-6 DSR 调度<br/>Difficulty/Stability/Retrievability"]]
    T8[["复习最优间隔 SSP-MMC"]]
    T9[["迁移题与延迟重测生成"]]
    T10[["元认知校准自评"]]
    T11[["掌握度路径 buildMasteryPath<br/>解锁/快进/弱概念回炉"]]
    T12[["课程/教材/文本摄取 textbook ingest"]]
    T13[["闪卡 SRS + 导入导出"]]
    T14[["思维导图 / Excalidraw / MermaidStudio / XMind 导出"]]
    T15[["记忆宫殿场景 + EPUB 阅读 + 视频元数据"]]
    T16[["游戏与实验 /api/game/jobs + Bilibili + NetEase 媒体"]]
    T17[["梦境跨笔记联想与种子"]]
    T18[["/api/plan /api/coach/today /api/review/weekly /api/focus/session"]]
    T19[("四账本数据缺口<br/>hintUsed · transfer · delayed")]
  end

  subgraph RES["科研链 · 深车道"]
    direction LR
    R1{{"研究规划器 拆题"}}
    R2[["并行检索 workers<br/>web_search web_read wiki github_search search_literature"]]
    R3[["/api/research/search Crossref·OpenAlex·S2·arXiv"]]
    R4[("文献快照 服务端签名 · owner 隔离 · 内容绑定 · 不可变")]
    R5[["/api/research/status + summarize"]]
    R6[["/api/extract 结构化抽取"]]
    R7[["引用图 claim→evidence→URL/DOI→定位→快照哈希"]]
    R8{{"GraphRAG 社区摘要 离线"}}
    R9{{"HippoRAG PPR 多跳联想"}}
    R10[["/api/wiki 生成与读取"]]
    R11[["引用证据检索 search_knowledge"]]
    R12{{"预算与停止条件<br/>15× token 上限 · 超时降级"}}
  end

  subgraph VERIFY["独立查证层 · 结构隔离"]
    direction LR
    V0{{"隔离：独立上下文/模型/提示/工具/无写权限"}}
    V1[["/api/evidence/check"]]
    V2[["/api/evidence/claims 服务端内容比对"]]
    V3[["/api/verify/adversarial 三轮<br/>覆盖→独立域名→引用完整性"]]
    V4{{"双向验证 forward 充分性 + backward 必要性"}}
    V5{{"PRM 步骤级门禁 + MAS-ProVe 分层"}}
    V6{{"Local Verifier 步骤 · Global Verifier 总审"}}
    V7{{"教学法审计 是否直接给答案/是否真学会"}}
    V8{{"红队 伪 DOI/标题/URL/摘要 + 注入"}}
    V9[["裁决 supported/conflicted/insufficient_evidence/insufficient_provenance"]]
    V10[("查证戳 时间/模型/提示/规则/验证器版本/签名")]
    V11{{"冲突或缺证 → 结构化缺陷单回环"}}
  end

  subgraph MERGE["统筹合并 · Coordinator 不裁决事实"]
    direction LR
    M1[["Coordinator 编辑与合成终稿"]]
    M2[["产物生成 Generative UI 工具→受控组件"]]
    M3[["Word / Markdown / PDF 导出"]]
    M4[["Mermaid / 图表 / 游戏 / 实验 artifact"]]
    M5[["artifact-registry 登记 + 版本"]]
    M6{{"CAS revision + requestId 幂等强制"}}
    M7[["失败回环 格式确定性检查→补证→改写→重试检查点"]]
  end

  subgraph STORE["事件溯源事实层"]
    direction LR
    S1[("/api/events 事件档案")]
    S2[("turn_decisions 决策记录")]
    S3[("artifacts 产物表")]
    S4[("evidence 证据表")]
    S5[("/api/runs 台账 · receipts")]
    S6[("/api/learner-state 投影")]
    S7[("coisle_docs 文档存储 + normalize* 向后兼容")]
    S8[("Vault 笔记双向链接与图谱")]
  end

  subgraph RSI["记忆巩固与受控 RSI"]
    direction LR
    E1{{"Sleep-time 巩固队列<br/>低峰反思/合并/晋升"}}
    E2[["/api/signals 信号采集"]]
    E3[["改进提案 prompt/tool/retrieval/workflow"]]
    E4{{"留出集离线评测 + 成本门"}}
    E5{{"人工批准 humanApprovalRequired"}}
    E6{{"金丝雀发布 + 回滚"}}
    E7[("经验卡片 commons 与去标识")]
    E8[("/api/twin twin/BKT 重算")]
    E9{{"禁止生产无监督自我修改"}}
  end

  subgraph TEAM["专家团与自治区"]
    direction LR
    P1[["点名 > @everyone > 主 agent JSON 路由 逐级回落"]]
    P2[["成员模型档案 · 审批任务队列 · 研究台"]]
    P3[["沙箱 + 团队浏览器 + 文件面板 + 市场"]]
    P4[["私有记忆命名空间 + 共享/私有源库"]]
    P5[["link cross-check 链接交叉核对 + receipts"]]
    P6[["Region 独立 config/bots/groups/memory/board 键"]]
    P7{{"Region postMessage 桥 coisle.region.v1 同源校验"}}
    P8[["上下文下行 theme/user/concept/conversationTitle"]]
    P9[["产物上行 artifact → 带回聊天"]]
    P10[["任务上行 task → 聊天提示"]]
    P11{{"Region 能力关闭 harnessEngines/localWorkspace/browserDesktop/voice/…"}}
    P12[["TeamsView RunCard 复用与聊天/全局 AI"]]
  end

  subgraph SURFACE["呈现层 · 聊天为唯一主入口，其余为投影面"]
    direction LR
    W1[["聊天投影 主线"]]
    W2[["计划/掌握度面板投影"]]
    W3[["卡片/复习投影"]]
    W4[["Vault 与图谱投影"]]
    W5[["思维导图投影"]]
    W6[["宫殿/阅读器投影"]]
    W7[["Canvas 多人协作投影 /api/canvas + /api/collab"]]
    W8[["梦境/种子投影"]]
    W9[["工作流编排投影 /api/workflows"]]
    W10[["社区/经验/徽章/捐赠 /api/community + /api/social"]]
    W11[["台账/成就/用量 QR Lanyard /api/usage/me"]]
    W12[["思考球 ThinkingOrb / 动效 / 音频可视化 / 通知 / gooey 导航 / 主题"]]
    W13[["导出与分享视图"]]
  end

  subgraph GOV["配置 · 治理 · 管理端"]
    direction LR
    G1[["provider key test /api/config/test"]]
    G2[["模型清单 /api/config/models + 生成档"]]
    G3[["MCP 目录/导入 /api/mcp/catalog + /api/mcp/import"]]
    G4[["Skills 发现 + GitHub 导入 /api/skills/discover + /api/learn/github"]]
    G5[["插件 /api/plugins · OpenAPI /api/openapi · 市场 /api/market/*"]]
    G6[["文件夹选取/显示 · 主题 · 缓存"]]
    G7{{"管理员 TOTP + 用户/配额/限制 + 站点策略"}}
    G8[["日志诊断 /api/admin/* + /api/health + /api/me"]]
    G9{{"密钥/Token/笔记内容不入源码与提交信息"}}
    G10{{"已发布路由不改名；废弃保留旧路径返回错误码"}}
    G11{{"functions 与 server 本地/云端同构"}}
  end

  U1 & U2 & U3 & U4 & U5 & U6 & U7 & U8 & U9 & U10 --> C1
  C1 --> C2 --> C3 --> C9 --> D1
  C4 --> C5 --> C2
  C6 --> C2
  C7 --> C2
  C8 --> D4
  C10 --> C5
  C11 -.-> C10
  C12 -.-> C4

  D1 --> D2 --> D3
  D3 -->|快车道| D4
  D3 -->|深车道| R1
  D6 --> D7 --> D8 --> D2
  D4 --> D10
  D10 -.-> D9
  D5 -.-> D1
  D9 -.-> C2

  D10 --> T1 & T2 & T9 & T13 & T14 & T16 & T18
  T2 --> T4
  T1 --> T3
  T4 --> T5 --> T6 --> T7 --> T8
  T19 -.->|S1 客户端补三字段| T4
  T6 --> T11 --> T18
  T1 --> T12
  T13 --> T7
  T15 --> T13
  T16 --> T10
  T17 --> C10
  T10 --> T6
  T14 -.->|S6 脱离 localStorage| S8
  T18 --> S6

  R1 --> R2 --> R3 --> R4 --> R7
  R5 --> R7
  R6 --> R7
  R4 --> R8
  R7 --> R9
  R7 --> R10
  R11 --> R7
  R2 --> R12
  R12 --> R7

  R7 --> V0
  T4 --> V0
  V0 --> V1 & V2 & V3 & V4
  V4 --> V5 --> V6
  V2 --> V8
  V6 --> V7
  V7 --> V9
  V8 --> V9
  V9 --> V10
  V9 -->|不通过| V11
  V11 -.-> R1
  V11 -.-> T1

  V10 --> M1
  M1 --> M2 & M3 & M4
  M2 & M3 & M4 --> M5
  M5 --> M6
  M1 --> M7
  M7 -.-> R2

  M6 --> S1 & S2 & S3 & S4
  V10 --> S4
  D2 --> S2
  T4 --> S7
  S1 & S2 & S3 & S4 --> S6
  S5 --> S1
  S7 --> S8
  S6 --> SURFACE

  S1 --> E1
  S4 --> E1
  S2 --> E2
  E1 --> E3
  E2 --> E3
  E3 --> E4 --> E5 --> E6 --> E7
  E7 --> C7
  S7 --> E8
  E9 --> E3

  S6 --> P1
  P1 --> P2 --> P4
  P2 --> P3
  P5 --> P2
  P4 --> C10
  P6 --> P7
  P7 --> P8 --> C2
  P9 --> U1
  P10 --> U1
  P11 --> P7
  P12 --> U1

  G1 & G2 & G3 & G4 & G5 & G6 --> C8
  G7 --> G8
  G9 & G10 & G11 --> G7
  G2 --> D4
  G8 --> S1

  W1 --> U1
```

---

## 4. 图中每条链路的落地顺序

| 期 | 目标 | 必须改动的文件 | 完成判据 |
|---|---|---|---|
| **S1** | 教学证据闭合 | 聊天/LessonSession/卡片复习回传 `hintUsed/transfer/delayed/requestId`；`teams` 与 `research` 读取 `learnerBrief` | 四账本在真实数据中非空；重复 requestId 幂等命中 |
| **S2** | 事实层 | `events`/`artifacts`/`turn_decisions` 冷表；revision CAS 强制 | 任一结论可回放生成它的决策与证据版本 |
| **S3** | 写回矩阵 | 每个执行器声明它写哪些对象、谁读 | 无「只写不读」的孤立产物 |
| **S4** | `/api/turn` | director 升级为模型裁决 + 七执行器包装 | 现有两条聊天面共用同一回合入口 |
| **S5** | 教学智能 | FSRS-6 替换半衰期；误解树；难度走廊；bandit | 冷启动首日可用；调度优于 SM-2 基线 |
| **S6** | 收敛入口 | 导图脱离 localStorage、复活知识地图、删除死代码 `map/home/Launcher` | 全站只有聊天是主入口，其余为投影 |

---

## 5. 风险与不做

- 多代理约 15× 聊天 token：深车道必须带预算门（`R12`）与降级路径，缺证据一律标「未证实」而非强行交付。
- GraphRAG 已进入维护模式、A-MEM 依赖向量库、LangGraph 破坏云端/本地同构 —— 只取语义，不引入运行时依赖。
- 记忆抽取误差与隐私外发：`vetMemoryCandidate` 保持服务端强制，敏感条目 `quotable: false` 不入上下文。
- 不做：生产环境无监督自我修改、绕过验证直接交付、`--no-verify`、密钥入库、改名已发布路由。
