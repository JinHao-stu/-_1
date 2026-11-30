# COISLE 全链路问题总账与不停机改造方案

> 定稿：2026-11-30
> 需求参考：`COISLE-最终总体方案 Final 1.3`
> 架构目标见 `docs/COISLE-RUNTIME-BUILD-BLUEPRINT.md`
> 本文是**问题清单 + 修法 + 不停机改造次序**，一次交付，不再分批出稿。

---

## 0. 结论

**不推倒重来。** 采用「并行新链路 + 逐面切换」：现有 115 个 API 分支、24 个文档键、246 项测试、所有可见交互全部保留不动；新链路以旁路方式并行建设，逐面验证后切换，旧实现保留到对应面验证通过为止。

为什么这比“彻底推翻”强：

| 维度 | 推翻重写 | 本方案 |
|---|---|---|
| 已验证能力 | 40+ 功能模块（labs、games、Excalidraw、media-proxy、assessment、teams、research、browser、cards、notes）全部要重做，3–4 个月且大概率功能更少 | 全部原样保留，只换它们的调用方式 |
| 回归风险 | 全量重写 = 全量回归，现有 246 项测试要重写 | 现有测试作为不变式，每阶段必须全绿 |
| 交付节奏 | 一个大版本后才知道对错 | 每一周都有可用的新能力，且随时可停 |
| 出错代价 | 出错即线上不可用 | 出错只影响新链路，旧链路一直在跑 |
| 能力上限 | 受限于重写窗口 | 逐面叠加，上限高于一次重写（重写完还要再等 P3/P4） |

**硬性原则（写进每一步）**
1. 不删除任何现有路由、组件、按钮、交互；先加后删，删除要等对应面切换并验证通过。
2. 每阶段 `npm test`（246 项）必须全绿，且新增本阶段契约测试。
3. 数据只加不删；新链路双写，老字段继续读写；冲突以显式版本号判定，不静默覆盖。
4. 影子模式：新决策先记录不执行，比对差异后才生效。
5. 一次只切一个面；每面有独立开关和回滚。
6. 出错时关掉开关即刻回到现状。

---

## 1. 全链路断点地图

```mermaid
flowchart TB
  IN["学生输入 / 学习行为"] --> T1{"1 意图与触发<br/>断点：关键词正则<br/>ChatView.jsx:1516-1520"}
  T1 --> T2{"2 路由分流<br/>断点：四套入口各管一段<br/>chat / lesson / mastery / team"}
  T2 --> T3{"3 学情读取<br/>断点：掌握度错题闪卡全不参与<br/>lesson.mjs:702-734"}
  T3 --> T4{"4 决策<br/>断点：director 只塞提示词<br/>ChatView.jsx:1008"}
  T4 --> T5{"5 上下文装配<br/>断点：只保留首句 静默丢弃<br/>context-engine.mjs:889"}
  T5 --> T6{"6 生成<br/>断点：模型自由输出 协议靠自愿<br/>ui-protocol.mjs:28"}
  T6 --> T7{"7 渲染<br/>断点：只渲染 msg.ui[0]<br/>ChatView.jsx:3015"}
  T7 --> T8{"8 作答与判分<br/>断点：课程题不判分<br/>Questionnaire.jsx:45"}
  T8 --> T9{"9 状态写回<br/>断点：只看 correct<br/>plan.mjs:116"}
  T9 --> T10{"10 沉淀与复用<br/>断点：无统一产物身份<br/>growth.mjs:211"}
  T10 --> IN

  classDef brk fill:#fbeeee,stroke:#b96060,color:#5c2626;
  class T1,T2,T3,T4,T5,T6,T7,T8,T9,T10 brk;
```

十个断点中，**3、4、8、9、10 是同一个病的五个切面**：链路里没有一份“学生状态”，也没有一个“这一轮到底要干什么”的决定，因此教学只能靠模板补齐、掌握只能靠次数累计、产物只能各存一份。

---

## 2. 问题总账

严重级：**P0** 阻断或直接导致用户数据/输入丢失；**P1** 严重功能错误或教学失效；**P2** 体验缺陷；**P3** 瑕疵与债。

### 2.1 入口与触发（T）

