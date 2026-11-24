const MAX_TEXT_CHARS = 12000
const MAX_QUERY_CHARS = 80
const SAFE_ID = /^[\w-]{1,80}$/u

const clean = (value, limit = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit)
const comparable = (value) => clean(value).toLocaleLowerCase()

function normalizeItems(items) {
  if (!Array.isArray(items)) return []
  const result = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const kind = ['team', 'member', 'conversation'].includes(item.kind) ? item.kind : null
    const id = clean(item.id, 80)
    if (!kind || !SAFE_ID.test(id)) continue
    const name = clean(item.name || item.title || item.label, 160)
    const teamId = clean(item.teamId || item.team?.id, 80)
    const role = clean(item.role, 60)
    const teamName = clean(item.teamName || item.team?.name, 160)
    const label = clean(item.label || [name, role].filter(Boolean).join(' · '), 240)
    if (!name && !label) continue
    if (kind === 'member' && !SAFE_ID.test(teamId)) continue
    result.push({ kind, id, name, teamId, role, teamName, label, token: '' })
  }
  for (const item of result) {
    item.token = item.kind === 'team'
      ? `@专家/${item.id}`
      : item.kind === 'member'
        ? `@专家/${item.teamId}/${item.id}`
        : `@对话/${item.id}`
  }
  return result
}

function buildMentionCatalog({ conversations = [], teamsData, teams } = {}) {
  const teamList = Array.isArray(teamsData?.teams)
    ? teamsData.teams
    : Array.isArray(teams) ? teams : []
  const experts = teamList.slice(0, 40).flatMap((team) => [
    { kind: 'team', id: team?.id, name: team?.name, label: team?.name },
    ...(Array.isArray(team?.members) ? team.members : []).slice(0, 5).map((member) => ({
      kind: 'member', id: member?.id, teamId: team?.id, teamName: team?.name,
      name: member?.name, role: member?.role, label: [team?.name, member?.name].filter(Boolean).join(' · '),
    })),
  ])
  const chats = (Array.isArray(conversations) ? conversations : []).slice(0, 30).map((conversation) => ({
    kind: 'conversation', id: conversation?.id, name: conversation?.title,
    label: conversation?.title || '未命名对话',
  }))
  return normalizeItems([...experts, ...chats])
}

function mentionIssue(entry) {
  const tooDeep = String(entry?.payload || '').split(/[\/／]/u).length > 2
  const reason = entry?.reason === 'ambiguous' ? '引用有歧义，请改用精确 ID'
    : entry?.reason === 'too_many' ? '引用过多，请减少后重试'
      : entry?.reason === 'malformed' || tooDeep ? '引用格式不完整或层级过深'
        : '目录中没有这个引用'
  return `${entry?.raw || '@引用'}：${reason}。`
}

function blockedRoute(parsed, issues) {
  return {
    ok: false, kind: 'blocked', parsed, issues, warnings: [], teamId: '', memberId: '',
    records: [], omittedReferences: [], context: '',
  }
}

