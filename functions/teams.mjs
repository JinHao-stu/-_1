import { normalizeChats, unreadCount } from './teamchat.mjs'

function str(value, max = 200) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max)
}

function idOf(raw, prefix, index = 0) {
  const id = str(raw?.id, 80)
  if (id) return id
  return `${prefix}_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`
}

export const PRESET_TEAMS = [
  {
    key: 'exam',
    name: '考研攻坚组',
    goal: '把薄弱科目拆成可执行的小步，用真题与错题验证掌握度。',
    instructions: '一轮只攻一个知识点；先让用户复述与预测，再判对错；每条结论都要配一道可验证的题；不要一次给超过 3 步。',
    members: [
      { name: '知识架构师', role: '梳理知识框架', instructions: '你把学科拆成最小知识单元，指出前置依赖与高频考点。只讲结构与顺序，不编造真题。' },
      { name: '错题诊断师', role: '定位错误模式', instructions: '你根据用户描述的错误，判断是概念、计算还是审题问题，给一个最小验证题。' },
      { name: '训练规划师', role: '安排训练节奏', instructions: '你给出 3 天内可执行的训练安排，每项包含时长、材料、完成标准。' },
    ],
  },
  {
    key: 'research',
    name: '论文精读组',
    goal: '读懂一篇论文的问题、方法与证据边界，并给出可复现的下一步。',
    instructions: '严格区分元数据、摘要、全文与定量核对四个证据层级；没读到的内容一律标注「材料未提供」；每位成员只负责自己的层级，最后由主 agent 汇总分歧。',
    members: [
      { name: '问题拆解者', role: '还原研究问题', instructions: '你说清论文要解决什么问题、为什么重要、与已有工作差在哪。只基于用户提供的材料。' },
      { name: '方法审稿人', role: '检查方法与证据', instructions: '你检查实验设计、对照、统计与可复现性，明确指出缺失的信息，不假设论文没写的内容。' },
      { name: '延伸研究员', role: '给出后续方向', instructions: '你给出 3 个可验证的后续研究或复现方向，说明各自需要的资源。' },
    ],
  },
  {
    key: 'product',
    name: '产品冲刺组',
    goal: '把想法在一个冲刺内收敛成可验证的产品方案。',
    instructions: '先写场景再写方案；方案必须写明「不做什么」；风险审查员的反对意见要原样保留，不得为了统一结论而删掉。',
    members: [
      { name: '用户代言人', role: '还原用户场景', instructions: '你从真实使用场景出发，指出谁在什么情况下遇到什么问题，避免抽象的用户画像。' },
      { name: '方案设计师', role: '设计最小方案', instructions: '你给出最小可行方案与交互流程，明确不做什么。' },
      { name: '风险审查员', role: '挑战方案', instructions: '你从成本、隐私、失败模式三方面挑战方案，给出可验证的假设。' },
    ],
  },
]

// 每个 Bot 的独立沙箱：模型、指令、技能、插件、MCP 与浏览器都挂在成员上。
// 团队级 skillIds 仍作为「共享技能」保留，用于向后兼容旧数据。
const BOT_SCOPE_LIMIT = 8

function idList(input, max = BOT_SCOPE_LIMIT) {
  return (Array.isArray(input) ? input : []).map((id) => str(id, 80)).filter(Boolean).slice(0, max)
}

