# COISLE 共屿 · 计划 V3.0（基线，2026-11-21）

> 本文件取代 V1.0/V2.0 的对外叙事层，作为全体 Agent 的唯一基线。
> 机制内核继承 V1.0/V2.0 原文（.tmp_extract/plan1.txt、plan2.txt，供深挖），表达层按用户 v3 修订令全面现代化。

## 0. 版本变更记录（用户修订令，2026-11-21）

| # | 变更 | 说明 |
|---|---|---|
| 1 | **删除岛屿隐喻体系** | "我的岛/迷雾/卡点潮汐航标桥漂流瓶群岛"不再作为产品语言；机制全部保留，改用现代词汇 |
| 2 | **删除氛围渲染** | 不做大幅装饰性插画（动漫/风景渲染）；高级感来自排版、动效、材质 |
| 3 | **风格改为现代大厂级** | 对标 OpenAI/Anthropic/Google 产品质感；布局骨架仍以参考图为准（不规则圆角、不对称排版、图标栏、pill 导航、玻璃拟态、衬线大标题） |
| 4 | **全智能学习·科研链路** | 由顶尖论文与顶尖 Agent 调研驱动（C-01/C-02 执行调研后固化到架构 V3） |

## 1. 定位（一句话）

> **COISLE 共屿：全智能学习与科研 harness。一个简洁的输入框，展开为一个懂你卡点、沉淀你经验、证明你成长的智能工作台。**

- 对内：Personal Agent Network——不只帮我干，更让我会干
- 差异化三件事（锁定）：知道你**为什么**不懂（Why-Stuck）；你的有效解法经授权**传给后来者**（Inherit）；成长记录**透明、可改、可作证**（Auditable Growth）

## 2. 产品词汇表（现代版，替代岛屿词汇）

| 旧词汇（弃用） | 新词汇 | 对应机制 |
|---|---|---|
| 我的岛 / 陆地 / 迷雾 | **知识图谱 Knowledge Map** | 个人掌握图谱：已掌握 / 未掌握 / 证据不足三态，先修关系连线 |
| 卡点（保留概念，去岛屿化） | **卡点诊断 Diagnosis** | K1–K8 困难分类 + 假设-探针-更新 + BKT |
| 潮汐 / 筑堤 | **智能复习 Smart Review** | 基于真实错误与记忆衰减的间隔复习 |
| 航标 | **经验卡 Experience Card** | 结构化经验（触发/误解/解法/反例/边界/验证次数），被复用且反馈有效才升级 |
| 桥 | **授权共享 Share Grant** | 逐条预览、脱敏、显式授权 |
| 漂流瓶 | **匿名答疑 Anonymous Q&A** | AI 先过滤，真人补充 |
| 群岛 | **团队空间 Team Space** | 团队/跨校区协作 |
| 回执 | **学习回执 Learning Receipt** | AI 使用透明报告，可导出 PDF |
| 迷糊岛民 | **反向教学 Teach-Back** | 你教 AI 学员，教不清不点亮掌握 |

## 3. 机制内核（锁定，不得改动语义）

K1–K8 困难分类；L1–L5 证据等级（元数据/摘要/全文/定量核对/独立复现）；L0–L4 自治等级；律令器典治理；四模式 Teach/Guide/Execute/Co-create + 显式开关；Fact/Lesson/Pattern 记忆 + 写入门 + 三阶段管道（采集→判别→入册）+ 夜间整理；经验卡生命周期（capture→validate→canary→observe→promote→rollback）；k-匿名；记忆保险箱；Real/Minimal/Planned；RSI 自进化；单主 Agent + 按需专业子 Agent；科研链 S0–S6；对照三层评测。

## 4. 核心链路（七条，全智能版）

**① 卡点诊断链**：提问/做题 → 捕获学习信号 → 困难假设（K1–K8+置信度）→ 探针验证（1–2 个最小问题）→ 证据不足继续观察 / 分流（知识型→检索补先修换解释；策略型→拆推理引导）→ 反向教学验证 → 迁移小测 → 更新知识图谱与智能复习计划 → 生成候选经验 → 用户确认入记忆 →（可选）授权共享为经验卡 → 回执片段

