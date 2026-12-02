import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { build as rolldownBuild } from '../app/node_modules/rolldown/dist/index.mjs'

const { runWorkflow, workflowRunMarkdown } = await import('../app/src/lib/workflow-runner.js')

const Fragment = Symbol('Fragment')
const createElement = (type, props, ...children) => ({
  type,
  props: { ...(props || {}), children: children.length === 1 ? children[0] : children },
})
const jsx = (type, props, key) => ({ type, key, props: props || {} })
const jsxs = jsx

let activeContext
let executeImplementation
let saveImplementation
let hookCursor
let hookSlots
let effectSlots
let pendingEffects
const observationCalls = []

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

function sameDeps(left, right) {
  if (left === undefined || right === undefined) return left === right
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
}

function useMemo(factory, deps) {
  const index = hookCursor++
  const previous = hookSlots[index]
  if (!previous || !sameDeps(previous.deps, deps)) hookSlots[index] = { value: factory(), deps }
  return hookSlots[index].value
}

function useEffect(effect, deps) {
  const index = hookCursor++
  const previous = effectSlots[index]
  if (!previous || !sameDeps(previous.deps, deps)) {
    pendingEffects.push(() => {
      previous?.cleanup?.()
      const cleanup = effect()
      effectSlots[index] = { deps, cleanup }
    })
  }
}

const reactModule = {
  __esModule: true,
  default: { createElement, Fragment },
  createElement,
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
}
const iconModule = { __esModule: true }
for (const name of ['ArrowRight', 'BookOpen', 'Check', 'ChevronLeft', 'ClipboardCheck', 'Copy', 'Layers', 'Pencil', 'Play', 'Plus', 'Search', 'Sparkles', 'Square', 'StickyNote', 'Trash2', 'Workflow']) {
  iconModule[name] = () => null
}

function Btn({ children, icon, ...props }) {
  return createElement('button', props, icon, children)
}
function IconBtn({ children, label, ...props }) {
  return createElement('button', { ...props, 'aria-label': label }, children)
}
function Tag({ children }) { return createElement('span', null, children) }
function Spinner() { return createElement('i', null, 'loading') }
function EmptyState({ title, desc, actions }) { return createElement('section', null, title, desc, actions) }
function Modal({ open, children, footer, title, subtitle }) {
  return open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title), subtitle, children, footer) : null
}

function resolveImport(id) {
  if (id === 'react') return reactModule
  if (id === 'react/jsx-runtime') return { jsx, jsxs, Fragment }
  if (id === 'lucide-react') return iconModule
  if (id.endsWith('/ui/ui.jsx')) return { Btn, IconBtn, EmptyState, Spinner, Tag }
  if (id.endsWith('/ui/Modal.jsx')) return Modal
  if (id.endsWith('/bits/micro/SwipeToast.jsx')) return () => null
  if (id.endsWith('shared.js')) return { useToast: () => [{}, () => {}] }
  if (id.endsWith('/lib/app-context.jsx')) return { useApp: () => activeContext }
  if (id.endsWith('/lib/workflow-executor.js')) {
    return {
      createWorkflowExecutor: () => executeImplementation,
      saveWorkflowReport: (input) => saveImplementation(input),
    }
  }
  if (id.endsWith('/lib/workflow-runner.js')) return { runWorkflow, workflowRunMarkdown }
  // 观测写回是「发一次就不管」的旁路：这里只记录调用，不发网络请求。
  if (id.endsWith('/lib/observation.js')) return {
    observeWorkflowStep: (flow, step, status) => { observationCalls.push({ flow: flow?.id, step: step?.id, status }) },
    recordSurfaceObservation: (input) => { observationCalls.push(input) },
  }
  if (id.endsWith('.css')) return {}
  throw new Error(`Unexpected component import: ${id}`)
}

let componentPromise
function loadWorkflowsView() {
  if (!componentPromise) {
    componentPromise = (async () => {
      const input = fileURLToPath(new URL('../app/src/views/workflows/WorkflowsView.jsx', import.meta.url))
      const { output } = await rolldownBuild({
        input,
        external: (id) => id === 'react' || id.startsWith('react/') || id === 'lucide-react'
          || id.endsWith('.css') || id.endsWith('.jsx') || id.endsWith('shared.js') || id.endsWith('/workflow-executor.js') || id.endsWith('/workflow-runner.js') || id.endsWith('/observation.js'),
        platform: 'node',
        output: { format: 'cjs' },
      })
      const module = { exports: {} }
      const evaluate = vm.runInNewContext(`(function(module, exports, require) {\n${output[0].code}\n})`, { AbortController, DOMException, console })
      evaluate(module, module.exports, resolveImport)
      return typeof module.exports === 'function' ? module.exports : module.exports.default
    })()
  }
  return componentPromise
}

