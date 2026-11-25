// 底层 agent 运行时：专家团群聊、全局 AI、普通对话共用同一套
// 系统提示词组装 + 知识检索工具循环。上层只决定身份与温度，不重复实现工具协议。

import { validateMcpToolCall } from './mcp-broker.mjs'

const MAX_TOOL_QUERY = 200
const TOOL_RE = /TOOL_CALL:\s*(?:mcp\s*\|\s*([^\s|]{1,300})\s*\|\s*(.{0,20000})|([a-zA-Z_]+)\s*\|\s*([^\n]{1,200}))/
const TEAM_TASK_MAX = 3000

/** Public, bounded catalog for the global assistant. Private instructions never leave the server. */
export function buildTeamCatalog(input) {
  const teams = Array.isArray(input) ? input : (Array.isArray(input?.teams) ? input.teams : [])
  return teams.filter((team) => str(team?.id, 80)).slice(0, 12).map((team) => ({
    id: str(team.id, 80),
    name: str(team?.name, 60) || '未命名专家团',
    goal: str(team?.goal, 160),
    members: (Array.isArray(team?.members) ? team.members : []).slice(0, 5).map((member, memberIndex) => ({
      id: str(member?.id, 80) || `member_${memberIndex + 1}`,
      name: str(member?.name, 40) || `专家 ${memberIndex + 1}`,
      role: str(member?.role, 60),
    })),
  }))
}

export function buildTeamActionHint(catalog) {
  return [
    '你可以调用用户自己的专家团。目录如下（仅包含公开名称、目标和角色，不包含指令或凭据）：',
    JSON.stringify(buildTeamCatalog(catalog)),
    '当用户明确要求专家团执行任务时，只输出以下严格单行动作，teamId 必须使用目录中的精确 id：',
    'ACTION: {"action":"run_team","teamId":"目录中的id","task":"完整可执行任务"}',
    '三个键必须且只能出现一次；task 为 1-3000 字。不要臆造 id，也不要把工具调用或导航动作混入 JSON。',
  ].join('\n')
}

function hasDuplicateTopLevelKeys(source) {
  const keys = new Set()
  let depth = 0
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === '"') {
      let end = index + 1
      let escaped = false
      for (; end < source.length; end += 1) {
        if (escaped) { escaped = false; continue }
        if (source[end] === '\\') { escaped = true; continue }
        if (source[end] === '"') break
      }
      if (end >= source.length) return true
      if (depth === 1) {
        let next = end + 1
        while (/\s/u.test(source[next] || '')) next += 1
        if (source[next] === ':') {
          const key = JSON.parse(source.slice(index, end + 1))
          if (keys.has(key)) return true
          keys.add(key)
        }
      }
      index = end
      continue
    }
    if (char === '{' || char === '[') depth += 1
    else if (char === '}' || char === ']') depth -= 1
  }
  return false
}

