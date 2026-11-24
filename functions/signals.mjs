/**
 * 主动式信号引擎（不是靠提示词触发功能）
 * --------------------------------------------------
 * 输入是用户此刻的真实状态（笔记、闪卡、计划、对话、协作、记忆），
 * 输出是一组排好序的「现在最该做的一件事」+ 可挂载的能力开关。
 * 前端与通知中心都读这份结果来主动提议，而不是等用户打出命令。
 */
const DAY = 24 * 60 * 60 * 1000

const iso = (d) => (d instanceof Date ? d : new Date(d)).toISOString()

function noteTime(note) {
  const direct = note?.updatedAt || note?.createdAt
  if (direct) return String(direct)
  const ms = Number(note?.mtime)
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : ''
}

function daysBetween(then, now) {
  const t = Date.parse(String(then || ''))
  if (!Number.isFinite(t)) return Infinity
  return (now.getTime() - t) / DAY
}

function dueCards(cards, now) {
  return (cards || []).filter((c) => {
    const due = Date.parse(String(c?.srs?.due || ''))
    return Number.isFinite(due) ? due <= now.getTime() : false
  })
}

function pushSignal(list, signal) {
  if (signal && signal.id) list.push(signal)
  return list
}

export function computeFlags(state = {}, now = new Date()) {
  const notes = state.notes || []
  const cards = state.cards || []
  const plan = state.plan || {}
  const conversations = state.conversations || []
  const runs = state.runs || []
  const chats = state.chats || []
  const lastActivity = [
    ...notes.map(noteTime),
    ...conversations.map((c) => c.updatedAt || c.at),
    ...runs.map((r) => r.at),
  ].filter(Boolean).sort().slice(-1)[0]
  return {
    hasNotes: notes.length > 0,
    hasCards: cards.length > 0,
    hasDueReviews: dueCards(cards, now).length > 0,
    hasPlan: Boolean((plan.courses || []).length || (plan.assignments || []).length || (plan.todos || []).length),
    hasOverdue: (plan.assignments || []).some((a) => a.status !== 'done' && a.due && Date.parse(a.due) < now.getTime()),
    hasTeamActivity: chats.length > 0 || runs.length > 0,
    hasUnverifiedClaim: (state.unverified || 0) > 0,
    daysSinceActivity: Math.floor(daysBetween(lastActivity, now)),
  }
}

