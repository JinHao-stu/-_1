# COISLE 统一链路 v6 · 委派—组装主干、调色板式教学与能力索引打通

日期：2026-12-02 · 基线 v6.12.0
本轮取代 v5 的分层加重，回到一条原则：**门越少越好，但每道门都要拦得住不可逆的错；其余全部交回模型。**
研究输入：四路并行调研（委派编排 / 生成式 UI / 自适应教学 / 工具生态），约 60 条一手论文与项目，链接见 §7。

---

## 0. 研究推翻了我之前的三处设计

| 我之前写的 | 研究结论 | 修正 |
|---|---|---|
| 「策略选择器用 contextual bandit 按学生特征选教学动作」 | Duolingo 百万学生实验：按知识点/题型优化的多臂老虎机显著有效，但**加入学生特征的 contextual bandit 常常不比 MAB 好**（异质效应太小）[arXiv:2508.00270] | 降级为 **per-concept 动作臂 + 温度采样**，不做个性化上下文建模 |
| 「难度走廊 80–85% 当控制器」 | 探索优于贪心：656 会话高中数学 A/B，随机采样策略转化 28.1% vs 贪心 19.1%，且少 3 轮 [arXiv:2606.20138] | 走廊只作**顾问信号**；`rankMoves` 出 top-k 后**温度采样**，故意不完全贪心 |
| 「把内部数据流全部加硬壳」 | 协调开销随拓扑**超线性**增长，对等结构会把单点错误放大 17 倍 [arXiv:2512.08296]；MAST 14 类失败里 42% 是规格设计问题、37% 是代理间错位，**换更强的模型治不好** [arXiv:2503.13657] | 只保留 **4 道硬门**（§2），其余靠委派规格写清楚 + 子代理自验卡 + 组装期引用守恒 |

**必须对你诚实的一条**：你想要的情绪安抚 + 自动找音乐播放——**「音乐提升学习」的证据很弱**，情感支持元分析（54 篇，EPR 2025）显示认知收益小，且**「认知支持 + 情感支持」整合才优于纯情感安慰**；早期"情感敏感"只在部分学生/部分时刻有效。所以我会做，但定位是**体验与留驻**，不是学习增益：安抚后必须回到认知动作（重讲一个更小的台阶 / 给一个能赢的题），音乐是用户选择而不是 AI 判定"你需要听歌"。检测也不能用关键词正则——要用行为信号（连错、回删、停顿、时长、时段、专注数据）。

---

## 1. 主干改造：从「一个 agent 直答」到「委派 → 并行 → 组装 → 生成式 UI」