async function prepareMentionRoute(text, catalog, options = {}) {
  const parsed = resolveMentions(text, catalog)
  const parseIssues = parsed.unknown.map(mentionIssue)
  if (parsed.truncated) parseIssues.push(`消息超过 ${MAX_TEXT_CHARS} 字符，请缩短后再执行。`)
  if (parseIssues.length) return blockedRoute(parsed, parseIssues)

  const experts = parsed.mentions.filter((entry) => entry.type !== 'conversation')
  const teamIds = [...new Set(experts.map((entry) => entry.kind === 'member' ? entry.teamId : entry.id))]
  const memberIds = [...new Set(experts.filter((entry) => entry.kind === 'member').map((entry) => entry.id))]
  if (teamIds.length > 1) return blockedRoute(parsed, ['一条消息只能指定一个专家团；请拆分任务。'])
  if (memberIds.length > 1) return blockedRoute(parsed, ['一条消息只能定向一位专家；请拆分任务。'])

  const currentTeamId = clean(options.currentTeamId, 80)
  const teamId = teamIds[0] || ''
  const memberId = memberIds[0] || ''
  if (currentTeamId && experts.some((entry) => entry.kind !== 'member' || entry.teamId !== currentTeamId)) {
    return blockedRoute(parsed, ['专家引用不属于当前团队；请在本团群聊内选择成员。'])
  }

  const references = [...new Map(parsed.conversations.map((item) => [item.id, item])).values()]
  const maxRecords = Math.max(1, Math.min(3, Math.floor(Number(options.maxRecords)) || 3))
  const maxMessages = Math.max(1, Math.min(30, Math.floor(Number(options.maxMessages)) || 30))
  const selected = references.slice(0, maxRecords)
  const omittedReferences = references.slice(maxRecords)
  const warnings = omittedReferences.length
    ? [`对话引用超过 ${maxRecords} 个，仅加载前 ${maxRecords} 个；其余保留在任务中。`]
    : []
  const existing = Array.isArray(options.conversations) ? options.conversations : []
  const loaded = await Promise.all(selected.map(async (reference) => {
    try {
      const local = existing.find((record) => record?.id === reference.id && Array.isArray(record.messages) && record.messages.length)
      const record = local || (typeof options.loadConversation === 'function'
        ? await options.loadConversation(reference.id)
        : null)
      if (!record || !Array.isArray(record.messages)) throw new Error('对话不存在或没有可读取的消息')
      return { record: { ...record, id: record.id || reference.id, messages: record.messages.slice(-maxMessages) } }
    } catch (err) {
      return { error: `${reference.id}：${err?.message || '对话加载失败'}` }
    }
  }))
  const failures = loaded.filter((entry) => entry.error)
  if (failures.length) return blockedRoute(parsed, failures.map((entry) => `引用对话加载失败：${entry.error}。`))
  const records = loaded.map((entry) => entry.record)
  const context = buildConversationContext(records, { maxChars: options.contextChars || 6000 })
  const kind = currentTeamId ? 'team-chat'
    : memberId ? 'member-chat'
      : teamId ? 'team' : 'model'
  return {
    ok: true, kind, parsed, issues: [], warnings, teamId, memberId,
    records, omittedReferences, context,
  }
}

function buildMentionTask(route, maxChars = 3000) {
  const limit = Math.max(1, Math.min(12000, Math.floor(Number(maxChars)) || 3000))
  const omitted = (route?.omittedReferences || []).map((item) => item.token || `@对话/${item.id}`).join(' ')
  const base = [omitted, String(route?.parsed?.task || '').trim()].filter(Boolean).join(' ').trim()
    || (['team', 'member-chat', 'team-chat'].includes(route?.kind) ? '请结合团队目标给出下一步可执行建议。' : '')
  const context = String(route?.context || '').trim()
  if (!context) return base.slice(0, limit)
  if (!base) return context.slice(-limit)
  const contextBudget = Math.min(context.length, Math.max(1, Math.floor(limit / 2)))
  const keptBase = base.slice(0, Math.max(0, limit - contextBudget - 2))
  const room = limit - keptBase.length - (keptBase ? 2 : 0)
  return `${keptBase}${keptBase ? '\n\n' : ''}${context.slice(-room)}`.slice(0, limit)
}

function findMentionQuery(text, cursor = String(text ?? '').length) {
  const source = String(text ?? '').slice(0, MAX_TEXT_CHARS)
  const position = Math.max(0, Math.min(Number.isFinite(Number(cursor)) ? Number(cursor) : source.length, source.length))
  const start = Math.max(0, position - MAX_QUERY_CHARS - 1)
  const fragment = source.slice(start, position)
  const at = fragment.lastIndexOf('@')
  if (at < 0 || (at > 0 && /[\w.+-]/u.test(fragment[at - 1]))) return null
  const query = fragment.slice(at + 1)
  if (/[\s@\n\r]/u.test(query)) return null
  const prefixes = ['专家', '团队', '成员', '对话', '会话', 'expert', 'team', 'member', 'conversation']
  if (!prefixes.some((prefix) => prefix.startsWith(query.toLocaleLowerCase()) || query.toLocaleLowerCase().startsWith(prefix))) return null
  return { start: start + at, end: position, query: query.slice(0, MAX_QUERY_CHARS) }
}

function filterMentionItems(items, query, limit = 8) {
  const normalized = normalizeItems(items)
  const needle = comparable(String(query ?? '').replace(/^@/, '').replace(/[／]/g, '/'))
  const scope = /^(专家|团队|expert|team)/iu.test(needle) ? 'expert'
    : /^(对话|会话|conversation)/iu.test(needle) ? 'conversation' : 'all'
  const matches = normalized.filter((item) => {
    if (scope === 'expert' && item.kind === 'conversation') return false
    if (scope === 'conversation' && item.kind !== 'conversation') return false
    if (!needle) return true
    return [item.label, item.name, item.id, item.teamId, item.teamName, item.role, item.token, item.token.replace(/^@专家/, '@团队')]
      .some((field) => comparable(field).includes(needle))
  })
  const count = Math.max(1, Math.min(12, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 8))
  return matches.slice(0, count)
}

