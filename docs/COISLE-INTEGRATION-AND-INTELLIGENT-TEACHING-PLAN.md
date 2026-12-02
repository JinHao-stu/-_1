# COISLE 串链与智能讲授方案（2026-12-02）

基于 v6.8.0 代码实况核查（非蓝图愿景）。三份前置文档：
`COISLE-RUNTIME-BUILD-BLUEPRINT.md`（目标契约）、`COISLE-PROBLEM-LEDGER-AND-FIX-PLAN.md`（56 条台账）、
`COISLE-SYSTEM-AND-TEACHING-FLOWS.md`（链路描述，部分内容已过时，见附录）。

---

## 一、现状：装线跑了一半，讲授的证据回路断在客户端

### 1.1 界面清单（17 个挂载视图）

chat（主对话/课程/掌握学习/研究面板）、teams（专家团）、plan（计划/课本/掌握度）、
cards（闪卡 SRS）、vault（笔记+双链图谱）、mindmap（导图/大纲/手绘）、palace（知栖）、
canvas（画布房间）、workflows（工作流）、browser（内置浏览器）、dream（跨笔记联想）、
receipt（回执）、profile、settings、community、commons、admin。
**死代码**：home / map / Launcher —— 知识地图有完整 UI 却没有入口。

### 1.2 运行时装线落地度

| 环节 | 状态 | 证据 |
|---|---|---|
| 服务端导演 | 已在 chat 两个表面**实际接管**（stance/moves），仅影子记差异 | `ChatView.jsx:1279,2047`、`routes.mjs:3982` |
| 学情投影 learner-state | 已统一读 plan/twin/coach/events，但只注入 chat 与 lesson | `learner-state.mjs:8-55` |
| /api/turn 网关 | **不存在**。决策仍是提示词装饰，不是 Action 分派 | 全仓无 turn 路由 |
| 9 张 runtime_* 表 | **0/9**。事件归档仍写在文档数组里 | `schema.sql` 仅 2 表 |
| 执行器 | 0/7 | — |
| 产物注册表 | 仅前端内存，跨端不可信 | 唯一调用方 `session-spine.js:217` |
| CAS/revision | 部分：409 已做，requestId 仍可选、revision 只在前端 | `routes.mjs:2555,3777` |
| 止血三条（流式/丢内容/队列） | 已修 | `ChatView.jsx:970,1507,2482` |

### 1.3 讲授智能度（十条硬规则打分）

已满足 6 条：画像实时注入、讲前强制诊断、一次对≠掌握、模态只补缺、fallback 分学科、
动作产事件证据、错题产候选误区。未满足/半满足 4 条，其中**最致命的是第 4 条**：

> **四账本有数学、无数据。** `mastery.mjs:91-96` 定义了 immediate / hintDependency /
> transfer / retention 四个 facet，`plan.mjs:128` 的 `applyMasteryAttempt` 支持
> hintUsed/transfer/delayed —— 但客户端 `api.js:203` 从来只传 `conceptId/correct/requestId`。
> 除卡片复习外，提示依赖、迁移、延迟保持**三本账恒为空**，掌握度实际仍是一个标量。
> 分级讲了，账记不回来。

其余两条断点：
- **专家团看不到学情**：teams 只拿 memory/cards/notes（`routes.mjs:1180-1199`），无掌握度投影——
  同一个"不会"，chat 知道，teams 不知道。
- **导演姿态靠词表**：listen/probe 全正则命中（`director.mjs:29-38,118-120`），
  追问不是"目标冲突判断"，WAIT 不是通用合法态。

### 1.4 界面孤岛 Top 5

1. mindmap 产物纯 localStorage，不进笔记/计划/学情。
2. teams 产出与 mastery / plan / receipt 完全脱节。
3. 知识地图（map）整页未接入。
4. receipt 只读 runs，不回写、不反映 palace/mindmap/teams 行为。
5. 掌握度只影响 plan/chat 教练，不反馈 teams、dream、vault 图谱。

---

## 二、诊断：为什么"感觉是死的"——三个断裂

1. **写入断裂**：每个界面各自记账（chat 一份、teams 一份、mindmap 一份 localStorage），
   没有一个服务端事实层。学生昨天在专家团暴露的误区，今天讲题时系统一无所知。
2. **读取断裂**：context-engine 召回只在前端跑（`ai.js:4`），lesson/chat/teams 各自取数，
   画像深度不一致。所谓"记忆"是几套互不相通的局部变量。
3. **证据断裂**：教学动作发生了（讲、练、测），但区分"蒙对 / 提示后对 / 换情境还会 /
   隔了三天还会"的字段在链路上根本不存在。系统对"你到底会不会"的判断是**噪声**。

世界级产品和普通产品的差距不在模型，在这三层。ChatGPT 没有你的四账本，
Khanmigo 没有可回写的产物和误区图谱。**把证据回路闭合，就是护城河。**

---

## 三、蓝图：一条脊椎 + 一个读模型 + 一张回写矩阵

### 3.1 脊椎（服务端事实层）

```
turn 事件 → 导演决策 → 执行器动作 → 产物 → 结果(evidence) → 学情写回
```

- 建 `runtime_*` 表（先只建 3 张：`events`、`artifacts`、`turn_decisions`，够用再加）。
  现有 events 归档数组、artifact-registry 纯函数迁入，旧路径保留双写。
- `/api/turn`：接收用户消息 + 会话 revision，返回 `{decision: ACT|ASK|DEFER|WAIT, action, artifacts}`。
  **逐面切换**（沿用 serverDirector 影子开关模式，`runtime-flags.js:25`）：先 chat 影子对比，
  差异收敛后 teach 面切主，最后 teams。旧 `/api/chat` 不删。
