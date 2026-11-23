const STEP_KINDS = ['read', 'search', 'ask', 'note', 'cards', 'review']

function str(value, max = 400) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max)
}

function idOf(raw, prefix, index = 0) {
  const id = str(raw?.id, 80)
  return id || `${prefix}_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`
}

function normalizeStep(raw, index = 0) {
  const kind = STEP_KINDS.includes(raw?.kind) ? raw.kind : 'ask'
  return {
    id: idOf(raw, 'step', index),
    kind,
    title: str(raw?.title, 120) || `步骤 ${index + 1}`,
    prompt: str(raw?.prompt, 4000),
  }
}

export function normalizeWorkflow(raw, index = 0) {
  return {
    id: idOf(raw, 'flow', index),
    name: str(raw?.name, 80) || '未命名工作流',
    desc: str(raw?.desc, 300),
    preset: str(raw?.preset, 40),
    steps: (Array.isArray(raw?.steps) ? raw.steps : []).slice(0, 10)
      .map((s, i) => normalizeStep(s, i))
      .filter((s) => s.title || s.prompt),
    createdAt: str(raw?.createdAt, 40) || new Date().toISOString(),
    updatedAt: str(raw?.updatedAt, 40) || new Date().toISOString(),
  }
}

export function normalizeWorkflowsDoc(input) {
  const src = input && typeof input === 'object' ? input : {}
  return {
    version: 1,
    workflows: (Array.isArray(src.workflows) ? src.workflows : []).slice(0, 30).map((w, i) => normalizeWorkflow(w, i)),
  }
}

export function seedWorkflows() {
  return {
    version: 1,
    workflows: [
      {
        name: '论文精读 · 五步',
        desc: '从问题、方法、证据到可复现下一步，最后沉淀成笔记和闪卡。',
        preset: 'paper',
        steps: [
          { kind: 'search', title: '锁定论文与背景', prompt: '帮我确认这篇论文的研究问题、发表背景和 3 篇最相关的前置工作。先只给检索线索，不要编造结论。' },
          { kind: 'read', title: '拆解方法与证据', prompt: '按「问题—方法—实验—证据边界」拆解这篇论文。明确指出哪些结论有数据支撑，哪些只是作者推断。' },
          { kind: 'ask', title: '审稿人式反驳', prompt: '以严格同行审稿人的身份，指出这篇论文最可能被质疑的 3 个点，并给出验证它们所需的最小实验。' },
          { kind: 'note', title: '写成可复用的精读笔记', prompt: '把以上讨论整理成一篇结构化笔记：核心问题、方法、关键证据、局限、可复现实验、与我现有知识的连接。' },
          { kind: 'cards', title: '生成复习闪卡', prompt: '从这篇论文中提取 5 张闪卡，覆盖核心概念、方法关键假设、证据边界与常见误读。' },
        ],
      },
      {
        name: '概念吃透 · 四问',
        desc: '一句话解释、正例、反例、自测，直到能讲给别人听。',
        preset: 'concept',
        steps: [
          { kind: 'ask', title: '一句话说清', prompt: '用一句话解释这个概念，再给一个直觉类比。不要使用同义反复。' },
          { kind: 'ask', title: '正例与反例', prompt: '给两个正例和两个反例，说明它们为什么符合或不符合这个概念。' },
          { kind: 'ask', title: '边界与前置', prompt: '这个概念成立需要哪些前提？在哪些情况下会失效？列出前置知识。' },
          { kind: 'review', title: '自测与讲给别人', prompt: '出 3 道由浅入深的自测题，先不要给答案；等我回答后再逐题反馈。' },
        ],
      },
      {
        name: '考试冲刺 · 诊断到训练',
        desc: '先找薄弱点，再排 3 天训练，用错题验证。',
        preset: 'exam',
        steps: [
          { kind: 'ask', title: '诊断薄弱点', prompt: '根据我提供的课程、作业和错题，判断我最该先补的 2 个薄弱点，并说明判断依据。' },
          { kind: 'ask', title: '排 3 天训练', prompt: '把这两个薄弱点排成 3 天可执行的训练，每项写清时长、材料和完成标准。' },
          { kind: 'review', title: '错题验证', prompt: '针对每个薄弱点出 2 道验证题，先不给答案；我做完后你再判断是否真的补上。' },
          { kind: 'note', title: '沉淀错题笔记', prompt: '把今天的错题按「错因—正确路径—下次检查点」整理成笔记。' },
        ],
      },
    ].map((w, i) => normalizeWorkflow({ ...w, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, i)),
  }
}

export const WORKFLOW_STEP_META = {
  read: { label: '精读', hint: '读材料并拆解' },
  search: { label: '检索', hint: '找证据与来源' },
  ask: { label: '推演', hint: '让 AI 深入回答' },
  note: { label: '笔记', hint: '沉淀成笔记' },
  cards: { label: '闪卡', hint: '生成复习卡' },
  review: { label: '自测', hint: '验证掌握度' },
}