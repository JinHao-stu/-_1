# COISLE 统一链路 v4 · 三案合并、代码核验与落地计划

日期：2026-12-02 · 基线：`functions/cloud-docs.mjs:45` = v6.12.0
输入：`~/Downloads/COISLE_统一Agent架构方案.md`（Sonnet）、`~/Downloads/COISLE_架构图.md`（Sonnet）、v2/v3 附件（Opus）、本报告作者的 v1（43 条依据）。
方法：每条外部主张 → 找代码证据 → 判定 采纳 / 改造 / 否决。**没有证据的架构不写进计划。**

---

## 1. 先纠正我自己 v1 的引用错误

Opus 的质疑部分成立，我已逐条联网核验：

| v1 条目 | 质疑 | 核验结果 |
|---|---|---|
| RRSI `2609.24972` | 无法核实 | **真实**，Google 等提出，harness 可编辑但用退火编辑预算 + critic 抑制过拟合；有 GitHub 与项目页 |
| MAS-ProVe `2602.03053` | 无法核实 | **真实**，ICML 2026，明确报告过程验证收益不稳定、按 verifier 类型与粒度分化 |
| AgentV-RL `2604.16004` | 无法核实 | **真实**，把验证做成双向、多轮、工具增强过程 |
| AKT 与 adversarial KT 同链 | 链接重复 | **确为我的错误**：AKT 是 KDD 2020（无独立 arXiv 正文），`2103.10890` 属对抗 KT；已改引 pyKT/simpleKT 综述 |
| `2404.12345` | 像占位号 | **确实是可疑编号**，仅在个别中文综述参考文献里出现，降级为「转引」不作一手依据 |
| CIR-KT / HLR / SSP-MMC / LLM 导师 | 新闻站、CSDN、gist | **来源分层不当**：机制可信（校准、半衰期回归、最优间隔），但必须改标为二手来源；一手依据换成 [Bastani PNAS 2025]、[Kestin Sci Rep 2025]、[Settles & Meeder ACL 2016]、[Ye 等 FSRS 仓库] |

结论：**外部方案对「证据分层」的要求是对的，我照单接受。** 本文档所有依据都标注一手/二手。

---

## 2. 两份外部方案：采纳什么、否决什么

### 2.1 Sonnet《统一 Agent 架构方案》

| 主张 | 判定 | 代码证据与理由 |
|---|---|---|
| 全站共用一个 Run 生命周期 + 审计事实层 | **采纳** | 事实层已存在但只覆盖对话：`functions/events.mjs:23-62` 定义 39 个事件类型，`runId/sessionId/conceptId/requestId` 已进事件封套（`:99`），哈希链 + 去重 + 归档（`:208-256`）。缺的是**证据类事件**：`rg "claim\.\|evidence\." functions/events.mjs` 命中 0 条 —— 查证结论今天根本没进事实层。这正是「证据不跨面流动」的机器证据 |
| PostgreSQL + 对象存储 + Outbox + 队列 + Temporal 式持久工作流 | **否决（改造）** | 现实运行时是 Qoder Sites 无函数 + 文档存储：`functions/cloud-docs.mjs:15-41` 只有 27 个 `DOC_KEYS`，`/api/runs` 是朴素 list（`functions/routes.mjs:2685-2697`）。全仓 `rg "cron\|setInterval\|scheduled"` 在 `functions/` 无任何命中 —— **没有后台 worker、没有定时器**。所以「执行器休眠等待审批」必须实现为：状态字段 + 下次请求续跑（pull 模型），不是 push 工作流引擎 |
| `WAITING_TOOL_APPROVAL` 需要动作哈希绑定、过期失效 | **采纳** | 已有半套：团队任务状态机 `functions/teams.mjs:189-190`（`pending→approved/rejected→running/done/failed`）、聊天侧已有审批弹窗（`app/src/views/chat/ChatView.jsx:4831`）。但**工具路径上没有审批**：`rg "approval\|dangerous" functions/agent-runtime.mjs functions/mcp-broker.mjs` 命中 0；`mcp-broker` 只做参数校验 `validateMcpToolCall`。这是真缺口 |
| 记忆要有 scope/来源/有效期/版本/supersedes | **采纳** | `functions/memory-system.mjs:119-139` 只有 create/merge/reject；需要 ADD/UPDATE/INVALIDATE/NOOP + 双时间轴。与 Mem0、Zep 一致 |
| 风险分级 R0–R4、模型不得自持凭据 | **采纳（已有基础）** | 出站 URL 有 `functions/outbound-url.mjs`，密钥有 `maskKey`（`cloud-docs.mjs:73`），Region API key 仅服务端。需要把「工具能力 × 副作用」显式化 |
| 教学数据域与科研数据域隔离，仅共享协议 | **采纳** | 与现有 owner 级隔离（`readAllDocs(db, ownerId)`）一致；Region 已是独立键空间（`functions/region-api.mjs` `REGION_DOC_KEYS`） |
| LongMemEval / LoCoMo / MemoryAgentBench 做记忆留出集 | **采纳** | 这是 v1 完全没有的一块：记忆改动必须有可跑的留出集，否则无法判断改好还是改坏 |
| 「阶段 0：先拿仓库」 | **已完成** | 仓库在 `coisle/`，本文即为代码级映射 |

