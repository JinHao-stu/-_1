import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const { buildMentionCatalog, buildMentionTask, prepareMentionRoute, resolveMentions, buildConversationContext } = await import('../app/src/lib/mentions.js')
const { createMessageStore, createThreadCoordinator } = await import('../app/src/lib/chat-concurrency.js')

const teamsFixture = [{
  id: 't1', name: '考研攻坚组', members: [
    { id: 'm1', name: '知识架构师', role: '梳理框架' },
    { id: 'm2', name: '证据审查员', role: '核验证据' },
  ],
}, {
  id: 't2', name: '论文精读组', members: [{ id: 'm3', name: '精读员', role: '细读文本' }],
}]

// Execute the real send callback, replacing only React state and external I/O boundaries.
function createSendHarness({ text, files = [], conversations = [], loadConversation, onPrepare, onTeam } = {}) {
  const source = fs.readFileSync(new URL('../app/src/views/chat/ChatView.jsx', import.meta.url), 'utf8')
  const marker = 'const send = useCallback('
  const start = source.indexOf(marker)
  assert.ok(start >= 0, 'ChatView send callback exists')
  const callbackStart = start + marker.length
  const callbackEnd = source.indexOf('\n  }, [input, attachments', callbackStart)
  assert.ok(callbackEnd > callbackStart, 'ChatView send callback boundary exists')
  const callback = source.slice(callbackStart, callbackEnd + 4)
  const calls = { assistants: [], teams: [], tools: [], imports: [], saves: [], toasts: [], events: [] }
  const threads = createThreadCoordinator()
  const messagesRef = { current: [] }
  const commitMessages = createMessageStore(() => {}, threads).commit
  const saveConversation = async (record) => { calls.events.push('save'); calls.saves.push(record) }
  const scope = {
    input: text, attachments: files, streaming: false, canChat: true, toolChips: [], conversations, quotes: [],
    mentionItems: buildMentionCatalog({ conversations, teamsData: { teams: teamsFixture } }),
    currentConcept: null, plan: { mastery: { concepts: [] } },
    mode: undefined, offline: false, planMode: false, activeProfile: null, agent: null,
    threadsRef: { current: threads }, messagesRef, sendingRef: { current: null }, loadingRequestRef: { current: null },
    figureGateRef: { current: false }, coursePendingRef: { current: false }, handoffRef: { current: null },
    convMetaRef: { current: { id: 'conv_existing', title: '现有对话', createdAt: '2026-11-24T09:00:00Z' } },
    scrollRef: { current: null }, buildConversationContext, resolveMentions, buildMentionTask,
    prepareMentionRoute: async (...args) => {
      calls.events.push('prepare')
      const route = await prepareMentionRoute(...args)
      await onPrepare?.(route)
      return route
    },
    loadConversation: async (id) => {
      calls.events.push('load')
      return loadConversation?.(id)
    },
    runTeam: async (target) => {
      calls.events.push('team')
      calls.teams.push(target)
      return onTeam?.(target) || { synthesis: '团队回复', teamName: '考研攻坚组', agentOutputs: [] }
    },
    runAssistant: async (prior, options) => {
      calls.events.push('assistant')
      calls.assistants.push({ prior, options })
    },
    applyAutoTools: (...args) => { calls.events.push('tools'); calls.tools.push(args) },
    importNotesApi: async (...args) => { calls.events.push('import'); calls.imports.push(args) },
    resolveConcept: (reference) => reference?.id ? { id: reference.id, name: reference.name || reference.id } : null,
    commitMessages: (update, token) => {
      calls.events.push('commit')
      messagesRef.current = commitMessages(update, token)
      return messagesRef.current
    },
    uid: (() => { let id = 0; return () => `test_${++id}` })(),
    makeTitle: (value) => String(value || '新对话').slice(0, 26),
    toSaved: (messages) => messages.map((message) => ({ ...message })),
    showToast: (...args) => calls.toasts.push(args),
    saveConversation, refreshConversations: () => {}, refreshVault: () => {},
    setCurrentConcept: () => {}, setConversationId: () => {}, setConversationTitle: () => {}, setCreatedAt: () => {},
    setAskFx: () => {}, setInput: () => {}, setAttachments: () => {}, setShowSetup: () => {}, setQuotaNotice: () => {},
    setLoadingConv: () => {}, setToolChips: () => {}, setQueued: () => {}, setQuotes: () => {},
    updateMessage: () => {}, advanceSession: () => {}, writeScoped: () => {},
    ensureSession: () => ({ stage: 'intake', conceptId: '', conceptName: '' }),
    api: async () => ({}), readReasoningEffort: () => '', runCollab: async () => false,
    // send() 开头会清掉本轮情绪（跨轮不能残留），课程请求处会现判一次：测试只关心点名路由，给中性值即可。
    turnAffectRef: { current: null }, listen: () => ({}), lessonTone: () => null,
    // 回答模式由设置页写入；这里给默认"全能"，点名路由的行为不受它影响。
    responseModePlan: () => ({ id: 'smart', tier: 'deep', lesson: 'auto' }),
    readLessonArc: () => '',
    // 导演路由在组件内异步决策；测试里给一个「没有动作」的中性结果，让既有关键词兜底路径继续生效。
    decideRoute: async () => ({ move: '', teach: false, probe: false, research: false, lab: false, assess: false, plan: false, capture: false, support: false, stance: '', reason: '', signals: {}, learner: { motivation: 'ok', recentErrors: 0, evidence: [] } }),
    logRunQuietly: () => {}, webQueryOf: (value) => String(value || ''),
    localStorage: { setItem: () => {} }, requestAnimationFrame: (callback) => callback(), setTimeout: (callback) => { callback(); return 1 },
  }
  const send = new Function(...Object.keys(scope), `return (${callback})`)(...Object.values(scope))
  return { send, calls, messagesRef, threads, scope }
}