| # | 现象 | 证据 | 根因 | 修法 | 验收 |
|---|---|---|---|---|---|
| T-1 | 排队追问输入被清空且永不发送 | ChatView.jsx:1382-1388；Composer.jsx:36-38 | 队列只存不渲染，Composer 忙时直接 return | 渲染队列条（可删/可发），流结束自动出队 | 流式中发第二条，队列可见且自动发出 |
| T-2 | 点“停止”后本轮内容直接丢失 | ChatView.jsx:1727-1735；chat-concurrency.js:9 | `stop()` 先使 token 失效，abort 分支永不执行 | 先 flushLive 再 abort，catch 分支容忍 aborted | 点停止保留已生成文本，刷新仍在 |
| T-3 | “生成中”永不结束，操作条与追问建议不出现 | ChatView.jsx:1063,1210-1228；chat-concurrency.js:26-31 | `streaming:true` 从不清除，字段合并不覆盖 | 收尾/停止/失败三处补 `streaming:false` | 流结束无光标，操作条出现 |
| T-4 | “讲透/系统讲”不触发完整课程 | ChatView.jsx:1516-1520 | 触发词表与产品口径不一致 | 改“教学意图”判定，词表只做兜底 | “把中心极限定理讲透”进课程链 |
| T-5 | 联网命中后学生原话被抹掉 | ChatView.jsx:1698-1704 | `question` 只拼 webBlock | 首项无条件用原话，检索块作为附加 | listen 收到用户原句 |
| T-6 | 自动推断的讲解模式覆盖用户选择并跨对话残留 | ChatView.jsx:1427-1429,676-678 | 一次性推断写回全局 mode | 独立 `depthOverride`，只影响本轮 prompt | 推断后模式选择器不变 |
| T-7 | 重生成是追加不是替换 | ChatView.jsx:1800-1827,1069 | 提交时只 append | 传目标消息 id，提交时 filter 替换 | 重生成后只剩一条 |
| T-8 | 路由准备窗口内按 Enter 输入丢失 | ChatView.jsx:1382-1388,1431-1440 | `setStreaming` 置位太晚 | 入口即置位 + 队列条 | 发送后立刻 Enter 输入可见 |

### 2.2 学情读取与决策（D）

| # | 现象 | 证据 | 根因 | 修法 | 验收 |
|---|---|---|---|---|---|
| D-1 | 无论学生掌握度多少，director 读到的学情恒为常量 | ChatView.jsx:539-545,996-998；director.mjs:66-118 | `resolveConcept` 只返回 id/name | 保留 mastery/attempts/history 并裁剪 | 连错 3 题后 stance 转 support |
| D-2 | 决策只在浏览器跑，服务端与全局 AI 入口行为不一致 | app/src/lib/director.js:1；functions/director.mjs:197-204 | `functions/` 无任何文件引用 director | 决策移到服务端，前端保留现有可见效果 | 两入口 stance 一致 |
| D-3 | 长会话“忘了”早先约束，只记每轮首句 | ChatView.jsx:1012；context-engine.mjs:889,934 | 首句截断 + 超预算静默丢弃 | 摘要留首尾句，`dropped>0` 写入 prompt | 模型能引用第 3 轮的约束 |
| D-4 | 待发送的本地事件被当成事实喂给模型 | ChatView.jsx:1023；ai.js:294,307 | `eventQueue.peek()` 直接进上下文 | 只放已确认事件 | 离线提问时提示中无该事件 |
| D-5 | 图闸门根本不看 `ui` 块，模型已出图仍被拦 | ChatView.jsx:2702-2711,1391-1394 | 闸门只看 labs/chart 卡片 | 闸门改判 ui 文档内是否已有图 | 已出图不再拦 |
| D-6 | 闸门无退出路径，补的图对非统计主题也是 CLT | ChatView.jsx:1391-1394；labs/registry.js:270-275 | 硬 return + fallback 恒为 clt | 增加“跳过配图”；无匹配返回 null | 非统计主题不再出现 CLT |
| D-7 | 模型同轮输出 ui+quiz 时 quiz 被静默丢弃 | ChatView.jsx:295-296 | 二选一策略，无提示 | 保留其一渲染，被丢弃块给出提示行 | 同轮 quiz 至少可见提示 |
| D-8 | 一轮含两份 UI 文档时只渲染第一份 | ChatView.jsx:3015-3021；ui-protocol.mjs:1346-1369 | 固定取 `msg.ui[0]`，dropped 未消费 | 遍历渲染 + dropped 提示 | 两份都可见 |
| D-9 | 图表卡永远不存在，闸门只能手点解除 | ai.js:437-451；ChatView.jsx:2706-2707 | 卡片解析丢掉 chart 类型 | 解析保留 chart 并走渲染分支 | 模型返 chart 卡闸门不触发 |