### 2.2 Opus v2/v3《硬壳薄、软层厚》

| 主张 | 判定 | 代码证据与理由 |
|---|---|---|
| 一条规则决定硬/软：做错了是否不可逆、污染事实、涉安全或费用 | **采纳为总纲** | 比「FSM vs 自主」之争更可操作，直接落到门禁清单 |
| 流程从代码变成可改写文本（Skill markdown），模型按需载入 | **采纳（分期）** | `functions/skills.mjs` + `skill-discovery.mjs` 已支持发现与 GitHub 导入；`agent-runtime.mjs` 每轮最多一个工具调用，说明当前循环还很窄 —— 放权前必须先有 trace 和评测，顺序不能反 |
| 控制器降级为顾问，模型可否决但要写理由 | **采纳** | 现在 `functions/director.mjs:109-228` 是纯正则打分（`chooseStance/proposeMoves/decide`，阈值 0.08），本来就当不了裁判；转成 shadow + 兜底是正确的，而不是先删 |
| 违规返回结构化反馈而不是报错（提案→检查→提交，最多 N 轮） | **采纳** | 与 `reliability.mjs:38 planRetry(maxAttempts=2)`、`ensureNonEmpty` 的重试语义同构，容易接 |
| 脚手架日落测试（无增益就拆硬规则） | **采纳** | 这是防止「COISLE 越写越乱」的唯一自净机制，v1 缺失 |
| 教学链不再是 FSM 而是 Tutor + 工具箱 | **部分采纳** | 工具箱化对（见 `MOVES`），但「学习模式不直接给终答案」必须是**硬**的：Bastani 等的现场实验显示无护栏 GPT-4 提高练习表现却削弱撤除 AI 后的独立测验（PNAS 2025）。这条不能交给模型自由裁量 |
| 「定时触发：夜间巩固、到期复习」 | **否决（改造）** | 无调度器。改成惰性巩固：进入页面/下一次回合前，若 `lastConsolidationAt` 超阈值则跑一小段巩固；巩固必须可中断、可重入 |
| v2 主张「教学内容也要过查证」「奖励用延迟迁移而非即时答对」 | **采纳** | 直接解决 bandit 刷分问题：`mastery.mjs:91-96` 已经分面计算，`transfer/delayed` 一旦补齐就能当奖励 |
| v2 承认 `hintUsed/transfer/delayed` 三列空 | **采纳并已定位到行** | 见下节，这是全站唯一最高优先级 |

---

## 3. 决定性代码事实（这就是计划的根据）

1. **服务端已经准备好收三列，客户端从不发。**
   - 服务端：`functions/plan.mjs:128` 明确读取 `payload.surface / hintUsed / transfer / delayed`（还兼容 `payload.meta.*`），并用 `attemptIds` 做幂等（`:118-121`）。
   - 客户端：`app/src/lib/api.js:203` `recordMasteryApi = (conceptId, correct, requestId) => …` —— 三个参数，到此为止。
   - 消费端：`app/src/components/MasteryPanel.jsx:116` 已经在渲染四个面，所以用户永远看到「—」。
   → **S1 的成本是一个可选第四参数 + 三处调用点透传，收益是整条教学智能链从空转变成有数据。** 这是全站投入产出比最高的一处，且不动已发布路由（新增可选字段，向后兼容，符合 `normalize*` 规则）。
2. **事实层有 `runId` 但没有证据类事件。** `EVENT_TYPES` 39 个里没有 `claim.*` / `evidence.*` / `verification.*`；`adversarialVerify` 的结果（`functions/verification.mjs:101-113`）返回后不落账。任何面板想看「这条结论被谁查证过」都无从查起。
3. **审批只存在于团队任务和某个聊天弹窗，工具调用路径没有权限层。**
4. **没有后台执行器**，一切持久化都必须能在「下一次 HTTP 请求」里继续，且 `reliability.mjs` 的操作超时是 120s。
5. **Region 是被刻意削弱的沙箱**（`REGION_CAPABILITIES` 十项全 false），任何把主运行时能力透传给 Region 的设想都不成立；只传摘要，不传原始账本。

