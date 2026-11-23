// ============================================================
// 知识图谱演示数据（统计学 · 回归分析学习线）
// D2 词汇纪律：全部使用现代词汇；D4：三态如实标注
// state 三态：mastered 已掌握（青绿实心）/ learning 生长中（紫 + 呼吸外环）/
//             unverified 证据不足（虚线空心，暂不计入掌握）
// x / y 为 0..100 的画布坐标（SVG viewBox 100×64）
// ============================================================

export const mapNodes = [
  { id: 'prob',   label: '概率基础',     x: 8,  y: 52, state: 'mastered',   mastery: 0.92, prior: [],        note: '加法公式 · 条件概率 · 独立性' },
  { id: 'dist',   label: '抽样分布',     x: 20, y: 40, state: 'mastered',   mastery: 0.86, prior: ['prob'],   note: '统计量也是随机变量' },
  { id: 'clt',    label: '中心极限定理', x: 12, y: 20, state: 'mastered',   mastery: 0.80, prior: ['dist'],   note: '样本量越大，样本均值分布越正态' },
  { id: 'interval', label: '置信区间',   x: 32, y: 58, state: 'mastered',   mastery: 0.88, prior: ['dist'],   note: '口径已纠正：是「区间覆盖真值的长期频率」' },
  { id: 'hypo',   label: '假设检验',     x: 38, y: 32, state: 'learning',   mastery: 0.55, prior: ['dist'],   note: '逻辑层卡点已定位，探针通过' },
  { id: 'pvalue', label: 'p 值',        x: 52, y: 16, state: 'learning',   mastery: 0.60, prior: ['hypo'],   note: '口径已对齐：度量数据的惊讶程度，不度量假设真伪' },
  { id: 'tstat',  label: 't 统计量',     x: 60, y: 56, state: 'learning',   mastery: 0.45, prior: ['dist', 'hypo'], note: '读表换算仍慢（程序性卡点，观察中）' },
  { id: 'errors', label: '两类错误',     x: 66, y: 36, state: 'unverified', mastery: 0.30, prior: ['hypo', 'pvalue'], note: '证据等级不足：仅做过 1 道迁移题，暂不计入掌握' },
  { id: 'power',  label: '统计功效',     x: 78, y: 12, state: 'unverified', mastery: 0.22, prior: ['errors'],  note: '证据等级不足：尚未做过定量核对（L4）' },
  { id: 'reg',    label: '回归分析',     x: 84, y: 26, state: 'learning',   mastery: 0.50, prior: ['hypo'],   note: '框架已通，系数解读待巩固' },
  { id: 'coef',   label: '系数显著性',   x: 90, y: 52, state: 'unverified', mastery: 0.25, prior: ['reg', 'errors'], note: '证据等级不足：t 值与 p 值换算待探针验证' },
]

// 连线（先修关系），由 prior 推导：from=先修节点 → to=后继节点
export const mapEdges = mapNodes
  .filter((n) => n.prior && n.prior.length)
  .flatMap((n) => n.prior.map((p) => ({ from: p, to: n.id })))

// 左栏：近期卡点诊断记录（AnimatedList items：{id,title,desc,tag}）
export const diagnosisLog = [
  { id: 'd1', title: '假设检验 · 逻辑层', desc: 'p 值口径混淆（K3 · 概念层误解）→ 探针通过 → 反向教学完成', tag: '已修复' },
  { id: 'd2', title: '两类错误 · 概念关联', desc: 'β 与功效的关系待巩固，建议补 2 道迁移小测', tag: '观察中' },
  { id: 'd3', title: '中心极限定理 · 应用条件', desc: '样本量判断模糊，已补 1 条先修并复测通过', tag: '已修复' },
  { id: 'd4', title: '系数显著性 · 读表', desc: 't 值与 p 值换算卡顿（程序性），计划用「带我做」拆步骤', tag: '待探针' },
  { id: 'd5', title: '置信区间 · 解释口径', desc: '把 95% 说成「参数落在区间的概率」，已纠正并入复习', tag: '已修复' },
]

// 底部：智能复习队列（SwipeRow 行数据）——措辞用「建议」，不用「逾期」（D8）
export const reviewQueue = [
  { id: 'r1', node: 'pvalue',  title: 'p 值定义 · 复述',     reason: '反向教学表述已通过 · 建议间隔 2 天巩固' },
  { id: 'r2', node: 'errors', title: '两类错误 · 辨识',      reason: '探针答对但迁移题犹豫 · 建议今天 10 分钟' },
  { id: 'r3', node: 'tstat',  title: 't 统计量与标准误',     reason: '读表速度偏慢 · 建议「带我做」模式过一遍' },
  { id: 'r4', node: 'interval', title: '置信区间 · 解释口径', reason: '上周纠正的误解 · 建议间隔 5 天' },
]