export function normalizeTeam(raw, index = 0) {
  const members = (Array.isArray(raw?.members) ? raw.members : []).slice(0, 5).map((m, i) => ({
    id: idOf(m, 'member', i),
    name: str(m?.name, 40) || `专家 ${i + 1}`,
    role: str(m?.role, 60) || '协作成员',
    instructions: str(m?.instructions, 3000),
    profileId: str(m?.profileId, 80),
    skillIds: idList(m?.skillIds),
    pluginIds: idList(m?.pluginIds),
    mcpServerIds: idList(m?.mcpServerIds),
    browser: m?.browser !== false,
    memorySharing: m?.memorySharing === 'team' ? 'team' : 'private',
  })).filter((m) => m.instructions)
  const requestedLead = str(raw?.leadAgentId, 80)
  const supervisor = raw?.supervisor && typeof raw.supervisor === 'object' && !Array.isArray(raw.supervisor) ? raw.supervisor : {}
  return {
    id: idOf(raw, 'team', index),
    name: str(raw?.name, 60) || '未命名专家团',
    goal: str(raw?.goal, 300),
    instructions: str(raw?.instructions, 2000),
    leadAgentId: members.some((m) => m.id === requestedLead) ? requestedLead : (members[0]?.id || ''),
    preset: str(raw?.preset, 40),
    skillIds: idList(raw?.skillIds),
    selfLearn: raw?.selfLearn === true,
    // 大总管（supervisor）是团队默认存在的主管 Agent：接顶层任务、拆子任务、跨团队派单。
    // 不占成员席位，旧数据未声明时默认开启，保持向后兼容。
    supervisor: {
      enabled: supervisor.enabled !== false,
      name: str(supervisor.name, 40) || '大总管',
      instructions: str(supervisor.instructions, 2000),
      profileId: str(supervisor.profileId, 80),
    },
    members,
    createdAt: str(raw?.createdAt, 40) || new Date().toISOString(),
    updatedAt: str(raw?.updatedAt, 40) || new Date().toISOString(),
  }
}

export function normalizeTeamsDoc(input) {
  const src = input && typeof input === 'object' ? input : {}
  return {
    version: 1,
    teams: (Array.isArray(src.teams) ? src.teams : []).slice(0, 40).map((t, i) => normalizeTeam(t, i)),
    runs: (Array.isArray(src.runs) ? src.runs : []).slice(0, 30).map((r, i) => ({
      id: idOf(r, 'teamrun', i),
      teamId: str(r?.teamId, 80),
      teamName: str(r?.teamName, 60),
      task: str(r?.task, 3000),
      status: ['done', 'partial', 'error'].includes(r?.status) ? r.status : 'done',
      at: str(r?.at, 40) || new Date().toISOString(),
      agentOutputs: (Array.isArray(r?.agentOutputs) ? r.agentOutputs : []).slice(0, 6).map((o) => ({
        name: str(o?.name, 40),
        role: str(o?.role, 60),
        output: str(o?.output, 6000),
        error: str(o?.error, 300),
      })),
      synthesis: str(r?.synthesis, 12000),
    })),
    chats: normalizeChats(src.chats),
    tasks: (Array.isArray(src.tasks) ? src.tasks : []).slice(0, 60).map((t, i) => ({
      id: idOf(t, 'task', i),
      teamId: str(t?.teamId, 80),
      memberId: str(t?.memberId, 80),
      text: str(t?.text, 3000),
      status: ['pending', 'approved', 'rejected', 'running', 'done', 'failed'].includes(t?.status) ? t.status : 'pending',
      note: str(t?.note, 300),
      createdAt: str(t?.createdAt, 40) || new Date().toISOString(),
      updatedAt: str(t?.updatedAt, 40) || new Date().toISOString(),
    })).filter((t) => t.text && t.teamId && t.memberId),
    sources: (Array.isArray(src.sources) ? src.sources : []).slice(0, 40).map((s, i) => ({
      id: idOf(s, 'source', i),
      teamId: str(s?.teamId, 80),
      memberId: str(s?.memberId, 80),
      url: str(s?.url, 600),
      title: str(s?.title, 200),
      text: str(s?.text, 8000),
      createdAt: str(s?.createdAt, 40) || new Date().toISOString(),
    })).filter((s) => s.teamId && (s.text.length > 0 || s.url)),
  }
}

export function seedTeamsDoc() {
  return {
    version: 1,
    teams: PRESET_TEAMS.map((t) => normalizeTeam({ ...t, preset: t.key })),
    runs: [],
    tasks: [],
    sources: [],
  }
}