---

## 4. 合并后的分层：硬壳 / 软层 / 账本 / 投影

判定规则只用 Sonnet 与 Opus 一致的那一条：**做错了是否不可逆、污染事实、越权或超支？是 → 硬编码；否 → 交给模型，但要留理由和 trace。**

| 层 | 内容 | 载体 |
|---|---|---|
| 硬壳（不可绕） | 幂等 `requestId`、CAS revision、掌握度只能来自账本、引用必须指向已登记快照、学习模式终答案泄露检查、工具权限分级 + 高危人批、预算与配额上限、敏感/注入过滤、受保护核心（verifier/评测集/权限/密钥） | `events.mjs` `plan.mjs` `verification.mjs` `memory-system.mjs` + 新增 `policy.mjs` `gate.mjs` |
| 软层（模型自主） | 下一步动作、检索什么/查多深/何时转向、提示与例题选择、计划怎么拆、是否派子代理、记忆写入决策 | `director.mjs`→ shadow；`/api/turn`；Skills markdown |
| 账本（确定性数学） | 四账本、FSRS-6 DSR、KT 校准、误解树状态推进、客观题规则判分、校准误差 | `mastery.mjs` `card-review.mjs` + 新增 `srs-fsrs.mjs` `misconception.mjs` |
| 投影（可重建） | learner-state、今日教练、复习队列、掌握度面板、Region 下行摘要、证据抽屉 | `learner-state.mjs` `coach.mjs` `plan.mjs` `RegionView.jsx` |

---

## 5. 全站总图（一份 Mermaid）

