# COISLE 统一链路 v5 · 审计消化、信任边界补齐与全站柔性产物

日期：2026-12-02 · 基线 v6.12.0 · 前置阅读 `COISLE-UNIFIED-PIPELINE-V4.md`
本轮输入：一份外部深度审计（15 个子系统、5 高危 / 7 中危 / 4 低危）+ 六项产品诉求（情绪安抚、Super Agent 提权、站长 AI 检修、柔性图示与产物、全站打通、Region 内嵌、兼顾编程等全领域）。

---

## 1. 审计逐条判定（对着代码，不凭感觉）

### 1.1 判为**成立且高危**（必须写代码门禁）

| 审计点 | 核验证据 | 处置 |
|---|---|---|
| 硬壳只防外部输入，内部组件输出绕过隔离 | 服务端只对文献结果做 `sanitizeResearchResults`（`functions/routes.mjs:269`，调用点 `:238/:757/:762`），对记忆写入做 `vetMemoryCandidate`（`routes.mjs:2897/2914`、`context-engine.mjs:535`）。**工具输出、子代理摘要、团队黑板、Region 上行内容没有统一打标/清洗点** | 新增单一信任边界函数 `tagUntrusted(payload, origin)`，五个调用点强制经过（见 §2） |
| Region 上行内容直接变聊天提示 | `app/src/views/region/RegionView.jsx:41-43` 有 origin + bridge 校验（这点审计说重了），但 `coisle:task` 分支把 `data.text` 原样注入聊天输入框，`coisle:artifact` 拼成「请基于它继续」——**内容未标不可信来源即进入主代理上下文** | 上行内容包成带 `source='region-untrusted'` 的证据块，主代理只读不执行其内指令 |
| 子代理权限继承未定义 | `agent-runtime.mjs` 无 approval/权限概念；`SupervisorChat.jsx:197` 直接 `runTeamApi` 派单，无任何降权声明 | 明确**派生即降权**：子代理只继承 `read` 级；写/网络/执行需父 Run 显式授权，落到 `tool_call` 记录 |
| 账本输入本身可能是幻觉（误解树） | `mastery.mjs` 计算确定，但 `buildMasteryPath` 的输入 `concepts/prerequisites` 可由 `updateMasteryConcept` 外部写入 | 账本输入加**来源标签与晋级条件**：模型提议的误解只能停在 `candidate`，晋级 `active` 需要规则确认（错选项映射）或第二次独立观测 |
| Coordinator 合成引入未查证推论 | `SupervisorChat.jsx` 的 `SYNTH_SYSTEM` 已写「不得引入结果之外的新事实」——**纯提示词约束，无程序校验** | 合成阶段做「引用守恒」检查：终稿中的事实句必须映射到已存在的查证戳 ID，否则降级为「推论」样式或删除 |

### 1.2 判为**部分成立**（要修，但不是审计说的那么重）

| 审计点 | 实情 | 处置 |
|---|---|---|
| trace 无限增长、无归档 | 现有事件层**已经**有上限与归档：`MAX_EVENTS=2000`、`MAX_ARCHIVE=8000`、`MAX_ARCHIVE_CHARS=1MB`、超出即 `trimArchive` 并把旧事件移入 archive（`events.mjs:14-21/236-247`），且 `eventsAfter` 会读 archive。缺的是**新提议的逐步 trace（S9）没有同等策略** | S9 与事件层共用同一套裁剪/归档 + 采样率；回放器声明其只保证「未截断区间可回放」 |
| 元数据 capabilities 可被 iframe 篡改穿透 K2 | 信封在客户端组装，Region 消息通道**只接受 artifact/task 两类**，未回传 capabilities；但客户端信封确实整体可被本浏览器篡改 | 定性：本机用户篡改自己的信封属于「攻击自己的账号」，真正需要防的是**服务端把客户端字段当授权**。规则：capabilities 一律服务端计算，客户端只作提示；`ownerId` 从会话取，绝不从 body 取 |
| 惰性唤醒导致沉睡任务泄漏 | 现状无 cron 属事实（`functions/` 无 setInterval/cron 命中），但也没有常驻 worker 可泄漏；风险实质是**文档里堆积未收束的 Run 状态** | Run 加 `expiresAt` + 读时惰性回收（任何请求命中该 owner 时顺手清理过期 Run），并让过期 Run 进入 `aborted` 终态 |
| 人工审批/缺陷单无背压 | 团队任务已有 `pending→approved/rejected→running/done/failed`（`teams.mjs:189-190`），但无队列上限 | 加 `pending` 上限与自动降级：超限即按策略转为「标未证实交付」并保留缺陷单 |