test('ChatView preserves and saves blocked mention routes without invoking tools, models, or teams', async (t) => {
  const cases = [
    { name: 'unknown', text: '请 @专家/missing 分析', issue: /missing/ },
    { name: 'malformed', text: '请 @专家/t1/m1/extra 分析', issue: /格式/ },
    { name: 'ambiguous', text: '参考 @对话/同名 继续', conversations: [{ id: 'c2', title: '同名' }, { id: 'c3', title: '同名' }], issue: /歧义/ },
    { name: 'multiple teams', text: '@专家/t1 和 @专家/t2 分别分析', issue: /一个专家团/ },
    { name: 'multiple members', text: '@专家/t1/m1 和 @专家/t1/m2 分别分析', issue: /一位专家/ },
    { name: 'truncated', text: '超长任务'.repeat(3001), issue: /超过 12000/ },
    { name: 'unavailable conversation', text: '结合 @对话/c1 继续', conversations: [{ id: 'c1', title: '复习记录' }], loads: true, issue: /加载失败/ },
  ]
  for (const fixture of cases) {
    await t.test(fixture.name, async () => {
      const files = [{ name: '讲义.md', content: '附件原文' }]
      const harness = createSendHarness({ ...fixture, files })
      await harness.send(fixture.text, files, { concept: { id: 'concept_limits', name: '极限' } })

      assert.deepEqual(harness.calls.events, ['prepare', ...(fixture.loads ? ['load'] : []), 'commit', 'commit', 'save'])
      assert.equal(harness.calls.assistants.length, 0)
      assert.equal(harness.calls.teams.length, 0)
      assert.equal(harness.calls.tools.length, 0)
      assert.equal(harness.calls.imports.length, 0)
      assert.equal(harness.messagesRef.current.length, 2)
      const [user, error] = harness.messagesRef.current
      assert.equal(user.content, `${fixture.text}\n\n> 附件：讲义.md\n\n\`\`\`\n附件原文\n\`\`\``)
      assert.equal(user.conceptId, 'concept_limits')
      assert.equal(user.conceptName, '极限')
      assert.equal(error.role, 'assistant')
      assert.match(error.error, fixture.issue)
      assert.deepEqual(harness.calls.saves.at(-1).messages.map((message) => message.role), ['user', 'assistant'])
      assert.match(harness.calls.saves.at(-1).messages[1].error, fixture.issue)
      assert.equal(harness.scope.sendingRef.current, null)
    })
  }
})

test('ChatView releases the send lock when mention preparation rejects and allows a retry', async () => {
  let fail = true
  const harness = createSendHarness({
    text: '继续讲解极限',
    onPrepare: async () => {
      if (fail) throw new Error('引用上下文格式异常')
    },
  })
  await harness.send('继续讲解极限', [])
  assert.equal(harness.scope.sendingRef.current, null)
  assert.equal(harness.calls.assistants.length, 0)
  assert.match(harness.calls.toasts.flat().join(' '), /引用准备失败/)

  fail = false
  await harness.send('继续讲解极限', [])
  assert.equal(harness.scope.sendingRef.current, null)
  assert.equal(harness.calls.assistants.length, 1)
})