function expand(tree) {
  if (Array.isArray(tree)) return tree.flatMap(expand)
  if (!tree || typeof tree !== 'object') return tree
  if (typeof tree.type === 'function') return expand(tree.type(tree.props))
  return { ...tree, props: { ...tree.props, children: expand(tree.props?.children) } }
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
function button(tree, label) {
  const found = nodes(tree).find((node) => node.type === 'button' && textOf(node).includes(label))
  assert.ok(found, `button ${label} exists; available: ${nodes(tree).filter((node) => node.type === 'button').map(textOf).join(' | ')}`)
  return found
}
function deferred() {
  let resolve
  let reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const workflow = {
  id: 'wf-ui', name: '界面回归', desc: '真实状态测试',
  steps: [
    { id: 's1', kind: 'ask', title: '第一步', prompt: '推演第一步' },
    { id: 's2', kind: 'note', title: '第二步', prompt: '整理第二步' },
  ],
}

function createHarness(WorkflowsView) {
  activeContext = {
    workflows: { workflows: [workflow] }, saveWorkflows: async () => {}, canChat: true, offline: false,
    notes: [], cards: { items: [] }, experiences: [], memory: [], skills: [], plugins: [],
    config: {}, activeProfile: { id: 'p1' }, createNote: async () => ({ path: '报告.md' }),
    addCards: async () => ({ added: [] }), logRun: async () => {},
  }
  hookCursor = 0
  hookSlots = []
  effectSlots = []
  pendingEffects = []
  observationCalls.length = 0
  return {
    calls: { executions: [], saves: [] },
    render() {
      hookCursor = 0
      pendingEffects = []
      const tree = expand(WorkflowsView({ onNavigate: () => {} }))
      const effects = pendingEffects
      pendingEffects = []
      for (const effect of effects) effect()
      return tree
    },
  }
}

let WorkflowsView
test('workflow view retries only report persistence without rerunning completed side effects', async () => {
  WorkflowsView = await loadWorkflowsView()
  const harness = createHarness(WorkflowsView)
  executeImplementation = async ({ step }) => {
    harness.calls.executions.push(step.id)
    return { kind: step.kind, text: `${step.title}真实产出` }
  }
  let fail = true
  saveImplementation = async (input) => {
    harness.calls.saves.push(input)
    if (fail) throw new Error('报告存储暂时不可用')
    return { path: '工作流产出/界面回归.md' }
  }
  let tree = harness.render()
  await button(tree, '开始运行').props.onClick()
  tree = harness.render()
  assert.deepEqual(harness.calls.executions, ['s1', 's2'])
  // 每个跑完的节点都往事实层写一次观测（画布 / 种子 / 工作流共用的第二条边）。
  assert.deepEqual(observationCalls.map((item) => item.step), ['s1', 's2'])
  assert.ok(observationCalls.every((item) => item.status === 'succeeded' && item.flow === 'wf-ui'))
  assert.match(textOf(tree), /报告保存失败/)
  assert.equal(harness.calls.saves.length, 1)

  fail = false
  await button(tree, '重试保存报告').props.onClick()
  tree = harness.render()
  assert.equal(harness.calls.saves.length, 2)
  assert.deepEqual(harness.calls.executions, ['s1', 's2'])
  assert.match(textOf(tree), /运行报告已保存：工作流产出\/界面回归.md/)
  assert.doesNotMatch(textOf(tree), /报告保存失败/)
})

test('workflow view exposes live execution and preserves a stopped partial report', async () => {
  const harness = createHarness(WorkflowsView)
  executeImplementation = ({ step, signal }) => {
    harness.calls.executions.push(step.id)
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    })
  }
  saveImplementation = async (input) => {
    harness.calls.saves.push(input)
    return { path: '工作流产出/部分报告.md' }
  }
  let tree = harness.render()
  const running = button(tree, '开始运行').props.onClick()
  tree = harness.render()
  assert.match(textOf(tree), /执行中/)
  assert.equal(button(tree, '停止运行').props.disabled, false)

  button(tree, '停止运行').props.onClick()
  await running
  tree = harness.render()
  assert.deepEqual(harness.calls.executions, ['s1'])
  assert.equal(harness.calls.saves[0].run.status, 'stopped')
  assert.deepEqual(harness.calls.saves[0].run.results.map((item) => item.status), ['stopped', 'stopped'])
  assert.match(textOf(tree), /运行报告已保存：工作流产出\/部分报告.md/)
  assert.match(textOf(tree), /已停止/)
})

test('workflow view shows the real failure and never starts later side effects', async () => {
  const harness = createHarness(WorkflowsView)
  executeImplementation = async ({ step }) => {
    harness.calls.executions.push(step.id)
    throw new Error('模型服务中断')
  }
  saveImplementation = async (input) => {
    harness.calls.saves.push(input)
    return { path: '工作流产出/失败报告.md' }
  }
  let tree = harness.render()
  await button(tree, '开始运行').props.onClick()
  tree = harness.render()
  assert.deepEqual(harness.calls.executions, ['s1'])
  assert.equal(harness.calls.saves[0].run.status, 'failed')
  assert.deepEqual(harness.calls.saves[0].run.results.map((item) => item.status), ['failed', 'skipped'])
  assert.match(textOf(tree), /模型服务中断/)
  assert.match(textOf(tree), /已跳过/)
})