**② 经验流转链**：AI 抽取候选经验卡 → 用户预览脱敏 → 逐条授权 → 质量审查 → Commons 发布 → 他人 Agent 按需拉取（带推荐理由）→ 真实复用反馈 → 卡片升级（验证次数+）→ 贡献护照记录"帮助了多少人"

**③ 学习回执链**：会话自动汇总（我问了什么/AI 做了什么/我自己完成了什么/引用核验状态）→ 用户控制导出 PDF/链接

**④ Harness 执行链**：输入 → 权限验证 → Intent Router → Context 最小化构建 → Policy Check → Planner → Skill Discovery → Tool Selection → Execution → Evidence Verification → Result Evaluation → Memory Update → Delivery；AgentRun 全量记录；状态机 + 四级"完成"判定（模型认为/工具执行/验证通过/用户确认）

**⑤ 记忆链**：写入门（证据+置信度+确认+过期时间）→ 采集→判别→入册 → 夜间整理（合并去重/衰减/归纳 Pattern）→ 检索置信度门控（低置信不用于个性化）

**⑥ RSI 自进化链**：capture → validate → canary → observe → promote → rollback；先写评测集再发布；跨域分域验证；审计反馈回流改进（grill-me/show-me 门的运营化）

**⑦ 科研链**：选题（项目兴趣→问题搁置架→课程基础→方法能力→候选问题→文献反例→数据可得性→伦理可行性→小规模试验）→ 证据分级 L1–L5 → 流程 S0–S6 → 同行互评（AI 自检/真人互评/AI 辅助整理）→ 预答辩训练 → 科研资产版本化沉淀

## 5. UI 宪法（最高设计法）

1. **一切以参考图为准**：不规则圆角容器（不对称 radius）、不对称布局、左侧圆角图标栏（可动画收展）、顶部 pill 模型选择器、玻璃拟态卡片、衬线大标题 + 无衬线 UI 正文、macOS 式窗口点
2. **现代大厂质感**：克制配色（中性底 + 单一强调色系，明暗双主题）、精确留白、高级动效（不用插画堆气氛）
3. **招牌时刻**：Spotlight 简洁输入框 → 打开 → 输入框生长展开为完整 harness 工作台（侧栏滑入、内容浮出、分镜化）
4. **生成式 UI**：对话内嵌可交互卡（知识图谱快照、小测、引用、图表）、AI 思考可视化、图片生成动画
5. **对标**：Gemini / ChatGPT / Claude Desktop / Antigravity 的 harness 体验
6. 必用组件清单（纪律 D7）：ReactBits 38 项 + aiuxplayground 灵感（liquid-gooey/card-folder/thinking-orbs/citations/granular-consent/transitions-dev 等）+ uiverse cowardly-quail-47 + prompt-kit/assistant-ui 对话气质 + loading-motion-skill

## 6. 调研任务（驱动链路升级，C-01/C-02 执行）

- **顶尖论文**：知识追踪（BKT/DKT/SAKT）、检索练习与间隔效应、学习者教授效应、元认知、LLM Agent harness 架构、Agent 记忆系统（Mem0/Letta/MemGPT）、自我改进 Agent（RSI/self-improvement）、生成式 UI、智能导学系统（Khanmigo 评测等）
- **顶尖 Agent**：Claude Code / ChatGPT Agent / Gemini Deep Research / Manus / Devin / OpenAI Agents SDK / LangGraph / Temporal / MCP 生态——提取可借鉴的 harness 模式
- 每条结论附可核实来源（D3）

## 7. 交付物

- docs/architecture-v3.md（架构蓝图，C-01）
- docs/verified-sources.md（调研+核验，C-02）
- docs/design-system.md（设计系统+组件全映射，C-03）
- app/（可运行作品：开屏 → Spotlight → harness，六大视图：首页/知识图谱/对话/经验 Commons/学习回执/设置 + 个人主页）
- docs/AUDIT.md（C-06 审计报告）