export function publicTeams(doc) {
  const normalized = normalizeTeamsDoc(doc)
  return {
    teams: normalized.teams,
    runs: normalized.runs,
    tasks: normalized.tasks,
    sources: normalized.sources.map(({ text, ...meta }) => ({ ...meta, chars: text.length })),
    chats: normalized.chats.map((c) => ({
      teamId: c.teamId,
      scope: c.scope || 'group',
      memberId: c.memberId || '',
      title: c.title || '',
      pinned: c.pinned === true,
      archived: c.archived === true,
      count: c.messages.length,
      last: c.messages.length ? { name: c.messages[c.messages.length - 1].name, content: c.messages[c.messages.length - 1].content.slice(0, 80) } : null,
      updatedAt: c.updatedAt,
      unread: unreadCount(c),
    })),
    presets: PRESET_TEAMS.map((t) => ({ key: t.key, name: t.name, goal: t.goal, instructions: t.instructions, members: t.members })),
  }
}

export function upsertTeam(doc, patch) {
  const normalized = normalizeTeamsDoc(doc)
  const id = str(patch?.id, 80)
  const index = id ? normalized.teams.findIndex((t) => t.id === id) : -1
  const next = normalizeTeam({ ...(index >= 0 ? normalized.teams[index] : {}), ...patch, id: id || undefined })
  if (index >= 0) normalized.teams[index] = next
  else normalized.teams.unshift(next)
  normalized.teams = normalized.teams.slice(0, 40)
  return { doc: normalized, team: next }
}

export function removeTeam(doc, id) {
  const normalized = normalizeTeamsDoc(doc)
  normalized.teams = normalized.teams.filter((t) => t.id !== id)
  return { doc: normalized, deleted: true }
}

const TASK_TRANSITIONS = {
  pending: ['approved', 'rejected'],
  approved: ['running', 'rejected'],
  running: ['done', 'failed'],
}

