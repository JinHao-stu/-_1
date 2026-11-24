const WORKFLOW_KINDS = new Set(['search', 'read', 'ask', 'note', 'cards', 'review'])

const errorMessage = (error) => String(error?.message || error || '步骤执行失败').slice(0, 500)

function normalizeStep(step, index) {
  const record = step && typeof step === 'object' ? step : {}
  const kind = WORKFLOW_KINDS.has(record.kind) ? record.kind : 'ask'
  return {
    id: String(record.id || `workflow-step-${index + 1}`).slice(0, 100),
    kind,
    title: String(record.title || kind).slice(0, 200),
    prompt: String(record.prompt || '').slice(0, 8000),
  }
}

function normalizeOutput(value, step) {
  const record = value && typeof value === 'object' ? value : {}
  const kind = WORKFLOW_KINDS.has(record.kind) ? record.kind : step.kind
  return {
    kind,
    text: String(record.text ?? '').slice(0, 12000),
    ...(Array.isArray(record.items) ? { items: record.items.slice(0, 20) } : {}),
    ...(record.ref ? { ref: String(record.ref).slice(0, 200) } : {}),
    ...(['sufficient', 'insufficient_evidence', 'unverified'].includes(record.evidenceStatus)
      ? { evidenceStatus: record.evidenceStatus }
      : {}),
  }
}

function markdownReport(workflow, result) {
  const labels = {
    pending: '待执行', running: '执行中', succeeded: '已完成', failed: '失败', stopped: '已停止', skipped: '已跳过',
  }
  const rows = result.results.map((item) => {
    const content = item.error
      ? `失败原因：${item.error}`
      : [
        item.output?.text || '（本步骤没有文字产出）',
        item.output?.evidenceStatus ? `证据状态：${item.output.evidenceStatus}` : '',
        item.output?.ref ? `已保存引用：${item.output.ref}` : '',
      ].filter(Boolean).join('\n\n')
    return `## ${item.index + 1}. ${item.title}\n\n状态：${labels[item.status] || item.status} · ${item.kind}\n\n${content}`
  })
  return [
    `# 工作流运行报告：${workflow.name}`,
    '',
    `- 工作流 ID：${workflow.id}`,
    `- 运行 ID：${result.runId}`,
    `- 开始时间：${result.startedAt}`,
    `- 完成时间：${result.finishedAt}`,
    `- 最终状态：${labels[result.status] || result.status}`,
    '',
    '## 原始任务',
    '',
    workflow.steps.map((step, index) => `${index + 1}. **${step.title}**：${step.prompt || '（无提示词）'}`).join('\n'),
    '',
    ...rows,
  ].join('\n\n')
}

export function createWorkflowRun(workflow = {}, now = new Date()) {
  const safe = workflow && typeof workflow === 'object' ? workflow : {}
  const normalized = {
    id: String(safe.id || '').slice(0, 100),
    name: String(safe.name || '未命名工作流').slice(0, 200),
    steps: Array.isArray(safe.steps) ? safe.steps.slice(0, 10).map(normalizeStep) : [],
  }
  return {
    runId: `workflow-${now.getTime()}-${Math.random().toString(36).slice(2, 9)}`,
    startedAt: now.toISOString(),
    finishedAt: '',
    status: 'pending',
    results: normalized.steps.map((step, index) => ({ ...step, index, status: 'pending', output: null, error: '' })),
  }
}

export function workflowRunMarkdown(workflow, run) {
  return markdownReport(workflow, run)
}

export async function runWorkflow({ workflow = {}, execute, signal, onStep } = {}) {
  const run = createWorkflowRun(workflow)
  const results = run.results
  run.status = 'running'
  const previous = []

  const emit = (status, stepId = '', index = -1) => {
    const snapshot = results.map((item) => ({ ...item }))
    try { onStep?.({ status, stepId, index, run: { ...run, results: snapshot } }) } catch { }
  }
  const aborted = () => signal?.aborted || signal?.reason === 'AbortError'

  for (const item of results) {
    if (aborted()) {
      item.status = 'stopped'
      item.error = '用户停止了运行'
      continue
    }
    item.status = 'running'
    emit('running', item.id, item.index)
    try {
      if (typeof execute !== 'function') throw new Error('工作流执行器不可用')
      const output = await execute({
        workflow,
        step: item,
        index: item.index,
        previous: previous.map((entry) => entry.output),
        signal,
      })
      if (aborted()) {
        item.status = 'stopped'
        item.error = '用户停止了运行'
      } else {
        item.output = normalizeOutput(output, item)
        previous.push(item)
        item.status = 'succeeded'
      }
    } catch (error) {
      item.status = aborted() || signal?.reason === 'AbortError' ? 'stopped' : 'failed'
      item.error = aborted() || signal?.reason === 'AbortError' ? '用户停止了运行' : errorMessage(error)
    }
    emit(item.status, item.id, item.index)
    if (item.status === 'stopped') break
    if (item.status === 'failed') break
  }

  for (const item of results) {
    if (item.status === 'pending') item.status = run.status === 'stopped' || results.some((entry) => entry.status === 'stopped') ? 'stopped' : 'skipped'
  }
  const stopped = results.some((item) => item.status === 'stopped')
  const failed = results.find((item) => item.status === 'failed')
  run.status = stopped ? 'stopped' : failed ? 'failed' : 'completed'
  run.finishedAt = new Date().toISOString()
  emit(run.status)
  return run}
