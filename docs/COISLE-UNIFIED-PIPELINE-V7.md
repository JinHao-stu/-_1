# COISLE 统一链路 v7 · 纯生成、学研融合与纵深防御

日期：2026-12-02 · 基线 v6.12.0 · 前置：v6（委派—组装主干）
本轮处理三件事：① 你转来的 9 条批评逐条给机制（不给口号）；② **删掉所有"内置"和"降级课程"**，改纯生成；③ 学习与科研真正互相喂，教学体验该看视频看视频、该玩大游戏玩大游戏。
截图那条我认了：呈现层在我图里只有读边没有写边，画出来就是一排孤岛——v7 里每个面都必须有「投影进来 + 观测写回」两条边。

---

## 1. 纯生成改造：把"垃圾内置"逐个点名删掉

| 现状 | 代码位置 | 改成 |
|---|---|---|
| **兜底假课程**（无模型或超时就返回模板课） | [lesson.mjs:2257](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/lesson.mjs#L2257) `buildLessonFallback`、[:2465](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/lesson.mjs#L2465) `model_disabled` | **删除**。改为显式降级阶梯：说清「模型不可用/超时」+ 已生成的部分 + 一键重试。宁可缺一节，不造假课 |
| 必选模态 checklist + 缺块自动补齐 | [lesson.mjs:363](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/lesson.mjs#L363) / [:618](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/lesson.mjs#L618) / [:1751](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/lesson.mjs#L1751) | 全删，改 rubric 顾问（可被模型否决，否决写理由落事件） |
| 强制替换 CLT 实验、强制补 plinko 游戏 | [lesson.mjs:1845-1860](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/lesson.mjs#L1845) | 删。中心极限该画成什么由模型决定并生成代码 |
| 内置实验库 24 条 | [labs/registry.js](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/app/src/components/labs/registry.js)（`LAB_KINDS = ['simulation','chart','html']`） | registry 只留**容器与桥协议**（参数面板、postMessage、持久化），内容全部生成；`html` 升为一等公民 |
| 游戏白名单 11 种 | [ui-protocol.mjs:112-113](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/ui-protocol.mjs#L112) | 删白名单。走**已有**的分步生成流水线 [`/api/game/jobs`](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/routes.mjs#L3046)（`game-studio.mjs:18 buildStepPrompt` + 进度），产出大型可操作 HTML 应用，存进 vault 可再编辑 |
| 视频只能"建议"、禁止编造 id | [ui-protocol.mjs:47-48](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/ui-protocol.mjs#L47) | 新增 `search_video` 工具（Bilibili 搜索 + 已有 [`/api/media/bilibili/stream`](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/routes.mjs#L4486) 代理）。**触发条件是模型判定"这段更适合看"**，不再"每节课建议 1–2 个" |
| 图表只认 bars\|curves、figure 要 shapes 数组 | [runtime-data.js:596](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/app/src/lib/runtime-data.js#L596)、[ui-protocol.mjs:666](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/ui-protocol.mjs#L666) | 删。图=代码（ECharts option / SVG / canvas / three），渲染失败把错误回喂自修 ≤2 轮 |
| 每轮最多一个工具 | [agent-runtime.mjs:212](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/agent-runtime.mjs#L212) `maxToolRounds=1` | 放开，按预算档给 3–12 轮，并允许并行调用 |

**唯一保留的"兜底"是能力兜底，不是内容兜底**：模型不可用时如实告知并保留半成品；弱模型时降级为更少委派与更短答复，绝不塞模板内容。

---

## 2. 你转来的 9 条批评：逐条给机制

### 2.1 SPEC 是模型写的，语义错误程序拦不住 → 承认，改成三层降概率
- **预演（pre-flight）**：扇出前用一个便宜 worker 对 spec 做 30 秒 dry-run，产出「这会得到什么 / 可能在哪跑偏」，Lead 与 spec 的验收标准比对；差异必须落 `turn_decisions`，不静默。
- **目标锚定**：worker 回传必须逐项引用 spec 的验收条目（`acceptance_ref[]`），缺项直接判未完成——不给它自由解释的空间。这是 MAST 42% 规格类失败的对症做法（**根因是规格质量，不是模型强度**）。
- **分歧可见**：≥2 个 worker 对同一 spec 的解释冲突时，Lead 必须先消解再综合，不许平均。
诚实结论：**语义错误只能降概率，不能消灭。** 所以它是纵深防御的一层，不是门；对应指标是「预演捕获率」与「自验卡拒收率」。

### 2.2 Promise.all 不是 DAG，隐式依赖全靠 Lead → 加真实依赖结构，仍不引图引擎
spec 增加 `depends_on[]`；服务端做**拓扑分层**：同层 `Promise.all`、跨层串行；出现环即拒（复用 [mastery.mjs:181](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/mastery.mjs#L181) `reachesTarget` 那套环检测）。这样并行度是算出来的，不是 Lead 临场想象的。

### 2.3 块级重生成的校验边界模糊，容易事实校验逃逸 → 可程序化，并入 G-证据
从块内容抽取**事实原子集合**：数字、实体名、引文/DOI/URL、evidenceId。对旧块做集合 diff：
- 集合无新增（只改措辞、配色、布局、尺寸）→ 允许复用旧查证戳；
- 有任何新增原子 → 该块整块重新进 VER。
判定是确定性的字符串/结构比对，不靠模型自觉。

### 2.4 Verifier 作为并行 worker，工程上一不小心就拿到写权限 → 结构性隔离
- verifier 走独立 profile，调用形如 `runAgentTurn(profile, { allowTools:false, writes:'evidence-only' })`；
- **写出口只有一个** `stampEvidence()`，代码里不给它 plan/mastery/cards/artifact 的任何写句柄；
- 加断言测试：verifier 尝试写账本必须抛错（这条进 `dev/` 回归，防止以后被人改回去）；
- 上下文物理隔离：不传 Lead 草稿与推理，只传不可变的「论断—证据包」。

### 2.5 capability_index 靠 embedding，召回偏差 + 索引膨胀 + 负样本维护贵 + MCP 重授权摩擦
- **混合检索**：BM25 词面 + 向量 + 图邻接（沿用 v6 的 PPR 思路），三者投票合并，任何单一召回失败都不致命；
- **常驻极小目录摘要**：每条能力一行元数据常驻上下文（Agent Skills 的三级披露第一级，约 100 token/条），Top-k 召回失败时模型仍可显式点名或请求 `k'=2k`；
- **规模控制**：按 `last_used + utility` 做衰减，低于阈值自动下线，索引不无限长；
- **负样本回归只维护两层**：高危工具（destructive/exec）全量 + 高频意图抽样（约 200 条），不做全组合覆盖；
- **重授权只针对 `destructive` 注解**：只读工具描述变化走静默更新 + 日志，避免每次 MCP 更新都弹确认。

### 2.6 AS1 拉全部原文 token 爆炸，工程必然截断，截断又丢上下文 → 证据分级
`L0 摘要 / L1 span 定位 / L2 段落窗口（默认 900 字）/ L3 全文按需`。写作只能引 L1/L2 并带 span 偏移；需要更长窗口由 assembly 显式申请并计入预算；每次截断记 `truncated_at`，**被截断的证据不得作为唯一支撑**（要么补窗口要么标未证实）。

### 2.7 教学调色板组合爆炸，评测集不可能全覆盖 → 换个东西评
不评「块组合是否齐全」（那是 checklist 思维），改评两件事：
- **动作-错因匹配度**（Bridge 的 错因→策略→意图 三元组，先有错因再选动作）；
- **结果指标**：遮蔽导师话语后的近迁移后测（Eduardo），交织练习默认开（Rohrer d≈0.83）。
评测集用 pairwise 组合采样（每个组件至少与 3 类上下文组合过）+ 在线日志持续更新策略先验。组合空间交给模型，评测只覆盖策略族。

### 2.8 极深档扇出压力大 → 网关层全局限流，不只单 turn 内部
站点级并发 worker 上限 + 每用户每分钟扇出预算 + **排队降级**：超限时自动降到标准档并告知用户"已降级，可稍后重试"，而不是把网关打爆。admin 侧保留站点上界（已有 `/api/admin/site/policy`）。

### 2.9 这套不是绝对安全，是纵深防御 → 明写指标，别装作是屏障
每层给一个可测失败率：spec 预演捕获率、自验卡拒收率、引用守恒拦截率、能力召回命中率、泄答累计拦截率、查证戳覆盖率。任何一层单独都不够，这是设计意图而非缺陷；文档与 UI 都要如实表述为"降低概率"。

---

## 3. 学习与科研真正融合（不是并列两条链）

新增四个双向动作，全部由 Lead 按当下情境决定，不排流程：
- `research_sidequest`：讲题讲到某个结论时，派一个 Researcher 现场找一篇相关文献，把「这篇文献的哪一步可疑」变成学生的任务。**学生交的是论证，不是答案**，由 Verifier 判其推理链（引文定位 + 反驳是否成立）。
- `teach_back_from_research`：科研产物（综述、证据矩阵）自动生成「讲给这个水平学生听」的简化版，进 vault 与导图；反向 `research_to_course` 保留。
- `gap_to_question`：账本里的弱概念与活跃误解自动生成研究问题（现在两边都不喂对方）。
- `evidence_tier_for_learners`：学习材料也过证据分级，学生看到的"结论"能点开来源——把科研链的证据基础设施直接借给教学。
读图要点：v6 里 `T29 → R1` 只有一条虚线，v7 是四条双向边。

---

## 4. 教学体验（视频/游戏/图示都变成"该上就上"）

- 视频：`search_video` 命中真实 id 才起播放器；模型判定"这段看比读好"时触发，不再配额化。
- 游戏：生成式大型 HTML 应用，学生可操作、可保存、可再编辑、可提交结果回账本（`transfer` 证据的一种来源）。
- 图示：`draw_figure` 现场写代码，带 caption 与来源行；可缩放、可重生成单块。
- 情绪：行为信号触发安抚，安抚后**必须回到认知动作**；音乐/休息作为用户选项呈现（证据弱，不宣称提升学习）。

---

## 5. 分期（v7 增量，接在 v6 的 S1–S8 之后）

| 期 | 内容 | 判据 |
|---|---|---|
| S9 | 删内置与兜底：fallback 课程、模态 checklist、实验/游戏白名单、bars/curves | 连续 30 节生成课无两次块集合相同；无模型时返回明确降级说明而非模板 |
| S10 | `search_video` + 生成式 HTML 游戏/实验进 vault | 学生说"找个视频"能真实播放；游戏是可操作大应用且结果能写回账本 |
| S11 | spec 预演 + `acceptance_ref` + `depends_on` 拓扑分层与环检测 | 坏 spec 在扇出前被拦；并行度由拓扑算出 |
| S12 | 块级重生成的事实原子 diff 规则 | 只改样式的块复用旧戳；新增任一原子即重查 |
| S13 | verifier 能力隔离 + 断言测试 | verifier 写账本必抛错且进回归 |
| S14 | 证据分级 L0–L3 与 `truncated_at` | 被截断证据不作唯一支撑 |
| S15 | 学研融合四动作 | 一次讲题里能真实生成"找文献错误"任务并判论证 |
| S16 | 网关全局扇出限流与排队降级 | 压测下不出现 504 雪崩，降级对用户可见 |
| S17 | 呈现层写回边（每个面都回写观测） | 导图/宫殿/白板/浏览器/工作流的交互都进 `learning_observation` |

---

## 6. 全站总图 v7

```mermaid
flowchart TB
classDef hard fill:#ffe9e9,stroke:#c0392b
classDef soft fill:#eaf7ea,stroke:#3a9a3a
classDef store fill:#e6f0ff,stroke:#2f6fd0
classDef new stroke:#e69500,stroke-width:2px,stroke-dasharray:5 3
classDef ui fill:#f4ecff,stroke:#7c4dc4
classDef dead fill:#f2f2f2,stroke:#999,stroke-dasharray:3 3

  subgraph ENTRY["入口 每个触点都既读投影也写观测"]
    A1["主聊天"]
    A2["语音STT"]
    A3["灵动岛 Super Agent"]
    A4["侧栏17视图 移动Dock ⌘K"]
    A5["专家团群聊 点名 黑板"]
    A6["自治区 Region iframe"]
    A7["浏览器伴侣 页面框 任务模式"]
    A8["计划页 今日教练 专注 承诺"]
    A9["卡片墙 复习"]
    A10["导图 白板 宫殿 阅读器 梦境"]
    A11["Canvas 协作"]
    A12["工作流编排"]
    A13["社区 经验卡 市场"]
    A14["导入 教材 PDF EPUB GitHub 代码仓 视频链接"]
    BM["预算档 快 标准 深 极深<br/>扇出与轮数与查证强度 预估成本"]
    GW{{"网关全局闸门 站点并发worker上限 每用户每分钟扇出 排队降级"}}
  end

  subgraph GATES["硬门 只有四道"]
    G1{{"G-披露 跨轮累计泄答原子 拦分次泄答"}}
    G2{{"G-证据 事实原子必须挂快照或commit 块重生成做原子diff"}}
    G3{{"G-状态写 掌握度只由账本推进 状态自验"}}
    G4{{"G-核心 verifier 评测集 权限 密钥不可提案"}}
  end

  subgraph CAP["能力索引 混合检索 常驻小目录"]
    CI[("capability_index kind tool skill experience memory connector<br/>hash version trust utility preconditions annotations")]
    HY["混合召回 BM25词面 向量 图邻接 三投票"]
    DIR["常驻能力摘要 每条一行 约100token<br/>召回失败可点名或请求k加倍"]
    DISC["discover_tools 缺口自主发现"]
    MCP["MCP servers OAuth受众绑定<br/>destructive变化才重授权 只读静默更新加日志"]
    SKL["Skills SKILL.md 三级披露 验证器"]
    EXP["经验卡 insight context action outcome counter_example"]
    MEM[("记忆四层 Core Recall Archival 双时间轴 TTL下线")]
    NEG["负样本回归 高危全量 高频抽样约200条"]
  end

  subgraph LEAD["Lead 主干 委派与综合"]
    L0["读 Context Pack 意图 effort分级 决定直答或委派"]
    SP["spawn role spec 仅超纲时再分解"]
    SPEC["spec 目标 输出schema 允许工具 边界 验收项 depends_on"]
    PF["spec 预演 便宜worker干跑30秒 产出会拿到什么与可能跑偏处"]
    TOPO["拓扑分层 同层并行 跨层串行 有环即拒"]
    ROUND["收回 判不足 再派 轮数由预算档"]
    FALLBK["降级阶梯 串行强的题不拆 模型不可用则如实告知加半成品"]
    DIVERGE["worker解释冲突 先消解再综合 不平均"]
  end

  subgraph WORKERS["并行 worker 分档模型"]
    W1["Researcher 文献 引文追链"]
    W2["Engineer 代码检索 跑测试 构建"]
    W3["Humanist 语料 版本化引文 原文定位"]
    W4["Quant 符号推导 沙箱数值验证"]
    W5["Tutor 讲解 例题 反例 表征 动作三元组"]
    W6["Verifier 独立上下文 allowTools false writes evidence-only"]
    W7["Curator 记忆整理 异步"]
    W8["专家团成员 派生即降权"]
    W9["ArtifactGen 图 游戏 实验 视频卡 报告 导图"]
    CT["回传契约 findings evidence_ids acceptance_ref gaps self_check"]
  end

  subgraph ASSEM["组装"]
    AS0["证据分级 L0摘要 L1span L2段落窗口 L3按需 截断记truncated_at"]
    AS1["按节写作 引L1或L2带span偏移 不凭摘要复述"]
    AS2["CitationAgent 终稿独立落引用"]
    AS3["引用守恒 每句事实映射查证戳 新增原子即重查"]
    AS4["冲突并列保留 去重按evidenceId"]
    AS6["未证实显式标注 缺证不交付"]
  end

  subgraph GEN["纯生成产物层 无内置无兜底内容"]
    GB["draw_figure 现场写代码 Mermaid SVG ECharts canvas three 带图注与来源行"]
    GG["生成式大型HTML游戏 分步job 可操作 可存vault 可再编辑 结果回账本"]
    GV["search_video 命中真实id才起播放器 模型判定该看时触发 不配额"]
    GL["生成式实验与模拟 容器保留内容全生成"]
    GM["生成式导图与白板 服务端化 可缩放可编辑入图谱"]
    GF["渲染失败 错误回喂自修最多2轮"]
    GZ["已删除 兜底假课程 模态checklist 实验库24条 游戏白名单11种 bars curves 白名单 shapes DSL"]
  end

  subgraph GUI["生成式 UI 装配"]
    RU["read_me 按需取设计规范 layout chart diagram sim game style"]
    RB["render_block code或spec mode inline或artifact"]
    REG[("区块注册表 zod Block id type span title caption source props")]
    SANDB["沙箱 iframe allow-scripts 禁allow-same-origin CSP白名单"]
    STYLE["视觉纪律 色阶9乘7 字重400 500 流式禁渐变阴影 全CSS变量强制暗色 每图必有图注来源"]
    REGEN["块级重生成 原子集合无新增才复用旧戳"]
    SEND["sendPrompt 交互回注继续迭代"]
  end

  subgraph FUSE["学研融合 四条双向边"]
    F1["research_sidequest 讲题现场派检索 把文献可疑处变成学生任务"]
    F2["学生交论证不交答案 Verifier判推理链与引文定位"]
    F3["teach_back_from_research 科研产物自动降级为可懂版本"]
    F4["gap_to_question 弱概念与活跃误解生成研究问题"]
    F5["evidence_tier_for_learners 学习结论也能点开来源"]
  end

  subgraph TEACH["教学 策略与调色板 无固定顺序"]
    PAL["组件调色板 结论 例题 反例 类比 表征集 步骤 即时题 迁移题 延迟题<br/>视频 游戏 实验 图示 导图 teachback 反思 作业 复习包 音乐或休息"]
    TRI["动作前 错因 策略 意图 三元组"]
    POL["per-concept 动作臂 温度采样探索 非贪心 非contextual"]
    CON["约束式纠错 违规集合现算反馈"]
    INT["交织练习默认开 复习队列跨概念"]
    REP["表征数按掌握度分档 低掌握单表征 高掌握并置"]
    DISC2["开场契约 不直接给答案但可随时要"]
    RUB["rubric-as-advisor 打分与理由 模型可否决须写原因"]
    AFF["行为信号 连错 回删 停顿 时长 时段 专注"]
    COMF["安抚后必须回到认知动作 每课打扰上限2"]
    RWD["奖励 遮蔽导师话语后的近迁移后测"]
  end

  subgraph LEDGER["确定性账本"]
    LB1[("四账本 immediate hintDependency transfer retention")]
    LB2[("披露账本 跨轮累计")]
    LB3[("误解树 candidate 需规则确认或二次观测晋级")]
    LB4[("游戏与实验与视频完成度 作为transfer证据")]
    FS["FSRS-6 DSR 稀疏回落HLR"]
    KT["知识追踪由账本算 LLM不得判掌握"]
    CAL["校准 Brier ECE"]
    BR["learner_state 纯函数投影 LearnerBrief 禁调模型"]
  end

  subgraph VER["独立查证"]
    V0{{"物理隔离 无Lead草稿 只收论断证据包 独立profile无写句柄"}}
    V1["引用存在性 蕴含检查 快照比对"]
    V2["原子事实拆分独立复核 验证问题不看草稿"]
    V3{{"双向验证 forward backward"}}
    V4["教学与工程验证 例题可复算 代码可跑测 结论与材料一致"]
    V5{{"教学法审计 泄答 过度脚手架 表面个性化 是否真学会"}}
    V6{{"红队 伪DOI 注入 记忆污染 分次泄答"}}
    V7["裁决与查证戳 版本签名"]
    V8{{"缺陷单 队列上限 背压 超限降级未证实"}}
    V9{{"查证不可用 fail-closed 拒交付"}}
    VA{{"写出口唯一 stampEvidence 写账本即抛错 断言测试常驻回归"}}
  end

  subgraph FACTS["事实层 每层都可回放"]
    F1[("events 哈希链 seq dedupe 上限归档")]
    F2[("turn_decisions spec 预演结果 否决理由 预算选择 冲突消解")]
    F3[("artifacts 区块 沙箱应用 游戏 视频卡 版本化")]
    F4[("evidence 主张图 claim到快照或commit行号 分级L0到L3")]
    F5[("trace 采样 可回放区间 成本与扇出")]
    MET["纵深指标 预演捕获率 自验拒收率 引用守恒拦截率 召回命中率 泄答拦截率 戳覆盖率"]
  end

  subgraph EVO["受控进化"]
    Z1["trace与学习结果收集"]
    Z2["失败归因 低置信转人工打标"]
    Z3["提案 skill 工具描述 检索参数 调色板成本 动作先验"]
    Z4{{"留出集与OOD 相对结构基线增益 罕见转移加权"}}
    Z5{{"人工批准 金丝雀 回滚仅文本与参数"}}
    Z6{{"日落测试 拆死规定需两轮一致"}}
    Z7[("变体谱系 经验卡版本hash")]
  end

  subgraph INSPECT["站长 AI 巡检 owner-only"]
    IN1["健康 provider 站点探测"]
    IN2["一致性 verifyEvents verifySiteLogs 断链 CAS冲突"]
    IN3["成本与扇出 网关排队 极深档压力"]
    IN4["链路完整性 空列率 无戳主张 孤岛状态 兜底内容残留扫描"]
    IN5{{"只诊断提案 修复全部人批"}}
  end

  subgraph SURF["呈现面 每个面都有读投影与写回观测"]
    P1["答复流 区块化生成式UI"]
    P2["计划 掌握度 复习队列"]
    P3["卡片与SRS"]
    P4["Vault 与图谱 双链"]
    P5["导图 服务端化"]
    P6["宫殿 阅读器"]
    P7["Canvas 协作"]
    P8["梦境 种子"]
    P9["工作流"]
    P10["社区 经验卡 徽章"]
    P11["台账 成就 用量 成本曲线"]
    P12["证据抽屉 限流 点论断看证据与回放"]
    P13["我的画像与记忆 可查可改可删"]
    P14["沙箱应用区 游戏 实验 视频 图示"]
  end

  subgraph GOV["治理"]
    Q1["模型分档 worker便宜 lead critic强"]
    Q2["MCP skills 插件 市场 OpenAPI agent-card"]
    Q3["管理员TOTP 用户 配额 站点上界"]
    Q4["日志诊断 健康"]
    Q5{{"密钥不入源码 路由不改名 functions与server同构 无worker用pull续跑"}}
  end

  %% ---- 入口双向：读投影 + 写观测 ----
  A1 & A3 & A4 & A7 & A8 & A9 & A10 & A11 & A12 & A13 & A14 --> BM
  A2 --> A1
  A5 --> SP
  A6 --> SP
  BM --> GW
  GW --> L0
  P2 -.->|"用户操作回写"| A8
  P3 -.->|"复习作答回写"| A9
  P5 -.->|"编辑与移动节点回写"| A10
  P6 -.->|"阅读进度与标注回写"| A10
  P7 -.->|"协作提案回写"| A11
  P8 -.->|"种子采纳回写"| A10
  P9 -.->|"节点运行结果回写"| A12
  P10 -.->|"经验采纳回写"| A13
  P14 -.->|"游戏与实验表现回写"| A1
  P12 -.->|"质疑触发复核"| V0
  P13 -.->|"修正删除记忆"| MEM

  %% ---- 能力召回 ----
  L0 -->|"按任务召回"| HY
  HY --> CI
  DIR --> L0
  DISC -.->|"目录外发现"| CI
  MCP & SKL & EXP & MEM --> CI
  NEG -.->|"改目录后回归"| CI
  CI -->|"命中能力"| WORKERS

  %% ---- 委派与并行 ----
  L0 --> SP
  SP --> SPEC
  SPEC --> PF
  PF -->|"语义可疑先改spec"| SP
  PF -->|"通过"| TOPO
  TOPO -->|"有环即拒"| G2
  TOPO -->|"同层并行"| W1 & W2 & W3 & W4 & W5 & W8 & W9
  W1 & W2 & W3 & W4 & W5 & W8 --> CT
  CT -->|"acceptance_ref缺项即判未完成"| ROUND
  CT -->|"解释冲突"| DIVERGE
  DIVERGE --> ROUND
  ROUND -->|"预算内再派"| SP
  ROUND -->|"够了"| AS1
  L0 -->|"简单题直答"| FALLBK
  FALLBK --> AS6

  %% ---- 组装与UI ----
  AS0 --> AS1
  ROUND --> AS0
  AS1 --> AS2 --> AS3
  AS3 -->|"新增原子未查"| V0
  AS3 -->|"守恒通过"| RB
  AS4 --> AS1
  AS6 --> RB
  RU -.-> RB
  RB --> REG --> SANDB
  STYLE --> RB
  REG --> REGEN
  REGEN -->|"原子diff"| G2
  REGEN -.->|"单块重生成"| RB
  SEND -.-> L0
  REG --> P1
  SANDB --> P14

  %% ---- 纯生成产物 ----
  W9 --> GB & GG & GV & GL & GM
  GB --> GF
  GG --> GF
  GL --> GF
  GF -.->|"失败回喂"| W9
  GB & GG & GV & GL & GM --> REG
  GG --> LB4
  GL --> LB4
  GV -->|"看完即测"| LB1
  GM --> P4
  Z6 -.->|"S9 拆除"| GZ
  GZ -.->|"残留由巡检发现"| IN4

  %% ---- 教学 ----
  L0 -->|"学习意图"| PAL
  TRI --> POL
  RUB -.->|"否决须写理由"| F2
  POL --> PAL
  CON --> PAL
  INT --> LB1
  REP --> PAL
  DISC2 --> G1
  PAL -->|"讲解例题"| G1
  G1 --> LB2
  AFF --> COMF
  COMF -->|"重讲更小台阶或给能赢的题"| PAL
  RWD --> POL
  W5 --> TRI

  %% ---- 学研融合 ----
  W5 -->|"讲到可疑结论"| F1
  F1 --> W1
  F1 -->|"变成学生任务"| PAL
  F2 --> V0
  W1 --> F3
  F3 -->|"简化版入课程"| P4
  LB3 --> F4
  F4 --> W1
  F4 -->|"学生参与找错"| PAL
  F5 --> P12
  V7 --> F5

  %% ---- 查证 ----
  V0 --> V1 --> V2 --> V3 --> V4
  V6 -.-> V0
  V1 & V4 --> V5
  V5 --> V7
  V7 --> VA
  VA ==> F4
  V7 --> G2
  V7 -->|"不通过"| V8
  V7 -->|"服务不可用"| V9
  V8 -.->|"缺陷单回Lead决定怎么补"| ROUND
  V9 --> AS6
  W6 --> V0
  VA -->|"写账本即抛错 常驻断言"| G3

  %% ---- 账本 ----
  PAL -->|"观测"| G3
  G3 --> LB1 & LB3
  LB4 --> G3
  LB1 --> FS & KT & CAL
  CAL --> LB1
  LB3 --> BR
  KT --> BR
  FS --> BR
  BR -->|"简报"| L0
  BR -.->|"顾问信号可否决"| TRI
  BR --> P2 & P3

  %% ---- 快照与事实 ----
  W1 & W2 & W3 & W4 --> SNAP[("文献与代码快照 签名 owner隔离 不可变")]
  SNAP --> F4
  W7 -.-> MEM
  CT ==> F5
  ROUND ==> F2
  AS1 ==> F3
  G2 ==> F1
  F1 & F2 & F3 & F4 --> BR
  F1 & F4 & F5 --> MET
  F5 --> P12
  V7 --> P12
  MET --> Z4

  %% ---- 进化 ----
  F5 & F4 & F2 --> Z1
  Z1 --> Z2 --> Z3 --> G4
  G4 --> Z4 --> Z5 --> Z7
  Z2 -.->|"低置信"| V8
  Z7 -->|"发布skill与参数"| SKL
  Z7 -->|"经验卡"| EXP
  Z6 -.->|"拆死规定"| RUB
  Z5 -->|"回滚不回退事实层"| F1

  %% ---- 巡检 ----
  F1 --> IN1
  F4 --> IN2
  F5 --> IN3
  LB1 --> IN4
  IN1 & IN2 & IN3 & IN4 --> IN5
  IN5 --> Z3
  IN5 --> P11
  Q3 --> IN5
  Q4 --> IN2

  %% ---- 团队与Region ----
  W8 --> A5
  A5 -->|"黑板论断共享 过来源打标"| V0
  A6 -->|"上行打标并入registry"| F3
  A6 -->|"下行learnerBrief摘要 不给原始账本"| L0

  %% ---- 治理 ----
  Q1 --> L0
  Q1 --> V0
  Q2 --> MCP & SKL
  Q3 --> BM & GW
  Q3 --> Q4
  Q5 --> Q3
  Q4 --> F1

  class G1,G2,G3,G4,TOPO,PF,V0,V3,V5,V6,V8,V9,VA,DISC2,IN5,Z4,Z5,Z6,Q3,Q5,GW hard
  class L0,SP,ROUND,FALLBK,DIVERGE,W1,W2,W3,W4,W5,W8,W9,CT,AS1,AS2,AS4,HY,DISC,DIR,PAL,TRI,POL,CON,RUB,COMF soft
  class CI,MEM,SNAP,LB1,LB2,LB3,LB4,F1,F2,F3,F4,F5,Z7 store
  class GB,GG,GV,GL,GM,GF,GZ,F1,F2,F3,F4,F5,FUSE,REGEN,SEND,MET,IN4,LB4 new
  class REG,RB,SANDB,STYLE,GB,GG,GV,GL,GM ui
```

> 呈现层这次每个面都有两条边：`BR → P*`（投影进来）与 `P* -.-> A*`（观测写回）。截图里那条横带之所以像孤岛，就是因为原来只有前者。

---

## 8. 实现进度（对着图打勾，不写虚的）

| 状态 | 图上的节点 | 落在哪 |
|---|---|---|
| ✅ 已实现并测过 | `G1` 披露账本 + 跨轮累计 + `LB2` | 新增 `functions/disclosure.mjs`；`plan.disclosure` 向后兼容；`applyMasteryAttempt` 记录并在超阈值置 `withhold`；`/api/teach/lesson` 真剥答案（`withholdSolutions`）；事件 `disclosure.blocked` |
| ✅ | `G3` 状态自验 | `plan.mjs:verifyStateUpdate`，不变量不满足就整笔拒写并回 `stateRejected`（结构化反馈，不是 500） |
| ✅ | `CAP` 能力索引 / `HY` 混合召回 / `DIR` 常驻小目录 / `DISC` 缺口发现 / `MCP` 变更治理 / `SKL` 规范校验 / `NEG` 负样本 | 新增 `functions/capability-index.mjs`；新路由 `/api/capabilities`（云端 + 本地，已进关键路由门禁）；`agent-runtime.executeTool` 的关键词 `includes` 换成同一套 BM25 打分 |
| ✅ | `LB1` 四账本非空（v6.13.0） | 客户端 meta 透传 + 服务端降级规则 + `learning.observation` 事件 |
| ✅ | 自治区崩溃根因（v6.13.0） | `server/index.js` 云端前缀与 region 接口分流；`/region/api/health`；`region-manifest.json` 指纹与自检；`RegionView` 看门狗与降级面板 |
| ✅ | 审计门禁扩展 | `dev/audit.mjs` 新增三套纯函数测试、`/api/capabilities` 纳入双运行时关键路由、测试摘要改为通过/失败数 |
| ⏳ 未动 | `SP/PF/TOPO/CT` 委派、spec 预演、拓扑分层、回传契约 | 需先放开 `maxToolRounds` 并新增 `supervisor.mjs`（下一片） |
| ✅ v6.15.0 | `SP/PF/TOPO/CT/DIVERGE` 委派主干 + `BM` 预算档 | 新增 `functions/supervisor.mjs`（规格校验、预演告警、拓扑分层与环拒、扇出上限、回传逐项验收、分歧检测、预算档表）与 `functions/delegation.mjs`（云端/本地共用编排，只注入各自 runner）；新路由 `/api/supervisor/plan`、`/api/supervisor/dispatch`（双运行时同序同结果，已进关键路由门禁）；事件 `delegation.planned/dispatched/incomplete/divergence`。harness 实测发现并修掉一个真问题：规划模型失败原本冒 500，现在如实降级且不编造计划 |
| ✅ v6.17.0 | `GEN` 纯生成：删内置与兜底 | `buildLessonFallback` 改为如实降级（`source:degraded` + 原因 + 引用学习者库里真实材料 + 可重试，不再拼一整节假课）；`ensureModalities` 只做结构整理（补元信息、控块数、实验前置），不再凭空塞 sim/game/diagram/quiz/plan_tasks/video_suggestion；CLT 不再强制替换模型的 sim，概率/经济课不再强制补内置游戏；`validateLesson.ok` 改为「有结论 + ≥3 块 + 有主动回忆或例子」，其余 13 项清单降为 `advisory`；`qualityOf` 去掉 formula+steps+experiment 硬门；顺带清掉 34 个只服务于内置内容的死函数（lesson.mjs 2700→2142 行）。`dev/lesson-test.mjs` 按新契约改写 10 条断言，并把旧内置课导出为 `dev/fixtures/legacy-lessons.json` 仅作结构校验样本，产品代码不再生产它 |
| ✅ v6.16.0 | `GUI` 现场生成块 + 沙箱 + 视觉纪律；`BM` 预算档接进聊天主链 | `ui-protocol` 新增 `code` 块（`kind: html|svg|mermaid`）：必须有图注、24k 上限、外部脚本只允许四个公共 CDN、拒绝宿主存储/父窗口/顶层跳转/剪贴板/serviceWorker；前端 `blocks/CodeBlock.jsx` 用 `srcdoc + sandbox="allow-scripts allow-popups allow-forms"`（**不给 allow-same-origin**，因此 CDN 未加 SRI 的影响面被限制在不透明源里），带尺寸回报、错误回喂、「让 AI 重写这段代码」与 `COISLE.send` 回注对话；`UI_MODEL_PROTOCOL` 写入视觉纪律（CSS 变量、字重 400/500、流式禁渐变阴影、每图必有图注与来源）；lesson 的章节块类型允许 `code`；聊天 agent 回合的 `maxToolRounds` 改为按预算档（standard 与旧的 3 轮等价），并把能力目录摘要（60s 缓存）注入系统提示 |
| ⏳ 未动 | `FUSE` 学研融合、`INSPECT` 巡检、`EVO` 受控进化、`AFF/COMF` 情绪层 | 对应 S15 / S7 / S7 / S6 |

当前验证（v6.17.0）：`node dev/audit.mjs` 除「仓库同步」（本地有未推送提交，推送需你批准）外全绿；接口与调度 291/291、能力索引与披露 11、委派编排 15、生成式界面协议 8、自治区契约 6、课程 38+31、UI 协议 26。本地模式实测：`/api/supervisor/plan` 空目标 400 `NO_GOAL`、`/api/supervisor/dispatch` 缺验收项 400 `NO_ACCEPTANCE`、成环 400 `DELEGATION_CYCLE`，云端前缀 `/functions/v1/app/...` 同样命中。

---

## 9. 并行推进结果（v6.18.0，四路 agent + 我本人）

| 图上节点 | 状态 | 落在哪 |
|---|---|---|
| `GW` 网关全局闸门 | ✅ | `functions/gateway.mjs`（站点并发、站点/用户每分钟扇出、TTL 兜底回收、**超限降档而不是拒绝**）；接入 `/api/supervisor/dispatch` 双运行时；事件 `gateway.throttled`；11 项纯函数测试 |
| `ASSEM` 组装层 | ✅ | `functions/assembly.mjs`：证据分级 L0–L3 + `truncatedAt`（**被截断的证据不得作唯一支撑**）、按节只允许引已登记 evidenceId、`extractFactAtoms` + `verifyCitationConservation`（新原子无戳即降级为推论）、`mergeConflicts` 并列不平均按 evidenceId 去重、缺证 `canDeliver=false`；路由 `/api/assembly/draft`（双运行时）；16 项测试 |
| `INSPECT` 站长巡检 | ✅ | `functions/inspect.mjs`：健康/一致性/成本扇出/链路完整性四类 13 项确定性检查（含**兜底内容残留扫描**、facets 空列率、无戳主张、孤立产物、localStorage 孤岛），proposals 一律 `humanApprovalRequired`；路由 `/api/admin/inspect` 复用既有 admin 门禁；21 项测试 |
| `AFF/COMF` 情绪与节奏 | ✅ | `functions/affect.mjs`：行为信号推断（回删/停顿/连错/时长/时段/专注），文本线索只算弱证据；`shouldSoothe` 每课打扰上限 2 + 冷却 + 拒绝后静默；`nextComfortMove` **认知动作不可能为空**；`musicOffer.autoPlay` 恒 false 且文案明示证据不稳；`affectLedgerEntry.countsForMastery` 恒 false。director 新增 `soothe/offer_break/offer_music` 三个动作与成本，`/api/director/decide` 双运行时返回 affect 回执；18 项测试 |
| `FUSE` 学研融合 | ✅ | `functions/fusion.mjs`：`researchSidequest`（spec 无验收项就造不出任务）、`judgeArgument`（最高档只到 `argument_complete`，医药/法律/越界措辞/来源不足一律转人工）、`teachBackFromResearch`（conflicted 永远标「有争议」，`settled` 恒 false）、`gapToQuestion`（预算感知打分，无时钟可复现）、`evidenceTierForLearners`；5 条 `/api/fusion/*` 路由双运行时；19 项测试 |
| 治理缺口（本轮发现并修） | ✅ | **审计原先只跑 11 个测试文件，仓库里其实有 91 个**——现在 `dev/audit.mjs` 全量扫描 `dev/*-test.mjs`：91 个文件 / 749 断言 / 0 失败，总耗时约 85 秒 |

### 本轮暴露并修掉的真实回归（不是我改坏了，是旧测试锁着旧契约）
- `mastery-test`：客户端镜像以前**没有**跨天才算掌握的规则（云端有），所以同日刷 3 次就能解锁——这是本地/云端不同构的真 bug。现在客户端与云端同口径，测试改为跨两天，并新增「同日刷次数不解锁」的断言。
- `mastery-test`：facets 现在随每次写入即时重算（以前滞后一次），断言同步更新。
- `frontend-regressions`：源码级守卫锁的是三参数 `recordMastery(...)`，改为断言 meta 必须透传。
- `ledger-regression`：两条断言依赖「代码造视频建议 / 兜底课自带前后测」，改为断言**不再造**、且模型给的前后端块不泄漏正确项。

### 已知残留（诚实列出）
- 未授权访问管理端点：云端返回 404（不可区分），本地返回 401。行为一致（都拒绝），状态码不一致，属于既有本地 admin 块的风格，需要单独立项统一。
  —— 更正（v6.21.0）：两端已统一到 404 `not_found`。
- `search_video` 仍未接：Bilibili 搜索需 wbi 签名，未经实测不接入。
  —— 更正（v6.21.0 起已接，v6.26.0 复验）：`/x/web-interface/search/all/v2` 在无 cookie、无 wbi 签名时
  确实返回真实 bvid；高频会退化成只有 `v_voucher` 的空壳，因此命中失败只给搜索页、绝不编造 id。
  复验已机械化：`npm run video:check`（`dev/video-live-check.mjs`），退出码区分
  `live_ok` / `degraded` / `network_unavailable`，结果落 `data/video-livecheck.json`。
- `EVO` 受控进化闭环、`GUI` 的 `read_me`/`render_block` 双工具、`REG` zod 区块注册表、`S8` 导图/宫殿服务端化：尚未开始。
  —— 更正：这四项都已落地（v6.19–v6.25：注册表与双工具、EVO 闭环与离线评测台、
  导图/宫殿/阅读/画布场景全部服务端化 + 离线补传）。注册表用的是自研契约而非 zod，
  为了让云端与本地共用同一份实现、不额外拖进一个依赖。

| `GUI` 双工具 + 区块注册表 | ✅ v6.19.0 | 新增 `functions/block-registry.mjs`：每个块类型的**排版跨度、成本、图注/来源是否必需、对应设计规范模块**收成一份元数据；`registryProtocol()` 由注册表**生成模型提示词清单**（提示词与校验器同源，不可能再漂移）；`readMe(modules)` 渐进披露设计规范（layout/chart/diagram/sim/game/code/style）；`validateBlock`/`enforceRegistry` 给出精确拒绝原因（`caption_required`/`evidence_required`/`unknown_type`）并降级为文字，**代码块降级时不把源码吐给用户**；`RENDER_TOOL_PROTOCOL` 写清 `read_me` → `render_block` 的顺序与「一次最多两个满宽交互块」。前端 `app/src/lib/block-registry.js` re-export，`UiDocument.jsx` 渲染前统一过注册表；新路由 `/api/ui/read-me` 双运行时并进入关键路由门禁。测试 12 项，接口 301/301，全量回归 92 文件 / 761 断言 / 0 失败 |

| `EVO` 受控进化闭环 | ✅ v6.20.0 | 新增 `functions/evolution.mjs`：`attributeFailures` 按层归因（retrieval/tool/prompt/workflow/render/verification），**置信度 <0.5 一律转人工打标不出提案**；`editBudget(round)=⌈4/轮次⌉` 编辑预算退火（一次改十处等于没测）；`proposeEdits` 只允许六个外围面（skill_markdown/tool_description/retrieval_params/palette_cost/action_prior/prompt_template），并把 signals 的既有改进提案并入同一谱系；`screenCandidate` 拒绝触碰受保护核心（verifier、评测集、留出集、权限、密钥、计费、四道硬门本身）；`evaluateCandidate` 四道门槛：留出、OOD 保留、成本比、**相对结构基线的增益**（只涨在分布内判为过拟合，跟平台流程一样好判为拟合平台）；`canaryPlan` 影子→1%→10%→100% 且写明「回滚只回文本与参数，事实层不回退」；`sunsetVerdict` 要求两轮**不同评测集**一致才允许拆硬规则。路由 `/api/evolution`、`/evaluate`、`/approve` 双运行时；事件 `evolution.proposed/evaluated/released/rolled_back/sunset_reviewed`；测试 8 项、接口 306/306、全量 93 文件 / 769 断言 / 0 失败 |

## 10. v6.21.0 · FSRS-6 真替换半衰期、误解树晋级、视频检索、导图存储层、Region 内嵌

| 项 | 状态 | 说明 |
|---|---|---|
| `FS` FSRS-6 替换半衰期 | ✅ | 新增 `functions/fsrs.mjs`（DSR 三变量、19 项公开默认权重、`R=(1+FACTOR·t/S)^DECAY`、目标留存率反推间隔、SM-2 双向迁移）。**研究校正**：我原以为 FACTOR≈0.9127，查证后官方仓库无此值，按可核对值实现且指数取 `DECAY`（取 `-DECAY` 会让 R 随时间上升）。`mastery.mjs` 的概念保留率不再用写死的 120 天半衰期，改读 `record.fsrs`（缺字段按等价半衰期迁移）；`cards.mjs` 复习后写 `srs.fsrs` 并用目标留存率反推 `due`，SM-2 字段全部保留兼容旧前端。`fitParameters` 诚实返回 `calibrated:false`，不假装有训练 |
| `LB3` 误解树规则确认晋级 | ✅ | 新增 `functions/misconception.mjs`：模型只能提议 `candidate`；晋级要**规则签名命中或第二次独立观测**（异题 + 异 requestId + 间隔 ≥10 分钟）；消解要**迁移题 + 延迟重测双证据且不同题不同提交、间隔 ≥20 小时**；`resolved` 再犯 `reopen` 保留历史。`plan.mjs` 接入 propose/promote/resolve，`violationsFor + remedyFor` 随 `/api/mastery/attempt` 返回，反馈由违规集合现算而不是套模板 |
| `GV` search_video | ✅ 已实测 | 实测 B 站 `search/all/v2` 在无 cookie、无 wbi 时返回真实 bvid；高频会退化成只有 `v_voucher` 的风控空壳。`functions/video-search.mjs` 因此规定：只接受形状合法的 bvid、命中风控/空结果一律 `degraded` 并只给搜索页、**禁止编造 id**；带缓存与超时。注册为工具 `search_video` 并注入两条运行时的工具循环，`/api/media/video/search` 双运行时 |
| `GM` 导图服务端化（存储层） | ✅ 一半 | 新增 `functions/mindmaps.mjs` + `mindmap_library`/`mindmap_docs` 两个文档键 + `/api/mindmaps`、`/api/mindmaps/library`、`/api/mindmap/<id>`（GET/PUT/DELETE）双运行时；单份 260KB、总量 1.8MB、40 份上限，**超限明确拒绝并返回淘汰名单**（不静默丢数据），事件 `mindmap.saved/evicted`。**前端仍写 localStorage，尚未切换**：这是下一步 S8b，不做完就不算「孤岛清零」 |
| `A6` Region 深度内嵌 | ✅ | 下行增加 `learnerBrief`（只取服务端投影摘要，原始账本不进沙箱）；上行内容改为先调 `/api/region/artifact` 登记成**有版本、来源标 region、标记 untrusted** 的产物再交聊天；新窗口链接带上 `?local` 参数 |
| `admin` 状态码统一 | ✅ | 本地管理端未授权由 401/403 改为与云端一致的 **404 not_found**（不暴露管理面存在），`site-admin-test` 5/5 仍通过 |

验证：接口与调度 316/316；全量回归 **97 个测试文件 / 838 断言 / 0 失败**；18 条关键路由双运行时；构建 ✓；版本 6.21.0。

## 11. v6.22.0 · S8b：导图前端真的切到云端（孤岛清零这一步做完了）

- `functions/mindmaps.mjs` 加 `upsertLibraryBatch`，`/api/mindmaps/library` 支持一次传整份目录（避免 N 次往返），双运行时。
- `app/src/views/mindmap/doc-library.js` 加云同步层，**不改既有同步调用点**：
  - 本地 localStorage 仍是即时缓存——切文档、渲染不等网络，UX 不变；
  - `saveDocBody` / `saveLibrary` 写缓存后自动排队上传（1.2s 去抖）；
  - `pullFromCloud()` 打开时拉一次：云端更新覆盖本地、本地独有保留并排队补传、**云端为空而本地有内容时整份迁移上去**（一次性，之后以云端为准）；
  - 队列持久化在 `coisle.mindmap.sync.v1`，离线时保留、`online` 事件自动补传；失败**不假装已同步**，状态标 `offline` 并带原因。
- `MindMapView` 订阅同步状态，工具条加「已同步 / 待传 N / 离线待传」徽标（`aria-live`），迁移成功给一次 toast。
- 实测（本地起服务）：保存 → 目录出现条目 → 批量目录写入 → 读回正文 → 删除，五步全通；`excalidraw` 与 `free` 场景仍走各自 canvas 存储，是下一步要并入同一目录的对象。
- 审计：接口 317/317、全量回归 97 文件 / 838 断言 / 0 失败、构建 ✓、版本 6.22.0。

## 12. v6.23.0 · 三块孤岛全部并入云端（画布 / 活动表现 / 知栖布局）

| 项 | 状态 | 说明 |
|---|---|---|
| Excalidraw 与自由画布并入同一目录与同步层 | ✅ | `doc-library.js` 新增场景层：`SCENE_KEYS` **直接沿用旧的两个 localStorage 键**（不迁移就不可能丢用户已有画布），`loadScene/saveScene/pullScene` 复用导图那套「本地即时缓存 + 云端事实源 + 离线补传」；两个画布组件的读写全部改走场景层，打开时先 `pullScene` 再渲染。`flushMindmapQueue` 增加**超大场景明确跳过**（图片多的白板可能超过单份上限，无限重试只会一直撞墙），跳过时状态标 `skipped` 并说明原因，本地缓存仍完整，不假装已同步 |
| `LB4` 活动表现写回账本 | ✅ | 新增 `functions/performance.mjs` + `/api/learning/activity`（双运行时）。按证据强度分层，**不放宽**：未绑定概念的活动只记参与度；**只看视频永远不算掌握证据**（没有回忆行为），只记 `engagement.watched`；游戏/实验默认算即时表现，只有生成方明确标 `transfer` 且达通过线才算迁移证据，标了但没过线降级为 immediate 且记为答错；`delayed` 同理。记账仍走 `applyMasteryAttempt` 的校验与降级规则，因此 `violations/remedy/downgrades` 一并返回 |
| 宫殿（知栖）布局上云 | ✅ | `/api/palace/layout` GET/PUT（双运行时），cells 上限 4000、超过 1MB 明确拒绝；`store.js` 的 `persist` 去抖上云、`pullPalaceLayout` 在首次进入时对齐一次——**远端更新且本地没摆过东西才套用**，绝不覆盖用户刚摆好的房间 |
| 阅读器进度 | ⏳ 未做 | EPUB 进度仍在本地，需要与 palace entries 一并处理，下一片 |

验证：接口与调度 **323/323**；全量回归 **98 个测试文件 / 850 断言 / 0 失败**；前端构建 ✓；版本三处 6.23.0。审计唯一 FAIL 仍是「仓库同步」= 未推送。

## 14. v6.24.0 · 阅读器与房间对话上云（最后一块本地孤岛）

| 项 | 状态 | 说明 |
|---|---|---|
| EPUB 进度 | ✅ | `functions/reading.mjs` + `/api/reading`（双运行时，GET/PUT 逐键合并）；`app/src/lib/reading.js` 保持本地即时读写，翻页时 `pushProgress` 去抖上云，打开书前先 `pullReading()` 再定位 |
| 阅读偏好（字号/主题） | ✅ | 与进度同一份文档；**语义修正见下** |
| 房间内对话 | ✅ | `Room.jsx` 读写走 `roomChatMessages/pushRoomChat`，每间限 40 条；总量超限时**先砍最旧房间对话，进度与偏好必须保住** |

### 合并语义上的一处真 bug（harness 抓到并修了）

第一版把非法或缺失的偏好归一化成默认值（`fontSize: 100 / theme: 'paper'`），于是「用户没设过」和「用户设成了默认值」**不可区分**：一次带非法值的写入会产出全默认的对象，合并时因为时间戳更新而**把用户已设好的 120/night 抹平**。改成：

- 非法或缺失一律记 `null`；
- 合并只覆盖非 `null` 字段（`b.prefs.fontSize ?? a.prefs.fontSize`）；
- 消费者通过 `effectivePrefs()` 拿生效值（null 才落默认）。

中途我还写错过两次：`present` 标记试图区分「没设过」，但默认值本身合法，二次归一化后仍判成已设——这条路不通，才换成 null 语义；另一次批量替换把 `continue` 塞进非循环的 catch、以及重复花括号，都被构建与 `node --check` 抓出来。

验证：接口 **331/331**、全量回归 **99 文件 / 861 断言 / 0 失败**、19 条关键路由双运行时、构建 ✓、版本 6.24.0。审计唯一 FAIL 仍是「仓库同步」= 未推送。

## 15. v6.25.0 · S18 EVO 评测台真的跑起来了（不再接受喂进来的分数）

新增 `functions/evaluation.mjs`，把「提案说变好了」变成可复现计算：

- **案例来源**：只认 `learning.observation` / `answer.graded` 里带概念与结果的记录，其它事件不进评测集。
- **留出集按案例 id 判**（提案证据真用过的那些才算分布内）；**OOD 按分布签名判**（面 × 题类 × 概念桶在提案证据里没出现过）——随机换一批同分布样本不算 OOD。
- **结构基线**：照平台原来的选择走（日志里的 chosenAction，缺失时取该签名下的众数），并如实报覆盖度。
- **反事实准确率只在「日志里确实选过这个动作」的案例上算**。第一版把不可比案例也计入分母，结果任何策略都被稀释成 0.5——这是真 bug，被自己的测试抓到并修正。
- **罕见转移单独统计**（频次 ≤ max(2, n/50) 的签名），不被高频案例平均掉。
- **覆盖不足就判 insufficient**：`evaluable` 太少或覆盖 <0.15 时明确返回 `insufficient_data` 并说明「只能算候选，不能当发布依据」。
- **Judge 校准**：与人工标注的一致率 + Brier + 假阳性计数，不过关就写明「只能人工判，不能让自动分数驱动发布」。
- **接线**：`/api/evolution/evaluate` 现在在没有显式分数时**自己从事件流算**（`evaluation` 字段回传全过程），显式给分数仍然支持（并标注来源）；事件 `evaluation.completed`。

动作先验也按研究结论修正：受助后仍答错且掌握度 <0.45 → 先补概念（explain），掌握度高 → 不再重复讲解；受助答错但掌握度中等 → 继续用练习验证。

验证：evaluation 单测 12/12；接口与调度 **333/333**；全量回归 100 文件；版本 6.25.0。

## 16. v6.26.0 · S10/S12/S13/S17/S19：把"有模块"变成"在链路上"

这一轮的主线不是加能力，是把已经写完但没人调的能力接上，并修掉接线时暴露的假信号。

**S13 查证隔离接上入口。** `functions/verifier.mjs` 早就有 Proxy + WeakMap 的结构隔离，
但没有任何路由调用它——等于"verifier 写账本必抛错"这条判据只在单测里成立。
现在 `/api/verify/claim-package`（双运行时）会：只把白名单字段送进 `createVerifierContext`；
生成者字段（draft/reasoning/…）只登记**字段名**、内容一个字节都不进上下文
（`audit.requestGeneratorFields`）；三轮核验用请求侧来源副本读到正文，落库的戳仍不含正文；
越界写句柄抛 `VERIFIER_WRITE_DENIED` 并显形成 `verifier.write_denied` 事件，不再静默 500。

**S12 块级重生成有了生产者。** 会话保存口现在跑 `conversationRegen()`
（取块与判定都收进 `functions/atom-diff.mjs`，云端/本地共用一份）：只改配色布局措辞 → 沿用旧戳；
新增事实原子、换来源、换进必须挂来源的载体 → 一律重查；只删不加 → 记 `atoms_removed` +
`reviewRequired`（防止删掉不利证据后冒充干净）。事件 `ui.regen.stamps_reused|needs_reverify|blocked`。

**S17 三个面的第二条边。** `functions/observation.mjs` + `/api/learning/observation` +
`app/src/lib/observation.js`：画布连线采纳/驳回、种子采纳/丢弃、工作流单步结果统一写回观测文档，
再复用 `/api/mastery/attempt` 同一套 `applyMasteryAttempt`——降级、状态自验、误解与披露账本仍只有一个入口。
`/api/learning/trace` 给学习侧一个只读投影（按面/按概念）。

**S10 内置内容真的下线了。** 上一版把内置游戏目录降级成"只渲染历史文档"的规则写进了
`ui-protocol`，但**没有任何调用方传 `generatedFirst`**——开关是死的。这轮接上：
分节归一化、重写、补块、短讲、聊天 `parseUiDocument` 五条生成路径全部走生成语义；
`lesson-prompt` 不再教模型"经济学用 market_shop、概率用 plinko"（那才是每节课长一样的源头）；
前端 `attachVisualFallback` 不再本地编造 matching 小游戏，改成「让 AI 现写一局」的追问动作
（`agent-actions.start_game/start_lab`）。已落库的旧课程照旧能玩——兼容红线没破。

**S19 证据抽屉有了读侧。** `functions/evidence-trace.mjs`（纯函数）把
论断 → 来源（含 tier/truncatedAt）→ 戳（含签名自洽性）→ 决策回放收成一条链，
限流是不存状态的固定窗口；`/api/evidence/trace` 双运行时，超限返回可见降级而不是抛错。
前端 `EvidenceDrawer.jsx` 分四段展示，缺什么单列一段；块级动作行「看证据 / 重生成这一块」
只在传了回调时渲染，重生成复用既有 `send()`，要求模型保持块 id 与 type 不变。

**接线期间修掉的真错（都由实跑暴露，不是推测）：**
- 先归一再验签 → 合法戳被判成"签名链断裂"；改成对原始行验签。
- 戳里的来源读不出层级也不进抽屉（显示"挂了 0 个来源"）；现在 tier 接受 tier/level，按 URL 去重。
- 本地缺 `/api/supervisor/thread` 分支（云端已加，红线级漏项）；补齐后本地才和大总管记录一致。
- `ensureModalities` 第二轮归一化会把第一轮丢弃记录抹平 → 缺口跨阶段继承，降级课程也带着缺口走。

**门禁。** `dev/audit.mjs` 新增四条「已接线」检查（只看模块存在不算过）；
CRITICAL_ROUTES 从 19 条涨到 26 条；harness 涨到 376 条（含连打 26 次必须看见限流降级）。
当前：全量回归 105 文件 / 980 断言 / 0 失败，构建 ✓，唯一 FAIL 仍是"仓库同步"= 未推送。

**接线之后仍开着的一项：**
`search_video` 的结果需要周期性对 B 站风控做在线复验（命中过再判可信，不能只信一次实测快照）；
本轮配额耗尽，无法在线跑复验，因此 `video-search` 的可信度目前仍以最后一次实测为准。

## 17. v6.26.0 追加 · 自动盖戳：把"点复核才有链"改成"交付即有链"

第 16 节记的第一条未闭合项已闭合。上一版戳只有抽屉里"复核"这一个生产者，没人点就永远是
`sources_only`。现在 `/api/assembly/draft` 组装完成后自动过核验：

- `functions/evidence-trace.mjs` 新增 `autoVerifyPlan` / `runAutoVerify`（纯函数）：
  已过戳的论断跳过（幂等）；没有来源正文的标 `no_source_text` 而不是硬造一条"查过了"；
  每份草稿最多 6 条，超出记 `over_cap`；核验实现由调用方注入，本模块不耦合 `adversarialVerify`。
- 双运行时同构（`routes.mjs` 与 `handleAssembly` 共用同一份纯函数）；戳并进 `result.stamps`，
  顺带成为块级重生成的旧戳来源。事件 `verification.stamped`（`via=assembly.auto`），
  整批无来源时落 `verification.failed`——让站长看得见"这一稿根本没得查"。
- 刻意的取舍：**查不过也落戳**。单来源过不了「独立来源一致性」，于是抽屉显示
  `verified_failed` 而不是 `sources_only`——"查过没过"和"根本没查"必须是两种状态，
  否则自动化只是给空面换了个说法。

实测：`autoVerify.stamped=1 / passed=0`，戳签名自洽，抽屉回 `verified_failed`；
`dev/evidence-trace-test` 21/21、`assembly-test` 16/16、harness 378/378、
全量回归 105 文件 / 986 断言 / 0 失败；门禁新增"交付前自动盖戳已接线"。

## 18. v6.26.0 · 自治区"一直有问题"的总根源，以及握手为什么改成电平的

**总根源（e893a37）**：`vite build` 的 `emptyOutDir` 清空整个 `app/dist`，
而自治区产物是被 `dev/region-sync.mjs` 放进 `app/dist/region` 的。
于是**任何一次前端构建之后，自治区必然坏**——这解释了之前所有"修好又坏"。
排查证据链：应用内标签停在「等待加载/桥未响应」→ 进 iframe 看它的 document：
`script` 数量 0、head 69 字节、title 空 → 回头查磁盘：`app/dist/region/index.html` 不存在
→ 复现：同步好 → `npm run build` → 又没了。
RegionView 那句"产物未部署（404）：需要构建后运行 node dev/region-sync.mjs"一直是对的，
只是没人会在每次构建后手动跑它。现在 `app/package.json` 有 `postbuild` 自动补跑，
同步脚本记录源指纹（文件数:总字节:最新 mtime）并写进清单，源没变就跳过。

**握手改成电平式（本轮）**：沙箱的 `coisle:ready` 原来只在 load 时发一次。
宿主的 message 监听可能挂得比它晚，那一次就永久丢了，表现是
"界面明明跑着却判成桥未响应"，用户只能手动点重载。现在：

- 宿主在未就绪期间每 1.2 秒主动 `coisle:ping`（上限 12 次），沙箱收到就重播 ready；
- 宿主同时检查 iframe 文档：连 `script` 都没有说明停在旧的坏文档上
  （构建清空产物后就会出现），自动有限重载一次，不把恢复动作推给用户；
- 实测：进入专家团标签 4 秒内直接「桥已连接」，iframe `src` 里没有重载参数
  ——说明是握手自己补上的，不是靠重载。

**嵌入面调度接入浏览器**：`app/src/lib/embed-schedule.js` 提供
`ensureEmbedSlot / holdEmbedSlot / releaseEmbedSlot / useEmbedSlot`。
两条刻意的取舍写在了文件头注释里：
1) 引用归零**不**上报 release——React 严格模式与路由切换会产生 卸载→再挂载 的中间态，
按归零还额度会出现"界面开着、服务端额度已还"的假账；只在 `pagehide` 还，
没还上的由服务端 3 分钟 TTL 兜底。
2) 问不到调度层时按放行处理并说明原因——可用性判断不能变成新的故障源。
`BrowserView.openUrl` 加载外部页面前先要额度，批不下来就在标签页里写清原因与倒计时，
不静默转圈、也不把已开着的页面顶掉。

**仍未验证的（不粉饰）**：
- 浏览器面的额度门只在接口层与单测/harness 验过（放行、复用、并发满、释放、未知面拒绝），
  这轮没在浏览器里点开一个真实外部页面走一遍；
- 云端"重连式 event-stream"验证的是本地 HTTP 响应形状，部署后的真实行为要上线后才能确认；
- 抽屉与自治区的像素级观感仍受内嵌浏览器面板可见性限制，部分结论来自 DOM 结构与命中测试。

## 19. 更正：云上自治区实时通道**没有**被修好（以及为什么我之前判断错了）

上一条提交的标题写着"云上实时判死…修掉"。部署后实测证明这句话不成立，在此更正。

**我错在哪**：我根据上游 `websocket-events.ts` 的源码（非 loopback 主机优先试 WebSocket）
推断"云上走的是 WS，所以 SSE 改动无关"。但打包产物里那个守卫被编译成了
`... && !0 && ...`（恒 false），**这个构建根本不走 WebSocket**。
结论：我从源码推断了一个被打包器消掉的行为，属于"读代码得出的结论没跟产物对账"。

**实测到的事实（云上，登录后在页面内计时）**：
- `/functions/v1/app/region/api/events?window=1&frames=thread&screens=off`
  返回 200、`content-type: text/event-stream`；
- 分块是**增量到达**的：首块 748ms，之后每约 5 秒一块（748 / 5731 / 10740 / 15745 / 20746 / 25745 / 30766 ms）；
  也就是说 ping 心跳确实送到了，不是被平台整包缓冲。
- 但界面仍然显示「仍然无法连接。请检查网络连接、登录状态，以及针对此网站的广告或跟踪拦截器」。

**这条提示真正的驱动方式**（`src/components/LiveConnectionStrip.tsx`）：
它由外部传入的 `connected` 布尔值驱动，`connected` 为假时挂三个计时器：
4 秒 → 探一次会话端点、4 秒 → `late`、**20 秒 → `help`**（就是那句"请检查网络/拦截器"）。
所以问题不是"收不到 ping"，而是**上游 store 里的 `connected` 一直没被置真**。
而 `live-events.ts` 里把 `livePhaseNow = "open"` 与 `handlers.onOpen?.()` 写在了
`if (sourceIsSocket && !helloReceived)` 分支内——事件流路径下这条相位推进是否另有入口，
是我还没读完、也不能凭猜写进契约的部分。

**因此本轮已验证生效的与未验证的**：
- 已验证生效（有测试与实跑证据）：判活端点从"完全没实现"补成合法 event-stream；
  心跳从自创 `heartbeat` 改成上游显式识别的 `ping`（`isLivePing`）；
  hello 帧补上 `resumed:boolean` 与 `cursor:string`（上游对这两项有硬要求，缺一个整帧被丢）；
  SSE 帧之间补回空行分隔（缺了它第二帧不会被派发）；云端 held 时长拉到 50 秒。
  这些是正确性修复，不是可选项。
- 未验证生效：云上那条提示是否消失。**答案是没消失**。

**下一步（不靠猜的那条路）**：在 `live-events.ts` 里定位事件流路径下 `connected` 的赋值链
（`onOpen` / `livePhaseNow` / store 订阅到 `LiveConnectionStrip` 的 `connected` prop），
确认它期待的第一帧到底是 `hello`、`snapshot` 还是首个业务帧，再让 COISLE 的判活端点补上那一帧。
这需要读上游 3–4 个文件并配一次实测，是一次独立工作的量，不适合塞在本轮尾巴上做 half-done。

**另一件没做的事**：主聊天默认走"委派 → 并行 → 组装"这条链路（"讲授方式奇怪"的根因判断）
本轮完全没动，没有半成品留在树上。

## 20. 再更正：502 不是终局；未实现端点"不回答"才是下一层根因

上一轮我把云上实时失败归因于"平台不接受流式响应（502）"，并据此改回一次性返回完整
event-stream。部署后复验：**502 消失了**（`/region/api/events` 现在 200，首帧
`hello(resumed:false)` + `ping`，游标带 `id:` 行），但界面**仍然**显示「仍然无法连接」。
所以 502 是真的缺陷、已修好，但它不是那条提示的根因。我把它写成"真凶"是又一次过早结论。

继续查（同一页面内实测各端点）：

| 端点 | 云上结果 |
| --- | --- |
| `/region/api/bots?messages=200&tail=20` | 200 `{"bots":[]}`（之前那次 500 是冷启动抖动，不是稳定缺陷） |
| `/region/api/instances` | 200 `{"instances":[]}` |
| `/region/api/routines?since=1` | **500 `Function execution failed: InvalidWorkerResponse: event loop ended without a response`** |
| `/region/api/webhooks` | **同上 500** |
| `/region/api/events` | 200，帧格式正确 |

这条平台报错的含义很明确：**worker 处理完事件循环却没有产生任何响应**。
与本地表现完全对上：`curl /region/api/webhooks` 得到 `000`（进程存活、无异常日志、无响应）。
也就是说 `functions/region-api.mjs` 末尾那个"未实现端点如实返回 unavailable"的兜底，
在两条运行时里都没有真正答出来——它是一条**看起来存在、实际不生效**的兜底。

后果不是"少一个接口"这么简单：自治区界面对这两个端点每约 3 秒重试一轮
（网络日志里 `routines` / `webhooks` 反复出现），持续占用函数 worker；
在请求/响应式部署里，这足以让实时通道与快照读取抢不到执行窗口。
`LiveConnectionStrip` 的 `connected` 因此一直起不来，4 秒判 late、20 秒判 help。

**下一轮该做的（按证据排序，不再猜）**：
1. 让未实现端点**必须回答**：把兜底改成显式 `return respond(...)`/`return json(...)` 且加断言——
   harness 里加一条"任意未知 /region/api/* 必须拿到 200 unavailable，而不是无响应"，
   本地也加一条同样的检查（现在本地是静默 000，说明这条性质从来没被测过）。
2. 再回头看 `connected`：上游 `live-events.ts` 里事件流路径的 `onopen` 会置
   `livePhaseNow = "open"`，若第 1 步之后仍不通，就需要在浏览器里实测它的 EventSource
   到底有没有 open（这次要用能拦住构造函数的方式：在 iframe 创建前注入，而不是事后替换）。
3. 不要再把中间发现写成"真凶已修"。本轮我已经连着两次过早收口。

## 21. 主聊天委派链路：接线已通，但被教学意图路由挡在门外（实测）

部署后按真实提问走了一遍端到端（standard 档，问"为什么样本量越大，样本均值的分布越接近正态？"）：

1. 规划器契约修好后确实开始扇出——`/api/supervisor/plan` 返回
   `tasks:3`、`layers:[[3]]`（一路三层并行）、标题都是实的：
   「查中心极限定理的精确定义与适用边界」「用 R/Python 复现均值分布收敛」「构造 CLT 失效的实证反例」，
   并带回两条诚实告警：`UNKNOWN_TOOL: code_execute`、`SEMANTIC_RISK`（t3 目标与验收项词面不重叠）。
   耗时 20.3 秒。
2. 但同一条问题在界面上走的是**普通对话流**（站点公共 API · qwen-plus · 26.7 秒 · 5 步），
   没有出现"正在并行取证"，也没有课程占位消息。

结论：委派代码接在课程生成分支里（`wantsFullLesson`），而这道题没被路由判成教学意图。
所以"讲授方式奇怪"还剩最后一环，且它不是接线问题，是**判意问题**：
导演动作 `turnRoute.teach` 与 depthIntent 对"为什么…"这类解释型问题没有给出 teach。

下一轮该做的（按证据，不猜）：
- 用真实问题样本核对导演分类：为什么"为什么 X 成立"没被判成 teach；
- 二选一并实测：把解释型问题纳入课程链路，或者让委派也服务于普通问答链路
  （后者要避免把简单事实题也拖进 20 秒规划，需要按问题复杂度分档）。

已验证生效的部分（不是空谈）：预算档位现在 owner 作用域共用、刷新不丢；
dispatch 结果带 worker 的 taskTitle/summary/gaps，组装端不再只拿到几个布尔；
主聊天的委派与降级路径有 4 条源码级回归锁；规划 schema 要求 title 且 normalizeTask 保留它。

## 22. v6.27.0 · 自治区语言包裁剪，以及"机械改写把产物改崩"的两类真实事故

站长要求：自治区只保留中英文，其余语言直接走英文，然后把产物传上去。
裁剪本身很简单——上游 15 个 locale 块约 9.96 MB，全部是懒加载（`de:()=>C(()=>import("./de-xxx.js"),[])`），
删文件不改表项会让德语/泰语浏览器加载失败，所以必须同时改表；而各语言块结尾是 `export{e as default}`、
英文基础块是 `export{e}`，直接把别的语言指向英文块拿到的是 `undefined`，界面会变空文案，
因此要生成一个一行转发块 `locale-en-default-shim.js` 把英文字典按 default 再导出。

真正值得记下来的是过程里暴露的两类"构建成功、打开白屏"：

1. **正则没吃干净**：条目正则只匹配到 `import("./x.js")`，把原来的 `,[])` 留在原地，
   替换文本又补了一份，产出 `"de":()=>C(()=>import("./shim.js"),[]),[])`——语法错误，整块崩。
2. **改名撞出重复导出**：`posthog → disabledAnalytics` 这条全局改名，把 PostHog SDK 结尾的
   `export{Ie as PostHog, …, tc as PostHog}` 同时改掉，变成同一别名导出两次——又是语法错误，整块崩。

这两类都不是上游问题，是我这次改写引入的，而且入口指纹、路径扫描、双重斜杠自检**全都看不出来**。
所以补了两道闸：

- `dev/region-syntax-check.mjs`：用 `vm.SourceTextModule` 逐块 parse 产物（230 块约 0.7 秒），
  任何一块解析不过就退非零；
- `dev/region-sync.mjs` 在语言包裁剪之后跑它，不通过直接 `process.exit(1)`——
  宁可保留原产物，也绝不上传坏块。导出别名去重改成保留先绑定的那个，并计入改写报告。

实测结果（本地 8899，真实浏览器里跑的，不是推理）：
`app/dist/region` 20.90 MB / 330 文件（assets 20.77 MB），相对裁剪前释放 8.7 MB；
`node --experimental-vm-modules dev/region-syntax-check.mjs app/dist/region` → `checked=230 bad=0`；
打开 `/region/`：标题「CoisleRegion」、正文渲染出收件箱、无"此页面出错了"，
20 个块加载、modulepreload 全 200；在页面里动态 import 兜底块 → default 是 12537 键的对象，
中文块 `zh-DWpRweGA.js` 仍在（12311 键），保留 zh / zh-tw，14 种语言改指英文。
主站前端不受影响（315 文件 27.26 MB）。审计 1023 passed / 0 failed。

仍未解决（不粉饰）：`elk-IJKZMXRS-*.js` 引用的 `./elk-api.js`、`./elk-worker.min.js` 在**上游产物里就不存在**
（已比对 mybot/dist，同样缺 2 个），那是上游打包遗留，不是本次裁剪造成的；云上自治区实时通道依旧见 §19/§20。

## 23. v6.28.0 · 自治区"机器人用不了"是契约写错，讲授"没变化"是在给想象中的学生讲课

站长的原话是三件事：自治区压根没法用、讲授方式还是没变化（费劲/不直观/不生动/不共情）、
站长要能把自治区封禁掉（且巡检/修复/询问现在都不好）。这次先把证据挖干净再动手。

### 自治区：五处形状错误，没有一处是网络问题

读上游 mybot 的**源码契约**（不是猜产物），对 `functions/region-api.mjs` 逐条比对：

1. **bot 行缺 `threadId` / `messages`**。上游把 bot 当"带会话的行"渲染
   （`src/state/chat-snapshot.ts:23` 读 `bot.messages`，点开按 `bot.threadId` 拉整页）。
   我没给这两个字段 → 列表里有名字，点进去永远没有会话。threadId 现在由 id **确定性推导**
   （`thread_<id>`）：给随机值等于每次刷新换一条线程，历史当场消失。
2. **bot 行缺 `modelSelection`**。上游 `Bot` 接口里它是必填（`store.tsx:119+`），组件直接写
   `bot.modelSelection.instanceId`。缺了就抛 `Cannot read properties of undefined (reading 'instanceId')`
   → 整页变「此页面出错了」。**这个只在列表非空时发作**，所以之前一直"空着的时候看着正常"。
   顺带：`unread`、`title`、`avatarUrl`、`color`（必须是上游 `MAUS_COLORS` 之一）也补齐了。
3. **发消息的回执字段名是我编的**。上游 `store.tsx:2346` 只认 `{message, threadId}`；
   我回的是 `{messages:[{author,text,at:ISO}]}` → 响应收下、一条消息都不进状态，
   表现就是"发出去石沉大海"。`at` 也必须是**毫秒数**（`store.tsx:29` `at: number`）。
4. **事件流一帧消息都不投**。`/region/api/events` 以前只发 hello+ping。
   上游 `store.tsx:1199` 明确写着"POST 回执与 SSE 帧会赛跑，按 message.id 去重"——
   也就是说**补投是契约允许且需要的**，不投才是 bug。现在按消息自带的 `seq` 补投
   `{kind:"message",threadId,message}`，SSE 的 `id:` 行就是那个 seq。
   顺手修掉一个自己埋的雷：`normalizeThreadsDoc` 以前每次读都重新编号 seq，
   游标越追越远，客户端下次 `since` 回来永远大于所有 seq → 补投恒为空。改成**保留已有 seq**，并上了幂等锁。
5. **会话回执形状错**。上游 `src/lib/session.ts:76` 只认 `{kind:"session", id:string}`；
   我给的是 `{signedIn:true}`，落不进分支就被判成 loopback（"这台机器不是主人"），
   云上就一直卡在「正在连接你的机器人…」。

另外 `/region/api/instances` 与 `/region/api/cli-candidates` 在空形状表里多套了一层 `json()`，
被外层再包一次后前端只拿到 `{}`——这是之前"7 个静默端点"同一类错误的残留。
模型不可达现在回一条**看得见的说明**而不是抛出异常（异常会变成 500 + 未处理拒绝，用户端只剩沉默）。

实测（本地 8801，真浏览器）：`/region/index.html` 不再崩、机器人行进收件箱、
会话气泡带时间戳与角色、不再出现「正在连接你的机器人…」；
`curl` 侧确认 `POST /region/api/bots/:id/messages` 回 `{message,threadId}` 且 `at` 是数字，
`GET /region/api/threads/.../messages` 按 `thread-history.ts:15` 的语义回 `{messages,hasMore,activeLeafId}`，
SSE 里能看到 `kind:"message"` 帧。真实模型回复还没验：本地 profile 指向没在跑的 Ollama，
所以那一句现在是诚实的降级文案——要等部署到云上（公共 API 已配置）再确认。

### 讲授：`lesson-prompt.mjs` 里写死了一个假学生

`buildSectionPrompt` 第 145 行原文是：

> 要求（学生是"可能对数字紧张（不要假设一定如此）、想要直观、容易走神"的）

也就是说**每一节正文都在给一个想象中的学生写**。`learnerBrief` 只进过大纲
（`lesson.mjs:1598`），`generateSection`（`:1610`）压根没这个参数；导演算出的 `affect`
在 `ChatView.jsx:1336` 被丢掉，从没进过 `/api/teach/lesson`。这就是"没变化"的机制解释。

改了三处，都在生成侧而不是措辞侧：
- `generateSection` 收 `learnerBrief` + `affect`；没有数据时**禁止装懂**，
  必须先放一个 `diagnostic` 30 秒小测把状态问出来；
- `sectionIntent(index,total)`：开场立锚点、中间讲机制/造对比/用起来、收口只做连接与一个 5 分钟动作
  ——以前每节都套同一段五条要求，五份 fixture 的块序列几乎一模一样；
- `toneRules(affect)`：把情绪翻译成**写作约束**（困惑→句子≤20字、一次一件事；
  挫败→先指出做对的那一步并把本节压到 2 块、不加作业；焦虑→不许出现排名/分数；无聊→跳过铺垫提难度），
  而不是加一句安慰话。
- 前端不再把所有 `quiz` 剥到课程末尾集中作答（`ChatView.jsx:4036`），小狗题回到各自章节里；
  每题提交时 `onQuiz` 本来就在写 `recordQuizOutcome`，删掉尾部面板不会丢账本，只会少一次重复出题。
- `diagnostic` / `post_check` / `compare` 进块清单——渲染器早就有了（`UiDocument.jsx:597-600`、
  `ui-protocol.mjs:1479-1483` 的 normalizeQuiz/normalizeCompare），只是从没告诉模型能用。

### 站长封禁：只藏按钮不算关掉

站点策略新增 `regionEnabled`（`normalizeSitePolicy`，默认 true，读旧数据不崩）。
关掉的生效路径是三层：`/region/api/*` 一律 **410 REGION_DISABLED**（云端读站点文档、
本地读 `site_policy.json`，同一份 normalize）→ `/api/health.regionEnabled` → Shell 把入口整块摘掉并拒绝导航；
另外 `dev/region-sync.mjs` 注入产物里的宿主脚本会探活一次，410 就把整块界面换成「自治区已被站长关闭」——
因为静态产物是任何人拿到 URL 都能直接打开的，服务端不拒绝就关不住。
入口在管理面板 → 自治区卡片（封禁/重新开放），云端 PUT 后刷新 `setSiteProfileCache`，
否则会出现"已封禁但 /api/health 还报开放"。

`dev/cloud-harness.mjs` 399/399（新增 6 条聊天链路锁 + 7 条封禁锁），`dev/region-api-test.mjs` 17+ 全过，
新增 `dev/lesson-tone-test.mjs` 4 条（含接线锁：只改提示词没人传参等于没改）。

### 还没做（不粉饰）

- 云上真实模型回复待部署后确认；`elk-api.js` / `elk-worker.min.js` 在上游产物里本来就缺，不是本次造成。
- 云上自治区实时通道仍是老问题（上游只走 WebSocket，边缘函数不能升级 WS）：
  现在**答案靠 POST 回执 + 事件流补投**能到达界面，但"打字中"这种真流式仍需上游改 `live-events.ts`。
- 巡检/修复/询问的四个缺口没补：`/api/admin/inspect` 前端没有调用方、
  `diagnose` 只采 300 行日志且提示词写死、修复提案永远 `humanApprovalRequired` 且无处渲染、
  询问没有管理员问答通路。UI 去重（10 项清单，含 4 套并行动效库与 19 个重名文件）本轮一行未动。

## 24. v6.29.0 · 云上「仍然无法连接」的最后一层：WS 拒了之后上游不回落到 SSE

§19/§20 记下的是"云上的实时通道没修好"，但当时只说到现象。这次拿到硬证据：

在部署站点打开 `/region/index.html`，探针 35 秒后仍报
`ws:[{url:"wss://…/region/api/events", opened:false, refused:true}]`、`es:[]`，
状态条 `data-live-connection="reconnecting"`、横幅「仍然无法连接」。
也就是**WebSocket 被拒之后，上游一次都没尝试 EventSource**。

原因在源码里只有一处：`src/lib/live-events.ts:190`

```ts
const socket = overrides.createWebSocket
  ?? (!overrides.createEventSource && isDirectWebBrowser() ? websocketEvents : undefined)
```

`isDirectWebBrowser()` 为真（非 loopback 的普通浏览器）就先建 WS；边缘函数不可能把 HTTP
升级成 WebSocket，于是这条路永远失败，而它不会自己换传输。共屿这边**改不了上游**
（mybot 有 579 个未提交文件），但这条判定只有一个调用点、就是传输选择开关本身，
所以在 `dev/region-sync.mjs` 的同步阶段把这台沙箱判成"非直连浏览器"
（把那个压缩后的函数体替换成 `return false`），上游就走它自己写好的 EventSource 路径——
而 `/region/api/events` 我们本来就答得上来（真 event-stream + 消息帧 + ping）。

顺带修掉一个更阴的：EventSource 自动重连把游标放在 **`Last-Event-ID` 请求头**里，不是 `?since`。
我们只读 query，于是每次 3 秒重连都被当成"首次连接"（`resumed:false`），
上游每次都重读一遍完整快照——表现是接口被打爆、界面却始终像没连上。
云端与本地都改成读头（`functions/routes.mjs`、`server/index.js`、本地长连接分支三处同源）。

**过程里我自己错了一次，记下来免得再犯**：第一条替换规则把 `function Vy(){` 写成了
`\(\{`（漏了空参数列表的 `\)`)，正则永远不命中。我先怀疑"上游改名了"，
实际是我没让自检替我说话——`inspectBundle` 里那条 `wsTransport` 计数正是为此加的：
规则没命中就不再静默发布，而是直接写进 manifest.warnings 让 RegionView 显示出来。

**本地真浏览器实测**（127.0.0.1:8801，等 12 秒后取样）：
`ws:0`、`es:[{url:"…/region/api/events?…", opened:true, msgs:10, errs:0}]`，
「仍然无法连接」与「正在重新连接」都不再出现，`[data-live-connection]` 状态条整个消失，
机器人与会话照常渲染。审计 1030/0、`dev/cloud-harness.mjs` 399/399。

**云上这条还没验**：v6.29.0 推送完成但发布被账户存储配额挡住
（`used 4.889 GB / limit 5.369 GB`，每次发布固定预留 544 MiB，可用只剩 ~458 MiB）。
线上因此仍停在 v6.28.0——那已经是好消息：真实模型回复在云上跑通了，
`POST /region/api/bots/:id/messages` 回 `{message,threadId}`、`at` 是毫秒数、
界面里能看见那条「置信区间…」的答复。剩下的就是这条连接横幅。

## 25. v6.29.0 上线后的实测更正：§24 那句"横幅消失"只在本地成立

v6.29.0 已发布（`/api/health` 报 6.29.0）。云上 `/region/index.html` 打开 24 秒后取样：

```
ws: 0                          ← 传输改写生效，不再尝试 WebSocket
es: 1, opened: true, msgs: 2   ← EventSource 真的建立并收到了 hello+ping
errs: 1                        ← 随后函数结束响应，流被关闭，触发 onerror
strip: ["reconnecting"]        ← 横幅仍在
```

所以 §24 的结论要收窄：**改回 SSE 是必要的、但不充分**。

- 已解决：不再走那条永远失败的 WS；消息帧能到达界面（这也是回复能显示的原因）。
- 没解决：状态条。上游把"流被服务端关闭"当作连接丢失，而边缘函数**必须**返回完整响应
  （§20 实测 ReadableStream 会被网关 502），所以这条流天生活不过一次请求。
  一次 open→两帧→close 之后，重连计数进入 reconnecting，20 秒后判 help。

真正能消掉横幅只剩两条路，都需要改动上游 mybot（579 个未提交文件，未获授权不动）：
1. `live-events.ts` 把"成功建立且收到过 ping 帧"视为活性，不把服务端正常收尾当作连接丢失；
2. 或者给页面一个可重入的电平式存活信号（例如宿主经 postMessage 心跳），而不是依赖 socket 持续打开。

在改之前，云上的表现就是：**功能可用、横幅常亮**。这一点必须写清楚，不能让 §24 的本地结论替云上背书。

## 26. v6.31.0 · 上游活性判定改完之后，云上横幅真的没了（附全过程证据）

§25 记下的是"改回 SSE 必要但不充分"。这次拿到站长授权动 mybot，改了两处，
**在部署站点上验证通过**：打开 `/region/index.html` 30 秒后取样——

```
version 6.31.0 · strip: [] · late: false · help: false
ws: 0 · es: [{ opened: true, msgs: 2 }]
```

对比 §25 的同一指标（`strip:["reconnecting"]`、`help:true`、`es` 建了又错）。

### mybot 侧改了什么

`src/lib/live-events.ts`：`current.onerror = () => connectionLost(current)` 是病根——
EventSource 在**服务端正常结束响应**时同样触发 error。边缘函数不可能维持长连接
（§20 实测 ReadableStream 被网关 502），所以每一轮"合法的、故意结束的" event-stream
都被判成断线并向页面报错。现在加一个状态位 `heardFrame`：本轮只要收到过帧，
随后的关闭就是正常轮询收尾——安静地 600ms 后重开，**不报 onError、不走退避**。
600ms 远小于状态条的 4 秒阈值，所以它永远不会亮。

`src/lib/plain-error.ts`：`AbortSignal.timeout()` 和产物内置的 livekit 客户端会说
`signal timed out after 30000 ms`；旧的 `TIMED_OUT` 有 `$` 锚，这种带时长的裸形式
落不进任何 technical 规则，于是英文原文直接漏到界面上（站长的第 4 条抱怨）。
放宽一个分支即可，带前缀的形式本来就能翻成中文。

### 共屿侧同时补齐的（这些不需要上游）

`Invalid snapshot: runs is not a list` 在生产 console 里连刷 6 条的那个问题已经消失，
根因是空形状表**靠猜键名**：上游 `snapshotArrays(answer, "routines", "runs")`
逐个校验必需数组，少一个键整份水合被打回无限重试；表里还有 5 项在项内又套了一层
`json()`，被外层再包一次后云端只拿到 `{}`。站内文件按 `TeamFilesListing` 做成
真能下钻的目录树，读文件回原始 Markdown（上游把它直接喂给文本预览）。
另外挖出一处真正的双运行时分裂：本地站点桥拿云端的 `listNotes(doc)` 去读一个 config，
所以**本地的站内文件一直是空的**。

生产实测：`/api/region/ask` 按机器人名字点名，返回真模型答案（标准误 vs 标准差，
内容与例子都对）；`/region/api/team-files?path=` 列出站长笔记库里 7 个真实目录。

### 还没做

- 状态条虽然不报了，但沙箱里那些**永远做不到**的能力（本地 CLI 引擎、桌面浏览器接管、
  常驻队列、fleet、语音）仍然是可见但拒绝的按钮。站长要求"任何按钮和功能都有效"，
  诚实的做法是**按能力把它们隐藏**而不是留着报错——`REGION_CAPABILITIES` 已经把
  事实报给前端了，缺的是让上游按 capability 收起入口。这是下一件事。
- 云上还残留一个预期 404：封禁探针先试静态 `/region/api/health`（云上没有这个路径），
  再试函数地址。逻辑正确但产生噪音，把顺序反过来就干净了。
