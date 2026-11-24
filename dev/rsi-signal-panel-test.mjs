import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { build as rolldownBuild } from '../app/node_modules/rolldown/dist/index.mjs'

let componentPromise
function loadSignalPanel() {
  if (!componentPromise) {
    componentPromise = (async () => {
      const input = fileURLToPath(new URL('../app/src/components/SignalPanel.jsx', import.meta.url))
      const { output } = await rolldownBuild({
        input,
        external: (id) => id === 'react' || id.startsWith('react/') || id === 'lucide-react'
          || id.endsWith('.css') || id.endsWith('app-context.jsx'),
        platform: 'node',
        output: { format: 'cjs' },
      })
      const code = output[0].code
      const module = { exports: {} }
      const evaluate = vm.runInNewContext(`(function(module, exports, require) {\n${code}\n})`)
      evaluate(module, module.exports, (id) => {
        if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment }
        if (id === 'react') return reactModule
        if (id === 'lucide-react') return iconModule
        if (id.endsWith('app-context.jsx')) return { useApp: () => activeContext }
        if (id.endsWith('.css')) return {}
        throw new Error(`Unexpected component import: ${id}`)
      })
      return typeof module.exports === 'function' ? module.exports : module.exports.default
    })()
  }
  return componentPromise
}

const Fragment = Symbol('Fragment')
const createElement = (type, props, ...children) => ({
  type,
  props: { ...(props || {}), children: children.length === 1 ? children[0] : children },
})
const jsx = (type, props, key) => ({ type, key, props: props || {} })
const reactModule = {
  __esModule: true,
  default: { createElement, Fragment },
  createElement,
  Fragment,
  useCallback: (callback) => callback,
  useMemo: (factory) => factory(),
  useState: (initial) => useState(initial),
  useRef: (initial) => useRef(initial),
}
const iconModule = { __esModule: true }
for (const name of ['Brain', 'CalendarClock', 'GraduationCap', 'Layers', 'Play', 'ShieldCheck', 'Target', 'Upload', 'UsersRound', 'Sparkles', 'Check', 'X']) {
  iconModule[name] = () => null
}

let activeContext
let hookCursor
let hookSlots
function useState(initial) {
  const index = hookCursor++
  if (!(index in hookSlots)) hookSlots[index] = typeof initial === 'function' ? initial() : initial
  return [hookSlots[index], (value) => {
    hookSlots[index] = typeof value === 'function' ? value(hookSlots[index]) : value
  }]
}
function useRef(initial) {
  const index = hookCursor++
  if (!(index in hookSlots)) hookSlots[index] = { current: initial }
  return hookSlots[index]
}

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!tree || typeof tree !== 'object') return []
  return [tree, ...nodes(tree.props?.children)]
}
function textOf(tree) {
  if (Array.isArray(tree)) return tree.map(textOf).join('')
  if (tree == null || typeof tree === 'boolean') return ''
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  return textOf(tree.props?.children)
}
function buttons(tree) {
  return nodes(tree).filter((node) => node.type === 'button')
}
function button(tree, label) {
  const found = buttons(tree).find((node) => textOf(node).includes(label))
  assert.ok(found, `button ${label} exists`)
  return found
}

const proposal = {
  id: 'improvement-runtime-rate-limit',
  kind: 'runtime',
  title: '模型调用反复触发 429 限流',
  reason: '最近有 3 次同类失败。',
  observedAt: '2026-11-24T08:00:00.000Z',
  humanApprovalRequired: true,
  evidence: [
    { type: 'failed-run', runId: 'r1', category: 'rate-limit', at: '2026-11-24T08:00:00.000Z' },
    { type: 'failed-run', runId: 'r2', category: 'rate-limit', at: '2026-11-24T08:00:00.000Z' },
  ],
  experience: {
    title: '模型调用反复触发 429 限流',
    domain: '运行可靠性',
    trigger: '模型调用返回 429',
    misconception: '失败后可以盲目重试。',
    solution: '先检查额度，再指数退避。',
    counterExample: '立即循环重试会放大拥塞。',
    boundary: '写操作重试前必须确认幂等性。',
    source: 'RSI · 运行记录',
    status: 'candidate',
  },
}

function createHarness({ addExperience, experiences = [], logRun } = {}) {
  const calls = { added: [], runs: [], refreshed: 0 }
  activeContext = {
    signals: { signals: [], improvements: [structuredClone(proposal)] },
    experiences,
    refreshSignals: async () => { calls.refreshed += 1 },
    logRun: async (run) => {
      calls.runs.push(structuredClone(run))
      return logRun ? logRun(run) : run
    },
    addExperience: async (input) => {
      calls.added.push(structuredClone(input))
      return addExperience ? addExperience(input) : { id: 'exp-1', ...input }
    },
  }
  hookCursor = 0
  hookSlots = []
  return {
    calls,
    render() {
      hookCursor = 0
      return SignalPanel({ compact: false })
    },
  }
}
let SignalPanel