/** Only the server-recognized strict JSON action is executed. Legacy ACTION lines return null. */
export function parseGlobalTeamAction(text, teams) {
  const source = String(text || '')
  const firstLine = source.split(/\r?\n/u, 1)[0] || ''
  if (!/^\s*ACTION\s*:/iu.test(firstLine)) return null
  const actionText = firstLine.replace(/^\s*ACTION\s*:\s*/iu, '').trim()
  if (!actionText.startsWith('{') && !actionText.startsWith('[')) return null
  const reject = (code, message, status = 400) => ({ action: null, error: { code, message, status } })
  let payload
  try {
    payload = JSON.parse(actionText)
  } catch {
    return reject('BAD_TEAM_ACTION', '专家团动作不是有效 JSON。')
  }
  if (!payload || Array.isArray(payload) || typeof payload !== 'object'
    || hasDuplicateTopLevelKeys(actionText)
    || Object.keys(payload).length !== 3 || !Object.keys(payload).every((key) => ['action', 'teamId', 'task'].includes(key))) {
    return reject('BAD_TEAM_ACTION', '专家团动作字段不符合协议。')
  }
  if (payload.action !== 'run_team') return reject('BAD_TEAM_ACTION', '不支持的专家团动作。')
  if (typeof payload.teamId !== 'string' || typeof payload.task !== 'string') return reject('BAD_TEAM_ACTION', 'teamId 和 task 必须是字符串。')
  if (payload.teamId.length > 80 || payload.teamId !== payload.teamId.trim() || payload.teamId.includes('\u0000')) {
    return reject('BAD_TEAM_ACTION', 'teamId 必须是目录中的精确 id。')
  }
  if (payload.task.length > TEAM_TASK_MAX || payload.task.includes('\u0000')) return reject('BAD_TEAM_ACTION', '任务必须为 1-3000 字。')
  const teamId = payload.teamId
  const task = payload.task.trim()
  if (!teamId) return reject('BAD_TEAM_ACTION', '专家团动作缺少 teamId。')
  if (!task) return reject('BAD_TEAM_ACTION', '任务必须为 1-3000 字。')
  const catalog = buildTeamCatalog(teams)
  const team = catalog.find((entry) => entry.id === teamId)
  if (!team) return reject('NO_TEAM', '没有找到指定的专家团。', 404)
  if (!team.members.length) return reject('NO_TEAM_MEMBERS', '该专家团没有可执行的成员。', 400)
  const rest = source.slice(firstLine.length).trim()
  return { action: { type: 'run_team', teamId, task }, team, rest, error: null }
}

function str(value, max = 200) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max)
}

export function parseToolCall(text, mcpCatalog = null) {
  const match = String(text || '').match(TOOL_RE)
  if (!match) return null
  if (match[1]) {
    const validated = validateMcpToolCall(mcpCatalog || { tools: [] }, {
      serverToolId: match[1],
      argumentsText: match[2] || '{}',
    })
    if (!mcpCatalog || validated.error) return null
    return { tool: 'mcp', serverToolId: match[1], args: validated.args }
  }
  if (!['search_knowledge', 'search_literature'].includes(match[3])) return null
  return { tool: match[3], query: match[4].trim().slice(0, MAX_TOOL_QUERY) }
}

export function stripToolCall(text) {
  return String(text || '').replace(TOOL_RE, '').trim()
}

function norm(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, '')
}

/** 在用户自己的经验 / 记忆 / 闪卡 / 笔记里做关键词检索（无 embedding，可解释） */
export function executeTool(call, docs = {}) {
  const query = norm(call?.query)
  if (!query) return { hits: 0, summary: '检索词为空。' }
  const rows = []
  for (const card of docs.experiences || []) {
    rows.push({ kind: '经验', title: card.title, text: `${card.title}｜${card.solution || ''}` })
  }
  for (const item of docs.memory || []) {
    rows.push({ kind: '记忆', title: str(item.text, 40), text: str(item.text, 300) })
  }
  for (const item of docs.sources || []) {
    rows.push({ kind: '资料', title: str(item.title, 40), text: `${str(item.title, 60)}｜${str(item.text, 300)}${item.url ? `｜${str(item.url, 120)}` : ''}` })
  }
  for (const card of docs.cards || []) {
    rows.push({ kind: '闪卡', title: card.front || card.title || '', text: `${card.front || ''} → ${card.back || ''}` })
  }
  for (const note of docs.notes || []) {
    rows.push({ kind: '笔记', title: note.title || note.path || '', text: `${note.title || note.path || ''}｜${note.excerpt || ''}` })
  }
  const hits = rows.filter((r) => norm(r.text).includes(query)).slice(0, 5)
  if (!hits.length) return { hits: 0, summary: `没有检索到与「${call.query}」相关的本地资料。` }
  return {
    hits: hits.length,
    summary: hits.map((h, i) => `${i + 1}. [${h.kind}] ${str(h.text, 240)}`).join('\n'),
  }
}

