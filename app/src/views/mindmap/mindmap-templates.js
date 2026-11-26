import { uniqueId } from '../../lib/mindmap.js'

// 固定模板库：每个模板是一棵纯数据树，套用时展开成可编辑的 {nodes, edges}。
// 标题与正文都尽量短，保证节点卡片在画布上不拥挤。
const t = (title, body = '', children = []) => ({ title, body, children })

export const MINDMAP_TEMPLATES = [
  {
    id: 'academic',
    name: '学术论文',
    tag: '问题-方法-证据-结论',
    accent: '#4a7ba7',
    desc: '标准的「问题—方法—证据—结论」四段式，读完一篇文献即可填满。',
    tree: t('论文标题', '作者 · 年份 · 期刊', [
      t('1 问题', '作者试图解决什么', [
        t('1.1 背景', '为什么现在重要'),
        t('1.2 缺口', '已有研究没解决什么'),
        t('1.3 研究问题', '本文的具体提问'),
      ]),
      t('2 方法', '如何得到答案', [
        t('2.1 数据', '样本、来源、时间跨度'),
        t('2.2 设计', '实验 / 模型 / 访谈'),
        t('2.3 指标', '如何衡量成功'),
      ]),
      t('3 证据', '结果是否支撑结论', [
        t('3.1 主结果', '最关键的一张图或表'),
        t('3.2 稳健性', '换设定后是否仍成立'),
        t('3.3 反例', '作者没有解释的异常'),
      ]),
      t('4 结论', '可以带走什么', [
        t('4.1 贡献', '理论与实践的增量'),
        t('4.2 局限', '外推边界'),
        t('4.3 可跟进', '下一步可做的研究'),
      ]),
    ]),
  },
  {
    id: 'reading',
    name: '读书笔记',
    tag: '论点 · 章节 · 金句 · 行动',
    accent: '#8b6aa7',
    desc: '一本书的骨架：核心论点、章节脉络、可引用的句子与行动清单。',
    tree: t('书名', '作者 · 读完日期', [
      t('核心论点', '作者最想说服你的一件事', [
        t('论点 1', '用自己的话复述'),
        t('论点 2', '与哪本书形成对话'),
      ]),
      t('章节脉络', '', [
        t('第一部分', '讲了什么 · 关键概念'),
        t('第二部分', '论证如何推进'),
        t('第三部分', '结论与延伸'),
      ]),
      t('金句与例子', '摘录 + 页码', [
        t('金句 1', '原文摘录'),
        t('案例 1', '作者用来说明论点的例子'),
      ]),
      t('我的行动', '读完后具体做什么', [
        t('一周内', '可执行的一步'),
        t('一个月内', '可检验的改变'),
      ]),
    ]),
  },
  {
    id: 'course',
    name: '课程复习',
    tag: '概念 · 公式 · 例题 · 易错',
    accent: '#6d8a5b',
    desc: '按考试口径整理一章节：概念、公式、典型题与易错点。',
    tree: t('课程 / 章节', '考试范围与分值', [
      t('核心概念', '能用自己的话解释', [
        t('定义', '一句话定义 + 反例'),
        t('前置知识', '不理解它要先补什么'),
      ]),
      t('公式与推导', '知道每一步为什么成立', [
        t('主公式', '适用条件'),
        t('推导', '从哪条定理出发'),
      ]),
      t('典型例题', '至少一道完整解法', [
        t('例题 1', '条件 → 思路 → 答案'),
        t('例题 2', '换一个问法'),
      ]),
      t('易错点', '考前最后看的内容', [
        t('易错 1', '错在哪里、为什么错'),
        t('自测', '合上书能否复述'),
      ]),
    ]),
  },
  {
    id: 'project',
    name: '项目计划',
    tag: '目标 · 里程碑 · 资源 · 风险',
    accent: '#b07a3f',
    desc: '从目标到里程碑，再落到资源与风险，适合课程项目或小组作业。',
    tree: t('项目名称', '一句话目标与截止时间', [
      t('目标与范围', '', [
        t('交付物', '最终要交出什么'),
        t('不做的事', '明确边界'),
        t('验收标准', '怎样算完成'),
      ]),
      t('里程碑', '', [
        t('M1 调研', '时间 · 负责人 · 产出'),
        t('M2 原型', '时间 · 负责人 · 产出'),
        t('M3 交付', '时间 · 负责人 · 产出'),
      ]),
      t('资源', '', [
        t('人力', '谁负责什么'),
        t('工具与数据', '权限、成本'),
      ]),
      t('风险', '', [
        t('风险 1', '触发信号 + 应对'),
        t('风险 2', '备份方案'),
      ]),
      t('复盘', '结束后补上', [
        t('做对了什么', '可复用经验'),
        t('下次改进', '具体动作'),
      ]),
    ]),
  },
  {
    id: 'swot',
    name: 'SWOT 分析',
    tag: '优势 · 劣势 · 机会 · 威胁',
    accent: '#3b8c8a',
    desc: '四象限梳理内外部条件，并给出组合策略。',
    tree: t('分析对象', '个人 / 项目 / 产品', [
      t('S 优势', '内部 · 已有资源', [t('S1', '可验证的优势'), t('S2', '别人难以复制的部分')]),
      t('W 劣势', '内部 · 缺口', [t('W1', '短期难补齐'), t('W2', '可以外包或绕过')]),
      t('O 机会', '外部 · 趋势', [t('O1', '正在变大的需求'), t('O2', '可借助的平台')]),
      t('T 威胁', '外部 · 风险', [t('T1', '最可能发生的坏情况'), t('T2', '应对预案')]),
      t('组合策略', '', [
        t('SO 增长', '用优势抓机会'),
        t('WO 补强', '借机会补短板'),
        t('ST 防御', '用优势对冲威胁'),
        t('WT 收缩', '避免最坏组合'),
      ]),
    ]),
  },
  {
    id: 'experiment',
    name: '实验记录',
    tag: '假设 · 步骤 · 数据 · 结论',
    accent: '#a8446a',
    desc: '一次实验的完整闭环，适合理科实验、A/B 测试与调参记录。',
    tree: t('实验名称', '日期 · 操作者', [
      t('假设', '如果…那么…因为…'),
      t('变量', '', [
        t('自变量', '主动改变什么'),
        t('因变量', '观察什么指标'),
        t('控制变量', '保持什么不变'),
      ]),
      t('步骤', '可被他人复现', [
        t('材料与设备', '型号、批次'),
        t('操作流程', '1 → 2 → 3'),
      ]),
      t('数据', '原始记录 + 图表', [
        t('观察记录', '现象、异常值'),
        t('结果', '是否支持假设'),
      ]),
      t('结论与下一步', '', [
        t('结论', '能确定什么、不能确定什么'),
        t('下一步', '改变哪个变量再试'),
      ]),
    ]),
  },
]