function mentionToken(item) {
  return normalizeItems([item])[0]?.token || ''
}

function insertMention(text, item, cursor = String(text ?? '').length) {
  const source = String(text ?? '').slice(0, MAX_TEXT_CHARS)
  const token = mentionToken(item)
  if (!token) return { text: source, cursor: Math.min(source.length, cursor) }
  const active = findMentionQuery(source, cursor)
  const start = active?.start ?? Math.min(source.length, cursor)
  const end = active?.end ?? start
  const before = source.slice(0, start)
  const after = source.slice(end)
  const needsSpace = Boolean(before && !/\s$/u.test(before))
  const replacement = `${needsSpace ? ' ' : ''}${token} `
  const next = `${before}${replacement}${after.replace(/^\s+/u, '')}`
  return { text: next.slice(0, MAX_TEXT_CHARS), cursor: Math.min(next.length, start + replacement.length) }
}

function itemIndex(items, kind) {
  const ids = new Map()
  const names = new Map()
  for (const item of items) {
    if (kind && item.kind !== kind) continue
    if (!ids.has(item.id)) ids.set(item.id, [])
    ids.get(item.id).push(item)
    if (!names.has(comparable(item.name))) names.set(comparable(item.name), [])
    names.get(comparable(item.name)).push(item)
  }
  return { ids, names }
}

function choose(index, reference) {
  const exact = index.ids.get(reference)
  const named = index.names.get(comparable(reference))
  if (SAFE_ID.test(reference) && exact?.length === 1) return { item: exact[0] }
  if (named?.length === 1 && !SAFE_ID.test(reference)) return { item: named[0] }
  const candidates = new Set([...(exact || []), ...(named || [])])
  if (candidates.size > 1) return { ambiguous: true }
  if (exact?.length === 1) return { item: exact[0] }
  if (named?.length === 1) return { item: named[0] }
  return {}
}

