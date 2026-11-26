// 群聊「共享黑板」的纯函数推导层：不引入额外请求，只从现有 chat / runs / tasks 里提炼
// 主张（claims）、决策（decisions）、产出（artifacts）与显式分歧（disagreements）。
// 所有启发式都保守：宁可不展示，也不替成员编造结论；标注为「推断」而不是事实。

const DISSENT = /分歧|反对|不同意|不认同|存疑|争议|矛盾|风险|不可行|站不住|evidence against|opposed/i
const UNVERIFIED = /缺乏依据|没有依据|证据不足|不确定|无法确认|无法验证|待验证|尚未验证|材料未提供|假设|推测|可能还|unknown|unverified/i
const EVIDENCE = /证据|数据|实验|样本|统计|引用|来源|DOI|结果表明|数据显示|原文|文献/i
const DECISION = /决定|建议|下一步|行动|执行|安排|采用|结论是|应当|需要先|优先/i
const DECISION_HEADING = /下一步|结论|决定|建议|行动|落地|决策/

export function estimateTokens(chars) {
  // 粗略估算：中英混排约 1 token ≈ 1.5 字符。仅用于成本条，不冒充真实计费。
  return Math.max(0, Math.round(Number(chars || 0) / 1.5))
}

export function formatTokens(n) {
  const value = Number(n) || 0
  if (value >= 100000) return `${(value / 1000).toFixed(0)}k`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
  return String(value)
}