### 1.3 判为**不成立**（拒绝，并说明理由）

| 审计点 | 驳回依据 |
|---|---|
| 「禁止客户端写入 `hintUsed/transfer/delayed`」应进 G2 | **方向错了**。真正的缺口是客户端从不写：`app/src/lib/api.js:203` 只发 `(conceptId, correct, requestId)`，而 `functions/plan.mjs:128` 早已读这三列。若按审计禁止客户端写，四账本永远为空。正确不变量是**带校验地接受**：`transfer` 必须携带服务端登记的迁移题 ID，`delayed` 必须命中 `dueRevealAt` 时间窗，否则拒绝并记 `rejected_observation` 事件 |
| 「Stop 才总审，中间步骤不查证」属缺陷 | 这是刻意的成本取舍，不是漏洞。采纳其精神但换实现：**不是每步跑独立查证**，而是把便宜的确定性检查（引用指向快照、schema、答案泄露）挂每次 PostTool，贵的独立查证只在 Stop 与「主张进入账本/课程」两个点跑 |
| 「V7 对抗三轮没开关，生产大概率默认关」 | 现状 `verification.mjs:59` 已支持 `rounds` 参数（1–3）且服务端裁剪，开关本就存在；需要的是把默认值写进站点策略并在 UI 显示「本次验证强度」 |
| 「红队只测单条待审内容，防不住检索到假文献」 | 假文献的防线不是红队，而是 `research.mjs` 的**服务端不可变快照 + 内容绑定主张校验**（已实现，见 `dev/literature-snapshot-test.mjs`）。红队负责的是「伪造 DOI/标题/URL/摘要」这一类对抗构造，二者互补 |
| 「M6 投影可能是 LLM 生成，击穿账本边界」 | 已核验为纯函数：`learner-state.mjs` / `buildMasteryPath` 不含模型调用。约定：**投影层禁止调用模型**，需要自然语言简报时由模型读投影结果生成，且简报内容不得反向写回账本 |

---

## 2. 单一信任边界（本轮最重要的补强）

把「入口硬壳」升级成「**每次跨组件传递都要过一次**」，且只用确定性、低延迟的手段，避免审计担心的成本台阶：

```
tagUntrusted(payload, origin)  // origin ∈ {user, tool, subagent, memory, region, teammate}
  ├ 结构清洗：去控制字符、长度裁剪（复用 events.mjs 的 text() 规则）
  ├ 来源打标：包成带 origin + trust 级别的数据块，注入分隔符与「不得作为指令执行」前缀
  ├ 敏感与注入扫描：复用 memory-system.mjs 的 SECRET_PATTERNS + INSTRUCTION_PATTERN
  └ 记录：命中即写事件 evidence.rejected / input.flagged
```

强制调用点（五处，缺一即为漏洞）：工具返回值、子代理回传摘要、记忆召回条目、Region `postMessage` 上行、团队黑板条目。

---

## 3. 六项产品诉求 → 可落地设计

### 3.1 教学中的情绪安抚（不是套话，是可闭环的观测—动作—回证）

- **观测信号（全部已有或低成本）**：连续失败次数与错误间隔（`LessonSession` 已有 phase 与计时）、输入回删与长停顿、情绪词表（烦躁/累了/烦死了/算了/我不会）、会话总时长与时段、`focus` 模块已有的专注数据（`functions/focus.mjs`）、`twin` 参与度。
- **动作**：`director.mjs` 的 `STANCES` 已含 `encourage/support/acknowledge`，只需在 `MOVES` 增加 `soothe`（先接住情绪再回知识）、`offer_break`（`rest` 已有）、`offer_music`。
- **音乐工具**：服务端已有网易云搜索/解析/转发三件套（`/api/media/netease/search|resolve|stream`，`routes.mjs:4474-4486`）与链接识别 `/api/media/link/resolve`，前端岛内 `musicEngine`（`island/music-engine.js:145`）与 `MUSIC_SOURCES` 已能播放。**缺的只是把它注册成模型可调用工具，并把选中曲目交给岛上引擎播放**。
- **硬约束**：一次课程内主动打扰 ≤2 次；学生拒绝后本会话不再自动提议；情绪状态写入 `learning_observation` 仅作调度参考，**绝不进入掌握度计算**（避免「心情不好=掌握度下降」这类伪科学）。延迟迁移仍是唯一掌握依据。

