// ============================================================
// 经验卡 / 成就卡 / 归档 / 贡献护照 演示数据
// 经验卡结构：触发信号 / 误解 / 解法 / 反例 / 适用边界 / 验证次数（D1 内核）
// D4：未达标的卡标 Minimal；验证次数只统计真实复用
// ============================================================

// —— 经验卡（经验 Commons 卡流）——
export const experienceCards = [
  {
    id: 'ec1', domain: '统计推断', status: 'Real',
    title: 'p 值 ≠ 「原假设为真」的概率',
    trigger: '把 p 值直接解释成原假设成立的概率',
    misconception: 'p = 0.03 ⇒ 原假设只有 3% 可能为真',
    solution: '先问「数据有多反常」，再谈显著：p 值 = 在原假设为真的前提下，出现当前或更极端结果的概率',
    counterExample: '抛 10 次硬币出现 9 次正面，p≈0.02——但这不说明「硬币公平」只有 2% 的概率为真',
    boundary: '仅适用频率学派框架；贝叶斯后验概率是另一套语言，不可混用',
    validations: 12, rating: 4,
  },
  {
    id: 'ec2', domain: '考研数学', status: 'Real',
    title: '罗尔定理：先验三条件，再动笔',
    trigger: '见到「存在 ξ 使 f′(ξ)=0」就直接求导',
    misconception: '忽略闭区间连续、开区间可导、端点等值三个前提',
    solution: '口诀「闭连开导端等值」——三条件逐条打勾后再构造辅助函数',
    counterExample: 'f(x)=x 在 [0,1] 上端点不等值：罗尔不适用，但拉格朗日中值定理可用',
    boundary: '仅闭区间场景；开区间需广义罗尔并另加条件',
    validations: 8, rating: 5,
  },
  {
    id: 'ec3', domain: '研究方法', status: 'Real',
    title: '文献检索：先综述，后下钻',
    trigger: '直接搜关键词，读了两小时还停在搜索结果第一页',
    misconception: '好论文会自己出现在搜索首页',
    solution: '先找 2–3 篇近三年高被引综述 → 抄走它的参考文献骨架 → 再按骨架下钻原文',
    counterExample: '只追「最新」预印本，容易漏掉领域公认的方法学源头，重复造轮子',
    boundary: '适用于新领域入门；深耕方向应改为定期扫期刊目录',
    validations: 21, rating: 5,
  },
  {
    id: 'ec4', domain: '线性代数', status: 'Real',
    title: '秩与线性相关：数「独立列」，别背结论',
    trigger: '判断向量组相关性时套结论，一换语境就错',
    misconception: '把「个数大于维数必相关」当成唯一判据',
    solution: '把向量排成矩阵求秩：秩 = 极大无关组大小；秩 < 向量个数 ⇔ 相关',
    counterExample: '(1,0)、(0,1)、(1,1) 三个二维向量：2<3 整组相关，但任取两个都无关',
    boundary: '数值计算用行变换；符号证明更推荐回归定义法',
    validations: 5, rating: 4,
  },
  {
    id: 'ec5', domain: '统计推断', status: 'Minimal',
    title: '第二类错误 β 与样本量的直觉',
    trigger: '被问「为什么显著了还不能证明有效」时答不上来',
    misconception: '把「不显著」当成「无效应」',
    solution: '先算功效 1−β 再谈结论：n 小时 β 大，「没测出来」≠「不存在」',
    counterExample: 'n=20 时检测中等效应的功效可能不足 0.3：效应真实存在也大概率「不显著」',
    boundary: '需预设效应量与 α 才能计算；探索性分析慎用',
    validations: 3, rating: 4,
  },
]

// —— 成就卡（HoloCard 成就墙，collectible）——
export const achievementCards = [
  { id: 'ach1', title: '首张经验卡发布', desc: '《p 值 ≠ 概率》已被复用 12 次', date: '10-12', rare: false },
  { id: 'ach2', title: '累计学习 100 小时', desc: '跨 3 个学科线 · 图谱同步生长', date: '10-28', rare: false },
  { id: 'ach3', title: '图谱点亮 300 节点', desc: '其中 41 个节点来自反向教学验证', date: '11-09', rare: false },
  { id: 'ach4', title: '百日冲刺 · 模拟 120+', desc: '考研数学一全真模拟达成目标线', date: '11-18', rare: true },
  { id: 'ach5', title: '帮助 10 位学习者', desc: '经验卡被真实复用且反馈有效', date: '11-15', rare: false },
  { id: 'ach6', title: '首次反向教学通过', desc: '「教不清不点亮」的第一次达成', date: '09-30', rare: false },
]

// —— 归档折叠区（card-folder 气质：按学科归档）——
export const archiveFolders = [
  { id: 'f1', label: '统计推断', cardIds: ['ec1', 'ec5'] },
  { id: 'f2', label: '考研数学', cardIds: ['ec2'] },
  { id: 'f3', label: '研究方法', cardIds: ['ec3'] },
  { id: 'f4', label: '线性代数', cardIds: ['ec4'] },
]

// —— 贡献护照 / 个人统计（Counter 数据来源）——
export const passport = {
  helped: 17,    // 已助学习者（真实复用累计）
  cards: 5,      // 发布经验卡
  reused: 42,    // 被复用次数
  hours: 128,    // 学习时长（小时）
  nodes: 342,    // 图谱节点数
}

// —— 首页数据带（全站口径）——
export const platformStats = {
  helped: 217,     // 已助学习者（全站）
  cards: 1284,     // 沉淀经验卡
  reused: 5639,    // 累计复用次数
  mine: 5,         // 你发布的经验卡
}