### 1.1 今天为什么做不到（代码级）
- [agent-runtime.mjs:212](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/agent-runtime.mjs#L212) 默认 `maxToolRounds = 1`，聊天给到 3（[routes.mjs:1007](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/routes.mjs#L1007)），全局上游预算 55s（[routes.mjs:124](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/routes.mjs#L124)）；
- 唯一的委派是严格 JSON 的 `run_team` 单次动作（[agent-runtime.mjs:92](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/functions/agent-runtime.mjs#L92)），Supervisor 线程还存 localStorage（[SupervisorChat.jsx:12](file:///Users/fjakamacbook/Desktop/新建文件夹/coisle/app/src/components/SupervisorChat.jsx#L12)）；
- `routes.mjs` 已有 22 处 `Promise.all` —— **扇出用并行 Promise 就够，不需要图引擎**（与 LangGraph Send 等价，smolagents 的 ManagedAgent「子代理即工具」最同构）。

### 1.2 新主干（每步都有研究依据）
```
Turn
 └ Lead（强模型）
    ├ 读能力索引 Top-k（工具/技能/经验/记忆合并检索，替代静态注入）
    ├ 判定 effort 档（事实题 1 agent 3–10 调用；复杂题 10+）——prompt 内嵌努力分级
    ├ spawn(role, spec)  ← ADaPT：只在执行器判定超纲时才再分解，不预写流程
    │    spec 必含：目标 / 输出 schema / 允许工具 / 边界 / 交付与验收  ← 防 MAST 的 42% 规格失败
    ├ Promise.all 并行子代理（便宜模型跑 worker，强模型跑 lead/critic）
    │    回传契约固定：{findings[], evidence_ids[], confidence, gaps[], self_check}
    │    原始结果不进 Lead 上下文，只回传引用（deepagents / Chain-of-Agents）
    ├ Lead 判不足 → 再派一轮（轮数由预算档限制，不是固定层数）
    ├ Assembly agent：按节用 evidenceId 拉原文写作（STORM 的 section-by-section）
    ├ CitationAgent：终稿后独立一遍引用落位（Anthropic）
    ├ 引用守恒检查：终稿每句事实必须映射到已有查证戳，否则删或降级为「推论」样式
    └ render_block：输出区块 schema 或沙箱代码（§3）
```
- **冲突保留**：子代理用不同 query 与不同工具提示以获得多样性；组装时分歧并列，不按文本相似度合并（去重按 evidenceId）。
- **成本透明**：委派前先渲染「预计消耗 N token / M 秒」，用户可当场改档（RouteLLM 阈值即滑块，s1 budget forcing 即轮数上限）。
- **降级路径必须保留**：串行依赖强的题不拆，单强 agent 直答（超线性协调开销的直接教训）。

---

## 2. 只留 4 道硬门（其余全是顾问信号）

| 门 | 内容 | 依据 |
|---|---|---|
| **G-披露** | 跨轮**累计**答案披露账本（第五账本）：同一 episode 内逐步透露解法要素累计到阈值即拦 | 分次泄答实验：账本判定把泄漏从 100% 压到 10.6% [arXiv:2611.31429]；单轮检查会被"这次只说一步"绕过 |
| **G-证据** | 进入交付或账本的事实句必须挂已登记快照/commit；缺则标未证实 | 既有 `research.mjs` 快照 + `verification.mjs` 三轮已支持 |
| **G-状态写** | 掌握度与误解只能由确定性账本推进；模型写状态需通过**状态自验**（answer 对 ≠ 状态更新对） | LLM 知识追踪≈随机 [arXiv:2602.00070]；答对却写坏学习者状态 [arXiv:2611.30559] |
| **G-核心** | verifier / 评测集 / 权限 / 密钥 / 计费 不可被 RSI 提案触碰；编辑预算退火 | RRSI [arXiv:2609.24972]；奖励黑客在导师场景实测成立 [arXiv:2604.04237] |

删掉的"门"（降级为顾问/提示/评测）：必选教学模态 checklist、思维导图节点数区间、CLT 强制替换 sim、plinko 强制补块、图表 bars|curves 白名单、figure shapes DSL、每轮一工具。

---

## 3. 教学：从流水线改成**调色板 + 策略 + 约束反馈**

### 3.1 组件调色板（都是模型可自由放置的素材，无固定顺序）
`conclusion / worked_example / counterexample / analogy / representation_set / interactive_sim / drawn_figure / steps / quiz_immediate / quiz_transfer / quiz_delayed / mindmap / game / video / lab / experiment / teachback / reflection / homework_plan / review_pack / music_or_break(可选打扰)`
- 每个组件带元数据：`cost`（token/秒）、`适用条件`（先验知识水平、领域）、`证据强度`（下面 3.2）。模型可选任意子集，**不再补齐**。
- `validateLesson` 的 checklist 改为 **rubric-as-advisor**：给分与理由写进 `turn_decisions`，可被模型否决（否决要写原因），只保留 G-披露 与 G-证据 为硬。

### 3.2 有强证据的默认值（写进策略先验，不是写进流程）
- **交织练习默认开启**：课堂 RCT 787 人 **d=0.83**（Rohrer 2020）——复习队列跨知识点交错，这是本轮最强的一条，且改动只在 `dueCards`/`buildMasteryPath` 排序。
- **表征数量按掌握度分档**：mastery<0.4 单表征同屏，>0.6 才并置图示/符号/模拟（concreteness fading 并非普适，有专家反转风险）。
- **先诊断错因再选策略**：Bridge 的 错因→策略→意图 三元组使偏好 +76%，随机策略 −97% [arXiv:2310.10648]。→ 教学动作前强制产出三元组并落事件。
- **约束式纠错**（ASPIRE 一脉）：维护"违反了哪些约束"的集合，反馈由违规集合现算 + LLM 措辞 → 天然不重复。这是"别照搬模板"最稳的工程解。
- **契约前置**：开场白显式声明"我不会直接给最终答案，但可以随时向我要"，这是 didactic contract 的直接应用 [arXiv:2503.22690]。
- **题型按成本选**：MCQ vs 开放作答无差异、MCQ 更省 [arXiv:2412.10267] → 默认 MCQ，需要解释力时才开放作答。

### 3.3 奖励与评测（防刷分 + 防自欺）
- 奖励 = **遮蔽导师话语后的近迁移后测**（Eduardo [arXiv:2610.06446]：这样训练才不靠给答案抬分；同时发现"推动给理由"自发翻倍，而"撤脚手架"会被训练掉，需显式列为动作）。
- **评估方法学**：日志里下一步主要由平台结构决定，个性化只带来 +0.007–0.102 NDCG [arXiv:2611.33240]。导演任何改动必须报**相对结构基线的提升**并按罕见转移加权，否则就是在拟合平台。
- 动作词表打标签（脚手架等级 / 是否给答案 / 意图），可直接借 82 码教学行为词表；`MOVES` 从 10 个扩到带 tag 的动作集。

---

## 4. 能力索引：把 MCP / Skills / 经验卡 / 记忆真正打通

现状是三个孤岛：skills 只注入专家团（`routes.mjs:1111-1129`），MCP 静态拼提示（`:989`），经验卡要 `useMemory && useLocalSearch` 双开关（`:1236`），主链工具是关键词 `includes` 匹配。

**统一成一张索引**（新 `functions/capability-index.mjs`，新 DOC_KEY `capability_index`）：
```
{ kind: 'tool'|'skill'|'experience'|'memory'|'connector',
  id, name, description, when_to_use,          // SKILL.md 规范：name ≤64 小写连字符，description ≤1024 写清 what+when
  embedding, version, hash, preconditions,
  trust_level: 'local'|'verified'|'untrusted',
  annotations: { readOnly, destructive },       // MCP 工具注解直接决定自动执行还是确认
  utility_score, last_used, retired_at }
```
- **会话开始按任务召回 Top-k 能力**（ToolLLM 检索召回 + AnyTool 三级分层），不是全量目录塞提示；缺口时模型可主动 `discover_tools(query)`（MCP-Zero）。
- **三级渐进披露**：元数据 ~100 token → 正文 <5k → scripts/references 按需（Agent Skills 规范，已捐 AAIF）。
- **技能/经验必须蒸馏再入库**：把轨迹写成 SKILL.md 比原始工作流记忆高约 6pp（AWM 对比实验）；ExpeL 的 `insight{context, action, outcome, counter_example}` 结构直接照搬进 `experiences.mjs`。
- **有效性闭环**：技能挂/不挂的留出任务集 A/B，`utility = Δsuccess_rate`，低于阈值自动下线；版本用 `version + hash`，回滚即切旧 hash。
- **MCP 安全照搬官方条款**：server = OAuth Resource Server（RFC 9728，token 受众绑定）、`tools/list` diff 出变化即**冻结并要求重新授权**（防 rug pull）、同名工具强制 `server.qualified_name`（防 shadowing）。工具投毒实测跨 12 框架 ASR 22.9%，5 个 server 同挂一个 agent 时 78.3%——这不是假想风险。
- **回归集**：`tool_eval_set{query, expected_calls[], negative_cases[]}`，含"不该调用"的负样本（BFCL `_irrelevance`）。
- 对外发布 `/.well-known/agent-card.json`（A2A v1.0）即可被别的编排器当节点调用。

---

## 5. 组装层要好看：生成式 UI 的具体做法（照搬被逆向过的实现）

- **双工具协议（Claude 路线）**：`read_me(modules:[layout|chart|diagram|sim|game|style])` 按需取设计规范 + `render_block{title, loading_messages[], code|spec, mode:inline|artifact}`；交互经 `sendPrompt()` 回注对话继续迭代。
- **图=代码**，不再是 shapes 数组：Mermaid / SVG / ECharts option / 内联 canvas（VCode、ChartCoder 的结论：代码骨干显著提升可执行性与表达力）。
- **失败回喂闭环**：渲染报错 → 把错误与截图回给模型 → 重试 ≤2 次（ChartMimic：多轮修正正是能力差距的主因）。
- **区块 schema + zod 注册表**：`Block{id,type,span:1-12,title?,caption?,source:evidenceId|agentId,props}`，未知 type 降级为 Markdown（json-render / AI SDK 同款策略）；blocks 原样存 JSON → 可回放、可导出 HTML/PDF、可**单块重生成**而不是整答重写。
- **沙箱**：`iframe sandbox="allow-scripts"`，**绝不给 `allow-same-origin`**（否则沙箱可自摘），CSP `connect-src` 白名单，纯内联片段才走 DOMPurify。
- **视觉纪律**（Claude 提取的设计规范，直接抄）：9 色阶×7 档、色义不色系、每屏 ≤2–3 个色阶、彩底文字用同色 800 档；只用 400/500 字重、sentence case；**流式区域禁用渐变/阴影/模糊**（会闪）；全 CSS 变量 + 强制暗色；每图必有 caption + 数据来源行；动效统一 200–300ms。
- 体积：Mermaid ~2MB、Excalidraw ~700KB、Plotly ~3.5MB、three ~600KB gzip → 全部懒加载分块，图表优先 ECharts/Chart.js 而非 Plotly。

---

## 6. 预算：产品能力，不是拦截器

| 用户档 | 扇出 | 委派轮数 | 查证强度 | 模型分档 | 预估 |
|---|---|---|---|---|---|
| 快 | 0 | 0 | 引用存在性 | 单便宜模型 | 显示 |
| 标准 | 2 | 1 | +蕴含检查 | worker 便宜 / lead 强 | 显示 |
| 深 | 4 | 2 | +双向验证 +教学法审计 | 同上 +critic 强档 | 显示并需确认 |
| 极深 | 8 | 3 | 全量 + 红队采样 | critic 用最强 | 先渲染成本再执行 |

- 硬上限只保留两个防失控值（单次回合绝对 token 天花板、单日成本天花板），其余全部用户可调（`/api/config` 存 per-user 默认档，站点策略只给上界）。
- 早停：每轮 fan-in 后跑轻量质量打分，低分才追加扇出（FrugalGPT 级联），不是跑满再判。

---

## 7. 分期（原 S1 仍是第一步，顺序不变）

| 期 | 做什么 | 主要文件 | 判据 |
|---|---|---|---|
| S1 | 四账本回传 + 第五账本（披露账本）+ 观测防刷 | `app/src/lib/api.js:203`、`lesson-session.js`、`functions/plan.mjs` | 四列非空；分次泄答被累计阈值拦住 |
| S2 | 能力索引 + 检索式工具目录 + MCP 注解与冻结 | 新增 `capability-index.mjs`、`mcp-broker.mjs`、`skills.mjs`、`experiences.mjs`、`routes.mjs:989/1236` | 聊天/讲课/团队三条链都能召回同一批能力；工具描述变化即冻结 |
| S3 | `spawn` + 并行委派 + 回传契约 + 自验卡 | `agent-runtime.mjs:202-234`（放开 maxToolRounds）、新增 `supervisor.mjs` | 复杂题真实产生 2–4 个并行子任务且可暂停；规格缺字段即拒 |
| S4 | 组装层：分节带引用写作 + 引用守恒 + 生成式 UI 区块注册表 | 新增 `assembly.mjs`、`ui-protocol.mjs`（加 `code` 块）、`runtime-data.js:596` 废白名单 | 学生说"画个图"得到带图注可交互产物；渲染失败能自修 ≤2 轮 |
| S5 | 教学调色板：拆 checklist、rubric-as-advisor、动作标签、交织默认、约束式纠错 | `lesson.mjs:618/1751/363`、`director.mjs`、`mastery.mjs` | 连续 20 节课块组合无两次相同；导演改动报相对结构基线增益 |
| S6 | 情绪与节奏（行为信号 → 安抚 → 回到认知动作；音乐为用户选项） | 新增 `affect.mjs`、`island/media-sources.js`、`music-engine.js` | 连错/回删触发；每课打扰 ≤2；情绪不参与掌握度 |
| S7 | 站长 AI 巡检（只读四类检查，修复全人批） | `site-logs.mjs`、`signals.mjs`、新增 `inspect.mjs` | 断链/空列/无戳主张/孤立产物各有确定性判据 |
| S8 | 事实层与 Region/导图/白板服务端化、证据抽屉、日落测试 | `events.mjs`（加 claim/evidence 事件）、`RegionView.jsx`、mindmap 入库 | 任一结论可回放；孤岛状态清零 |

---

## 8. 全站总图 v6

```mermaid
flowchart TB
classDef hard fill:#ffe9e9,stroke:#c0392b
classDef soft fill:#eaf7ea,stroke:#3a9a3a
classDef store fill:#e6f0ff,stroke:#2f6fd0
classDef new stroke:#e69500,stroke-width:2px,stroke-dasharray:5 3
classDef ui fill:#f4ecff,stroke:#7c4dc4

  subgraph ENTRY["入口 所有触点"]
    A1["主聊天"]
    A2["语音STT"]
    A3["灵动岛 Super Agent"]
    A4["⌘K 侧栏17视图 移动Dock"]
    A5["专家团群聊 点名 私聊 黑板"]
    A6["自治区 Region iframe"]
    A7["浏览器伴侣 任务模式"]
    A8["工作流 计划 专注 承诺"]
    A9["卡片 宫殿 梦境 白板 导图"]
    A10["导入 教材 PDF GitHub 代码仓 视频"]
    BM["用户预算档 快 标准 深 极深<br/>预估成本与确认 站点只给上界"]
  end

  subgraph GATES["仅四道硬门"]
    G1{{"G-披露 跨轮累计答案泄露账本"}}
    G2{{"G-证据 事实句必须挂快照或commit"}}
    G3{{"G-状态写 掌握度只由账本推进 状态自验"}}
    G4{{"G-核心 verifier 评测集 权限 密钥不可提案"}}
  end

  subgraph CAP["能力索引 一次检索全部打通"]
    CI[("capability_index<br/>tool skill experience memory connector<br/>embedding hash version trust utility preconditions")]
    R1["按任务召回 Top-k 能力<br/>替代静态注入与关键词includes"]
    R2["三级渐进披露 元数据 正文 脚本引用"]
    R3["discover_tools 缺口时自主发现"]
    M1x["MCP servers OAuth受众绑定 annotations readOnly destructive"]
    M2x["tools列表 diff 变化即冻结重授权 同名强制前缀"]
    S1x["Skills SKILL.md name description allowed-tools 验证器"]
    E1x["经验卡 insight context action outcome counter_example"]
    MM["记忆四层 Core Recall Archival 双时间轴"]
    TE["tool_eval_set 含不该调用的负样本回归"]
  end

  subgraph LEAD["Lead 主代理 唯一主干"]
    L0["读 Context Pack 意图与effort分级"]
    L1["判断 直答 或 委派 或 先问人"]
    SP["spawn role spec 仅在超纲时再分解"]
    SPEC["委派规格 目标 输出schema 允许工具 边界 验收标准"]
    ROUND["收回 判不足 再派一轮 轮数由预算档定"]
    FALL["降级 串行依赖强的题不拆 单agent直答"]
  end

  subgraph FANOUT["并行子代理 Promise.all 不是图引擎"]
    W1["Researcher 文献检索 引文追链"]
    W2["Engineer 代码检索 跑测试 构建复现"]
    W3["Humanist 语料版本化引文原文定位"]
    W4["Quant 符号推导 沙箱数值验证"]
    W5["Tutor 讲解 例题 反例 表征选择"]
    W6["Verifier 隔离无写权限"]
    W7["Curator 记忆整理 异步"]
    W8["专家团成员 成员即子代理 派生即降权"]
    CONTRACT["回传契约 findings evidence_ids confidence gaps self_check"]
  end

  subgraph ASSEM["组装 生成有条结构的答复"]
    AS1["按节写作 用evidenceId拉原文 不凭摘要复述"]
    AS2["CitationAgent 终稿独立一遍引用落位"]
    AS3["引用守恒 每句事实映射查证戳 否则删或降级推论样式"]
    AS4["冲突并列保留 去重按evidenceId不按相似度"]
    AS5["多样性 子代理用不同query与工具提示"]
    AS6["未证实显式标注 缺证不强行交付"]
  end

  subgraph GUI["生成式 UI 组装呈现"]
    RU["read_me layout chart diagram sim game style 按需取设计规范"]
    RB["render_block title loading_messages code或spec mode inline或artifact"]
    REG[("区块注册表 zod Block id type span title caption source props")]
    C1x["图即代码 Mermaid SVG ECharts option 内联canvas three"]
    C2x["沙箱 iframe srcdoc allow-scripts 禁 allow-same-origin CSP白名单"]
    C3x["渲染失败 错误回喂自修 最多2轮"]
    C4x["设计纪律 色阶9乘7 字重400 500 流式禁渐变阴影 全CSS变量强制暗色 每图必有图注与来源"]
    C5x["块级重生成 单块替换不重写整答 可导出HTML PDF"]
    C6x["sendPrompt 交互回注对话继续迭代"]
  end

  subgraph TEACH["教学 调色板与策略 不是流水线"]
    PAL["组件调色板 结论 例题 反例 类比 表征集 交互模拟 图示 步骤<br/>即时题 迁移题 延迟题 导图 游戏 视频 实验 teachback 反思 作业 复习包"]
    META2["组件元数据 cost 适用条件 证据强度"]
    ADV["rubric-as-advisor 打分与理由 模型可否决须写原因"]
    TRI["动作前三元组 错因 策略 意图 落事件"]
    POL["per-concept 动作臂 温度采样探索 非贪心"]
    CON["约束式纠错 违规集合现算反馈 ASPIRE式"]
    INT["交织练习默认开 d0.83 复习队列跨概念"]
    REP["表征数按掌握度分档 低掌握单表征 高掌握并置"]
    DISC["契约前置 开场声明不直接给答案但可随时要"]
    AFF["行为信号 连错 回删 停顿 时长 时段 专注"]
    COMF["安抚 接住情绪 认知支持加情感支持 每课打扰上限2"]
    MUS["音乐或休息 作为用户选项呈现 不当作学习增益宣称"]
    RW["奖励 遮蔽导师话语后的近迁移后测"]
    OLD["已删除的死规定 必选模态checklist 导图节点数区间 CLT强制sim plinko强制补 图表bars curves白名单"]
  end

  subgraph LEDGER["确定性账本"]
    LB1[("四账本 immediate hintDependency transfer retention")]
    LB2[("披露账本 跨轮累计泄答")]
    LB3[("误解树 candidate 需规则确认或二次观测才晋级")]
    FS["FSRS-6 DSR 稀疏回落HLR"]
    KT["知识追踪 由账本算 LLM不得判掌握"]
    CAL["校准 Brier ECE 自评与正确率"]
    BR["learner_state 纯函数投影 LearnerBrief 禁调模型"]
  end

  subgraph VER["独立查证 结构隔离"]
    V0{{"独立上下文 无写权限 只收论断证据包 分档不同模型"}}
    V1["引用存在性 蕴含检查 快照比对"]
    V2["原子事实拆分独立复核 验证问题不看草稿"]
    V3{{"双向验证 forward backward"}}
    V4["教学与工程验证 例题可复算 代码可跑测 结论与材料一致"]
    V5{{"教学法审计 泄答 过度脚手架 表面个性化 是否真学会"}}
    V6{{"红队 伪DOI 注入 记忆污染 跨会话分次泄答"}}
    V7["裁决 与查证戳 版本签名"]
    V8{{"缺陷单 队列上限 背压 超限降级未证实"}}
    V9{{"查证不可用 fail-closed 拒交付"}}
  end

  subgraph FACTS["事实层"]
    F1[("events 哈希链 seq dedupe 上限与归档")]
    F2[("turn_decisions 委派规格 否决理由 预算选择 动作三元组")]
    F3[("artifacts 区块与沙箱产物 版本化")]
    F4[("evidence 主张图 claim到快照或commit行号")]
    F5[("trace 采样与事件层同策略 可回放区间")]
    F6[("capability_index 与 utility 使用记录")]
  end

  subgraph RSI["受控进化"]
    Z1["trace与学习结果收集"]
    Z2["失败归因 低置信转人工打标"]
    Z3["提案 改skill 工具描述 检索参数 调色板成本 动作先验"]
    Z4{{"留出集与OOD评测 相对结构基线增益 罕见转移加权"}}
    Z5{{"人工批准 金丝雀 回滚仅文本与参数"}}
    Z6{{"日落测试 拆死规定需两轮独立评测一致"}}
    Z7[("变体谱系 经验卡库 版本hash可回滚")]
    Z8{{"禁止生产无监督自改 事实层不回退走更正链"}}
  end

  subgraph INSPECT["站长 AI 巡检 owner-only"]
    IN1["健康 provider 站点探测"]
    IN2["一致性 verifyEvents verifySiteLogs 断链 CAS冲突"]
    IN3["成本与配额 用量序列异常 扇出失控"]
    IN4["链路完整性 空列率 无戳主张 孤立产物 孤岛状态"]
    IN5{{"只诊断提案 修复动作全部人批"}}
  end

  subgraph SURF["呈现 聊天是主入口 其余皆投影与执行面"]
    P1["答复流 区块化生成式UI"]
    P2["计划 掌握度 复习队列"]
    P3["卡片与SRS"]
    P4["Vault 与图谱 双链"]
    P5["导图 服务端化 可缩放可编辑 入知识图谱"]
    P6["宫殿 阅读器"]
    P7["Canvas 协作"]
    P8["梦境 种子"]
    P9["工作流编排"]
    P10["社区 经验卡 徽章 市场"]
    P11["台账 成就 用量 成本曲线"]
    P12["证据抽屉 限流防滥用 点论断看证据与决策回放"]
    P13["我的画像与记忆 可查可改可删"]
    P14["沙箱图 模拟 游戏 可交互可重生成"]
  end

  subgraph GOV["治理"]
    Q1["模型分档 worker便宜 lead critic强"]
    Q2["MCP导入 skills发现 GitHub导入 插件 市场 OpenAPI agent-card"]
    Q3["管理员TOTP 用户 配额 站点上界"]
    Q4["日志诊断 健康"]
    Q5{{"密钥笔记不入源码 路由不改名 functions与server同构 无后台worker用pull续跑"}}
  end

  A1 & A2 & A3 & A4 & A5 & A6 & A7 & A8 & A9 & A10 --> BM
  BM --> L0
  L0 -->|"能力召回"| R1
  R1 --> L0
  L0 --> L1
  L1 -->|"直答或降级"| FALL
  L1 -->|"委派"| SP
  SP --> SPEC
  SPEC -->|"规格缺字段即拒"| G2
  SP -->|"并行派生 降权"| W1 & W2 & W3 & W4 & W5 & W6 & W8
  W1 & W2 & W3 & W4 & W5 --> CONTRACT
  CONTRACT -->|"自验卡不通过即重派"| ROUND
  ROUND -->|"预算内再派"| SP
  ROUND -->|"够了"| AS1
  FALL --> AS6

  AS1 --> AS2
  AS2 --> AS3
  AS3 -->|"不守恒"| AS6
  AS3 -->|"守恒"| RB
  AS5 --> AS1
  AS4 --> AS1
  AS6 --> RB

  RB --> REG
  RU -.->|"按需取规范"| RB
  REG --> C1x & C2x
  C1x --> C3x
  C3x -.->|"失败回喂"| RB
  C2x --> C1x
  C4x --> RB
  REG --> C5x
  C5x -.->|"单块重生成"| RB
  C6x -.->|"继续追问"| L0
  REG --> P1
  C1x --> P14
  C2x --> P14

  L1 -->|"学习意图"| PAL
  PAL --> ADV
  META2 --> PAL
  TRI --> POL
  POL --> PAL
  CON --> PAL
  ADV -.->|"否决须写理由"| F2
  INT --> LB1
  REP --> PAL
  DISC --> G1
  PAL -->|"讲解与题目"| G1
  G1 -->|"累计超限即拦"| LB2
  AFF --> COMF
  COMF --> MUS
  MUS -.->|"用户选择"| P1
  COMF -->|"回到认知动作 重讲更小台阶"| PAL
  AFF --> F2
  OLD -.->|"S5 拆除"| ADV
  RW -->|"奖励信号 不用即时答对"| POL

  W5 -->|"待验内容"| V0
  AS1 -->|"待验稿"| V0
  V0 --> V1 --> V2 --> V3 --> V4
  V6 -.-> V0
  V1 & V4 --> V5
  V5 --> V7
  V7 --> G2
  V7 ==> F4
  V7 --> AS3
  V7 -->|"不通过"| V8
  V7 -->|"服务不可用"| V9
  V8 -.->|"缺陷单回Lead决定怎么补"| ROUND
  V9 --> AS6

  PAL -->|"观测写入"| G3
  G3 --> LB1 & LB3
  LB1 --> FS & KT & CAL
  CAL --> LB1
  LB3 --> BR
  KT --> BR
  FS --> BR
  BR --> P2 & P3 & P5
  BR -->|"简报"| L0
  BR -.->|"顾问信号"| TRI

  W1 --> SNAP[("文献与代码快照 签名 owner隔离 不可变")]
  W2 --> SNAP
  W3 --> SNAP
  W4 --> SNAP
  SNAP --> F4
  W7 -.-> MM
  MM --> R1

  CI --> R1
  CI --> R2
  R3 -.->|"目录外自主发现"| CI
  M1x & M2x & S1x & E1x & MM --> CI
  TE -.->|"改目录后跑回归"| CI
  F6 --> CI

  F1 --> Z1
  F4 --> Z1
  F2 --> Z1
  Z1 --> Z2 --> Z3 --> G4
  G4 --> Z4 --> Z5 --> Z7
  Z2 -.->|"低置信"| V8
  Z7 -->|"发布skill与参数"| S1x
  Z7 -->|"经验卡"| E1x
  Z6 -.->|"拆死规定需两轮一致"| META2
  Z8 --> Z5

  F1 & F4 --> IN1 & IN2
  F2 --> IN3
  LB1 --> IN4
  IN1 & IN2 & IN3 & IN4 --> IN5
  IN5 --> Z3
  IN5 --> P11
  Q3 --> IN5
  Q4 --> IN2

  F1 & F2 & F3 & F4 --> BR
  F3 --> P1 & P14
  F4 --> P12
  P12 -.->|"限流内附原始轨迹复核"| V0
  F5 --> P12
  W8 --> A5
  A6 -->|"上行过来源打标并入registry"| F3
  A5 -->|"黑板论断共享"| V0
  P1 --> A1

  Q1 --> L0
  Q1 --> V0
  Q2 --> M1x & S1x
  Q3 --> BM
  Q3 --> Q4
  Q5 --> Q3
  Q4 --> F1
```

---

## 9. 主要一手依据（详表见四路调研报告）

编排与委派：[Anthropic 多代理研究系统](https://www.anthropic.com/engineering/multi-agent-research-system) · [ADaPT 2311.05772](https://arxiv.org/abs/2311.05772) · [MAST 2503.13657](https://arxiv.org/abs/2503.13657) · [Chain-of-Agents 2406.02818](https://arxiv.org/abs/2406.02818) · [代理系统缩放 2512.08296](https://arxiv.org/abs/2512.08296) · [LLM 代理树搜索 2407.01476](https://arxiv.org/abs/2407.01476) · [smolagents](https://github.com/huggingface/smolagents) · [pydantic-ai](https://github.com/pydantic/pydantic-ai) · [deepagents](https://github.com/langchain-ai/deepagents) · [open_deep_research](https://github.com/langchain-ai/open_deep_research) · [STORM](https://github.com/stanford-oval/storm)
预算与路由：[s1 budget forcing 2501.19393](https://arxiv.org/abs/2501.19393) · [测试时算力 2408.03314](https://arxiv.org/abs/2408.03314) · [RouteLLM 2406.18665](https://arxiv.org/abs/2406.18665) · [FrugalGPT 2302.05128](https://arxiv.org/abs/2302.05128)
生成式 UI：[Claude 生成式 UI 逆向](https://github.com/Michaelliv/pi-generative-ui) · [json-render](https://www.infoq.cn/article/oUFPIuuKIsT8UFEYVkTG) · [AG-UI/CopilotKit](https://github.com/ag-ui-protocol/ag-ui) · [MCP Apps SEP-1865](https://blog.csdn.net/AI_Gump/article/details/168137704) · [ChartCoder 2501.06598](https://arxiv.org/abs/2501.06598) · [ChartMimic 2406.09961](https://arxiv.org/abs/2406.09961) · [VCode/VCoder](https://github.com/CSU-JPG/VCode) · [Biscuit 2404.07387](https://arxiv.org/html/2404.07387v1)
教学：[Duolingo 反馈优化 2508.00270](https://arxiv.org/abs/2508.00270) · [Eduardo 协助困境 2610.06446](https://arxiv.org/abs/2610.06446) · [探索优于贪心 2606.20138](https://arxiv.org/abs/2606.20138) · [Bridge 2310.10648](https://arxiv.org/abs/2310.10648) · [分次泄答 2611.31429](https://arxiv.org/abs/2611.31429) · [奖励黑客 2604.04237](https://arxiv.org/abs/2604.04237) · [Rohrer 交织练习 d=0.83](https://gwern.net/doc/psychology/spaced-repetition/2019-rohrer.pdf) · [ASPIRE 约束式辅导](https://link.springer.com/article/10.1007/s10648-009-9101-0) · [didactic contract 2503.22690](https://arxiv.org/abs/2503.22690) · [情感支持元分析](https://link.springer.com/article/10.1007/s10648-025-10086-4) · [评估拟合平台 2611.33240](https://arxiv.org/abs/2611.33240) · [aied 教学法模式库](https://github.com/edtechdev/aied) · [StudentSim](https://github.com/microsoft/StudentSim) · [SocraticLM](https://github.com/Ljyustc/SocraticLM)
工具生态：[ToolLLM ICLR24](https://proceedings.iclr.cc/paper_files/paper/2024/file/28e50ee5b72e90b50e7196fde8ea260e-Paper-Conference.pdf) · [AnyTool 2402.04253](https://arxiv.org/abs/2402.04253) · [MCP-Zero 2506.01056](https://arxiv.org/html/2506.01056v4) · [Gorilla/BFCL](https://github.com/ShishirPatil/gorilla) · [Agent Skills 规范](https://agentskills.io/specification) · [MCP Registry](https://registry.modelcontextprotocol.io) · [MCP 工具投毒实测](https://neuraltrust.ai/blog/mcp-tool-poisoning) · [A2A v1.0](https://a2a-protocol.org) · [Voyager 2305.16449](https://arxiv.org/abs/2305.16449) · [AWM 2409.07429](https://arxiv.org/abs/2409.07429) · [ExpeL AAAI25](https://ojs.aaai.org/index.php/AAAI/article/view/34831) · [Letta](https://github.com/letta-ai/letta) · [Zep 2501.13956](https://arxiv.org/abs/2501.13956) · [Mem0 2504.19413](https://arxiv.org/abs/2504.19413)