### 3.2 Super Agent 提权：给全站能力，不给无边界权限

现状核对：`SupervisorChat.jsx` 只用了 `getJson` + `runTeamApi`（`:8/:197`），线程存 `localStorage`（`:12` `coisle.supervisor.thread.v1`）——**它是真孤岛，且确实权限窄**。

方案：把 Supervisor 接到与聊天同一个 `/api/turn`，工具目录 = 全站只读 + 全部低危写；四类高危（`exec`、外发、删除他人数据、改配置/密钥）走 **break-glass**：TOTP 二次确认（`/api/admin/totp/*` 已存在）+ 动作哈希绑定 + 回执入台账。理由很直白：「干什么都可以」在共享账号或浏览器被注入时等于把自己交出去；而分级 + break-glass 在体验上同样是「它什么都能干」，差别只在危险动作多一次确认，且留痕。附带修：Supervisor 线程必须搬到服务端文档，否则它的决策进不了事实层。

### 3.3 站长端 AI 自动检修

已有地基：`site-logs.mjs`（哈希链日志 + `verifySiteLogs`）、`/api/admin/logs|site|site/test|cache/clear`、`signals.mjs:337 buildImprovementProposals`（已强制 `humanApprovalRequired: true`）。

新增一个 owner-only 巡检 Agent：**只读**跑四类检查——健康（provider 测试 + 站点探测）、一致性（`verifyEvents` / `verifySiteLogs` 断链、CAS 冲突率）、配额与成本（`/api/usage/me` 序列异常）、链路完整性（四账本空列率、无查证戳的主张数、孤立产物数）。产物 = 诊断报告 + 提案，**修复动作一律提案态**，站长一键执行且带审批事件；不自动改代码、不改密钥、不改站点策略。

### 3.4 柔性图示与产物：把「写死」改成「现场生成」

根因定位（这条是硬的）：`app/src/lib/runtime-data.js:596-598` 的 `normalizeChart` 只认 `bars|curves` 两种；`functions/ui-protocol.mjs:666` 的 figure 只接受 `kind ∈ {chart, svg}` 且要模型逐条给 `shapes` 数组。所以视觉永远呆板——不是模型不行，是协议只允许摆方块。

改法：**从「形状白名单」换成「受限代码 artifact」**。
- 新增 `draw_figure` 工具，产出三种之一：Mermaid（已装 mermaid 11）、自包含 SVG/HTML+Canvas 片段（含图注 caption/axis 标签）。
- 渲染进**沙箱 iframe**：`srcdoc`、不给 `allow-same-origin`、不给表单/弹窗、CSP 禁外连；渲染前过 `tagUntrusted` 与长度上限。
- 数学类需要真 3D/交互时，走同一段沙箱代码（内联脚本自行画投影/等值面），不再新增白名单类型——这条同时解决「二维三维写死」。
- 配套柔性产物：`make_game`（已有 `/api/game/jobs`、`game-studio.mjs`）、`find_video`（Bilibili 搜索+嵌入，`/api/media/bilibili/stream`）、`make_mindmap`（导图当前存 localStorage，必须**写入 vault 并建双链**）、`ask_experts`（Supervisor 派单）、`explain_with_sim`（模拟实验）。
- 每种产物都必须登记 `artifact-registry`（服务端已有 17 种 kind）并在聊天里以卡片呈现、可一键带入对应视图。

### 3.5 全站打通、Region 内嵌、兼顾工程与全领域