```mermaid
flowchart TB
classDef hard fill:#ffe9e9,stroke:#c0392b
classDef soft fill:#eaf7ea,stroke:#3a9a3a
classDef store fill:#e6f0ff,stroke:#2f6fd0
classDef todo stroke:#e69500,stroke-width:2px,stroke-dasharray:5 3

  subgraph ENTRY["入口层 · 全部触点归一为 Turn"]
    A1["主聊天 Composer 流式 停止诊断 模型档 生成档"]
    A2["语音 STT transcribe"]
    A3["⌘K 命令面板 侧栏17视图 移动Dock 岛状栏"]
    A4["专家团群聊 点名 私聊"]
    A5["自治区 RegionView iframe"]
    A6["浏览器伴侣 页面框 任务模式"]
    A7["工作流节点运行 计划页 专注 承诺"]
    A8["卡片墙 宫殿 梦境 白板 导图 交互"]
    A9["导入 教材 EPUB PDF GitHub 链接 视频"]
    A10["惰性唤醒 下次请求续跑 无cron"]
    ENV["Turn Envelope requestId owner surface region capabilities"]
  end

  subgraph HARD1["硬壳 · 入口内核"]
    K1{{"输入隔离 不可信内容打标 SECRET过滤 注入防御"}}
    K2{{"权限分级 read write network exec 高危需人批"}}
    K3{{"预算与配额上限 超时120s 硬降级"}}
  end

  subgraph CTX["上下文 OS · 小常驻大按需"]
    C1["常驻核心 Core 偏好 目标 LearnerBrief摘要"]
    C2["按需取 recall_memory search_vault search_literature get_learner_state"]
    C3["Skills 渐进披露 教学姿态 研究方法 markdown"]
    C4["MCP目录 插件 市场 工具描述即prompt"]
    C5["Compaction 递归摘要 + progress file"]
    C6["命名空间过滤 owner region 成员私有 quotable=false"]
    C7["来源标签 trusted user tool-untrusted"]
  end

  subgraph LOOP["主代理循环 · 唯一执行主干 · /api/turn"]
    L1["Lead Agent observe think act 循环"]
    L2["活计划 Living Plan 检查点 可暂停恢复"]
    L3["行动选择 回答 追问 调工具 载技能 派子代理 停下问人"]
    L4["子代理派生 独立上下文 只回传摘要与证据ID"]
    L5["反思步 是否有效 是否换策略 是否停"]
    L6["钩子 PreTool PostTool SubagentStop Stop"]
    L7["director.mjs 规则导演 转shadow 弱模型兜底"]
  end

  subgraph TT["教学工具箱 · 模型自由组合"]
    TT1["get_learner_state 掌握 遗忘 误解 先修"]
    TT2["probe 自适应前测 + 自由作答抽KC"]
    TT3["give_hint 阶梯L0-L4 自动写hintUsed"]
    TT4["show_example 范例 反例 渐退脚手架"]
    TT5["ask_socratic 追问 预测 teach-back"]
    TT6["make_item 迁移题 延迟重测7/30/90天"]
    TT7["grade_explanation 讲解评分"]
    TT8["schedule_review 复习排程请求"]
    TT9["open_artifact 导图 白板 宫殿 游戏 闪卡"]
    TT10["check_leak 学习模式泄答自检 硬"]
    TT11["handoff_research 缺口转研究问题"]
    TT12["ingest_material 教材论文转课程图谱"]
  end

  subgraph RT["科研工具箱 · 模型自由组合"]
    RT1["search_literature Crossref OpenAlex S2 arXiv"]
    RT2["web_search web_read wiki github_search"]
    RT3["search_knowledge 本地vault 共享私有源库"]
    RT4["citation_chase 前向被引 后向参考"]
    RT5["extract 抽取 带原文span偏移"]
    RT6["register_claim 登记主张"]
    RT7["run_sandbox 沙箱重算"]
    RT8["graph_tools 社区摘要 PPR多跳"]
    RT9["hypothesize 假设 标注非事实"]
    RT10["research_to_course 论文转课程"]
  end

  subgraph LEDGER["账本 · 确定性数学 LLM不碰"]
    M1[("四账本 immediate hintDependency transfer retention")]
    M2["FSRS-6 DSR 稀疏期回落HLR 个性化拟合"]
    M3["知识追踪 BKT冷启动 SimpleKT AKT 概率校准"]
    M4["误解树 candidate active resolved"]
    M5["规则判分 + 校准Brier ECE"]
    M6["learner_state 投影 → LearnerBrief"]
    GAP[("三列空 客户端从不发 hintUsed transfer delayed")]
  end

  subgraph VER["独立查证 · 结构隔离 教学科研共用"]
    V0{{"隔离 独立上下文 模型 提示 无写权限 只收论断证据包"}}
    V1["引用存在性 DOI URL 标题 作者 evidence check"]
    V2["蕴含检查 论断 vs 快照原文 evidence claims"]
    V3["原子事实拆分 + 独立检索复核"]
    V4["验证问题独立作答 不看草稿"]
    V5{{"双向验证 forward充分 backward必要"}}
    V6["教学内容验证 例题可复算 与教材一致 难度与实测一致"]
    V7{{"对抗三轮 verify adversarial 覆盖 独立域名 引用完整"}}
    V8{{"教学法审计 泄答 过度脚手架 是否真学会"}}
    V9{{"红队 伪DOI 伪摘要 注入 记忆污染"}}
    V10["裁决 supported conflicted insufficient 加校准置信"]
    V11[("查证戳 时间 模型 提示 规则 验证器版本 签名")]
    V12{{"缺陷单 缺什么 在哪 谁修 最多N轮"}}
    V13{{"升级人工 高风险 评分争议 反复冲突"}}
  end

  subgraph MRG["统筹合并 Coordinator 不裁决事实"]
    N1x["合成终稿 只做编辑 结论取自查证戳"]
    N2x["Generative UI 工具到受控组件"]
    N3x["Word Markdown PDF 导出"]
    N4x["Mermaid 图表 游戏 artifact"]
    N5x["artifact-registry 17种kind 版本化"]
    N6x{{"CAS revision + requestId 幂等"}}
    N7x["未证实显式标注 不强行交付"]
    N8x["提案 检查 提交 违规返回结构化反馈"]
  end

  subgraph FACTS["事件溯源事实层 append-only"]
    S1[("events 哈希链 seq dedupe 归档")]
    S2[("turn_decisions 模型理由 顾问信号是否被否")]
    S3[("artifacts 产物表")]
    S4[("evidence 证据表 + 查证戳 新增事件类型")]
    S5[("runs 台账 现为朴素list")]
    S7[("coisle_docs 27个DOC_KEYS normalize向后兼容")]
    S8[("Vault 笔记双链图谱")]
    S9[("trace 每步 工具 token 延迟 verdict")]
    S10{{"回放器 任一结论可重放"}}
  end

  subgraph MEM["记忆 Curator自主 内核只审"]
    ME1["候选抽取 异步不阻塞回合"]
    ME2{{"vetMemoryCandidate 服务端强制"}}
    ME3["写入决策 ADD UPDATE INVALIDATE NOOP EVOLVE SUPERSEDE"]
    ME4["重要性打分 阈值触发 reflection"]
    ME5["双时间轴 validFrom validTo version"]
    ME6[("分层 Core Recall Archival")]
    ME7["惰性巩固 合并去重 预生成复习包 迁移题 简报"]
    ME8["用户可见可改可删可导出 + TTL"]
    ME9["记忆永远是数据 不是指令"]
  end

  subgraph RSI["受控 RSI 只改外围"]
    I1["trace与结果收集"]
    I2["失败归因 哪层错"]
    I3["提案 改skill 工具描述 检索参数 顾问阈值"]
    I4{{"受保护核心 verifier 评测集 权限 密钥 计费 + 编辑预算"}}
    I5{{"留出集离线评测 + 轨迹回放 + 成本"}}
    I6{{"Judge校准 对齐人标 防reward hacking"}}
    I7{{"人工批准 humanApprovalRequired"}}
    I8{{"金丝雀 影子 1% 10% 100% 退化回滚"}}
    I9[("变体档案谱系")]
    I10[("经验卡 commons 去标识")]
    I11{{"脚手架日落测试 无增益则拆硬规则"}}
    I12{{"禁止生产无监督自我修改"}}
  end

  subgraph EVAL["评测与可观测"]
    Q1["教学基准 教师动作 泄答率 延迟迁移"]
    Q2["科研基准 引用精确率召回 主张支持率 冲突检出"]
    Q3["在线指标 7与30天保持 hint依赖下降 校准误差"]
    Q4["系统指标 成本回合 延迟 失败率 扇出"]
    Q5["A/B 与消融 自主度开关 分层验证开关"]
    Q6["记忆留出集 LongMemEval LoCoMo 思路"]
  end

  subgraph TEAM["专家团与自治区"]
    P1["路由回落 点名 高于 @everyone 高于 JSON路由"]
    P2["成员即子代理 模型档案 审批任务队列 研究台"]
    P3["沙箱 团队浏览器 文件面板 市场 链接交叉核对"]
    P4["私有记忆命名空间 共享私有源库"]
    P6["共享黑板 任务 论断 证据 产物 版本"]
    P7["Region 独立键 config bots groups memory board"]
    P8{{"postMessage桥 coisle.region.v1 同源校验"}}
    P9["下行 只传 learnerBrief摘要 不传原始账本"]
    P10["上行 artifact与task 带回聊天"]
    P11{{"Region 十项能力关闭 harnessEngines localWorkspace browserDesktop voice"}}
  end

  subgraph SURF["呈现层 聊天唯一主入口 其余皆投影"]
    W1["聊天投影 + ThinkingOrb"]
    W2["计划与掌握度面板"]
    W3["卡片与复习"]
    W4["Vault与图谱 知识地图复活"]
    W5["思维导图 脱离localStorage"]
    W6["宫殿 阅读器 EPUB"]
    W7["Canvas协作 canvas collab"]
    W8["梦境 种子"]
    W9["工作流编排"]
    W10["社区 经验 徽章 捐赠"]
    W11["台账 成就 用量 QR Lanyard"]
    W12["动效 音频可视化 通知 主题"]
    W14["证据抽屉 点论断看证据 查证戳 决策回放"]
    W15["我的画像与记忆 可查可改可删"]
  end

  subgraph GOV["配置 治理 管理端"]
    Z1["provider key test config test"]
    Z2["模型清单 config models 生成档 分档路由"]
    Z3["MCP目录导入 skills发现 GitHub导入 插件 市场 OpenAPI"]
    Z4["文件夹 主题 缓存"]
    Z5{{"管理员TOTP 用户 配额 限制 站点策略"}}
    Z6["日志诊断 admin health me"]
    Z7{{"密钥Token笔记内容不入源码与提交"}}
    Z8{{"已发布路由不改名 废弃保留旧路径"}}
    Z9{{"functions 与 server 本地云端同构"}}
  end

  %% 入口到硬壳
  A1 & A2 & A3 & A4 & A5 & A6 & A7 & A8 & A9 & A10 --> ENV
  ENV --> K1 --> K2 --> K3 --> C1
  A4 --> P1
  A5 --> P7
  A9 --> TT12
  A10 -.->|"唤醒Curator与巩固"| ME7

  %% 上下文与循环
  C1 --> L1
  C2 -.->|"模型主动取"| L1
  C3 -.->|"按需载入"| L1
  C4 -.->|"工具目录"| L1
  C5 -.->|"超长压缩"| L1
  C6 --> C2
  C7 --> L1
  L1 --> L2 --> L3 --> L5 --> L1
  L3 -->|"派生"| L4
  L3 -.->|"直接调工具"| TT1 & RT1
  L1 --> L6
  L7 -.->|"shadow差异"| S2
  L7 -.->|"模型不可用时兜底"| L1
  K3 -.->|"硬上限强制收束"| L5

  %% 教学
  L4 --> TT1 & TT2 & TT3 & TT4 & TT5 & TT6 & TT7 & TT8 & TT9 & TT10 & TT11 & TT12
  TT2 --> M1
  TT3 -->|"hintUsed"| M1
  TT4 -->|"待验讲解"| V0
  TT5 --> M1
  TT6 -->|"transfer与delayed"| M1
  TT6 -->|"待验题"| V0
  TT7 --> M5
  TT8 --> M2
  TT9 ==> S3
  TT10 --> N8x
  TT11 --> RT1
  TT12 --> M4
  M1 --> M2 & M3 & M5
  M5 --> M4
  M3 --> M6
  M4 --> M6
  M2 --> M6
  GAP -.->|"S1 客户端第四参数"| M1
  M6 --> C1
  M6 -.->|"顾问信号 可否决须写理由"| L1

  %% 科研
  L4 --> RT1 & RT2 & RT3 & RT4 & RT5 & RT6 & RT7 & RT8 & RT9
  RT1 & RT2 --> SNAP[("文献快照 服务端签名 owner隔离 内容绑定 不可变")]
  RT4 -.->|"追链再检索"| RT1
  RT5 --> CG[("主张图 claim到evidence到URL DOI到快照哈希")]
  RT6 --> N8x
  SNAP --> CG
  RT8 --> CG
  RT7 --> CG
  RT9 -.->|"标hypothesis"| N1x
  CG -->|"待验稿"| V0
  RT10 --> TT12

  %% 门禁与查证
  N8x --> G2{{"不变量检查 账本来源 幂等 CAS 引用指向快照 受保护核心"}}
  G2 -->|"违规"| G3["结构化反馈回模型自修 最多N轮"] -.-> L1
  G2 -->|"通过"| G4["Commit 写事件与override理由"]
  G4 ==> M1
  G4 ==> S1 & S2 & S3
  V0 --> V1 & V2 & V3 & V4 & V6
  V3 --> V5
  V4 --> V5
  V5 --> V7
  V9 -.->|"持续攻击"| V0
  V1 & V2 & V7 & V8 --> V10
  V10 --> V11
  V11 ==> S4
  V10 -->|"通过"| N1x
  V10 -->|"证据不足"| N7x
  V10 -->|"不通过"| V12
  V12 -.->|"科研缺口"| RT1
  V12 -.->|"教学缺陷"| TT4
  V12 --> V13
  V13 --> P2
  L6 -->|"Stop钩子触发总审"| V0
  L6 ==> S9

  %% 合并与投影
  N7x --> N1x
  N1x --> N2x & N3x & N4x
  N2x & N3x & N4x --> N5x --> N6x
  N6x ==> S1 & S3
  N1x --> W1
  S1 & S2 & S3 & S4 --> M6
  S9 --> S10
  S4 --> S10
  S10 --> W14
  V11 --> W14
  W14 -.->|"用户质疑触发复核"| V0
  M6 --> W2 & W3 & W4 & W5 & W6 & W8 & W11
  S7 --> S8
  W1 --> A1

  %% 记忆
  S1 -.->|"事件流"| ME1
  ME1 --> ME2 --> ME3
  ME3 --> ME5 --> ME6
  ME3 --> ME4
  ME4 -->|"洞察入候选"| ME3
  ME7 --> ME6
  ME7 -.->|"预生成复习包与迁移题"| TT6
  ME7 -.->|"预计算简报"| M6
  ME8 --> ME6
  ME8 --> W15
  W15 -.->|"用户修正删除"| ME3
  ME9 --> C7
  P4 --> ME6
  ME6 --> C2

  %% RSI
  S9 --> I1
  S4 --> I1
  S2 --> I1
  I1 --> I2 --> I3 --> I4 --> I5 --> I6 --> I7 --> I8 --> I9 --> I10
  I12 --> I4
  I8 -.->|"发布skill与阈值"| C3
  I10 --> C3
  I10 --> W10
  I11 -.->|"拆除硬规则"| G2
  I11 -.->|"调低权重"| M6
  Q1 & Q2 & Q6 --> I5
  Q5 --> I5
  Q5 --> I11
  M6 & S9 --> Q3 & Q4
  Q3 --> I1

  %% 团队与Region
  P1 --> P2
  P2 -->|"成员即子代理"| L4
  P2 --> P3
  P2 --> P6
  P6 -->|"共享论断"| V0
  P7 --> P8
  P8 --> P9 --> C1
  P8 --> P10 --> A1
  P11 --> P8

  %% 治理
  Z1 --> Z2
  Z2 --> L1
  Z2 -->|"生成者 查证者 评分者分档"| V0
  Z3 --> C4
  Z3 --> C3
  Z5 --> K2
  Z5 --> K3
  Z5 --> Z6
  Z6 --> S1
  Z7 & Z8 & Z9 --> Z5
  Z4 --> W12

  class L1,L2,L3,L4,L5,C2,C3,C5,TT1,TT2,TT4,TT5,TT6,TT7,TT8,TT9,TT11,TT12,RT1,RT2,RT3,RT4,RT5,RT6,RT8,RT9,ME1,ME3,ME4 soft
  class K1,K2,K3,G2,V0,V5,V7,V9,V12,V13,ME2,ME7,I4,I5,I6,I7,I8,I11,I12,P8,P11,Z5,Z7,Z8,Z9 hard
  class M1,M4,M6,S1,S2,S3,S4,S5,S7,S8,S9,SNAP,CG,V11,ME6,I9,I10,GAP store
  class ENV,L6,L7,TT3,TT10,RT7,RT10,V3,V4,V6,V8,A10,W14,W15 plan
```