function resolveMentions(text, items) {
  const original = String(text ?? '')
  const source = original.slice(0, MAX_TEXT_CHARS)
  const catalog = normalizeItems(items)
  const indexes = {
    team: itemIndex(catalog.filter((item) => item.kind === 'team'), 'team'),
    member: itemIndex(catalog.filter((item) => item.kind === 'member'), 'member'),
    conversation: itemIndex(catalog.filter((item) => item.kind === 'conversation'), 'conversation'),
  }
  const mentions = []
  const unknown = []
  const ranges = []
  const pattern = /@(专家|团队|成员|对话|会话|expert|team|member|conversation)(?:[：:/／]([^\s@，。！？；;、]{1,120}))?/giu
  let match
  while (mentions.length + unknown.length < 30) {
    match = pattern.exec(source)
    if (!match) break
    const rawPrefix = match[1].toLocaleLowerCase()
    const type = ['专家', '团队', 'expert', 'team'].includes(rawPrefix) ? 'expert'
      : ['成员', 'member'].includes(rawPrefix) ? 'member'
        : 'conversation'
    const payload = (match[2] || '').replace(/[）)\]}>，。！？；;]+$/u, '')
    const parts = payload.split(/[\/／]/u).map((part) => clean(part))
    let item = null
    let ambiguous = false
    if (payload && parts.every(Boolean) && parts.length <= 2) {
      if (type === 'conversation' && parts.length === 1) {
        const found = choose(indexes.conversation, parts[0])
        item = found.item
        ambiguous = found.ambiguous
      } else if (type === 'member' && parts.length <= 2) {
        const teamRef = parts.length === 2 ? parts[0] : null
        const memberRef = parts[parts.length - 1]
        const candidates = teamRef
          ? catalog.filter((entry) => entry.kind === 'member' && (entry.teamId === teamRef || comparable(entry.teamName) === comparable(teamRef)))
          : catalog.filter((entry) => entry.kind === 'member')
        const found = choose(itemIndex(candidates), memberRef)
        item = found.item
        ambiguous = found.ambiguous || (teamRef && candidates.length && !candidates.some((entry) => entry.teamId === teamRef || comparable(entry.teamName) === comparable(teamRef)))
      } else if (type === 'expert' && parts.length <= 2) {
        const teamRef = parts[0]
        const candidates = catalog.filter((entry) => entry.kind === 'team' && (entry.id === teamRef || comparable(entry.name) === comparable(teamRef)))
        const teamFound = choose(itemIndex(candidates), teamRef)
        if (parts.length === 1) {
          item = teamFound.item
          ambiguous = teamFound.ambiguous
        } else {
          const team = teamFound.item
          const members = team
            ? catalog.filter((entry) => entry.kind === 'member' && entry.teamId === team.id)
            : catalog.filter((entry) => entry.kind === 'member' && (entry.teamId === parts[0] || comparable(entry.teamName) === comparable(parts[0])))
          const memberFound = choose(itemIndex(members), parts[1])
          item = memberFound.item
          ambiguous = teamFound.ambiguous || memberFound.ambiguous
        }
      }
    }
    if (!item) {
      const reason = ambiguous ? 'ambiguous' : !payload ? 'malformed' : 'unknown'
      unknown.push({ type, raw: match[0], payload, reason })
      continue
    }
    const record = { type, raw: match[0], payload, kind: item.kind, id: item.id, teamId: item.teamId, item }
    mentions.push(record)
    ranges.push([match.index, match.index + match[0].length])
  }
  if (mentions.length + unknown.length >= 30 && pattern.exec(source)) {
    unknown.push({ type: 'limit', raw: '@引用', payload: '', reason: 'too_many' })
  }
  if (!mentions.length) return {
    text: source, task: source, rawText: original, mentions: [], unknown, expert: null, conversations: [],
    truncated: original.length > MAX_TEXT_CHARS,
  }
  let task = source
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const [start, end] = ranges[index]
    task = `${task.slice(0, start)}${task.slice(end)}`
  }
  task = task.replace(/[\t ]{2,}/gu, ' ').trim()
  return {
    text: task,
    task,
    rawText: source,
    mentions,
    unknown,
    truncated: original.length > MAX_TEXT_CHARS,
    expert: mentions.find((entry) => entry.type !== 'conversation')?.item || null,
    conversations: mentions.filter((entry) => entry.type === 'conversation').map((entry) => entry.item),
  }
}

function buildConversationContext(records, options = {}) {
  const maxChars = Math.max(200, Math.min(10000, Number(options.maxChars) || 6000))
  const maxRecords = Math.max(1, Math.min(5, Number(options.maxRecords) || 3))
  const maxMessages = Math.max(1, Math.min(30, Number(options.maxMessages) || 12))
  const maxMessageChars = Math.max(80, Math.min(2000, Number(options.maxMessageChars) || 800))
  const selected = (Array.isArray(records) ? records : []).filter((record) => record && Array.isArray(record.messages)).slice(0, maxRecords)
  if (!selected.length) return ''
  const headerSize = selected.reduce((total, record) => total + clean(record.title || record.name || record.id, 120).length + 14, 0)
  const perRecord = Math.max(100, Math.floor((maxChars - headerSize - selected.length * 3) / selected.length))
  const blocks = []
  for (const record of selected) {
    const title = clean(record.title || record.name || record.id, 120) || '未命名对话'
    const messages = record.messages.filter((message) => message && ['user', 'assistant'].includes(message.role) && clean(message.content || message.text, maxMessageChars)).slice(-maxMessages)
    const lines = [`【引用对话：${title}】`]
    let used = lines[0].length
    let truncated = false
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      const content = clean(message.content || message.text, maxMessageChars)
      const originalContent = String(message.content || message.text || '')
      const wasTruncated = originalContent.length > maxMessageChars
      const line = `${message.role === 'user' ? '用户' : '助手'}：${content}${wasTruncated ? '…' : ''}`
      if (used + line.length + 1 > perRecord) {
        truncated = true
        continue
      }
      lines.push(line)
      used += line.length + 1
    }
    if (messages.length >= maxMessages) truncated = true
    if (truncated) lines.push('（仅保留最近内容）')
    blocks.push(lines.join('\n'))
  }
  const context = blocks.join('\n\n').slice(0, maxChars)
  return context
}

export {
  MAX_TEXT_CHARS,
  buildConversationContext,
  buildMentionCatalog,
  buildMentionTask,
  filterMentionItems,
  findMentionQuery,
  insertMention,
  mentionToken,
  prepareMentionRoute,
  resolveMentions,
}