test('ChatView forwards exact member targets, team-only targets, references, attachments, and concept metadata', async (t) => {
  await t.test('member target', async () => {
    const text = `${'长任务'.repeat(800)} 结合 @对话/c1 @专家/t1/m2 核验`
    const files = [{ name: '证据.md', content: '需要核验的附件内容' }]
    const loads = []
    const harness = createSendHarness({
      text, files,
      conversations: [{ id: 'c1', title: '复习记录' }],
      loadConversation: async (id) => {
        loads.push(id)
        return { id, title: '复习记录', messages: [{ role: 'assistant', content: '先补极限，再核验证据。' }] }
      },
    })
    await harness.send(text, files, { concept: { id: 'concept_limits', name: '极限' } })

    assert.deepEqual(loads, ['c1'])
    assert.equal(harness.calls.assistants.length, 0)
    assert.equal(harness.calls.teams.length, 1)
    const [target] = harness.calls.teams
    assert.deepEqual(Object.keys(target).sort(), ['memberId', 'task', 'teamId'])
    assert.equal(target.teamId, 't1')
    assert.equal(target.memberId, 'm2')
    assert.ok(target.task.length <= 3000)
    assert.match(target.task, /引用对话：复习记录/)
    assert.match(target.task, /先补极限，再核验证据/)
    assert.match(target.task, /附件：证据.md/)
    assert.equal(harness.messagesRef.current[0].conceptId, 'concept_limits')
    assert.equal(harness.messagesRef.current.at(-1).conceptName, '极限')
    assert.equal(harness.calls.saves.at(-1).messages.at(-1).teamRun.teamName, '考研攻坚组')
  })

  await t.test('conversation-only model route', async () => {
    const harness = createSendHarness({
      text: '结合 @对话/c1 继续',
      conversations: [{ id: 'c1', title: '复习记录' }],
      loadConversation: async () => ({ id: 'c1', title: '复习记录', messages: [{ role: 'assistant', content: '先补极限。' }] }),
    })
    await harness.send('结合 @对话/c1 继续', [])
    assert.equal(harness.calls.teams.length, 0)
    assert.equal(harness.calls.assistants.length, 1)
    assert.match(harness.calls.assistants[0].options.question, /引用对话：复习记录/)
    assert.match(harness.calls.assistants[0].options.question, /先补极限/)
    assert.doesNotMatch(harness.calls.assistants[0].options.question, /@对话\/c1/)
  })

  await t.test('omitted conversation references are disclosed and retained for the model', async () => {
    const conversations = ['c1', 'c2', 'c3', 'c4'].map((id) => ({ id, title: id }))
    const harness = createSendHarness({
      text: '结合 @对话/c1 @对话/c2 @对话/c3 @对话/c4 继续',
      conversations,
      loadConversation: async (id) => ({ id, title: id, messages: [{ role: 'assistant', content: `${id} 内容` }] }),
    })
    await harness.send('结合 @对话/c1 @对话/c2 @对话/c3 @对话/c4 继续', [])
    assert.equal(harness.calls.assistants.length, 1)
    assert.match(harness.calls.assistants[0].options.question, /@对话\/c4/)
    assert.doesNotMatch(harness.calls.assistants[0].options.question, /c4 内容/)
    assert.ok(harness.calls.toasts.some(([, level]) => level === 'warn'))
    assert.match(harness.calls.toasts.flat().join(' '), /仅加载前 3 个/)
  })

  await t.test('team failure retains concept metadata before ordinary-assistant fallback', async () => {
    const harness = createSendHarness({
      text: '请 @专家/t1 检查极限',
      onTeam: async () => { throw new Error('团队暂时不可用') },
    })
    await harness.send('请 @专家/t1 检查极限', [], { concept: { id: 'concept_limits', name: '极限' } })
    const error = harness.messagesRef.current.find((message) => message.error)
    assert.equal(error.conceptId, 'concept_limits')
    assert.equal(error.conceptName, '极限')
    assert.equal(harness.calls.assistants.length, 1)
    assert.equal(harness.calls.assistants[0].options.concept.id, 'concept_limits')
  })

  await t.test('team target and ordinary chat', async () => {
    const team = createSendHarness({ text: '请 @专家/t1 检查计划' })
    await team.send('请 @专家/t1 检查计划', [])
    assert.deepEqual(Object.keys(team.calls.teams[0]).sort(), ['task', 'teamId'])
    assert.equal(team.calls.teams[0].teamId, 't1')
    assert.equal(team.calls.assistants.length, 0)

    const ordinary = createSendHarness({ text: '普通学习问题' })
    await ordinary.send('普通学习问题', [])
    assert.equal(ordinary.calls.teams.length, 0)
    assert.equal(ordinary.calls.assistants.length, 1)
    assert.equal(ordinary.calls.assistants[0].options.question, '普通学习问题')
    assert.equal(ordinary.calls.assistants[0].prior[0].content, '普通学习问题')
  })
})

test('ChatView drops a mention run invalidated while shared route preparation is awaiting context', async () => {
  const harness = createSendHarness({
    text: '结合 @对话/c1 继续',
    conversations: [{ id: 'c1', title: '复习记录' }],
    loadConversation: async () => ({ id: 'c1', title: '复习记录', messages: [{ role: 'user', content: '历史问题' }] }),
    onPrepare: () => harness.threads.beginThread(),
  })
  await harness.send('结合 @对话/c1 继续', [])
  assert.deepEqual(harness.calls.events, ['prepare', 'load'])
  assert.equal(harness.messagesRef.current.length, 0)
  assert.equal(harness.calls.saves.length, 0)
  assert.equal(harness.calls.assistants.length, 0)
  assert.equal(harness.calls.teams.length, 0)
})