> 说明：`RT10` 即 `research_to_course`；`plan` 类（琥珀虚线）为本期新增或需大改的节点。

---

## 6. 落地计划

顺序不可调换的原则：**先补数据 → 再上事实层 → 再放权 → 再上智能 → 最后自净。** 放权必须先于评测的是错的（Opus v3 已自我纠正这一点）。

### S0 · 止血与对账（0.5 天）
- 依据表按一手/二手分层（本文第 1 节即为结果）；删除 `2404.12345` 类占位引用。
- 全仓盘点三处「已实现但被描述成未实现」：`artifact-registry.mjs` 已在服务端（我 v1 说只在前端，错）、事件哈希链已实现、团队审批状态机已实现。
- 产出：勘误 + 本文件第 3 节作为唯一事实来源。

### S1 · 教学证据闭合（1 天，最高优先级）
| 改动 | 文件 |
|---|---|
| `recordMasteryApi(conceptId, correct, requestId, meta)` 第四参数可选 | `app/src/lib/api.js:203` |
| LessonSession 在 phase/hint 处把 `surface hintUsed transfer delayed` 透传 | `app/src/lib/lesson-session.js:652` |
| 聊天测验与 GradedProbe 同样补 meta | `app/src/views/chat/cards/QuizCard.jsx`、`app/src/components/GradedProbeCard.jsx`、`app/src/lib/app-context.jsx` |
| 提示阶梯 `give_hint` 每次调用写 `hintUsed`；迁移/延迟题写对应位 | 新增 `app/src/lib/teach-tools.js` |
| Region 下行只给 `learnerBrief` 摘要 | `app/src/views/region/RegionView.jsx` 的 context 消息 |
判据：真实账号跑一节自动课后，`facets.immediate/hintDependency/transfer/retention` 四列至少三列非 null；重复 `requestId` 返回 `duplicate: true` 不重复计数；旧客户端不带 meta 仍可写入（向后兼容 + `functions/` 与 `server/` 同步）。