export function computeSignals(state = {}, now = new Date()) {
  const notes = state.notes || []
  const cards = state.cards || []
  const plan = state.plan || {}
  const conversations = state.conversations || []
  const runs = state.runs || []
  const chats = state.chats || []
  const memory = state.memory || []
  const flags = computeFlags(state, now)
  const list = []

  const due = dueCards(cards, now)
  if (due.length) {
    list.push({
      id: 'review-due',
      kind: 'review',
      severity: due.length >= 8 ? 'urgent' : 'offer',
      title: `${due.length} 张闪卡到期了`,
      why: '间隔复习只在遗忘临界点上有效，现在清掉收益最高。',
      action: { label: '开始复习', view: 'cards', payload: { review: true } },
      count: due.length,
    })
  }

  const overdue = (plan.assignments || []).filter((a) => a.status !== 'done' && a.due && Date.parse(a.due) < now.getTime())
  if (overdue.length) {
    list.push({
      id: 'assignment-overdue',
      kind: 'deadline',
      severity: 'urgent',
      title: `${overdue.length} 项作业已经逾期`,
      why: `最紧的是「${overdue[0].title}」（${overdue[0].due}）。先把它拆成今天能完成的一步。`,
      action: { label: '去伴学计划', view: 'plan', payload: { focus: 'assignments' } },
      count: overdue.length,
    })
  }

  const todayDue = (plan.assignments || []).filter((a) => a.status !== 'done' && a.due === iso(now).slice(0, 10))
  if (todayDue.length) {
    list.push({
      id: 'assignment-today',
      kind: 'deadline',
      severity: 'offer',
      title: `今天有 ${todayDue.length} 项截止`,
      why: `${todayDue.map((a) => a.title).slice(0, 3).join('、')}。现在做完就不用熬夜。`,
      action: { label: '看今天的安排', view: 'plan' },
      count: todayDue.length,
    })
  }

  const cardPaths = new Set(cards.map((c) => String(c.notePath || '')))
  const recentNote = notes
    .filter((n) => n.path && daysBetween(noteTime(n), now) <= 7)
    .sort((a, b) => noteTime(b).localeCompare(noteTime(a)))
    .find((n) => !cardPaths.has(String(n.path)))
  if (recentNote) {
    list.push({
      id: 'note-without-cards',
      kind: 'consolidate',
      severity: 'offer',
      title: `「${recentNote.title || recentNote.name || recentNote.path}」还没有变成闪卡`,
      why: '读完 24 小时内出题，是留存率最高的一次转化机会。',
      action: { label: '生成闪卡', view: 'vault', payload: { generateCards: recentNote.path } },
      notePath: recentNote.path,
    })
  }

  if (!notes.length) {
    list.push({
      id: 'empty-kb',
      kind: 'bootstrap',
      severity: 'offer',
      title: '知识库还是空的',
      why: '导入教材、论文或 PDF 之后，讲解、出题、复习和回执才会全部动起来。',
      action: { label: '导入材料', view: 'vault', payload: { import: true } },
    })
  }

  if (flags.hasNotes && !cards.length) {
    list.push({
      id: 'no-cards',
      kind: 'consolidate',
      severity: 'offer',
      title: `${notes.length} 篇笔记，一张复习卡都没有`,
      why: '笔记是输入，闪卡才是可检验的输出。挑最重要的一篇先做 5 张。',
      action: { label: '从笔记生成', view: 'vault', payload: { generateCards: true } },
    })
  }

  const lastConv = conversations.slice().sort((a, b) => String(b.updatedAt || b.at || '').localeCompare(String(a.updatedAt || a.at || '')))[0]
  const lastMessages = lastConv?.messages || []
  const claimedButUnchecked = lastMessages.some((m) => m.role === 'assistant'
    && /(因此|所以|结论|证明|约 |大约|提升|下降|\d+(\.\d+)?%)/.test(String(m.content || ''))
    && !(m.evidence?.checked > 0))
  if (claimedButUnchecked) {
    list.push({
      id: 'verify-claims',
      kind: 'rigor',
      severity: 'offer',
      title: '上一条回答里有定量结论还没核验',
      why: '科研链路要求每个数字都能回到证据；先做一次文献交叉验证，再决定要不要写进笔记。',
      action: { label: '补一次交叉验证', view: 'chat', payload: { verify: true } },
    })
  }

  const failedChat = chats
    .slice()
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0]
  const lastChatMsg = (failedChat?.messages || []).slice(-1)[0]
  if (lastChatMsg?.role === 'system' && /调用失败|空内容/.test(String(lastChatMsg.content || ''))) {
    list.push({
      id: 'team-stalled',
      kind: 'team',
      severity: 'urgent',
      title: '专家团上一轮没有真正回答',
      why: '成员调用失败了。换一位专家或者直接 @everyone 重问一次，比重新开一个群更快。',
      action: { label: '回到群聊', view: 'teams', payload: { teamId: failedChat.teamId } },
    })
  }

  if (flags.daysSinceActivity >= 3 && (due.length || overdue.length)) {
    list.push({
      id: 'idle-resume',
      kind: 'resume',
      severity: 'offer',
      title: `已经 ${flags.daysSinceActivity} 天没有新动作了`,
      why: '不用从头开始：先做一次 5 分钟的复习，把上次的线索接回来。',
      action: { label: '接着上次', view: 'chat', payload: { resume: true } },
    })
  }

  if ((plan.courses || []).length && !(plan.assignments || []).length && !(plan.todos || []).length) {
    list.push({
      id: 'plan-empty',
      kind: 'plan',
      severity: 'offer',
      title: '课程表有了，任务还没有',
      why: '把每门课的作业与复习点登记进来，系统才能替你盯截止日。',
      action: { label: '补本周任务', view: 'plan', payload: { focus: 'assignments' } },
    })
  }

  const lapsed = cards.filter((c) => (c.srs?.lapses || 0) >= 2)
  if (lapsed.length >= 3) {
    const tag = (lapsed[0].tags || [])[0] || lapsed[0].notePath || '这个主题'
    list.push({
      id: 'mastery-gap',
      kind: 'mastery',
      severity: 'offer',
      title: `「${tag}」反复出错（${lapsed.length} 张卡）`,
      why: '连续 lapse 说明不是记不住，而是概念链条有缺口。先回到讲解，再继续刷题。',
      action: { label: '针对性讲解', view: 'chat', payload: { prompt: `我在「${tag}」上反复出错，请先诊断我的理解缺口，再给一个最小例子。` } },
      count: lapsed.length,
    })
  }

  if (!memory.length && notes.length >= 5) {
    list.push({
      id: 'memory-empty',
      kind: 'profile',
      severity: 'info',
      title: '还没有沉淀长期记忆',
      why: '把你的目标、薄弱点和偏好记下来，回答会自动变短或变详细。',
      action: { label: '去个人与外观', view: 'profile' },
    })
  }

  const order = { urgent: 0, offer: 1, info: 2 }
  list.sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3))

  return {
    at: iso(now),
    flags,
    signals: list.slice(0, 8),
    next: list[0] || null,
    counts: {
      notes: notes.length,
      cards: cards.length,
      due: due.length,
      overdue: overdue.length,
      runs: runs.length,
    },
  }
}

export { dueCards }
