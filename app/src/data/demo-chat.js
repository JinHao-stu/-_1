// ============================================================
// 对话 harness 演示数据 —— 3 分钟 Demo 骨架
// 完整链路：卡点诊断 → 反向教学 → 授权共享 → 回执（D1 内核，语义不可改）
// D3：结论类引用附真实 DOI；无法核实的来源标 [未核实]
// D4：blocking=true 的条目等待用户动作（探针作答 / 反向教学 / 长按授权），
//     未发生的步骤绝不预演（不假进度）
// D8：诊断不说「你不行」，说「证据显示你卡在…我们下一步只修这一件事」
// ============================================================

// 预置的用户提问（Launcher 输入为空时使用；有输入则以输入内容替换）
export const presetQuestion =
  '回归分析里，原假设到底该怎么设？算出 p=0.03，是不是说明原假设只有 3% 的概率成立？'

// 四模式（PLAN-V3 §3 锁定；「带我做 vs 帮我做」显式开关记入回执）
export const modeOptions = [
  { value: 'teach', label: '讲给我' },
  { value: 'guide', label: '带我做' },
  { value: 'execute', label: '帮我做' },
  { value: 'cocreate', label: '一起创' },
]

// 专家子 Agent（单主 Agent 原则：按需、可见、可停）
export const expertList = [
  { id: 'search', label: '文献检索员', desc: 'arXiv / DOI / 综述定位（MCP）' },
  { id: 'analysis', label: '数据核对员', desc: '定量核对与图表（L4）' },
  { id: 'review', label: '审查员', desc: '结论与引用一致性复核' },
]

// —— 演示对话流 ——
// type：user / thought / ai / quiz / snapshot / chart / teachback / grant / published / receipt / citations
// blocking：需要用户完成动作后才继续（探针 / 反向教学 / 授权）
// pause：该条出现前的停顿（ms）
export const demoFlow = [
  {
    id: 'm-user', type: 'user', pause: 600,
    text: presetQuestion,
  },
  {
    id: 'm-thought', type: 'thought', pause: 900,
    // 步骤文案对应 harness 真实事件：Intent Router → 检索 → Policy Check → 探针构造
    phases: ['理解问题', '检索先修概念', '匹配困难类型 K3', '构造最小探针'],
  },
  {
    id: 'm-diag', type: 'ai', pause: 1200,
    text: '先说判断：证据显示你卡在「假设检验的逻辑层」，而不是计算层——计算你已经会了，是「概率口径」没有对齐。我们下一步只修这一件事：p 值到底在度量什么。用一个最小探针确认：',
  },
  {
    id: 'm-quiz', type: 'quiz', blocking: true,
    quiz: {
      kTag: 'K3 · 概念层误解',
      question: '探针 ① · 在原假设 β₁=0 下，某回归样本算得 p=0.03。下面哪句理解是正确的？',
      options: [
        { text: '原假设为真的概率是 3%', correct: false, feedback: '这是最常见的口径混淆——p 值不是「原假设的概率」，是「数据的惊讶程度」。' },
        { text: '在原假设为真的前提下，出现当前样本或更极端结果的概率约为 3%', correct: true, feedback: '对。先固定「原假设为真」这个前提世界，再看这样的数据有多反常。' },
        { text: '备择假设为真的概率是 97%', correct: false, feedback: '1−p 不是备择假设的概率——两者根本不在同一个样本空间里。' },
        { text: 'p < 0.05，所以这个回归结果一定有意义', correct: false, feedback: '显著 ≠ 重要：还要看效应量、研究设计与可重复性。' },
      ],
    },
  },
  {
    id: 'm-conclusion', type: 'ai', pause: 1000,
    text: '探针通过，假设更新：你对 p 值的「计算」没有问题，卡点是「口径」——把「数据有多反常」和「假设有多可能」混在了一起。这个判断已写入图谱：「p 值」节点保持「生长中」，完成反向教学后再点亮。',
  },
  {
    id: 'm-snapshot', type: 'snapshot', pause: 900,
    snapshot: {
      focusId: 'pvalue',
      nodeIds: ['dist', 'hypo', 'pvalue', 'errors', 'reg', 'coef'],
      caption: '「假设检验」子图 · 焦点：p 值（生长中）',
    },
  },
  {
    id: 'm-invite', type: 'ai', pause: 1100,
    text: '轮到你教我了：用自己的话讲一遍——为什么「p=0.03」不能说成「原假设有 3% 的概率为真」？讲清了就点亮节点；讲不清也没关系，我们换个角度再来。',
  },
  {
    id: 'm-teachback', type: 'teachback', blocking: true,
  },
  {
    id: 'm-passed', type: 'ai', pause: 900,
    text: '讲得很清楚——特别是「先假设原假设为真，再看数据有多反常」这个顺序。「p 值」节点已点亮（AI 评估通过；自评优先）。顺手把相邻的「两类错误」画成图，帮你把边界看清：',
  },
  {
    id: 'm-chart', type: 'chart', pause: 400,
    chart: {
      title: '两类错误 · 检验统计量分布示意',
      subtitle: '左：H₀（β₁=0） · 右：H₁（β₁≠0） · 右尾为拒绝域',
      kind: 'curves',
      note: 'H₀ 下落入拒绝域 = 第一类错误 α=0.05；H₁ 下落入拒绝域 = 检验功效 1−β',
    },
  },
  {
    id: 'm-grant', type: 'grant', blocking: true,
    grant: {
      text: '你刚跨过的这个卡点，很多学习者也会卡在这里。可以把解法整理成一张经验卡，脱敏后共享到经验 Commons——逐条授权、随时撤回、被真实复用才升级。',
      chip: 'k-匿名 · 预览即所发',
      fields: [
        { label: '触发信号', value: '把 p 值说成「原假设为真的概率」' },
        { label: '误解', value: 'p=0.03 ⇒ 原假设只有 3% 可能为真' },
        { label: '解法', value: '先问「数据有多反常」，再谈显著' },
      ],
    },
  },
  {
    id: 'm-published', type: 'published', pause: 900,
  },
  {
    id: 'm-receipt', type: 'receipt', pause: 1000,
  },
  {
    id: 'm-citations', type: 'citations', pause: 900,
  },
]