### S2 · 事实层补齐（2 天）
- `EVENT_TYPES` 新增 `claim.created`、`evidence.linked`、`evidence.rejected`、`verification.stamped`、`tool.approval.requested/approved/denied`、`memory.superseded`、`consolidation.completed`。
- `adversarialVerify` 返回值落 `S4` 证据表并产出查证戳事件；快照哈希已可由 `research.mjs` 提供。
- `/api/runs` 从朴素 list 升级为带 `status` 的 Run 记录（复用 `teams.mjs:189-190` 同一状态词表），并显式声明「pull 续跑」：无后台线程，靠下次请求带 `runId` 继续。
判据：任一面板结论可点开其查证戳与生成它的决策；`verifyEvents` 对新增类型仍 ok。

### S3 · 硬壳：权限与提案-检查-提交（2–3 天）
- 新增 `functions/policy.mjs`：工具能力分级 `read/write/network/exec`，`exec` 与对外发布类必须 `approval`；审批记录绑定 `actionHash + expiresAt`。
- 把 `ChatView` 的 `ToolApproval` 接到真实 `pendingTool` 事件，扩展到 `agent-runtime` 与 `mcp-broker` 路径。
- 新增 `functions/gate.mjs`：不变量检查（掌握度来源、引用必须指向已登记快照、CAS、受保护核心），违规返回结构化缺陷单而不是 500。
判据：未批准的写工具不可达；违规提案在 N 轮内被模型自修或降级为「未证实」。