test('RSI panel styles use tokenized cards, intrinsic responsive columns, and visible keyboard focus', () => {
  const css = fs.readFileSync(new URL('../app/src/styles/signal-panel.css', import.meta.url), 'utf8')
  assert.match(css, /container-type:\s*inline-size/)
  assert.match(css, /repeat\(auto-fit, minmax\(min\(100%, 22rem\), 1fr\)\)/)
  assert.match(css, /\.signal-improvement[^{}]*:focus-visible/)
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
  assert.match(css, /var\(--line\)/)
  assert.doesNotMatch(css, /\.signal-improvement[^{}]*\{[^}]*background:\s*#fff/i)
})

test('SignalPanel shows evidence and the proposed experience even without ordinary proactive signals', async () => {
  SignalPanel = await loadSignalPanel()
  const harness = createHarness()
  const tree = harness.render()
  const text = textOf(tree)
  assert.match(text, /自我改进/)
  assert.match(text, /模型调用反复触发 429 限流/)
  assert.match(text, /3 次同类失败/)
  assert.match(text, /2 条证据/)
  assert.match(text, /先检查额度，再指数退避/)
  assert.match(text, /人工确认/)
})

test('approving a proposal persists its exact experience payload and removes it from review', async () => {
  const harness = createHarness()
  let tree = harness.render()
  await button(tree, '批准并沉淀').props.onClick()
  assert.deepEqual(harness.calls.added, [proposal.experience])
  tree = harness.render()
  assert.doesNotMatch(textOf(tree), /模型调用反复触发 429 限流/)
})

test('dismissing a proposal records a durable decision without writing an experience card', async () => {
  const harness = createHarness()
  let tree = harness.render()
  await button(tree, '暂不采纳').props.onClick()
  assert.equal(harness.calls.added.length, 0)
  assert.equal(harness.calls.runs.length, 1)
  assert.equal(harness.calls.runs[0].kind, 'rsi-improvement')
  assert.equal(harness.calls.runs[0].status, 'dismissed')
  assert.equal(harness.calls.runs[0].improvementId, proposal.id)
  assert.ok(harness.calls.runs[0].id)
  assert.equal(harness.calls.refreshed, 1)
  tree = harness.render()
  assert.doesNotMatch(textOf(tree), /模型调用反复触发 429 限流/)
})

test('a failed dismissal save restores the proposal and exposes a retryable error', async () => {
  let fail = true
  const harness = createHarness({
    logRun: async () => {
      if (fail) throw new Error('记录保存失败')
      return { id: 'dismissal-retry' }
    },
  })
  let tree = harness.render()
  await button(tree, '暂不采纳').props.onClick()
  tree = harness.render()
  assert.match(textOf(tree), /忽略失败：记录保存失败/)
  assert.match(textOf(tree), /模型调用反复触发 429 限流/)
  fail = false
  await button(tree, '暂不采纳').props.onClick()
  assert.equal(harness.calls.runs.length, 2)
  assert.doesNotMatch(textOf(harness.render()), /模型调用反复触发 429 限流/)
})

test('a failed approval remains reviewable and can be retried successfully', async () => {
  let fail = true
  const harness = createHarness({
    addExperience: async () => {
      if (fail) throw new Error('网络中断')
      return { id: 'exp-retry' }
    },
  })
  let tree = harness.render()
  await button(tree, '批准并沉淀').props.onClick()
  tree = harness.render()
  assert.match(textOf(tree), /沉淀失败：网络中断/)
  assert.match(textOf(tree), /模型调用反复触发 429 限流/)
  assert.equal(harness.calls.added.length, 1)

  fail = false
  await button(tree, '批准并沉淀').props.onClick()
  assert.equal(harness.calls.added.length, 2)
  assert.doesNotMatch(textOf(harness.render()), /模型调用反复触发 429 限流/)
})

test('already stored experience cards suppress duplicate improvement proposals', () => {
  const harness = createHarness({ experiences: [proposal.experience] })
  assert.doesNotMatch(textOf(harness.render()), /自我改进/)
  assert.equal(harness.calls.added.length, 0)
})

test('rapid repeated approval clicks create only one experience card', async () => {
  let release
  const harness = createHarness({ addExperience: () => new Promise((resolve) => { release = resolve }) })
  const tree = harness.render()
  const approveButton = button(tree, '批准并沉淀')
  const first = approveButton.props.onClick()
  const second = approveButton.props.onClick()
  assert.equal(harness.calls.added.length, 1)
  const pendingTree = harness.render()
  assert.equal(button(pendingTree, '沉淀中').props.disabled, true)
  release({ id: 'exp-once' })
  await Promise.all([first, second])
  assert.equal(harness.calls.added.length, 1)
  assert.doesNotMatch(textOf(harness.render()), /模型调用反复触发 429 限流/)
})