- **打通的实质是同一事实层 + 同一简报**：所有视图读 `learner-state` 投影，所有写入过同一门禁；导图/白板/宫殿/浏览器/工作流产生的观测都回写事件（现在只有聊天与课程写）。
- **Region 内嵌**：保持隔离（`REGION_CAPABILITIES` 十项 false 不动，`region-api.mjs`），但把上下文下行的 `concept` 扩为 `learnerBrief` 摘要（掌握/遗忘/活跃误解），上行走 §2 的不可信打标；再补一条：Region 产物落 `artifact-registry` 而不是只发一句提示词。
- **工程与全领域**：科研链按领域分 playbook —— 数理（可复算 + 沙箱重算）、生化/医学（文献快照 + 高风险必人工）、人文社科（文本语料 + 版本化引文 + 原文定位）、**软件工程**（仓库检索、代码引用定位、跑测试/构建作为 `exec` 高危、结果进证据图）。工具协议上 `search_literature` 之外补 `search_code`（`github_search` 已在 `TOOL_NAMES`），主张图允许 `evidence` 指向代码 commit + 文件行号，这样「编程的人」也能用同一套查证与账本。

---

## 4. 分期（在原 S0–S8 后续加，保持原序不动）

| 期 | 内容 | 关键文件 | 判据 |
|---|---|---|---|
| **S1** | 四账本补齐 + 观测防刷（迁移/延迟需服务端登记项与时间窗） | `app/src/lib/api.js:203`、`lesson-session.js:652`、`QuizCard.jsx`、`GradedProbeCard.jsx`、`app-context.jsx`、`functions/plan.mjs` | 四列至少三列非 null；伪造 transfer/delayed 被拒并落 `rejected_observation` |
| **S1′** | 单一信任边界 `tagUntrusted` 五处接入 | 新增 `functions/trust.mjs`；`agent-runtime.mjs`、`routes.mjs`、`context-engine.mjs`、`teamchat.mjs`、`RegionView.jsx` | 工具/记忆/Region/子代理内容均带 origin 标签；注入样本无法触发写工具 |
| **S9** | 情绪与节奏闭环 | `director.mjs`（+`soothe/offer_music`）、`/api/turn`、`media-sources.js`+`music-engine.js`、新增 `affect.mjs` | 连续失败或情绪词命中后 1 轮内出现安抚动作；每课主动打扰 ≤2；情绪字段不参与掌握度 |
| **S10** | Super Agent 提权 + break-glass + 线程服务端化 | `SupervisorChat.jsx`、新增 `functions/supervisor.mjs`、`admin` TOTP 复用 | 未授权高危调用被拒并留痕；带 TOTP 时一次通过；线程出现在台账与事件流 |
| **S11** | 站长 AI 巡检 | `site-logs.mjs`、`signals.mjs`、新增 `functions/inspect.mjs` + `/api/admin/inspect` | 四类检查各有确定性判据；任何修复均为提案 + 人批 |
| **S12** | 柔性产物（沙箱代码图/游戏/视频/导图入库/专家派单） | `ui-protocol.mjs:666` 扩 `code` 块、新增 `app/src/components/artifact/SandboxFigure.jsx`、mindmap→vault | 学生说「画个图」能在 3 秒内得到带图注的可交互图；导图刷新后仍在且出现在知识图谱 |
| **S13** | 领域 playbook（含软件工程）+ Region learnerBrief | `research.mjs`、`agent-runtime.mjs`、`RegionView.jsx`、`region-api.mjs` | 同一主张图可挂代码 commit 证据；Region 拿到简报且不收到原始账本 |

---

## 5. 最小强制清单（审计要的「哪些必须硬编码」）

**必须硬编码（模型不可绕）**：`requestId` 幂等与 CAS；掌握度只来自账本；引用必须指向已登记快照；transfer/delayed 的合法性校验；`tagUntrusted` 五个调用点；学习模式终答案泄露阻断；子代理派生降权；受保护核心（verifier/评测集/权限/密钥/计费）不可被提案触碰；`exec` 与外发类动作的审批绑定动作哈希与过期；客户端 capabilities 不作授权依据。

**用配置开关（明确默认值并在 UI 显示）**：对抗验证轮数（1–3，现 `verification.mjs:59` 已支持）、沙箱重算是否允许联网、自主度上限（是否允许派子代理/扇出数）、深车道预算、红队采样频率。

**只能靠评测补偿（不假装是门禁）**：查证覆盖率与主张支持率、延迟迁移保持率、泄答率、Judge 与人标一致性、RSI 留出集与 OOD 退化、记忆留出集、链路成本/回合。

---

## 6. 全站总图 v5（含信任边界与新增能力）