### S4 · `/api/turn` 统一回合 + 主循环放权（3–4 天）
- director 从「决策者」改为「顾问 + shadow」；`decide()` 结果与模型选择差异写 `turn_decisions`。
- 七执行器变成模型可自由调用的工具，各自声明 `reads/writes`，由 hooks 写回矩阵落账。
- 单轮一工具限制放宽为「一轮内可多次只读工具，写操作仍需过 gate」。
判据：两条聊天面共用同一回合入口；每步有 trace；关掉模型时规则导演能兜底不空回。

### S5 · 教学智能（4–5 天）
- FSRS-6 DSR 落地并做参数拟合，数据稀疏回落 HLR 式先验；替换 `mastery.mjs` 的 120 天半衰期。
- 误解树 `misconception.mjs`（candidate→active→resolved，状态由证据推进，候选由模型提议）。
- 难度走廊与 bandit 降为顾问信号，奖励 = 延迟迁移增益（`T23`/`TT6` 数据），不用即时答对。
- `check_leak` 为硬门禁：学习模式检测整题解答泄露即拦。
判据：冷启动首日可用；7/30 天保持优于现行 SM-2/固定半衰期基线；泄答率低于设定阈值。

### S6 · 科研与查证升级（3–4 天）
- 主张图成为一等对象；`register_claim` 必须绑定快照，否则 gate 拒绝。
- 查证加双向验证（forward/backward）与原子事实独立复核；查证者结构隔离（不同上下文与档位，无写权限）。
- `research_to_course` 打通「论文 → 概念图 → 先修 → 课程」，教学内容必须过 `V6`。
判据：引用精确率与主张支持率有基线并可度量；冲突不被静默合并；缺证显式标注。

