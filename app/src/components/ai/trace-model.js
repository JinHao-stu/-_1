// 把现有的消息字段映射成可折叠的思考链步骤。
// 只映射真实存在的数据；没有对应字段的类型不会凭空出现。
// 类型与 ai-elements 的 Reasoning 步骤对齐：
// plan / todo / reasoning / sources / tool / task / subagent / confirmation / checkpoint / test / stack

const uid = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 7)}`

function step(type, label, extra = {}) {
  return {
    id: extra.id || uid(type),
    type,
    label,
    status: 'done',
    ...extra,
  }
}

function traceTypeOf(raw = {}) {
  const id = String(raw.id || '')
  const label = String(raw.label || '')
  if (id === 'context') return 'sources'
  if (id === 'tools') return 'tool'
  if (id === 'model') return 'task'
  if (id === 'stream') return 'checkpoint'
  if (id === 'direction') return 'reasoning'
  if (/todo|待办|清单/i.test(`${id} ${label}`)) return 'todo'
  if (/来源|检索|source/i.test(`${id} ${label}`)) return 'sources'
  if (/测试|核验|test/i.test(`${id} ${label}`)) return 'test'
  if (/确认|confirmation/i.test(`${id} ${label}`)) return 'confirmation'
  return 'task'
}

function sourceList(items = []) {
  return items.map((item, index) => ({
    id: item?.url || item?.path || item?.id || `src-${index}`,
    title: item?.title || item?.name || item?.url || item?.path || '来源',
    url: item?.url || '',
    snippet: item?.snippet || item?.excerpt || item?.reason || '',
  }))
}

export function buildTraceSteps(msg, { evidence = null, extra = [] } = {}) {
  if (!msg) return []
  const steps = []

  for (const raw of Array.isArray(msg.trace) ? msg.trace : []) {
    steps.push(step(traceTypeOf(raw), raw.label || '步骤', {
      id: raw.id || uid('trace'),
      detail: raw.detail || '',
      status: raw.status || 'done',
      items: Array.isArray(raw.items) ? raw.items : undefined,
    }))
  }

  if (msg.reasoning) {
    steps.push(step('reasoning', '模型推理', {
      id: 'reasoning',
      detail: `${String(msg.reasoning).length} 字 · 上游真实返回`,
      content: String(msg.reasoning),
    }))
  }

  if (msg.plan) {
    steps.push(step('plan', '结构化计划', {
      id: 'plan',
      detail: msg.plan.goal || `${msg.plan.steps?.length || 0} 个步骤`,
      meta: { goal: msg.plan.goal || '', steps: msg.plan.steps || [], firstAction: msg.plan.firstAction || '' },
    }))
  }

  if (msg.plan && msg.streaming === false && !msg.planStarted) {
    steps.push(step('confirmation', '等待你确认计划', {
      id: 'plan-confirmation',
      status: 'pending',
      detail: '点「开始执行」后才会推进；不会自动执行计划。',
    }))
  }

  for (const tool of Array.isArray(msg.tools) ? msg.tools : []) {
    if (tool?.type === 'literature') {
      steps.push(step('sources', '文献检索', {
        id: tool.id || uid('lit'),
        detail: `${tool.query || '未命名查询'}${tool.loading ? ' · 检索中' : ` · ${tool.results?.length || 0} 条`}${tool.error ? ` · ${tool.error}` : ''}`,
        status: tool.error ? 'warn' : tool.loading ? 'running' : 'done',
        sources: sourceList(tool.results || []),
        meta: { query: tool.query || '' },
      }))
    } else if (tool?.type === 'web') {
      steps.push(step('sources', '联网检索', {
        id: tool.id || uid('web'),
        detail: `${tool.engine || '联网'} · ${tool.results?.length || 0} 条来源`,
        sources: sourceList(tool.results || []),
      }))
    } else if (tool?.type === 'timer') {
      steps.push(step('task', '专注计时', {
        id: tool.id || uid('timer'),
        detail: `${tool.minutes || 25} 分钟${tool.task ? ` · ${tool.task}` : ''}`,
      }))
    } else if (tool?.type === 'lab') {
      steps.push(step('tool', '交互实验', {
        id: tool.id || uid('lab'),
        detail: tool.spec?.title || tool.spec?.goal || '内嵌实验卡',
      }))
    }
  }

  if (msg.meta?.contextNotes?.length) {
    steps.push(step('sources', '本地笔记上下文', {
      id: 'context-notes',
      detail: `${msg.meta.contextNotes.length} 篇笔记`,
      sources: sourceList(msg.meta.contextNotes.map((note) => ({ title: note.title, path: note.path }))),
    }))
  }

  if (msg.teamRun) {
    steps.push(step('subagent', '专家团协作', {
      id: `team-${msg.teamRun.id || 'run'}`,
      detail: msg.teamRun.teamName || '专家团',
      status: msg.teamRun.status === 'error' ? 'error' : 'done',
      meta: { agents: msg.teamRun.agentOutputs?.length || 0, status: msg.teamRun.status || '' },
    }))
  }

  if (Array.isArray(msg.ui) && msg.ui.length) {
    const blocks = msg.ui.flatMap((doc) => (Array.isArray(doc.blocks) ? doc.blocks : []))
    steps.push(step('tool', '生成交互界面', {
      id: 'ui-document',
      detail: `${blocks.length} 个交互块${blocks.length ? ` · ${[...new Set(blocks.map((block) => block.type))].slice(0, 4).join(' / ')}` : ''}`,
    }))
    const stepBlocks = blocks.filter((block) => block?.type === 'steps')
    for (const [index, block] of stepBlocks.entries()) {
      steps.push(step('todo', block.title || `步骤清单 ${index + 1}`, {
        id: `ui-steps-${index}`,
        items: (block.items || []).map((item) => ({ text: String(item?.text || item?.title || item || ''), done: Boolean(item?.done) })),
      }))
    }
  }

  if (msg.courseDoc && Array.isArray(msg.courseDoc.blocks) && msg.courseDoc.blocks.length) {
    const blocks = msg.courseDoc.blocks
    steps.push(step('tool', '完整课程', {
      id: 'course-document',
      detail: `${blocks.length} 个交互块${blocks.length ? ` · ${[...new Set(blocks.map((block) => block.type))].slice(0, 5).join(' / ')}` : ''}`,
    }))
  }

  if (msg.diagnosis) {
    steps.push(step('checkpoint', '卡点假设', {
      id: 'diagnosis',
      detail: `${msg.diagnosis.hypothesis?.code || 'K8'} · ${msg.diagnosis.hypothesis?.label || '证据不足'} · 置信度 ${Math.round((Number(msg.diagnosis.hypothesis?.confidence) || 0) * 100)}%`,
      status: 'warn',
    }))
  }

  if (msg.error) {
    steps.push(step('stack', '调用失败', {
      id: 'error',
      status: 'error',
      detail: msg.error,
      content: msg.error,
    }))
  }

  if (evidence?.results?.length || evidence?.error) {
    const results = evidence.results || []
    steps.push(step('test', '链接核验', {
      id: 'evidence',
      status: evidence.error ? 'error' : results.every((item) => item.ok) ? 'done' : 'warn',
      detail: evidence.error || `${results.filter((item) => item.ok).length}/${results.length} 可达${evidence.adversarial?.length ? ` · 对抗核验 ${evidence.adversarial.length} 条` : ''}`,
      meta: { results, adversarial: evidence.adversarial || [] },
    }))
  }

  for (const item of Array.isArray(extra) ? extra : []) {
    if (item) steps.push(item)
  }

  return steps
}

export function hasTraceData(msg, options) {
  return buildTraceSteps(msg, options).length > 0
}