- 执行器不重写，**包装现有函数**为 7 个：answer / teach / quiz / generate_artifact
  （game/experiment/chart/mindmap，现 lesson.mjs 与 game-studio.mjs 已有）/ schedule（plan）
  / remember（memory-system）/ dispatch_team（teams）。每个执行器的产出必须落
  artifact 行 + outcome 事件。

### 3.2 统一读模型（一张脸对所有界面）

- learner-state 投影升级为服务端每次调用的标准注入：chat、lesson、**teams**、plan、dream、
  receipt 全部吃同一份 `learnerBrief`（掌握度四账、候选误区、近期错误、当前目标、情绪信号）。
- context-engine 移到服务端（或共享模块），routes 真正引用它；teams 的每个 Bot 私有记忆
  之外强制拼接公共学情段。
- 记忆写入收口：手动记忆 + 前端提取候选 + 事件派生三路，统一进 memory-system 的
  待确认队列（保持 candidate→confirmed 二段式）。

### 3.3 回写矩阵（每个界面必须留下什么）

| 界面 | 现在回写 | 必须新增回写 |
|---|---|---|
| chat/lesson | 事件、掌握度(标量) | hint/transfer/delayed 标记、产物行 |
| cards | 掌握度(card 面) | lapse→候选误区 |
| teams | memory、cards | 任务产物→artifacts；成员结论→事件；错误暴露→掌握度 |
| mindmap | 无 | 接 artifact-registry（云端文档），导图节点↔概念节点链接 |
| vault/dream | 笔记 | 引用关系→概念图谱边 |
| receipt | 只读 | 变为 artifacts+events 的查询视图，自动含全界面 |
| plan | 排期 | 排期权重读四账本衰减（retention 低的先排） |
| browser/workflows | 笔记/cards | 同 artifacts |

**验收标准**：学生在任意界面做任意学习动作，receipt 页和另一个界面的教练建议都能立刻看到它。

---

## 四、智能讲授五步（串链之后的上层智能）

1. **四账本闭环（先修数据通路，成本最低、收益最大）**
   客户端提交 hintUsed / 题目挂 transfer-context 标记 / 复测带 days-since-first 延迟标记；
   同会话答对只进 immediate 账，隔日无提示才进 retention。mastered 判定改为
   四账联合门（已有雏形 `mastery.mjs:273`，补齐数据即生效）。
2. **表征选择由缺口类型驱动，而非清单补缺**
   诊断结果分型：*概念缺失*→讲解+类比；*提示依赖*→去脚手架的渐退练习；
   *迁移失败*→新情境变式；*混淆*→最小对比对（minimal contrast）；*流畅度低*→定时练。
   分型规则读候选误区表 + 四账本，不读关键词。
3. **误区生命周期**
   candidate（一次错）→ active（二次复发或跨情境复发）→ resolved（无提示迁移+延迟保持双过）。
   active 误区强制进入下次讲解开场和复习排期；这就是"系统记得你怎么错的"。
4. **导演从词表升级为判断**
   用模型对（目标 + 证据 + 情绪信号）做 ACT/ASK/DEFER/WAIT 决策，正则降为兜底；
   WAIT 成为通用合法态（证据不足、疲劳信号、目标不明时系统宁可不讲）。
5. **间隔与讲授合流**
   plan 教练的排期由 retention 衰减半衰期驱动（已有 120 天半衰模型），
   "今天讲什么"=  decay 最快的 active 误区 + 最弱概念 + 目标契约交集；
   讲完即排下次复习，形成 讲→练→隔→测→再讲 的自动循环。

---

## 五、差异化定位（对外一句话）

> **"AI 老师很多，记得你怎么错的只有一个。"**
> ChatGPT 回答你，COISLE 追踪你的理解：四本掌握度账、误区生命周期、
> 证据驱动的教学决策、每个产物可回溯到你会不会。

对内的判定标准：任何新功能，问三个问题——产生事件吗？更新四账吗？读 learnerBrief 吗？
三问全否的功能不排期。

---

## 六、分阶段执行（增量、不推倒、每面可回退）

| 阶段 | 内容 | 验收门 |
|---|---|---|
| **S1 数据通路**（最小改动） | 四账本客户端字段补齐；teams 注入 learnerBrief；requestId 强制 | hint/transfer/delayed 三账在真实使用中有非空数据 |
| **S2 服务端事实层** | events/artifacts/turn_decisions 三表上线，旧数据双写迁移 | 刷新页面/换设备产物与事件不丢 |
| **S3 回写矩阵落地** | mindmap 上云、teams 产物回写、receipt 变全界面视图 | §3.3 验收标准通过 |
| **S4 turn 网关** | /api/turn + 7 执行器包装，逐面影子→切换 | 导演决策差异率 <5% 后切主；随时可回退 |
| **S5 教学智能** | 缺口分型选表征、误区生命周期、WAIT 态、衰减驱动排期 | "分级讲题"在盲测中前测命中率与后测保持率显著优于现版 |
| **S6 收尾** | map 知识地图接四账上色复活；home/Launcher 删除或接入 | 无死代码；全站一套事实 |

红线不变：不删任何已发布路由/可见交互于替代面验证之前；`functions/` 改动同步 `server/`；
每阶段递增 VERSION、过 `dev/audit.mjs`、补 harness 测试。

---

## 附录：旧文档勘误

- `COISLE-SYSTEM-AND-TEACHING-FLOWS.md:1690`"课程 quiz 判分不自动"——已由
  `/api/assessment/answer` + recordMastery 自动写回。
- 同文 §12.2"掌握进度存 localStorage"——已服务端持久化（`/api/plan/mastery`）。
- BLUEPRINT 的 9 表方案按 §S2 裁剪为 3 表先行，其余 6 表（working_set、approvals 等）
  到 S4 有真实消费方再建。