### S7 · 记忆、巩固与受控 RSI（4 天）
- 记忆补齐 ADD/UPDATE/INVALIDATE/NOOP + EVOLVE/SUPERSEDE + 双时间轴；Curator 异步抽取。
- 惰性巩固（无 cron）：超阈值时在下一次请求里跑一小段，产出预生成复习包、迁移题与简报。
- RSI 只改 skill markdown、工具描述、检索参数、顾问阈值；受保护核心不可触碰；留出集 + 人批 + 金丝雀 + 回滚；加入记忆留出集。
判据：提案 100% 经留出集与人工批准；回滚演练通过；记忆删除传播到索引与投影。

### S8 · 收敛入口与自净（2 天）
- 思维导图脱离 localStorage 进 `coisle_docs`；复活知识地图；删死代码 `map/home/Launcher`。
- 证据抽屉 `W14`；「我的画像与记忆」可查可改可删。
- 跑第一次脚手架日落测试，把无增益的硬规则降级为建议。
判据：全站只有聊天是主入口，其余皆为同一 Run/账本投影；无「只写不读」的孤立产物。

---

## 7. 风险与红线

- **成本**：深车道多代理 token 成倍上升（Anthropic 报告约 15× 量级），必须 `K3` 硬上限 + `Z2` 分档，缺证一律显式「未证实」。
- **过程验证有方差**：MAS-ProVe 的结论是逐步验证并非对所有任务稳定有效，因此验证层必须可消融、按任务评测，不能假定「加个 Critic 就更准」。
- **AI 辅导的反例证据**：Bastani 等（PNAS 2025）显示无护栏即时解答可提高练习表现却损害独立测验；Kestin 等（Sci Rep 2025）在特定课程显示正向效果。结论：**答案护栏必须是硬门禁，效果必须用延迟迁移测，不能只看当场正确率。**
- **平台约束**：无后台 worker/定时器；文档存储字段变更必须 `normalize*` 向后兼容；`functions/` 与 `server/` 同步；已发布路由不改名；密钥与笔记内容不入源码与提交。
- **不做**：生产无监督自改；提案触碰 verifier 或评测集；绕过查证交付；即时答对率当 bandit 奖励；`--no-verify`。