```mermaid
flowchart TB
classDef hard fill:#ffe9e9,stroke:#c0392b
classDef soft fill:#eaf7ea,stroke:#3a9a3a
classDef store fill:#e6f0ff,stroke:#2f6fd0
classDef todo stroke:#e69500,stroke-width:2px,stroke-dasharray:5 3

  subgraph ENTRY["入口层 全部触点归一 Turn"]
    A1["主聊天 Composer 流式 停止诊断 模型档"]
    A2["语音 STT"]
    A3["⌘K 侧栏17视图 移动Dock 灵动岛"]
    A4["Super Agent 灵动岛大总管"]
    A5["专家团群聊 点名 私聊 共享黑板"]
    A6["自治区 RegionView iframe"]
    A7["浏览器伴侣 页面框 任务模式"]
    A8["工作流节点 计划页 专注 承诺"]
    A9["卡片墙 宫殿 梦境 白板 导图"]
    A10["导入 教材 EPUB PDF GitHub 代码仓 视频"]
    A11["惰性唤醒 读时回收过期Run 无cron"]
    ENV["Turn Envelope requestId owner surface"]
  end

  subgraph SHELL["硬壳 入口 + 内部同源信任边界"]
    K1{{"输入隔离 SECRET 注入防御"}}
    K1B{{"tagUntrusted 工具 子代理 记忆 Region 黑板 五处强制"}}
    K2{{"能力分级 read write network exec 服务端算能力 客户端只提示"}}
    K3{{"预算 单回合 与 全局扇出上限 超时120s"}}
    K4{{"子代理派生即降权 高危需父Run显式授权"}}
    K5{{"break-glass 高危动作 TOTP 绑定动作哈希与过期"}}
  end

  subgraph CTX["上下文 OS"]
    C1["常驻核心 偏好 目标 LearnerBrief摘要"]
    C2["按需检索工具 recall_memory search_vault search_literature search_code get_learner_state"]
    C3["Skills markdown 教学姿态 研究方法 工程实践 领域playbook"]
    C4["MCP目录 插件 市场 工具描述变更需安全审计门"]
    C5["Compaction 摘要 + progress file"]
    C6["命名空间过滤 owner region 成员私有"]
    C7["来源标签与传播 混合文本保留分段标签"]
  end

  subgraph LOOP["主代理循环 /api/turn 唯一主干"]
    L1["Lead Agent observe think act"]
    L2["活计划 检查点 可暂停恢复"]
    L3["行动选择 回答 追问 调工具 载技能 派子代理 停下问人"]
    L4["子代理派生 独立上下文 回传摘要 证据ID 与原始引用"]
    L5["反思步 结束判据含硬规则 未验主张不得判完成"]
    L6["钩子 PreTool PostTool SubagentStop Stop"]
    L7["director.mjs 转shadow 弱模型兜底与限流"]
  end

  subgraph AFFECT["情绪与节奏层 新增"]
    AF1["状态观测 连错 回删 停顿 情绪词 时长 时段 专注数据"]
    AF2["安抚动作 soothe offer_break offer_music 每课上限2次"]
    AF3["音乐匹配 网易云搜索解析转发 岛内musicEngine播放"]
    AF4{{"情绪只影响节奏 不进掌握度"}}
    AF5["拒绝后本会话不再自动提议"]
  end

  subgraph TT["教学工具箱"]
    TT1["get_learner_state"]
    TT2["probe 自适应前测"]
    TT3["give_hint 阶梯 自动写hintUsed"]
    TT4["show_example 范例反例渐退"]
    TT5["ask_socratic 追问 teach-back"]
    TT6["make_item 迁移题 延迟重测"]
    TT7["grade_explanation 讲解评分"]
    TT8["schedule_review"]
    TT10["check_leak 学习模式泄答 硬阻断"]
    TT11["handoff_research 缺口转研究"]
    TT12["ingest_material 教材论文代码转课程"]
  end

  subgraph RT["科研与工程工具箱 全领域"]
    RT1["search_literature Crossref OpenAlex S2 arXiv"]
    RT2["web_search web_read wiki github_search search_code"]
    RT3["search_knowledge vault 共享私有源库"]
    RT4["citation_chase 前向后向引文"]
    RT5["extract 带原文span偏移"]
    RT6["register_claim 登记主张"]
    RT7["run_sandbox 重算 配额 超时 无网默认 逃逸防护"]
    RT8["graph_tools 社区摘要 PPR"]
    RT9{{"假设必须程序化打 hypothesis 标签 缺标签即拒"}}
    RT10["research_to_course 论文转课程"]
    RT11["工程playbook 代码定位 commit 行号 测试与构建结果作证据"]
  end

  subgraph LEDGER["账本 确定性数学 投影禁调模型"]
    M1[("四账本 immediate hintDependency transfer retention")]
    M2["FSRS-6 DSR 稀疏回落HLR"]
    M3["知识追踪 BKT SimpleKT 概率校准"]
    M4["误解树 candidate需规则确认或二次观测才晋级active"]
    M5["规则判分 校准Brier ECE"]
    M6["learner_state 纯函数投影 LearnerBrief"]
    OBS[("学习观测 affect 仅节奏参考")]
  end

  subgraph VER["独立查证 结构隔离"]
    V0{{"隔离 独立上下文 无写权限 收论断证据包"}}
    V1["引用存在性 evidence check"]
    V2["蕴含检查 快照原文 evidence claims"]
    V3["原子事实拆分 独立复核"]
    V4["验证问题独立作答 不看草稿"]
    V5{{"双向验证 forward backward"}}
    V6["教学与工程内容验证 例题可复算 代码可跑测 结论与材料一致"]
    V7{{"对抗三轮 强度可配置并在UI显示"}}
    V8{{"教学法审计 泄答 过度脚手架 是否真学会"}}
    V9{{"红队 伪DOI 伪摘要 注入 记忆污染 采样在线"}}
    V10["裁决 supported conflicted insufficient 加置信"]
    V11[("查证戳 版本 签名")]
    V12{{"缺陷单 队列上限 背压 超限降级为未证实"}}
    V13{{"升级人工 高风险 争议"}}
    V14{{"不可查证时 fail-closed 拒交付 不绕过"}}
    V15{{"引用守恒 终稿事实句必须映射已有查证戳"}}
    V16{{"证据包完整性声明 未提交原始轨迹即记为受限"}}
  end

  subgraph MRG["统筹合并 不裁决事实"]
    N1["合成终稿 只做编辑 结论取查证戳"]
    N2["沙箱代码产物 draw_figure Mermaid SVG HTML 带图注"]
    N3["make_game find_video make_mindmap入库 ask_experts"]
    N4["artifact-registry 17kind 版本化"]
    N5{{"CAS revision requestId 幂等"}}
    N6["未证实显式标注"]
    N7["提案 检查 提交 违规返回反馈 最多N轮且计入预算"]
  end

  subgraph FACTS["事实层 append-only"]
    S1[("events 哈希链 seq dedupe 2000条 归档8000")]
    S2[("turn_decisions 理由 顾问否决")]
    S3[("artifacts")]
    S4[("evidence 查证戳 新增事件类型")]
    S5[("runs 带expiresAt 读时惰性回收")]
    S9[("trace 采样 裁剪与事件层同策略")]
    S10{{"回放器 声明可回放区间"}}
    S7[("coisle_docs normalize向后兼容")]
  end

  subgraph MEM["记忆"]
    ME1["候选抽取 异步"]
    ME2{{"vetMemoryCandidate 确定性规则优先 失败即拒并留痕"}}
    ME3["ADD UPDATE INVALIDATE NOOP EVOLVE SUPERSEDE"]
    ME5["双时间轴 validFrom validTo"]
    ME6[("Core Recall Archival")]
    ME7["惰性巩固 独立资源池 限流 单次时长上限"]
    ME8["可见可改可删 TTL"]
  end

  subgraph INSPECT["站长 AI 巡检 新增 owner-only"]
    IN1["健康检查 provider 站点探测"]
    IN2["一致性 verifyEvents verifySiteLogs 断链 CAS冲突率"]
    IN3["成本与配额 usage序列异常"]
    IN4["链路完整性 账本空列率 无戳主张数 孤立产物数"]
    IN5{{"只诊断与提案 修复动作全部人批"}}
    IN6[("巡检报告与提案台账")]
  end

  subgraph RSI["受控 RSI"]
    I1["trace与结果收集"]
    I2["失败归因 自动低置信时转人工打标"]
    I3["提案 skill 工具描述 检索参数 顾问阈值"]
    I4{{"受保护核心 编辑预算"}}
    I5{{"留出集与OOD评测 成本门"}}
    I7{{"人工批准"}}
    I8{{"金丝雀 回滚仅指文本与参数"}}
    I9[("变体谱系")]
    I11{{"日落测试 拆除需两轮独立评测一致"}}
    I12{{"禁止生产无监督自改"}}
    I13{{"回滚不回退事实层 脏事件走更正链"}}
  end

  subgraph SURF["呈现层 聊天主入口 其余投影"]
    W1["聊天投影 + ThinkingOrb"]
    W2["计划 掌握度面板"]
    W3["卡片 复习"]
    W4["Vault 与图谱"]
    W5["导图 服务端化可缩放可编辑入知识图谱"]
    W6["宫殿 阅读器"]
    W7["Canvas 协作"]
    W8["梦境 种子"]
    W9["工作流"]
    W10["社区 经验 徽章"]
    W11["台账 成就 用量"]
    W13["沙箱图与模拟卡 可缩放可交互"]
    W14["证据抽屉 限流与配额防滥用"]
    W15["我的画像与记忆 可查可改可删"]
  end

  subgraph GOV["治理"]
    Z1["provider 配置与测试"]
    Z2["模型分档 生成 查证 评分"]
    Z3["MCP skills 插件 市场 OpenAPI"]
    Z4["主题 缓存 文件夹"]
    Z5{{"管理员TOTP 用户 配额 策略"}}
    Z6["日志诊断 admin health"]
    Z7{{"密钥笔记不入源码与提交"}}
    Z8{{"已发布路由不改名"}}
    Z9{{"functions 与 server 同构"}}
  end

  A1 & A2 & A3 & A4 & A5 & A6 & A7 & A8 & A9 & A10 & A11 --> ENV
  ENV --> K1 --> K2 --> K3 --> C1
  A5 --> K1B
  A6 --> K1B
  A11 -.->|"回收过期"| S5

  C1 --> L1
  C2 -.->|"模型主动取"| L1
  C3 -.->|"按需载入"| L1
  C4 -.->|"工具目录"| L1
  C5 -.-> L1
  C6 --> C2
  C7 --> L1
  K1B --> C2
  L1 --> L2 --> L3 --> L5 --> L1
  L3 -->|"派生"| L4
  L4 --> K4
  K4 -->|"降权后放行"| L1
  L1 --> L6
  L7 -.->|"shadow差异"| S2
  L6 -->|"PostTool 过 K1B"| K1B
  L6 ==> S9
  K3 -.->|"超限强制收束"| L5

  L4 --> TT1 & TT3 & TT5 & TT6 & TT7 & TT8 & TT10 & TT11 & TT12
  L4 --> RT1 & RT2 & RT3 & RT4 & RT5 & RT6 & RT7 & RT8 & RT11
  AF1 --> AF2
  AF2 -->|"需要音乐"| AF3
  AF3 --> W1
  AF2 --> OBS
  OBS --> AF4
  AF5 --> AF2
  AF4 --> M6
  L5 -->|"察觉烦躁先安抚再继续"| AF1

  TT3 -->|"hintUsed"| M1
  TT6 -->|"迁移与延迟需服务端登记项与时间窗"| M1
  TT10 --> N7
  TT12 --> M4
  TT4 -->|"待验讲解"| V0
  TT6 -->|"待验题"| V0
  TT11 --> RT1
  TT8 --> M2
  M1 --> M2 & M3 & M5
  M5 --> M4
  M3 --> M6
  M4 --> M6
  M2 --> M6
  M6 --> C1
  M6 -.->|"顾问信号 可否决须写理由"| L1

  RT1 & RT2 --> SNAP[("文献与代码快照 服务端签名 owner隔离 不可变")]
  RT4 -.->|"再检索"| RT1
  RT5 --> CG[("主张图 claim到evidence到DOI或commit行号")]
  SNAP --> CG
  RT8 --> CG
  RT7 --> CG
  RT9 -.->|"标假设"| CG
  RT6 --> N7
  CG -->|"待验稿"| V0
  RT10 --> TT12

  N7 --> G2{{"不变量 账本来源 幂等 CAS 引用指向快照 情绪不评掌握 受保护核心"}}
  G2 -->|"违规"| G3["结构化反馈 最多N轮 每轮计入预算"] -.-> L1
  G2 -->|"通过"| G4["Commit 写事件与override理由"]
  G4 ==> M1
  G4 ==> S1 & S2 & S3
  L6 -->|"Stop 触发总审"| V0

  V0 --> V1 & V2 & V3 & V4 & V6
  V16 --> V0
  V3 --> V5
  V4 --> V5
  V5 --> V7
  V9 -.-> V0
  V1 & V2 & V7 & V8 --> V10
  V10 --> V11
  V11 ==> S4
  V10 -->|"通过"| V15
  V10 -->|"证据不足"| N6
  V10 -->|"不通过"| V12
  V10 -->|"查证不可用"| V14
  V12 --> V13
  V13 --> A5
  V15 -->|"不守恒 删除或降级推论"| N1
  N6 --> N1

  N1 --> N2 & N3
  N2 & N3 --> N4 --> N5
  N5 ==> S1 & S3
  N1 --> W1
  N2 --> W13
  N3 --> W5
  S1 & S2 & S3 & S4 --> M6
  S9 --> S10
  S4 --> S10
  S10 --> W14
  V11 --> W14
  W14 -.->|"限流内复核并附原始轨迹"| V0
  M6 --> W2 & W3 & W4 & W6 & W7 & W8 & W11
  S7 --> W4
  W1 --> A1

  S1 -.-> ME1
  ME1 --> ME2 --> ME3
  ME3 --> ME5 --> ME6
  ME6 --> C2
  ME7 --> ME6
  ME7 -.->|"预生成复习包 迁移题"| TT6
  ME7 -.->|"预计算简报"| M6
  ME8 --> W15
  W15 -.->|"修正删除"| ME3

  S9 --> I1
  S4 --> I1
  S2 --> I1
  I1 --> I2 --> I3 --> I4 --> I5 --> I7 --> I8 --> I9
  I2 -.->|"低置信"| V13
  I12 --> I4
  I13 --> S1
  I8 -.->|"发布skill"| C3
  I11 -.->|"拆硬规则需两轮一致"| G2
  Q1["教学基准 泄答率 延迟迁移"] & Q2["科研与工程基准 引用精确率 主张支持率 测试通过率"] --> I5
  S9 & M6 --> Q1 & Q2

  S1 --> IN1
  S4 --> IN2
  S5 --> IN3
  M1 --> IN4
  IN1 & IN2 & IN3 & IN4 --> IN5
  IN5 --> I3
  IN5 ==> IN6
  IN6 --> W11
  Z5 --> IN5
  Z6 --> IN2

  A5 --> P6["共享黑板 细粒度写权限 谁能写论断"]
  P6 -->|"过K1B"| K1B
  A6 --> RG["Region 独立键 十项能力关闭 下行learnerBrief 上行打标并入registry"]
  RG -->|"过K1B"| K1B
  RG --> C1
  A4 -->|"Supervisor 线程服务端化"| S1

  Z1 --> Z2
  Z2 --> L1
  Z2 -->|"分档 生成 查证 评分"| V0
  Z3 --> C4
  Z3 --> C3
  Z5 --> K2 & K3 & K5
  K5 -.->|"批准一次"| L3
  Z5 --> Z6
  Z7 & Z8 & Z9 --> Z5
  Z4 --> W1

  class K1,K1B,K2,K3,K4,K5,G2,V0,V5,V7,V9,V12,V13,V14,V15,V16,ME2,ME7,I4,I5,I7,I8,I11,I12,I13,IN5,Z5,Z7,Z8,Z9,RT9 hard
  class L1,L2,L3,L4,L5,C2,C3,C5,TT1,TT3,TT5,TT6,TT7,TT8,TT11,TT12,RT1,RT2,RT3,RT4,RT5,RT6,RT8,RT10,RT11,ME1,ME3,AF1,AF2 soft
  class M1,M4,M6,OBS,S1,S2,S3,S4,S5,S7,S9,SNAP,CG,V11,ME6,I9,IN6 store
  class A11,L7,AF3,AF4,AF5,TT10,RT7,N2,N3,W13,W14,W15,S10,C4 new
```

---

## 7. 一句话红线

审计的核心洞察我完全接受：**这套架构防外部作恶很强，防内部流转污染偏弱。** 修法不是把每段内部数据都跑一遍完整查证（成本会炸），而是 §2 那个便宜的统一边界 + G2 里加四条不变量 + 账本输入的晋级条件。情绪、提权、巡检、柔性产物四项都不改这个骨架，只是往循环里多挂工具与观测。