### 2.3 授课与讲题（C）—— 核心

| # | 现象 | 证据 | 根因 | 修法 | 验收 |
|---|---|---|---|---|---|
| C-1 | 课程生成拿不到任何学生数据，画像是硬编码常量 | ChatView.jsx:1538-1547；lesson-prompt.mjs:17；lesson.mjs:702-708,710-734 | 请求体只有 concept/question/context；`LEARNER_BASE_PROFILE` 冻结常量 | 画像改由 mastery/错题/闪卡/近期错误实时计算 | 弱概念课的 outline 含真实错题 |
| C-2 | 无模型或异常时回落到同一份模板课，字面意义的千人一面 | lesson.mjs:2141-2164,2109-2136,771-796,1231-1267,1043-1074 | fallback 只有 CLT 一套 + 通用骨架 | fallback 拆 ≥4 套领域模板 | 两个不同概念的 fallback 文本不相同 |
| C-3 | 课程没有任何诊断、分层、变式、迁移、复测环节 | lesson.mjs:615-686；lesson-prompt.mjs:42-50 | 验收标准是“模态齐全”不是“效果闭环” | outline 协议加 diagnostic/postCheck，validate 增加 | 课首出现前测，课尾出现变式题 |
| C-4 | 课程“小狗题”永不判分，讲完一节课与掌握度零关系 | ChatView.jsx:2911-2916,3001；Questionnaire.jsx:10,45,68；routes.mjs:2778-2810 | 只有生成+渲染，没有作答→判分→写回 | 新增 `/api/teach/lesson/answer`，复用服务端判分 | 答完 2 题后 plan.mastery.attempts=2 |
| C-5 | 结尾四件套展示的是模型编造的错题，闪卡/复习卡不落库 | lesson.mjs:1368-1419；UiDocument.jsx:317-382,345-374 | 缺“产物→落库”桥 | mistake_set 只填真实错题；闪卡块加“加入闪卡” | 加入后 cards.items +1；无错题不出该块 |
| C-6 | 每节课都被追加同一批概念无关的确定性块，模板味来源 | lesson.mjs:1663-1782,1716-1737 | `ensureModalities` 盲补 | 优先用 outline 内容，缺失才补并标记 templateFilled | 模型给了 quiz 时不再补通用题 |
| C-7 | 学完必须留作业写死两条，与掌握度和错题无关 | ChatView.jsx:2715-2742；LessonSession.jsx:327-336 | 排期不读 answers/adaptation | 按 needs-review 追加错题重做，按作答量定题量间隔 | needs-review 结课后有错题重做待办 |
| D-8 | 作业必须手点「加入我的计划」，且会覆盖他人待办 | lesson.mjs:1725,1532-1548；UiDocument.jsx:414-428；routes.mjs:3703 | 写回设计成人工确认 + 整体覆盖 plan | 后端幂等写入，按 id 合并，按钮改“已加入/撤销” | 课毕 plan.todos +7 且不覆盖其它待办 |
| C-9 | 没有学习日志/总结/学期回顾的数据源 | coach.mjs:39,47；ReceiptView.jsx:43-50 | 课程结束无结构化沉淀 | 每次课写 learningLog（概念/耗时/正确率/错题）+ 周聚合接口 | 完成一课后 learningLog +1 且可周览 |

### 2.4 掌握与评估（M）