export const KNOWLEDGE_TOOL_HINT = [
  '如果需要核对用户自己的经验、记忆、闪卡、笔记或团队资料，单独输出一行：',
  'TOOL_CALL: search_knowledge | 关键词',
  '如果需要真实学术文献，单独输出一行：',
  'TOOL_CALL: search_literature | 检索词',
  '后端会返回检索结果，你再给出最终回答。每轮最多检索一次；没有依据就直说，文献证据不足时明确写 insufficient_evidence。',
].join('\n')

/** 统一系统提示词：身份（base）+ 个人状态（persona）+ 可选工具协议 */
export function buildAgentSystem({ base = '', persona = '', toolHint = '' } = {}) {
  return [base, persona, toolHint].map((part) => String(part || '').trim()).filter(Boolean).join('\n\n')
}

function estimateChars(messages) {
  return (messages || []).reduce((n, m) => n + String(m?.content || '').length, 0)
}

/**
 * 统一的工具循环：先让模型回答；若输出 TOOL_CALL，就把检索结果作为下一轮输入。
 * callProvider 由调用方注入（云端 / 本地共用同一实现）。
 */
export async function runAgentTurn(profile, {
  callProvider,
  system = '',
  messages = [],
  docs = {},
  temperature = 0.6,
  maxTokens = 700,
  signal,
  allowTools = true,
  maxToolRounds = 1,
  followupPrompt,
  searchLiterature,
  mcpCatalog = null,
  callMcp,
} = {}) {
  if (typeof callProvider !== 'function') throw new Error('runAgentTurn 需要 callProvider')
  let promptChars = estimateChars(messages) + String(system || '').length
  let raw = String(await callProvider(profile, {
    messages,
    system,
    temperature,
    maxTokens,
  }, signal) || '')
  const toolCalls = []

  for (let round = 0; round < maxToolRounds; round += 1) {
    const call = allowTools ? parseToolCall(raw, mcpCatalog) : null
    if (!call) break
    let result
    if (call.tool === 'search_literature') {
      try {
        result = typeof searchLiterature === 'function' && call.query
          ? await searchLiterature(call.query)
          : { hits: 0, evidenceStatus: 'insufficient_evidence', summary: 'insufficient_evidence：文献检索工具未配置。' }
      } catch {
        result = { hits: 0, evidenceStatus: 'insufficient_evidence', summary: 'insufficient_evidence：文献检索失败，不得把先前记忆当作本次文献证据。' }
      }
    } else if (call.tool === 'mcp') {
      try {
        result = typeof callMcp === 'function'
          ? await callMcp({ serverToolId: call.serverToolId, args: call.args, ...(signal ? { signal } : {}) })
          : { hits: 0, evidenceStatus: 'unverified', summary: 'MCP 执行工具未配置。' }
      } catch (error) {
        result = {
          hits: 0,
          evidenceStatus: 'unverified',
          summary: `MCP 工具执行失败：${String(error?.message || error).slice(0, 300)}。不得把失败结果说成成功。`,
        }
      }
    } else {
      result = executeTool(call, docs)
    }
    toolCalls.push({
      tool: call.tool,
      query: call.tool === 'mcp' ? call.serverToolId : call.query,
      hits: Number(result.hits) || 0,
      ...(call.tool === 'mcp' && result.evidenceStatus ? { serverToolId: call.serverToolId, evidenceStatus: result.evidenceStatus } : (call.tool === 'mcp' ? { serverToolId: call.serverToolId } : {})),
      ...(call.tool === 'search_literature' ? { evidenceStatus: result.evidenceStatus || 'insufficient_evidence' } : {}),
    })
    promptChars += result.summary.length
    const followup = typeof followupPrompt === 'function'
      ? followupPrompt({ raw, result, messages })
      : [
        ...messages,
        { role: 'assistant', content: raw },
        { role: 'user', content: `工具检索结果：\n${result.summary}\n\n请基于以上结果给出最终回答，不要再输出 TOOL_CALL。` },
      ]
    raw = String(await callProvider(profile, {
      messages: followup,
      system,
      temperature: Math.max(0.2, temperature - 0.1),
      maxTokens,
    }, signal) || '')
  }

  return { text: stripToolCall(raw), toolCalls, promptChars }
}
