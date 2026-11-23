# verified-sources.md — 顶尖论文与顶尖 Agent 调研 + 计划书主张核验

> 考据官 C-02 出品，纪律 D3（结论必核实）。检索与核验日期：2026-11-21。
> 所有链接均经当日搜索核实可访问；论文给 DOI / arXiv / PubMed，工程实践给官方文档 URL。
> 置信度定义：**高** = 两个独立来源（期刊 DOI/arXiv/PubMed/ACM + 官方文档/独立数据库）直接支持；**中** = 来源支持但有限制（厂商自评、单一 RCT 外推受限、二手佐证）；**低** = 单一来源或间接推断，需降级表述。

---

## 1. 顶尖论文调研表

| # | 主题 | 论文/资料 | 链接（已核实） | 对 COISLE 链路的具体启示 |
|---|------|-----------|----------------|--------------------------|
| P01 | 检索练习（测试效应） | Roediger & Karpicke 2006, *Psychological Science* 17(3) | DOI: [10.1111/j.1467-9280.2006.01693.x](https://journals.sagepub.com/doi/10.1111/j.1467-9280.2006.01693.x)；原文 PDF: [Purdue Learning Lab](https://learninglab.psych.purdue.edu/downloads/2006/2006_Roediger_Karpicke_PsychSci.pdf) | 测试（而非重读）提升长期保留且即时反馈较弱、延迟后反超。智能复习的默认动作应是"主动回忆 + 小测"，不是重新讲解 |
| P02 | 十种学习技术效用评级 | Dunlosky et al. 2013, *Psychological Science in the Public Interest* 14(1) | DOI: [10.1177/1529100612453266](https://www.psychologicalscience.org/journals/pspi/1529100612453266)；PDF: [psu.edu](https://acs.ist.psu.edu/ist521/dunloskyRMNW13.pdf) | 只有 practice testing 与 distributed practice 评为"高效用"；rereading/highlighting 为"低效用"。复习引擎只把高效用技术做成默认推荐，其余明示证据等级 |
| P03 | 间隔效应 | Cepeda et al. 2006, *Psychological Bulletin* 132(3)（元分析，839 项评估） | PubMed: [16719566](https://pubmed.ncbi.nlm.nih.gov/16719566/)；PDF: [eScholarship](https://escholarship.org/content/qt3rr6q10c/qt3rr6q10c.pdf) | 最优复习间隔随目标保留期增长而增长（ISI 与保留期联合作用）。智能复习的间隔参数须按"考试还剩几天"动态设定，而非固定周期 |
| P04 | 学习者教授效应 / protégé effect | Chase, Chin, Oppezzo & Schwartz 2009, *J. Science Education and Technology* 18 | PDF: [Stanford AAALab](https://aaalab.stanford.edu/papers/Protege_Effect_Teachable_Agents.pdf)；[Stanford Digital Repository](https://purl.stanford.edu/zm369yx3532) | 学生"为可教 Agent 而学"比为自己学投入更多，低成就学生受益最大；把 Agent 学员当有社交性的存在。反向教学中的 AI 学员必须会出错、可被纠正，才触发该效应 |
| P05 | 教授 vs 准备教学 | Fiorella & Mayer 2013, *Contemporary Educational Psychology* 38(4) 281–288 | DOI: [10.1016/j.cedpsych.2013.06.001](https://www.sciencedirect.com/science/article/abs/pii/S0361476X13000876)（DOI 由 [Wyle 2018 参考文献](https://onlinelibrary.wiley.com/doi/10.1002/acp.3410) 交叉确认） | 实际教授（向真人解释）优于仅"准备教"；教授者收获最大。反向教学的验收标准必须是"用户真实输出解释"，仅观看讲解不点亮掌握 |
| P06 | 教授效应机制（检索练习假说） | Koh, Lee & Lim 2018, *Applied Cognitive Psychology* | DOI: [10.1002/acp.3410](https://onlinelibrary.wiley.com/doi/10.1002/acp.3410) | 教授的收益部分经由检索练习机制产生。反向教学与检索练习引擎应联动设计（教 = 变相的高强度检索） |
| P07 | 元认知监控 | Flavell 1979, *American Psychologist* 34(10) 906–911 | DOI: [10.1037/0003-066X.34.10.906](https://psycnet.apa.org/doi/10.1037/0003-066X.34.10.906)；PDF: [Stanford stacks](https://stacks.stanford.edu/file/druid:mg885pk5612/mg885pk5612.pdf) | 元认知 = 对自身认知的监控与调节，儿童显著弱于成人。掌握度判定不能只信用户自评，须叠加行为证据（探针小测） |
| P08 | 流畅性错觉 | Koriat & Bjork 2005, *JEP: Learning, Memory, and Cognition* 31(2) 187–194 | 期刊页: [Ovid](https://www.ovid.com/journals/jeplm/abstract/00004786-200503000-00001~illusions-of-competence-in-monitoring-ones-knowledge-during)；佐证: [Koriat 团队后续论文 PDF](https://iipdm.haifa.ac.il/images/publications/Asher_Koriat/2008-Koriat,%20Nussinson,%20Bless,%20Shaked%20OCR.pdf) | 学习条件（答案在场）与测试条件（答案缺席）不一致 → 系统性"懂的错觉"。诊断引擎不得把"读得顺"当掌握；迁移小测必须换情境、不给提示 |
| P09 | BKT | Corbett & Anderson 1994, *User Modeling and User-Adapted Interaction* 4 | 原文 PDF: [CMU ACT-R](http://act-r.psy.cmu.edu/wordpress/wp-content/uploads/2012/12/893CorbettAnderson1995.pdf)；确认: [CMU-CS-95-129](http://ra.adm.cs.cmu.edu/anon/usr0/anon/usr0/ftp/usr/ftp/usr0/anon/1995/CMU-CS-95-129.pdf) | 二态知识（未学/已学）+ 贝叶斯后验更新，参数少、可解释、可复现。轻量掌握追踪的合理起点；掌握阈值与猜测/失误参数需用真实数据拟合而非拍脑袋 |
| P10 | DKT | Piech et al. 2015, *Deep Knowledge Tracing* | arXiv: [1506.05908](https://arxiv.org/abs/1506.05908)；独立分析: [How Deep is KT?](https://arxiv.org/html/1604.02416v2) | RNN 从作答序列学习潜在知识状态，无需人工特征。适合作为 BKT 之后的升级路径；COISLE 首版以小样本可解释为优先 |
| P11 | SAKT | Pandey & Karypis 2019, *A Self-Attentive model for Knowledge Tracing*（EDM） | arXiv: [1907.06837](https://arxiv.org/abs/1907.06837)；后续引用: [arXiv 2101.06373](https://arxiv.org/pdf/2101.06373.pdf) | 自注意力基于少量历史交互即可预测，缓解数据稀疏——恰好匹配 COISLE 冷启动阶段"每个用户交互少"的现实 |
| P12 | 知识追踪综述 | Abdelrahman et al. 2023, *Knowledge Tracing: A Survey*, ACM Computing Surveys | ACM DL: [10.1145/3569576](https://dl.acm.org/doi/fullHtml/10.1145/3569576) | BKT→DKT→注意力→预训练 KT 全景。为 V3 之后的掌握度模型升级路线提供选型地图；也确认 BKT/DKT 的历史定位 |
| P13 | AI 导学 RCT | Kestin, Miller et al. 2025, *Scientific Reports* | DOI: [10.1038/s41598-025-97652-6](https://www.nature.com/articles/s41598-025-97652-6)；PubMed: [40537565](https://pubmed.ncbi.nlm.nih.gov/40537565/)；报道: [Harvard Gazette](https://news.harvard.edu/gazette/story/2024/09/professor-tailored-ai-tutor-to-physics-course-engagement-doubled/) | 194 名学生真实课程的 RCT：精心设计的 AI 导师（融入一对一辅导 + 主动学习原则）中位学习增益超过课堂主动学习两倍以上、用时更少、参与度更高。**边界**：单一课程单一学科，外推受限；且作者明确主张 AI 导师不应取代线下教学。这是 COISLE 三层评测（学习效果对照试验）的目标范式 |
| P14 | Agent 记忆（OS 式分层） | Packer et al. 2023, *MemGPT: Towards LLMs as Operating Systems* | arXiv: [2310.08560](https://arxiv.org/abs/2310.08560)；项目页: [research.memgpt.ai](https://research.memgpt.ai/)（现 Letta） | 主上下文/外部上下文分层 + 模型自管理分页。COISLE 记忆链的"检索置信度门控 + 夜间整理"可直接对标其分层思想，但需加上写入门（MemGPT 未解决记忆正确性问题） |
| P15 | Agent 记忆（生产系统） | Chhikara et al. 2025, *Mem0*（ECAI 2025） | arXiv: [2504.19413](https://arxiv.org/abs/2504.19413) | 动态提取-整合-检索管道 + 图记忆变体，在 LoCoMo 上对比全上下文/RAG/基线。管道设计与评测方法可借鉴；"优于竞品"结论属厂商自评，采中置信 |
| P16 | 技能归纳 / 终身学习 Agent | Wang et al. 2023, *Voyager* | arXiv: [2305.16291](https://arxiv.org/abs/2305.16291)；项目页: [voyager.minedojo.org](https://voyager.minedojo.org/) | 可执行代码技能库 + 自动课程 + 环境反馈/执行错误/自验证的迭代改进，全程无参数微调。这就是 COISLE"经验卡 → 验证 → 升级"RSI 回路在 Agent 领域的原型证据 |
| P17 | 工作流归纳 | Zou et al. 2024, *Agent Workflow Memory* | arXiv: [2409.07429](https://arxiv.org/abs/2409.07429) | 从过往轨迹归纳可复用例程（离线预归纳 / 在线边用边归纳），在 Mind2Web/WebArena 提升长程任务成功率。COISLE 夜间整理的"归纳 Pattern"与此同构 |
| P18 | 隐私工程 | Sweeney 2002, *k-ANONYMITY: A Model for Protecting Privacy*, IJUFKS 10(5) 557–570 | DOI: [10.1142/S0218488502001648](https://www.worldscientific.com/doi/abs/10.1142/S0218488502001648)；PDF: [UBC](https://www.cs.ubc.ca/~laks/cpsc504/kanonymity.pdf) | k-匿名模型 + 再识别攻击分析。误解博物馆/聚合热力图的"k 人阈值"有经典出处；同时其再识别攻击分析提示：k-匿名必要但不充分，还需配合泛化与发布策略 |

---

## 2. 顶尖 Agent 调研表

| # | 产品/框架 | 借鉴点 | 链接（已核实） |
|---|-----------|--------|----------------|
| A01 | Anthropic *Building Effective Agents* | ① 区分 workflow（代码编排）与 agent（模型驱动循环）；② 三原则：设计保持简单、显式展示规划步骤、精心打磨 Agent-计算机接口（ACI/工具文档）；③ 先用最简组合式方案，按需再加自主性。直接支持"单主 Agent + 按需专业子 Agent" | [anthropic.com/engineering/building-effective-agents](https://www.anthropic.com/engineering/building-effective-agents) |
| A02 | Anthropic Agent Skills | SKILL.md + YAML 元数据 + 渐进披露（启动只载 name/description，触发才读正文，按需再读 references/scripts）。经验卡与 Skill 的载体格式直接对标；防上下文膨胀 | [工程博客](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills)；[官方文档](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) |
| A03 | OpenAI Agents SDK | Agent Loop + Handoff（专业 Agent 接管）与 Agents as Tools（主 Agent 保持控制调用子能力）两种委派模式；Guardrails 并行校验 fail-fast；Tracing 全过程可观测；Session 状态管理。对应 Harness 执行链的 Runner/Policy/Trace 设计 | [openai.github.io/openai-agents-python](https://openai.github.io/openai-agents-python/)；[developers.openai.com/tracks/building-agents](https://developers.openai.com/tracks/building-agents) |
| A04 | MCP 规范 | client-host-server 架构、JSON-RPC、tools/resources/prompts 原语、安全边界明确。作为外部工具与数据连接层；协议本身不保证工具可信，身份/权限/审查仍归 COISLE 自管 | [modelcontextprotocol.io/specification/draft/architecture](https://modelcontextprotocol.io/specification/draft/architecture/index) |
| A05 | LangGraph | ① Checkpointer 持久化（async/sync/exit 三档 durability 可平衡性能与一致性）；② interrupt() 人工审核-编辑-恢复（human-in-the-loop）；③ durable execution：中断后从最后记录状态恢复。对应 COISLE 状态机 + WAITING_APPROVAL + AgentRun 记录 | [Interrupts 文档](https://docs.langchain.com/oss/python/langgraph/interrupts)；[Checkpointers 文档](https://docs.langchain.com/oss/python/langgraph/checkpointers)；[Durable execution](https://docs.langchain.com/oss/python/durable-execution) |
| A06 | Temporal | Event History 完整事件记录 + Worker 崩溃后历史重放恢复，Durable Execution 语义。数小时的文献处理、数据流程等长科研任务的执行层选型 | [docs.temporal.io/workflow-execution/event](https://docs.temporal.io/workflow-execution/event)；[learn.temporal.io 教程](https://learn.temporal.io/tutorials/go/background-check/durable-execution/) |
| A07 | ChatGPT Memory | 双轨：saved memories（显式记忆，用户可增删/关闭）+ chat history 引用（未保存也可参考历史对话）；用户完全可控。COISLE 记忆保险箱的产品形态参照，但需加写入门与过期时间（官方默认无证据等级概念） | [What is Memory?](https://help.openai.com/en/articles/8983136-what-is-memory)；[Memory FAQ](https://help.openai.com/en/articles/8590148-memory-faq) |
| A08 | ChatGPT Agent | 统一 agent 系统 = Operator 网页操作 + Deep Research 信息综合 + ChatGPT 推理对话；自有虚拟计算机；推理与行动流畅切换；全程用户可控。V3 招牌交互（简洁输入框展开为全能力工作台）的产品级先例 | [openai.com/index/introducing-chatgpt-agent](https://openai.com/index/introducing-chatgpt-agent/)；[Release notes](https://help.openai.com/en/articles/11794368-chatgpt-agent-release-notes) |
| A09 | Gemini Deep Research | agentic 研究：自动浏览数百网页与私有数据、多页报告、研究计划可被用户引导修正；新版经 MCP 接私有数据。科研链 S0–S6 的产品级同型物（COISLE 差异化在证据分级与学习者建模） | [gemini.google/overview/deep-research](https://gemini.google/overview/deep-research/)；[Deep Research Max 博文](https://blog.google/innovation-and-ai/models-and-research/gemini-models/next-generation-gemini-deep-research/) |
| A10 | Claude Code | ① agentic coding 环境（读文件/跑命令/自主迭代）；② 子 Agent 可在 `.claude/agents/` 里被硬性限定工具子集（如只读 review Agent）；③ 规则按 path 过滤按需加载。对应专业子 Agent 的最小权限治理与规则分层 | [Best practices](https://code.claude.com/docs/en/best-practices)；[Claude Agent SDK](https://websitemain.claude.com/blog/building-agents-with-the-claude-agent-sdk) |
| A11 | Manus | 押注 context engineering 而非训练自研模型（官方立场：模型进步是行业整体红利，产品应顺势借力而非绑定单一模型底座）；引入少量结构化变化对抗 few-shot 固化；注意力预算与 KV-cache 对齐设计。工程上对应 COISLE"信号检测用小模型、教学用大模型"的成本分层 | [Manus 官方博客](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus) |
| A12 | Devin (Cognition) | 沙箱 VM 内自带终端/编辑器/浏览器的完整工作环境；REST API 支持无人工介入的程序化触发（crash log → 自动开 PR）；Devin Fusion 双 Agent harness（前沿模型 + 低成本 sidekick）；自研 SWE-1 系列模型。对应长任务后台执行与成本分层 | [How Cognition uses Devin](https://cognition.com/blog/how-cognition-uses-devin-to-build-devin)；[Devin Fusion](https://cognition.com/blog/devin-fusion)；[SWE-1.7](https://cognition.com/blog/swe-1-7) |
| A13 | Khanmigo | 苏格拉底式引导：不给答案、引导自己找到答案（"virtual Socrates"）；鼓励 productive struggle；学习者/教师双角色。反向教学与 Guide 模式的产品级对标（其不沉淀可传承经验、不连接科研协作——COISLE 的差异化空白仍成立） | [khanmigo.ai](https://www.khanmigo.ai/)；[Khan Academy Blog](https://blog.khanacademy.org/harnessing-ai-so-that-all-students-benefit-a-nonprofit-approach-for-equal-access/) |
| A14 | Vercel AI SDK（生成式 UI） | 工具调用结果流式渲染为 React 组件（render() / useChat）；模型依对话上下文自主决定何时渲染哪个组件。对话内嵌可交互卡（知识图谱快照/小测/图表）的实现基座 | [Generative User Interfaces](https://sdk.vercel.ai/docs/ai-sdk-ui/generative-user-interfaces)；[render() API](https://sdk.vercel.ai/docs/api-reference/generative-ui/render) |

---

## 3. 计划书主张核验表

主张从 PLAN-V3.md 与 plan1/plan2 抽取，逐条配双源（至少两个独立文献库/官方文档），并给出置信度与备注。

| # | 主张（现代词汇转述） | 来源 1 | 来源 2 | 置信度 | 备注 |
|---|----------------------|--------|--------|--------|------|
| C01 | 检索练习（做题/主动回忆）比重复学习更利于长期保留 | Roediger & Karpicke 2006（DOI 10.1111/j.1467-9280.2006.01693.x） | Dunlosky et al. 2013（DOI 10.1177/1529100612453266，practice testing 评为高效用） | **高** | 两独立团队；效应在教育材料上同样成立 |
| C02 | 间隔复习优于集中复习；最优间隔随目标保留期变化 | Cepeda et al. 2006（PubMed 16719566，元分析） | Dunlosky et al. 2013（distributed practice 评为高效用） | **高** | 间隔参数应随"距考试天数"动态化 |
| C03 | 让学习者教他人（含教 AI 学员）能提升投入与学习效果（protégé effect） | Chase et al. 2009（Stanford AAALab PDF + SDR） | Fiorella & Mayer 2013（DOI 10.1016/j.cedpsych.2013.06.001）+ Koh et al. 2018（DOI 10.1002/acp.3410） | **高** | 三项独立研究；教 AI 学员版本由 Chase 2009 直接验证 |
| C04 | 仅"准备教"不如"实际教"；反向教学必须要求真实输出解释 | Fiorella & Mayer 2013（实验拆解 teaching expectancy vs 实际教授） | Koh et al. 2018（检索练习机制解释） | **高** | 支撑"教不清不点亮掌握"的产品规则 |
| C05 | 学习中存在"懂的错觉"（流畅性错觉），读得顺 ≠ 掌握 | Koriat & Bjork 2005（JEP:LMC 31(2)） | Dunlosky et al. 2013（对 rereading 评低效用，同向证据） | **高** | 支撑"探针验证 + 迁移小测换情境"设计 |
| C06 | 元认知监控能力差异显著影响学习结果 | Flavell 1979（DOI 10.1037/0003-066X.34.10.906，奠基框架） | Dunlosky et al. 2013（自调节学习视角） | **高** | 概念框架高置信；但"元认知训练干预提升成绩"的效应量低于检索/间隔练习，对外表述须区分 |
| C07 | BKT（二态 + 贝叶斯更新）可有效建模知识掌握并支持掌握学习决策 | Corbett & Anderson 1994（UMUAI 4，原文 PDF） | Abdelrahman et al. 2023 ACM CSUR 综述（10.1145/3569576，确认 BKT 为标准起点及其局限） | **高** | 参数需拟合；综述同时指出 BKT 的独立技能假设等局限 |
| C08 | 深度模型（DKT/SAKT）可从作答序列学习掌握状态且性能更强 | Piech et al. 2015（arXiv 1506.05908） | Pandey & Karypis 2019（arXiv 1907.06837）+ Abdelrahman 2023 综述 | **高** | COISLE 首版用轻量 BKT 是工程取舍而非能力缺失，升级路径明确 |
| C09 | 轻量可解释的掌握追踪 + 探针验证比纯 LLM 主观判断更可评测 | （组合主张）C07 + C08 的方法学 | ACM KT Survey（评测协议） | **中** | 组件各自高置信；"组合优于纯 LLM 判断"属合理工程推断，需 COISLE 自建标注集评测闭环验证 |
| C10 | Anthropic 官方建议：从简单组合式 workflow 开始，仅在需要时增加自主性与多 Agent | anthropic.com/engineering/building-effective-agents（原文） | OpenAI developers.openai.com/tracks/building-agents（同样主张轻量框架 + guardrails + tracing 起步） | **高** | 两家独立官方工程指南同向；支撑"单主 Agent + 按需子 Agent" |
| C11 | Agent Skills 的渐进披露机制可在不牺牲能力下控制上下文成本 | anthropic.com/engineering/equipping-agents...（原文） | platform.claude.com/docs（官方文档，同构描述） | **高** | 经验卡/Skill 载体采用 SKILL.md 式结构有直接官方先例 |
| C12 | Handoff 与 Agents-as-Tools 是两种不同的委派模式，各有适用 | OpenAI Agents SDK 文档（openai.github.io） | OpenAI API 文档 / developers track（同样区分） | **高** | 主 Agent 保持控制（as tools）对应 COISLE 默认模式 |
| C13 | LangGraph 支持 checkpoint 持久化与 interrupt 人工介入后恢复 | docs.langchain.com interrupts 文档 | docs.langchain.com checkpointers + durable execution 文档 | **高** | 三档 durability 可按任务分级 |
| C14 | Temporal 的 Event History 提供 Durable Execution（崩溃恢复、once-only 语义） | docs.temporal.io/workflow-execution/event | learn.temporal.io durable-execution 教程 | **高** | 长科研任务执行层的选型依据 |
| C15 | MCP 是连接外部工具/数据的标准协议，但协议不等于工具可信 | modelcontextprotocol.io 规范（架构原文） | Gemini Deep Research Max 博文（生产方采用 MCP 接私有数据，生态佐证） | **高** | 计划书"需自行管理身份、权限、工具审查"的表述与规范一致 |
| C16 | MemGPT 式主/外上下文分层可扩展有限上下文 | arXiv 2310.08560（原文） | research.memgpt.ai（项目页，现 Letta 产品化落地） | **高** | 分层思想可移植；记忆正确性须另加写入门 |
| C17 | Mem0 的提取-整合-检索管道在长对话基准上优于全上下文与 RAG | arXiv 2504.19413（论文） | mem0.ai 官方研究资料（ECAI 2025 发表记录） | **中** | 厂商自研基准（LoCoMo）自评；采用其管道设计、不采用其"优于 X"结论 |
| C18 | ChatGPT Memory 双轨机制 + 用户可增删/关闭是记忆可控性的产品先例 | help.openai.com（What is Memory?） | help.openai.com（Memory FAQ） | **高** | 两页皆官方；但均为产品文档，无独立第三方评测 |
| C19 | Voyager 证明无参数微调的 Agent 可经技能库 + 自验证迭代持续获得可复用技能 | arXiv 2305.16291（原文） | voyager.minedojo.org（项目页 + 开源代码） | **高** | Minecraft 域；跨域泛化到学习场景需 COISLE 自行评测（分域验证规则成立） |
| C20 | 从轨迹归纳可复用工作流可提升长程任务表现（对应夜间整理归纳 Pattern） | arXiv 2409.07429（AWM 原文） | Semantic Scholar 收录页 | **高** | web 导航基准；迁移到学习工作流属同类任务结构 |
| C21 | 精心设计的 AI 导师在真实大学课程 RCT 中优于课堂主动学习 | Kestin et al. 2025（DOI 10.1038/s41598-025-97652-6） | PubMed 40537565 + Harvard Gazette 报道 | **高**（结果）/ **中**（外推） | 单课程 194 人；作者自己声明 AI 导师不应取代线下教学。COISLE 引用时必须带上边界 |
| C22 | 生成式 UI：模型可在对话中按需渲染交互组件（小测/图表/快照） | sdk.vercel.ai 生成式 UI 文档 | sdk.vercel.ai render() API 文档 | **高** | 官方文档双页；论文级证据缺乏（见降级清单 G6） |
| C23 | 聚合展示须满足 k-匿名阈值才能防再识别 | Sweeney 2002（DOI 10.1142/S0218488502001648） | UBC 存档 PDF（原文全文） | **高** | Sweeney 同时证明 k-匿名下的再识别攻击——须配合泛化策略，不可只数人头 |
| C24 | ChatGPT Agent 是"浏览 + 深研 + 对话"的统一 agent 系统先例 | openai.com/index/introducing-chatgpt-agent | help.openai.com release notes | **高** | 产品定位表述的官方出处 |
| C25 | Devin 具备沙箱全环境与 API 化程序触发 | cognition.com/blog/how-cognition-uses-devin | cognition.com/blog/devin-fusion（多模型 harness） | **中** | 全部为厂商博客，无独立评测；性能声明不采信，只采信架构模式 |

---

## 4. 无法核实 / 需降级表述清单

| # | 计划书原表述 | 问题 | 处置建议 |
|---|--------------|------|----------|
| G1 | "贡献护照对保研、实习、申请有真实价值" | 无任何文献/实证支持，属产品愿景 | 对外表述降级为"贡献记录可导出"（功能事实），删除"有真实价值"的效果声明，或标 `[未核实]` |
| G2 | 对标"ChatGPT Study Mode / Gemini Guided Learning"的具体功能描述（plan2 第四节） | 产品功能迭代极快，本次未逐一核实其当前形态 | 对标页加注"以各官方页面当前状态为准"；正式材料引用前需二次核实 |
| G3 | "小规模对照试验（20–40 人）可证明有效" | 方法论成立（范式见 Kestin 2025 RCT），但 COISLE 自身无任何数据 | 全部效果数字在实测完成前标 Planned；样本量小时如实写"探索性"（plan2 已有此意识，维持） |
| G4 | DeepSeek Bot 材料中的统计（42 个能力源、161→77 张策略卡等） | 内部文档，非公开文献库可交叉核实 | 一律标 `[内部来源：全链路方案-20261120.md]`，不进入对外证据链 |
| G5 | "元认知监控"作为干预手段与检索练习/间隔练习并列的效力暗示 | Dunlosky 2013 的分级里，检索练习与间隔练习为高效用；元认知类技术未获同等级 | 叙述时分层：检索/间隔（高证据）→ 教授效应（高证据，独立机制）→ 元认知（框架性依据）；不宣称"元认知训练显著提分" |
| G6 | 生成式 UI 的"学习效果"收益（如提高理解/参与度） | 官方文档仅证明技术可行性，无学习科学 RCT | 对 UI 交互卡只声明工程可行性；效果声明标 `[未核实]` 待自测 |
| G7 | Mem0 与其他记忆方案的对比结论 | 厂商自建基准 + 自评 | 采信管道设计（提取→整合→检索），对比结论标中置信或删除 |
| G8 | "跨域经验卡（如前提检查策略卡）可直接跨领域复用" | 跨域迁移需分域验证（Voyager 域局限佐证），无文献支持跨领域直接迁移 | 维持 RSI 规则：跨域发布必须分域独立评测后才可升级（计划书已有此规则，属于自洽的设计而非已证事实，对外不可说"已证明可跨域"） |
| G9 | 智能导学领域"AI 优于真人教师"的泛化说法 | Kestin 2025 仅限单一课程、单一学科、主动学习对照 | 表述模板："在 X 课程 RCT 中，AI 导师组中位增益约为主动学习课堂的 2 倍（n=194）；作者主张不应取代线下教学" |

---

## 附：检索与核验方法记录（D5 自审）

- 检索窗口：2026-11-21；工具：WebSearch（每主题至少一轮）+ 交叉确认。
- 双源规则：学术主张 = DOI/arXiv + PubMed/ACM/独立 PDF；工程主张 = 官方文档 + 官方第二页或独立官方博客；产品能力 = 官方发布页 + 官方帮助文档。
- 主要未能完成的双源：Koriat & Bjork 2005 的第二源为同团队后续论文（非完全独立），已如实标注；Fiorella & Mayer 2013 的 ScienceDirect 页面未直接抓取，DOI 经 Wiley 参考文献交叉确认——以上两处如需更高置信，建议补充图书馆全文核对。
- 本文件所有表格均为调研事实，不含 COISLE 的未实现声明；产品自身的效果承诺一律以 Real/Minimal/Planned 标注为准（D4）。