| # | 现象 | 证据 | 根因 | 修法 | 验收 |
|---|---|---|---|---|---|
| M-1 | 同一会话 3 题全对即“已掌握”并快进 | mastery.mjs:7,30-38,256；lesson-session.js:644-685 | 阈值按次数不按跨会话/跨日；题与讲解同源 | 计入 sessionKey 去重，mastered 需跨日跨会话证据 | 同 session 连对 3 题 mastered=false |
| M-2 | 掌握度 = Beta 正确率 × 衰减，无提示依赖、无迁移、无延迟 | mastery.mjs:30-38；plan.mjs:116-134 | 单一标量 | 拆四账：正确/提示依赖/无辅助迁移/延迟保持 | 四项分别可见且不互相冒充 |
| M-3 | 闪卡自评直接计入概念掌握度 | plan.mjs:136-147；mastery.mjs:102-125 | 证据强度未区分 | 卡片证据降权或独立字段 | 只背闪卡 mastered 仍为 false |
| M-4 | 主动考核节奏可被 create 路径绕过，重复开题 | routes.mjs:3193-3199；assessment.mjs:88-125 | 节奏只在 `/due` 实现 | create 先走 `evaluateAssessmentDue`，命中 pending 直接返回 | 连调 7 次第 7 次被 dailyCap 拒 |
| M-5 | 主动考核多数不写回掌握度 | routes.mjs:3492-3508；IslandFocus.jsx:148-151 | probe 的 conceptId 靠猜 | 创建前用 `resolveConcept` 补齐 conceptId | 弱概念答错后 attempts+1 |
| M-6 | 30 分钟 TTL 过期过滤恒为真，旧题仍被顶出 | assessment.mjs:75-86；IslandFocus.jsx:65-72 | publicProbe 不返回 createdAt | publicProbe 补 createdAt/ageSec | 11 分钟前的 probe 不再返回 |
| M-7 | 探针答对后本地掌握度不刷新 | ChatView.jsx:364-373,2798；routes.mjs:3491-3508 | 只弹 toast 不回写 plan | 用返回的 mastery 回写 | 通过探针后掌握度环变化 |
| M-8 | 探针断网重试被 409 挡回，看不到结果 | GradedProbeCard.jsx:40-57；assessment.mjs:237 | 每次提交新建 requestId | 组件内缓存 requestId 复用 | 重试 requestId 相同且拿到判分 |
| M-9 | 同一次答题可能双写或漏写掌握度 | ChatView.jsx:375-377,2617-2620；app-context.jsx:594-610 | 本地与服务端两条通路、requestId 命名空间不同 | 统一服务端 attempt 为准，前端回落复用同 requestId | 同题只 +1 |

### 2.5 产物与渲染（A）

| # | 现象 | 证据 | 根因 | 修法 | 验收 |
|---|---|---|---|---|---|
| A-1 | UI 小测答案从未提交到任何地方 | UiDocument.jsx:206；ChatView.jsx:3018 | onQuiz 只弹 toast | 复用 mastery/assessment 写回通路 | 作答后出现写请求且掌握度变化 |
| A-2 | 游戏类型写死，模型无法产出新玩法 | ui-protocol.mjs:112,984 | GAME_TYPES 白名单 | 先扩类型白名单，再开“模型生成 HTML”通道（须审核+签名） | 新类型可渲染并有回退 |
| A-3 | 实验是内置模板，没有真实数据循环 | labs/registry.js:229-274 | BUILTIN_LABS 固定 | 实验卡走参数—运行—数据—导出循环 | 改条件重跑保留每次记录 |
| A-4 | 项目产物只是字符串标签，无统一身份与版本 | growth.mjs:211 | 无 artifact id/version | 统一 Artifact 注册表（id/version/source/baseVersion） | 产物可回溯来源与版本 |
| A-5 | 渲染失败没有统一回退，未知组件静默空白 | ui-protocol.mjs:984 | 校验只做类型判断 | 未知组件降级为文本摘要 + 提示 | 未知块有可见回退 |
| A-6 | 视频用第三方 iframe 且带 allow-same-origin，与本地沙盒策略不一致 | UiDocument.jsx:266,300 | 官方嵌入需要 | 与本地沙盒分开标记，权限显式声明 | 两类 iframe 权限策略可区分 |

### 2.6 状态、记忆与一致性（R）