// —— 引用来源（D3：可核实 DOI；level 为 L1–L5 证据等级）——
export const demoCitations = [
  {
    level: 4,
    title: 'ASA Statement on Statistical Significance and P-Values',
    venue: 'The American Statistician, 70(2), 2016',
    doi: '10.1080/00031305.2016.1154108',
    verified: true,
    abstract: '美国统计学会正式声明：p 值不表示原假设为真的概率，也不表示结果由偶然造成的概率。',
  },
  {
    level: 3,
    title: 'Moving to a World Beyond “p < 0.05”',
    venue: 'The American Statistician, 73(S1), 2019',
    doi: '10.1080/00031305.2019.1583913',
    verified: true,
    abstract: ' editorial 特辑：不要把「不显著」当「无效应」，应报告效应量与不确定性。',
  },
  {
    level: 1,
    title: '《假设检验三步法》考研辅导讲义',
    venue: '未署名讲义 · 来源未定',
    doi: null,
    verified: false,
    abstract: '未核实来源：仅元数据可查，不能作为结论依据（D3）。仅作线索保留。',
  },
]

// 召唤「文献检索员」后返回的子集（已核验来源）
export const demoCitationsVerified = demoCitations.filter((c) => c.verified)

// —— 图表数据 ——
// 两类错误示意（ChartCard curves 模式：高斯分布由组件内计算）
export const errorChart = {
  title: '两类错误 · 检验统计量分布示意',
  subtitle: '左：H₀（β₁=0） · 右：H₁（β₁≠0） · 右尾为拒绝域',
  kind: 'curves',
  note: 'H₀ 下落入拒绝域 = 第一类错误 α=0.05；H₁ 下落入拒绝域 = 检验功效 1−β',
}

// 数据核对员生成的图表（ChartCard bars 模式）
export const studyChart = {
  title: '近六周 · 复习时长与模拟得分',
  subtitle: '数据核对员生成 · 定量核对 L4 · 可导出 CSV',
  kind: 'bars',
  labels: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6'],
  series: [
    { name: '复习时长 (h)', color: 'var(--accent)', values: [6, 9, 8, 12, 11, 14] },
    { name: '模拟得分', color: 'var(--accent-2)', values: [92, 98, 104, 108, 112, 121] },
  ],
}

// —— 学习回执：会话汇总（ReceiptView 时间轴）——
// D8：AI 做的与用户自己完成的硬性分列，绝不合并
export const receiptSessions = [
  {
    id: 's1', date: '11-21', topic: '回归假设检验 · 卡点诊断',
    asked: '原假设怎么设？p=0.03 说明什么？',
    aiDid: '困难假设 ×1 · 探针 ×1 · 图谱更新 ×2 · 图表 ×1 · 引用核验 2/3',
    selfDid: '探针作答 · 反向教学讲述 · 授权确认',
    verified: 2, total: 3,
  },
  {
    id: 's2', date: '11-20', topic: '罗尔定理 · 前提条件',
    asked: '为什么这题不能用罗尔定理？',
    aiDid: '三条件清单生成 · 迁移小测 ×2',
    selfDid: '条件逐条自查 · 小测全对',
    verified: 2, total: 2,
  },
  {
    id: 's3', date: '11-19', topic: '文献检索 · 综述下钻法',
    asked: '怎么快速摸清一个新领域？',
    aiDid: '检索策略建议 · L2 综述定位 ×3',
    selfDid: '自建关键词骨架 · 筛选并归档 8 篇',
    verified: 2, total: 3,
  },
  {
    id: 's4', date: '11-18', topic: '置信区间 · 解释口径',
    asked: '95% 置信区间到底是什么意思？',
    aiDid: '口径纠正 · 反例演示 · 复习安排',
    selfDid: '复述口径 · 完成 1 道迁移题',
    verified: 1, total: 1,
  },
]

// 回执页统计（Counter 数据）
export const receiptStats = { sessions: 6, asked: 23, aiActions: 41, selfDone: 12 }
