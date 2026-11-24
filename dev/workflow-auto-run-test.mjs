import test from 'node:test'
import assert from 'node:assert/strict'
import { runWorkflow, workflowRunMarkdown } from '../app/src/lib/workflow-runner.js'

test('workflow execution advances through real step outputs in order and reports each transition', async () => {
  const workflow = {
    id: 'wf-order',
    name: '学习闭环',
    steps: [
      { id: 's1', kind: 'search', title: '检索', prompt: '极限定义' },
      { id: 's2', kind: 'ask', title: '推演', prompt: '比较定义' },
      { id: 's3', kind: 'note', title: '笔记', prompt: '整理结果' },
    ],
  }
  const calls = []
  const events = []
  const result = await runWorkflow({
    workflow,
    onStep: (event) => events.push(event),
    execute: async ({ step, index, previous }) => {
      calls.push({ id: step.id, index, previous })
      return { kind: step.kind, text: `${step.id}-output` }
    },
  })

  assert.equal(result.status, 'completed')
  assert.deepEqual(calls.map((call) => call.id), ['s1', 's2', 's3'])
  assert.deepEqual(calls[1].previous, [{ kind: 'search', text: 's1-output' }])
  assert.deepEqual(calls[2].previous, [
    { kind: 'search', text: 's1-output' },
    { kind: 'ask', text: 's2-output' },
  ])
  assert.deepEqual(result.results.map((item) => item.status), ['succeeded', 'succeeded', 'succeeded'])
  assert.deepEqual(events.map((event) => `${event.stepId || ''}:${event.status}`), [
    's1:running', 's1:succeeded', 's2:running', 's2:succeeded', 's3:running', 's3:succeeded', ':completed',
  ])
})

test('evidence status and durable references survive into the saved report', async () => {
  const workflow = {
    id: 'wf-evidence', name: '证据自测',
    steps: [{ id: 'review', kind: 'review', prompt: '生成自测' }],
  }
  const run = await runWorkflow({
    workflow,
    execute: async () => ({ kind: 'review', text: '自测内容', evidenceStatus: 'sufficient', ref: '工作流产出/自测.md' }),
  })
  assert.equal(run.results[0].output.evidenceStatus, 'sufficient')
  assert.equal(run.results[0].output.ref, '工作流产出/自测.md')
  const report = workflowRunMarkdown(workflow, run)
  assert.match(report, /证据状态：sufficient/)
  assert.match(report, /已保存引用：工作流产出\/自测.md/)
})

test('a failed step preserves partial results and prevents later side effects', async () => {
  const workflow = {
    id: 'wf-failure', name: '失败保护',
    steps: [
      { id: 'search', kind: 'search', prompt: '检索' },
      { id: 'write', kind: 'note', prompt: '保存' },
      { id: 'never', kind: 'cards', prompt: '制卡' },
    ],
  }
  const calls = []
  const run = await runWorkflow({
    workflow,
    execute: async ({ step }) => {
      calls.push(step.id)
      if (step.id === 'write') throw new Error('离线保存失败')
      return { text: '已检索到的真实资料' }
    },
  })

  assert.equal(run.status, 'failed')
  assert.deepEqual(calls, ['search', 'write'])
  assert.deepEqual(run.results.map((item) => item.status), ['succeeded', 'failed', 'skipped'])
  assert.equal(run.results[0].output.text, '已检索到的真实资料')
  assert.equal(run.results[1].error, '离线保存失败')
  const report = workflowRunMarkdown(workflow, run)
  assert.match(report, /已检索到的真实资料/)
  assert.match(report, /失败原因：离线保存失败/)
  assert.match(report, /s3|never|制卡/)
})

test('stopping aborts the active step, marks pending work stopped, and writes a partial report', async () => {
  const controller = new AbortController()
  const workflow = {
    id: 'wf-stop', name: '停止测试',
    steps: [
      { id: 'active', kind: 'ask', prompt: '继续推演' },
      { id: 'later', kind: 'note', prompt: '不应保存' },
    ],
  }
  let laterStarted = false
  const run = await runWorkflow({
    workflow,
    signal: controller.signal,
    execute: async ({ step, signal }) => {
      if (step.id === 'active') {
        controller.abort()
        throw new DOMException('Aborted', 'AbortError')
      }
      laterStarted = true
      return { text: 'unexpected' }
    },
  })

  assert.equal(run.status, 'stopped')
  assert.equal(laterStarted, false)
  assert.deepEqual(run.results.map((item) => item.status), ['stopped', 'stopped'])
  assert.match(workflowRunMarkdown(workflow, run), /用户停止了运行/)
})