| # | 现象 | 证据 | 根因 | 修法 | 验收 |
|---|---|---|---|---|---|
| R-1 | 学生状态分散在多个文档键，各存一部分 | cloud-docs.mjs:15-40（24 键）；twin/coach/learn/memory-system | 无统一投影 | 只读 LearnerState 投影，源数据不动 | 任一入口读到同一份状态 |
| R-2 | `/api/plan/import` 无 requestId、无 baseVersion，并发导入互相覆盖 | routes.mjs:3703-3709 | 直接 writeDoc | 加 baseVersion CAS + requestId 幂等 | 并发导入返回 409 不覆盖 |
| R-3 | 学习会话快照无 revision，旧快照可覆盖新状态 | lesson-session.js（version:1 无 revision） | 无版本 | 会话带 revision，旧版本拒绝写 | 旧快照写入被拒 |
| R-4 | 事件上限 2000，超了丢最旧 25%，审计链断 | events.mjs:15,18,211-212 | 容量策略即截断 | 事件归档到冷表 + 容量测试 | 超过阈值仍可查历史 |
| R-5 | 客户端事件 flush 会抹掉 await 期间新入队的事件，只在启动时触发 | event-log.js:24,35-45；app-context.jsx:333 | 无条件 write([]) | 只删本次已发 id，online 事件触发重放 | flush 期间写入的事件下次仍发送 |
| R-6 | 离线黏滞：应用不监听 online/offline，离线掌握度永不回补 | app-context.jsx:322,349,598-604 | 无监听器 | 注册监听 + 保留 requestId 重放 | 断网记录恢复后云端出现且不重复 |
| R-7 | 保存失败被吞，界面仍显示“已保存” | ChatView.jsx:1230-1239,1357-1361；app-context.jsx:819 | catch 吞异常后仍置 savedFlash | 失败显示可重试提示 | 断网发送显示失败而非已保存 |
| R-8 | 专家团失败回退时丢掉已检索到的来源 | ChatView.jsx:1690-1693,1620-1649 | fallback 未拼 webBlock | 回退分支带同一 webBlock | 回退回答含来源列表 |
| R-9 | 专家团成员匹配用子串包含，误触发 | team-runner.mjs:17 | `text.includes(name)` | 精确 mention 解析 + 同名歧义消解 | “Ally”不命中“Alley”成员 |
| R-10 | `/api/plan/import`、掌握写回等部分写入口无强制 requestId | routes.mjs:2453,3488,3514,3679 | requestId 可选 | 全部写入口强制 | 缺 requestId 直接拒绝 |
| R-11 | 掌握写回忽略已记录的 surface | routes.mjs:3679-3688；plan.mjs:116 | 只用 `correct` | 消费 surface 区分证据强度 | 卡片证据不再等同题目证据 |
| R-12 | 学习方法统计只统计不决策 | LessonSession.jsx:130-152；StudyMethodPicker.jsx:181-201；learning-methods.mjs:262-283 | 无效果→选择回路 | 低正确率方法降权，提示中给替代 | 方法正确率低于阈值时 prompt 含替代建议 |

### 2.7 前端体验与可靠性（X）

| # | 现象 | 证据 | 根因 | 修法 | 验收 |
|---|---|---|---|---|---|
| X-1 | 纯 UI/实验块、正文为空的回答刷新后消失 | ChatView.jsx:143-176 | `toSaved` 过滤条件漏 ui/labs/cards | 过滤条件补全 | 纯文档回答刷新仍在 |
| X-2 | 服务端会话只保留最后 200 条消息，前端无提示 | routes.mjs:2515,2519 | 硬编码上限 | 上限提为常量并提示，或分页 | 201 条时明确提示更早内容未加载 |
| X-3 | 作业去重集合永不清空，同概念不再排作业 | ChatView.jsx:2714-2742 | Set 只增不清 | 按“概念+轮次”去重 | 同概念二次学完仍排作业 |
| X-4 | 课程文档存档里保留 `correct:true` | lesson.mjs:1082-1088 | 判分依据与展示同源 | 渲染前移到服务端 probe | 存档 JSON 无 correct 字段 |
| X-5 | 存在两套 SSE 解析实现，CompanionPanel 行为与聊天不一致 | api.js:347-398；chat-stream.js:43,93-101 | 旧实现未跟进 | 转发到 `streamChatWithReasoning` | 两处中断/重试行为一致 |
| X-6 | 沉淀与画像写入失败无提示无重试 | ChatView.jsx:971 | catch 吞异常 | 走 save-queue 或至少 logEvent | 失败在事件日志可见 |

**统计：P0 9 条、P1 26 条、P2 15 条、P3 6 条，共 56 条。** 全部已核对代码位置。

---

## 3. 讲题能力重构（本次核心）

### 3.1 现状一句话

现在的“讲一节课”是：**一段硬编码人设 + 一份固定模态清单 + 一份通用 fallback 课**。学生数据（掌握度、错题、闪卡、笔记）全链路零参与，所以无论谁学，都是同一副骨架。

### 3.2 目标能力模型

一次“讲题”不再是一次文本生成，而是一条**带证据的教学回合**：