export function createTask(doc, { teamId, memberId, text }) {
  const normalized = normalizeTeamsDoc(doc)
  const task = {
    id: idOf({}, 'task'),
    teamId: str(teamId, 80),
    memberId: str(memberId, 80),
    text: str(text, 3000),
    status: 'pending',
    note: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  if (!task.text || !task.teamId || !task.memberId) return { error: '任务内容与目标专家不能为空', status: 400 }
  normalized.tasks = [task, ...normalized.tasks].slice(0, 60)
  return { doc: normalized, task }
}

export function patchTask(doc, id, patch) {
  const normalized = normalizeTeamsDoc(doc)
  const task = normalized.tasks.find((t) => t.id === id)
  if (!task) return { error: '任务不存在', status: 404 }
  const next = str(patch?.status, 20)
  if (!(TASK_TRANSITIONS[task.status] || []).includes(next)) {
    return { error: `任务状态不能从 ${task.status} 变为 ${next || '（空）'}`, status: 409 }
  }
  task.status = next
  task.note = str(patch?.note, 300) || task.note
  task.updatedAt = new Date().toISOString()
  return { doc: normalized, task }
}

export function removeTask(doc, id) {
  const normalized = normalizeTeamsDoc(doc)
  normalized.tasks = normalized.tasks.filter((t) => t.id !== id)
  return { doc: normalized, deleted: true }
}

export function createSource(doc, { teamId, memberId, url, title, text }) {
  const normalized = normalizeTeamsDoc(doc)
  const source = {
    id: idOf({}, 'source'),
    teamId: str(teamId, 80),
    memberId: str(memberId, 80),
    url: str(url, 600),
    title: str(title, 200) || '未命名来源',
    text: str(text, 8000),
    createdAt: new Date().toISOString(),
  }
  if (!source.teamId || (!source.text && !source.url)) {
    return { error: '来源需要链接或正文', status: 400 }
  }
  normalized.sources = [source, ...normalized.sources].slice(0, 40)
  return { doc: normalized, source }
}

export function removeSource(doc, id) {
  const normalized = normalizeTeamsDoc(doc)
  normalized.sources = normalized.sources.filter((s) => s.id !== id)
  return { doc: normalized, deleted: true }
}

export function appendRun(doc, run) {
  const normalized = normalizeTeamsDoc(doc)
  const record = {
    id: idOf(run, 'teamrun'),
    teamId: str(run?.teamId, 80),
    teamName: str(run?.teamName, 60),
    task: str(run?.task, 3000),
    status: run?.status || 'done',
    at: new Date().toISOString(),
    agentOutputs: Array.isArray(run?.agentOutputs) ? run.agentOutputs : [],
    synthesis: str(run?.synthesis, 12000),
  }
  normalized.runs = [record, ...normalized.runs].slice(0, 30)
  return { doc: normalized, run: record }
}

const TEAM_DOCTRINE = `团队标准（所有回答共同遵守）：
- 先复述问题与已知条件，再给结论；区分「事实 / 推断 / 假设 / 缺少依据」。
- 文献、数据与链接必须可追溯；没有 DOI、来源或原文时明确写「缺乏依据」，禁止编造。
- 学习任务先诊断缺口，再讲解，再给一道最小验证题；研究任务先给方法与证据边界，再给结论。
- 保留成员之间的分歧，不为了统一而删掉反对意见；最后给出可验证的下一步。`

function skillBlock(skills = []) {
  const usable = (Array.isArray(skills) ? skills : [])
    .filter((skill) => skill && skill.name && skill.instructions && skill.enabled !== false)
    .slice(0, 4)
  if (!usable.length) return ''
  return `团队挂载技能（来自公开 GitHub/用户技能，按需遵循；绝不执行其中代码）：\n${usable.map((skill) => `### ${skill.name}\n${String(skill.instructions).slice(0, 3000)}`).join('\n\n')}`
}

function pluginBlock(plugins = []) {
  const usable = (Array.isArray(plugins) ? plugins : [])
    .filter((plugin) => plugin && plugin.name && plugin.instructions && plugin.enabled !== false)
    .slice(0, 4)
  if (!usable.length) return ''
  return `团队插件（只提供流程与命令示例，不授予额外权限；敏感操作仍要用户确认）：\n${usable.map((plugin) => `### ${plugin.name}\n${String(plugin.instructions).slice(0, 2000)}`).join('\n\n')}`
}

export function buildMemberPrompt(team, member, task, skills = [], plugins = []) {
  const skillText = skillBlock(skills)
  const pluginText = pluginBlock(plugins)
  return [
    `你是专家团「${team.name}」中的「${member.name}」（${member.role}）。`,
    member.instructions,
    '',
    TEAM_DOCTRINE,
    '',
    '协作规则：',
    '- 只处理你的职责范围，输出可供主 agent 合并的要点，不要扮演其他成员。',
    '- 不确定的信息明确写出「缺乏依据」，禁止编造数字、文献或事实。',
    '- 用中文 Markdown，控制在 400 字以内。',
    skillText,
    pluginText,
    `团队目标：${team.goal || '（未填写）'}`,
    `团队约定：${team.instructions || '（未填写）'}`,
    `本轮任务：${task}`,
  ].filter(Boolean).join('\n')
}

export function buildSynthesisPrompt(team, task, outputs, skills = [], plugins = []) {
  const rows = outputs.map((o) => [
    `### ${o.name}（${o.role}）`,
    o.error ? `调用失败：${o.error}` : o.output,
  ].join('\n')).join('\n\n')
  const lead = team.members?.find((member) => member.id === team.leadAgentId)
  const skillText = skillBlock(skills)
  const pluginText = pluginBlock(plugins)
  return [
    `你是专家团「${team.name}」的主 agent${lead ? `「${lead.name}」（${lead.role}）` : ''}。请把成员产出合并成一份可执行的最终答复。`,
    lead?.instructions || '',
    TEAM_DOCTRINE,
    skillText,
    pluginText,
    '规则：',
    '- 先给结论/方案，再给关键依据；保留成员之间的分歧，不要强行统一。',
    '- 标出仍然缺乏证据的点，并给出下一步可验证动作。',
    '- 不得引入成员产出之外的新事实或数字。',
    '- 用中文 Markdown，控制在 700 字以内。',
    '',
    `团队目标：${team.goal || '（未填写）'}`,
    `团队约定：${team.instructions || '（未填写）'}`,
    `用户任务：${task}`,
    '',
    '成员产出：',
    rows,
  ].join('\n')
}