export function relativeTime(iso, now = Date.now()) {
  const at = Date.parse(iso || '')
  if (!Number.isFinite(at)) return ''
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 45) return '刚刚'
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} 分钟前`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} 小时前`
  return new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export function clockTime(iso) {
  const at = Date.parse(iso || '')
  if (!Number.isFinite(at)) return ''
  return new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

export function firstLine(text, max = 64) {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ''
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

function stripMarkdown(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/==(.*?)==/g, '$1')
}

function cleanLine(raw) {
  return stripMarkdown(raw)
    .replace(/^\s*(?:[-*+•]|\d+[.)、])\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function pushUnique(list, seen, item) {
  const key = String(item.text || '').replace(/\s+/g, '').slice(0, 28)
  if (!key || seen.has(key)) return false
  seen.add(key)
  list.push(item)
  return true
}

export function extractPoints(text, limit = 2) {
  const source = String(text || '')
  const out = []
  const seen = new Set()
  for (const block of source.split(/\n+/)) {
    if (!block.trim()) continue
    if (/^\s*\|/.test(block)) continue
    if (/^\s*(?:[-=*_]\s*){3,}$/.test(block)) continue
    if (/^\s*```/.test(block)) continue
    for (const piece of stripMarkdown(block).split(/[。！？；;]+/)) {
      const line = cleanLine(piece)
      if (line.length < 8 || line.length > 260) continue
      if (/^(https?:|www\.)/i.test(line)) continue
      if (!pushUnique(out, seen, { text: line })) continue
      if (out.length >= limit) return out.map((item) => item.text)
    }
  }
  return out.map((item) => item.text)
}

export function toneOf(text) {
  const value = String(text || '')
  if (UNVERIFIED.test(value)) return 'unverified'
  if (DISSENT.test(value)) return 'dissent'
  if (EVIDENCE.test(value)) return 'evidence'
  return 'neutral'
}

export const CLAIM_TONE_LABEL = {
  evidence: '有依据',
  unverified: '待验证',
  dissent: '分歧',
  neutral: '主张',
}

function collectDecisions(text, limit = 8) {
  const out = []
  const seen = new Set()
  let inSection = false
  for (const raw of String(text || '').split('\n')) {
    const heading = raw.match(/^\s*#{2,5}\s*(.+)/)
    if (heading) {
      inSection = DECISION_HEADING.test(heading[1])
      continue
    }
    if (!inSection) continue
    const line = cleanLine(raw)
    if (line.length < 6 || line.length > 240) continue
    pushUnique(out, seen, { text: line, meta: '合并结论' })
    if (out.length >= limit) return out
  }
  for (const raw of String(text || '').split('\n')) {
    const bullet = /^\s*(?:[-*+•]|\d+[.)、])\s+/.test(raw)
    if (!bullet) continue
    const line = cleanLine(raw)
    if (line.length < 6 || line.length > 240 || !DECISION.test(line)) continue
    pushUnique(out, seen, { text: line, meta: '合并结论' })
    if (out.length >= limit) return out
  }
  return out
}

export function buildBoard({ messages = [], runs = [], tasks = [], members = [] }) {
  const roleOf = (name) => {
    const member = members.find((item) => item.name === name)
    return member?.role || ''
  }
  const claims = []
  const claimSeen = new Set()
  const addClaim = (rawText, { author, role, at, source }) => {
    const text = cleanLine(rawText)
    if (!text) return
    pushUnique(claims, claimSeen, {
      text,
      author: author || '成员',
      role: role || roleOf(author),
      at: at || '',
      source,
      tone: toneOf(text),
    })
  }

  const chatSources = messages
    .filter((m) => (m.role === 'member' || m.role === 'assistant') && String(m.content || '').trim())
    .slice(-10)
  for (const message of chatSources) {
    for (const point of extractPoints(message.content, 2)) {
      addClaim(point, { author: message.name, role: message.roleLabel, at: message.at, source: 'chat' })
    }
  }
  const latestRun = runs[0] || null
  if (latestRun) {
    for (const output of latestRun.agentOutputs || []) {
      if (output.error || !output.output) continue
      for (const point of extractPoints(output.output, 1)) {
        addClaim(point, { author: output.name, role: output.role, at: latestRun.at, source: 'run' })
      }
    }
  }

  const decisions = []
  const decisionSeen = new Set()
  const synthesisTexts = [
    ...(latestRun?.synthesis ? [{ text: latestRun.synthesis, at: latestRun.at }] : []),
    ...messages.filter((m) => m.kind === 'synthesis' && m.content).map((m) => ({ text: m.content, at: m.at })),
  ]
  for (const source of synthesisTexts) {
    for (const decision of collectDecisions(source.text)) {
      pushUnique(decisions, decisionSeen, { ...decision, at: source.at, author: '主 agent' })
    }
  }
  for (const task of tasks) {
    if (!['approved', 'running', 'done'].includes(task.status)) continue
    pushUnique(decisions, decisionSeen, {
      text: task.text,
      meta: { approved: '已批准', running: '执行中', done: '已完成' }[task.status],
      at: task.updatedAt || task.createdAt,
      author: '任务队列',
    })
  }

  const disagreements = []
  const dissentSeen = new Set()
  for (const claim of claims) {
    if (claim.tone !== 'dissent') continue
    pushUnique(disagreements, dissentSeen, {
      text: claim.text,
      author: claim.author,
      role: claim.role,
      at: claim.at,
    })
  }
  for (const message of messages) {
    if (message.role === 'user') continue
    for (const point of extractPoints(message.content, 2)) {
      if (!DISSENT.test(point)) continue
      pushUnique(disagreements, dissentSeen, {
        text: point,
        author: message.name || '主 agent',
        role: message.roleLabel || '合并结论',
        at: message.at,
      })
    }
  }

  const artifacts = []
  const artifactSeen = new Set()
  if (latestRun && (latestRun.synthesis || (latestRun.agentOutputs || []).some((o) => o.output))) {
    const text = latestRun.synthesis || (latestRun.agentOutputs || []).map((o) => `### ${o.name}\n\n${o.output}`).join('\n\n')
    if (text) {
      artifacts.push({
        key: `run-${latestRun.id}`,
        title: latestRun.task || '上一轮协作',
        text,
        at: latestRun.at,
        status: latestRun.status,
        meta: `${(latestRun.agentOutputs || []).filter((o) => o.output && !o.error).length}/${(latestRun.agentOutputs || []).length} 位成员有产出`,
      })
      artifactSeen.add(String(text).slice(0, 60))
    }
  }
  for (const message of messages) {
    if (message.kind !== 'synthesis' || !String(message.content || '').trim()) continue
    if (artifactSeen.has(String(message.content).slice(0, 60))) continue
    artifactSeen.add(String(message.content).slice(0, 60))
    artifacts.push({
      key: `msg-${message.id}`,
      title: '主 agent 合并结论',
      text: message.content,
      at: message.at,
      status: 'done',
      meta: '群聊合并',
    })
  }

  const outputs = latestRun?.agentOutputs || []
  const coverage = outputs.length
    ? {
        total: outputs.length,
        ok: outputs.filter((output) => output.output && !output.error).length,
        failed: outputs.filter((output) => output.error).length,
        empty: outputs.filter((output) => !output.output && !output.error).length,
      }
    : null

  return {
    claims: claims.slice(0, 14),
    decisions: decisions.slice(0, 10),
    disagreements: disagreements.slice(0, 8),
    artifacts: artifacts.slice(0, 4),
    coverage,
    counts: {
      evidence: claims.filter((claim) => claim.tone === 'evidence').length,
      unverified: claims.filter((claim) => claim.tone === 'unverified').length,
    },
  }
}