```mermaid
flowchart LR
  A["目标解析<br/>Goal Contract"] --> B["诊断<br/>2 题前测"]
  B --> C{"缺口在哪"}
  C -->|"概念缺口"| D["分层讲解<br/>直觉→形式→边界"]
  C -->|"流程缺口"| E["例题精讲<br/>完整worked example"]
  C -->|"易混"| F["最小对比<br/>反例与辨析"]
  D --> G["练习<br/>基础→变式"]
  E --> G
  F --> G
  G --> H["无辅助迁移<br/>新情境无提示"]
  H --> I{"达标"}
  I -->|"否"| D
  I -->|"是"| J["排复习<br/>间隔与到期"]
  J --> K["沉淀<br/>错题卡 闪卡 笔记 回顾"]
```

### 3.3 六个能力件

| 能力件 | 做什么 | 复用/新建 | 关键判据 |
|---|---|---|---|
| **Goal Contract** | 把这句话解析成「学什么、到哪算够、要什么证据」 | 新建，替代关键词触发 | 缺 evidence 要求时不进入讲解 |
| **Diagnosis** | 2 题前测定位缺口 | 复用 assessment 探针 + 服务端判分 | 前测必须判分并写回，不判分不进入讲解 |
| **Representation 选择** | 按缺口选载体（讲清/例题/对比/图/模拟/实验） | 复用 ui-protocol 块 + labs | 每种载体必须声明它产生的证据 |
| **Worked Example** | 完整例题 + 渐隐步骤 | 复用 lesson 的 steps 块 | 学生能独立复现渐隐步骤 |
| **Transfer Item** | 无辅助新情境题 | 新建（复用 assessment 判分） | 无提示、新情境才算迁移 |
| **Review Scheduling** | 间隔复习与到期提醒 | 复用 assessment cadence + 现有 todo | 复习证据与首学证据分开记账 |

### 3.4 硬规则（直接进代码与 prompt）

1. **画像不许硬编码。** 删除 `LESSON_AUDIENCE`（lesson-prompt.mjs:17）与 `LEARNER_BASE_PROFILE`（lesson.mjs:702）；画像由 `mastery + 错题 + 闪卡 + 近期错误 + 当前目标` 实时算出。
2. **讲之前必须先测。** 没有诊断证据不进入完整讲解，走“最小解释 + 一道辨认题”。
3. **一次答对不等于掌握。** 掌握度四账分离：即时正确、提示依赖、无辅助迁移、延迟保持。
4. **同一会话不算掌握。** 掌握判定需跨会话或跨日证据。
5. **模板块只能补缺，不能盖过。** `ensureModalities` 只在完全缺失时补通用块，并打标记。
6. **fallback 必须领域化。** 至少四套（统计/几何/物理/经济），不再一字不差地复用 CLT。
7. **每个动作都要能产出证据。** 不能产出证据的动作（如装饰性动画）不进入教学回路。
8. **答错先建候选误解，不写死结论。** 误解带证据、置信度、有效期与“下一道区分题”。
9. **要学生说清目标时才问。** 目标冲突用 ASK 给 2–3 个选项，不用长篇追问。
10. **证据不足就 WAIT。** 沉默是合法结果，并记录决策理由。

### 3.5 讲题链路的改造落点

| 环节 | 现状位置 | 目标落点 | 改动性质 |
|---|---|---|---|
| 目标解析 | ChatView.jsx:1516 关键词 | 服务端 Goal Contract（新增 `runtime/turn/goal.mjs`） | 新增，保留旧触发做兜底 |
| 诊断 | 无 / lesson-session.js:439 | 复用 assessment create+answer（补 conceptId） | 接线 |
| 讲解 | lesson.mjs buildLesson | 同函数，prompt 换画像与证据 | 改输入不改结构 |
| 判分写回 | 无 | 新增 `/api/teach/lesson/answer` | 新增路由 |
| 掌握 | mastery.mjs:30 | 四账拆分 + sessionKey 去重 | 改算法，保留字段兼容 |
| 复测 | assessment cadence | 复用，扩到课程链 | 接线 |
| 沉淀 | growth.mjs 字符串 | Artifact 注册表 + learningLog | 新增表与结构 |

---

## 4. 不停机改造次序

每阶段三件套：**做什么 / 不变式 / 完成标志**。不变式全部满足才进下一阶段。

### 阶段 0：止血

