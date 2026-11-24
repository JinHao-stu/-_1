import test from 'node:test'
import assert from 'node:assert/strict'

const mentions = await import('../app/src/lib/mentions.js')

const team = {
  id: 't1',
  name: '考研攻坚组',
  members: [
    { id: 'm1', name: '知识架构师', role: '梳理框架' },
    { id: 'm2', name: '证据审查员', role: '核验证据' },
  ],
}
const otherTeam = {
  id: 't2',
  name: '论文精读组',
  members: [{ id: 'm3', name: '精读员', role: '细读文本' }],
}
const summary = { id: 'c1', title: '复习计划', messageCount: 4 }
const record = {
  ...summary,
  messages: [
    { role: 'user', content: '最早的问题' },
    { role: 'assistant', content: '保留的结论：先补极限。' },
  ],
}

function route(text, options = {}) {
  const catalog = mentions.buildMentionCatalog({
    conversations: options.conversations ?? [record],
    teamsData: { teams: options.teams ?? [team, otherTeam] },
  })
  return mentions.prepareMentionRoute(text, catalog, { conversations: [record], ...options })
}

test('catalog builder emits bounded canonical team, member, and conversation tokens', () => {
  const teams = Array.from({ length: 41 }, (_, index) => ({
    id: `t${index}`,
    name: `团队${index}`,
    members: Array.from({ length: 6 }, (__, memberIndex) => ({ id: `m${index}_${memberIndex}`, name: `成员${memberIndex}` })),
  }))
  const conversations = Array.from({ length: 31 }, (_, index) => ({ id: `c${index}`, title: `对话${index}` }))
  const catalog = mentions.buildMentionCatalog({ conversations, teamsData: { teams } })

  assert.equal(catalog.length, 270)
  assert.deepEqual(catalog.slice(0, 2).map((item) => item.token), ['@专家/t0', '@专家/t0/m0_0'])
  assert.equal(catalog.at(-1).token, '@对话/c29')
  assert.equal(mentions.resolveMentions('@对话/c30', catalog).unknown[0]?.reason, 'unknown')
})

test('an explicit canonical team selects exactly one team run target', async () => {
  const result = await route('请 @专家/t1 检查计划')

  assert.equal(result.ok, true)
  assert.equal(result.kind, 'team')
  assert.equal(result.teamId, 't1')
  assert.equal(result.memberId, '')
  assert.equal(result.parsed.task, '请 检查计划')
  assert.equal(result.issues.length, 0)
})

test('an explicit canonical member selects that team chat with the exact member id', async () => {
  const result = await route('请 @专家/t1/m2 核验证据')

  assert.equal(result.ok, true)
  assert.equal(result.kind, 'member-chat')
  assert.equal(result.teamId, 't1')
  assert.equal(result.memberId, 'm2')
  assert.equal(result.parsed.task, '请 核验证据')
})

test('offline conversation messages are reused, bounded, and converted to model context', async () => {
  const messages = Array.from({ length: 40 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `消息${index}` }))
  const local = { id: 'c1', title: '离线记录', messages }
  let loads = 0
  const result = await route('结合 @对话/c1 给建议', {
    conversations: [local],
    loadConversation: async () => { loads += 1; throw new Error('must not load offline messages') },
  })

  assert.equal(result.ok, true)
  assert.equal(result.kind, 'model')
  assert.equal(loads, 0)
  assert.equal(result.records[0].messages.length, 30)
  assert.equal(result.records[0].messages[0].content, '消息10')
  assert.match(result.context, /消息39/)
  assert.doesNotMatch(result.context, /消息9/)
  const task = mentions.buildMentionTask(result, 1200)
  assert.match(task, /给建议/)
  assert.match(task, /引用对话：离线记录/)
  assert.ok(task.length <= 1200)
})