function toDoc(template) {
  const rootId = uniqueId('tpl_root')
  const nodes = []
  const edges = []
  const add = (spec, parentId = '') => {
    const id = parentId ? uniqueId('tpl') : rootId
    nodes.push({
      id,
      kind: 'text',
      title: spec.title,
      body: spec.body || '',
      x: 0,
      y: 0,
      w: 200,
      tone: 'neutral',
      roomId: null,
      color: '',
      free: false,
    })
    if (parentId) {
      edges.push({ id: uniqueId('tpl_edge'), from: parentId, to: id, type: 'related', bidirectional: false })
    }
    for (const child of spec.children || []) add(child, id)
    return id
  }
  add(template.tree)
  return {
    nodes,
    edges,
    rootId,
    title: template.tree.title,
    accent: template.accent,
    templateId: template.id,
  }
}

export function buildTemplateDoc(templateId) {
  const template = MINDMAP_TEMPLATES.find((item) => item.id === templateId)
  if (!template) return null
  return toDoc(template)
}

// 空白导图：只有一个中心主题，交给用户自己长。
export function buildBlankDoc(title = '中心主题') {
  const id = uniqueId('tpl_root')
  return {
    nodes: [{ id, kind: 'text', title, body: '', x: 0, y: 0, w: 200, tone: 'neutral', roomId: null, color: '', free: false }],
    edges: [],
    rootId: id,
    title,
    accent: null,
    templateId: 'blank',
  }
}