- **做**：T-1、T-2、T-3（输入丢失、停止丢内容、生成中不结束）、R-7（保存失败误报已保存）、X-1（纯文档回答消失）、M-8（探针重试 409）。
- **不变式**：不改任何数据结构与路由；`npm test` 246 全绿。
- **完成标志**：发消息、停止、重生成、刷新四类场景人工验收通过。

### 阶段 1：给状态装上眼睛

- **做**：新增只读 `LearnerState` 投影（从 `plan.mastery` + `twin` + `coach` + `events` 计算，不新建存储）；D-1（director 读到真实掌握度）、D-3（摘要留尾句+丢弃提示）、D-4（只喂已确认事件）、C-1（画像改实时计算，删硬编码人设）。
- **不变式**：不改旧存储结构；老字段继续读写；画像计算失败时回退旧常量（不删常量，只降级）。
- **完成标志**：同一概念连错 3 题后 stance 与讲解选材明显变化；长会话能引用第 3 轮约束。

### 阶段 2：让教学闭环成立

- **做**：C-3（outline 加 diagnostic/postCheck）、C-4（课程题接服务端判分与写回）、C-5（错题只填真实错题、闪卡可加入）、C-6（模板块只补缺）、M-1（掌握需跨会话跨日）、M-2（四账分离）、M-3（卡片证据降权）、C-7/C-8/D-8（作业排期与落库幂等）。
- **不变式**：`/api/teach/lesson` 旧响应结构不变（新增字段只做增量）；掌握度字段只加不减，旧读取继续可用。
- **完成标志**：讲完一节课后 plan.mastery 有真实作答记录；同 session 连对 3 题不再判定已掌握；作业自动进计划且不覆盖其他待办。

### 阶段 3：决策与一致性

- **做**：R-2（plan/import CAS）、R-3（会话 revision）、R-4（事件归档与容量测试）、R-10（写入口强制 requestId）、R-5/R-6（事件 flush 与离线重放）、R-11（消费 surface）、R-9（专家团精确匹配）、X-5（统一 SSE 解析）。
- **不变式**：所有写接口加校验而非改语义；旧客户端不带 requestId 时给明确错误而不是静默写。
- **完成标志**：并发导入返回 409；离线记录恢复后云端出现且不重复；旧快照写不进去。

### 阶段 4：产物层统一

- **做**：A-1（UI 小测接写回）、A-4（Artifact 注册表：id/version/source）、A-5（未知组件文本回退）、D-5/D-6（闸门改判 ui 文档 + 跳过配图）、D-7/D-8（多文档与丢弃提示）、A-6（iframe 权限分类）、C-9（learningLog 与周回顾）。
- **不变式**：旧 `coisle.ui/v1` 文档继续能渲染；新外壳只是套一层，旧渲染分支保留。
- **完成标志**：模型出图后不再被拦；同轮多产物都能看见且有一个主焦点；未知块有可见回退。

### 阶段 5：评估闭环

- **做**：M-4/M-5/M-6/M-7/M-9（节奏统一、conceptId 补齐、TTL、写回刷新、双写去重）、C-2（fallback 领域化）、R-12（方法效果回路）。
- **不变式**：现有 quiz 与探针两条通路都保留，统一走服务端 attempt。
- **完成标志**：一次答题只 +1 次掌握记录；重复开题被 dailyCap 拦；不同概念的 fallback 文本不同。

### 阶段 6：影子决策与逐面切换

- **做**：服务端决策记录（只记录不执行）→ 比对差异 → 逐面启用 → 关闭旧路径对应分支。
- **不变式**：每面一个开关；关闭开关即刻回到现状。
- **完成标志**：同一事件重放得到同一决策；回放报告可定位证据。

### 阶段 7：产物层扩展

七类对话内产物（网页快照、视频、音乐、游戏（类似星露谷 和 4399 这样的 HTML 小游戏）、实验、画图、考试）在对话内直接可用，尽可能复用现有组件，有必要的话新建第二套渲染器。

---



---

---

## 7. 待补齐的审计域

本文覆盖：对话主链路、授课与讲题链路、状态与一致性、前端体验。下一轮补：媒体与产物质检（audio/video/web 三条链路的失败降级与版权）、多智能体与研究链路（团队调度、引用可验证性）、部署与云本地一致性（鉴权、配额、迁移脚本）。这三块完成后合并进本总账的 2.5–2.7。