test('online conversation summaries load by exact id and a failed record blocks invocation', async () => {
  const requested = []
  const result = await route('结合 @对话/c1 继续', {
    conversations: [summary],
    loadConversation: async (id) => { requested.push(id); return record },
  })
  assert.deepEqual(requested, ['c1'])
  assert.equal(result.ok, true)
  assert.match(result.context, /先补极限/)

  requested.length = 0
  const failed = await route('结合 @对话/c1 继续', {
    conversations: [summary],
    loadConversation: async (id) => { requested.push(id); throw new Error('读取失败') },
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.kind, 'blocked')
  assert.match(failed.issues[0], /c1/)
  assert.match(failed.issues[0], /读取失败/)
})

test('a summary with an empty message list still loads the full conversation', async () => {
  const requested = []
  const result = await route('结合 @对话/c1 继续', {
    conversations: [{ id: 'c1', title: '空摘要', messages: [] }],
    loadConversation: async (id) => { requested.push(id); return record },
  })
  assert.deepEqual(requested, ['c1'])
  assert.equal(result.ok, true)
  assert.match(result.context, /先补极限/)
})

test('text beyond the parser bound is blocked instead of executing an unchecked suffix', async () => {
  const result = await route(`${'内容'.repeat(6000)} @对话/missing`)
  assert.equal(result.ok, false)
  assert.equal(result.kind, 'blocked')
  assert.match(result.issues.join('\n'), /超过 12000/)
})

test('unknown, malformed, and ambiguous mentions are surfaced instead of executing a valid subset', async () => {
  let loads = 0
  const unknown = await route('请 @专家/t1 检查 @对话/missing', { loadConversation: async () => { loads += 1 } })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.kind, 'blocked')
  assert.equal(unknown.teamId, '')
  assert.match(unknown.issues.join('\n'), /@对话\/missing/)
  assert.equal(loads, 0)

  const ambiguous = await route('参考 @对话/同名 继续', {
    conversations: [
      { id: 'c2', title: '同名', messages: [] },
      { id: 'c3', title: '同名', messages: [] },
    ],
  })
  assert.equal(ambiguous.ok, false)
  assert.match(ambiguous.issues.join('\n'), /歧义/)

  const malformed = await route('@专家/t1/m2/extra 处理')
  assert.equal(malformed.ok, false)
  assert.match(malformed.issues.join('\n'), /格式/)
})

test('mention parsing limit is surfaced instead of executing an unchecked remainder', async () => {
  const result = await route(Array.from({ length: 31 }, () => '@对话/c1').join(' '))
  assert.equal(result.ok, false)
  assert.equal(result.kind, 'blocked')
  assert.match(result.issues.join('\n'), /过多/)
})

test('multiple different expert targets are blocked while duplicate team/member tokens select the member', async () => {
  const conflicting = await route('请 @专家/t1 和 @专家/t2 分别分析')
  assert.equal(conflicting.ok, false)
  assert.equal(conflicting.kind, 'blocked')
  assert.match(conflicting.issues.join('\n'), /一个专家/)

  const duplicate = await route('请 @专家/t1 @专家/t1/m1 分析')
  assert.equal(duplicate.ok, true)
  assert.equal(duplicate.kind, 'member-chat')
  assert.equal(duplicate.teamId, 't1')
  assert.equal(duplicate.memberId, 'm1')
})

test('team chat accepts canonical members and preserves legacy name and everyone routing', async () => {
  const canonical = await route('@专家/t1/m2 请核验', { currentTeamId: 't1' })
  assert.equal(canonical.ok, true)
  assert.equal(canonical.kind, 'team-chat')
  assert.equal(canonical.memberId, 'm2')
  assert.equal(canonical.parsed.task, '请核验')

  const legacy = await route('@知识架构师 @everyone 请各自发言', { currentTeamId: 't1' })
  assert.equal(legacy.ok, true)
  assert.equal(legacy.kind, 'team-chat')
  assert.equal(legacy.memberId, '')
  assert.equal(legacy.parsed.task, '@知识架构师 @everyone 请各自发言')

  const foreign = await route('@专家/t2/m3 请精读', { currentTeamId: 't1' })
  assert.equal(foreign.ok, false)
  assert.match(foreign.issues.join('\n'), /当前团队/)
})

test('message-only team chat routes keep an executable task and fit the server limit', async () => {
  const member = await route('@专家/t1/m1', { currentTeamId: 't1' })
  assert.equal(member.ok, true)
  assert.equal(mentions.buildMentionTask(member, 1900), '请结合团队目标给出下一步可执行建议。')

  const conversation = await route('@对话/c1', { currentTeamId: 't1', contextChars: 1200 })
  assert.equal(conversation.ok, true)
  const task = mentions.buildMentionTask(conversation, 1900)
  assert.match(task, /先补极限/)
  assert.doesNotMatch(task, /@对话\/c1/)
  assert.ok(task.length <= 1900)
})

test('a long task cannot crowd the cited conversation out of the bounded payload', async () => {
  const result = await route(`${'长任务'.repeat(950)} @对话/c1`)
  const task = mentions.buildMentionTask(result, 1900)
  assert.ok(task.length <= 1900)
  assert.match(task, /先补极限/)
})

test('conversation context is composed into both model and explicit team tasks without losing the task', async () => {
  const model = await route('根据 @对话/c1 调整计划')
  const modelTask = mentions.buildMentionTask(model, 3000)
  assert.match(modelTask, /调整计划/)
  assert.match(modelTask, /先补极限/)

  const expert = await route('根据 @对话/c1 @专家/t1 调整计划')
  const expertTask = mentions.buildMentionTask(expert, 3000)
  assert.equal(expert.kind, 'team')
  assert.match(expertTask, /调整计划/)
  assert.match(expertTask, /先补极限/)
  assert.doesNotMatch(expertTask, /@对话\/c1|@专家\/t1/)
})
