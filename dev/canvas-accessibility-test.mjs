import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from '../app/node_modules/rolldown/dist/index.mjs'

function createHookHost() {
  const slots = []
  let cursor = 0
  let cleanups = null
  const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  const host = {
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { current: initial }
      return slots[index]
    },
    useEffect(effect, deps) {
      const index = cursor++
      const previous = slots[index]
      if (previous && (!deps || sameDeps(previous.deps, deps))) return
      previous?.cleanup?.()
      const cleanup = effect()
      slots[index] = { deps, cleanup }
      if (typeof cleanup === 'function') cleanups?.push(cleanup)
    },
    useMemo(factory, deps) {
      const index = cursor++
      if (!(index in slots) || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, value: factory() }
      return slots[index].value
    },
    useCallback(callback, deps) {
      const index = cursor++
      if (!(index in slots) || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, value: callback }
      return slots[index].value
    },
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), ...(children.length ? { children } : {}) } }
    },
  }
  return {
    host,
    render(component, props = {}) {
      cursor = 0
      cleanups = []
      try {
        return { tree: component(props), cleanups }
      } finally {
        cleanups = null
      }
    },
  }
}

const reactModule = `
const host = () => globalThis.__canvasHookHost
export const useState = (...args) => host().useState(...args)
export const useRef = (...args) => host().useRef(...args)
export const useEffect = (...args) => host().useEffect(...args)
export const useMemo = (...args) => host().useMemo(...args)
export const useCallback = (...args) => host().useCallback(...args)
export const createElement = (...args) => host().createElement(...args)
export default { createElement }
`

async function loadCanvasView() {
  const result = await build({
    input: fileURLToPath(new URL('../app/src/views/canvas/CanvasView.jsx', import.meta.url)),
    platform: 'node',
    output: { format: 'esm' },
    transform: { jsx: 'react' },
    logLevel: 'silent',
    plugins: [{
      name: 'canvas-accessibility-runtime',
      resolveId(id) {
        if (id === 'react') return { id: 'react', external: false }
        if (/\.css$/.test(id)) return { id: 'style', external: false }
        if (id === 'lucide-react') return { id: 'icons', external: false }
        if (/components\/(ui\/|bits\/)/.test(id)) return { id: 'component', external: false }
        if (/lib\/app-context\.jsx$/.test(id)) return { id: 'app-context', external: false }
        if (/lib\/exporters\.js$/.test(id)) return { id: 'exporters', external: false }
        if (/views\/shared\.js$/.test(id)) return { id: 'shared', external: false }
        return null
      },
      load(id) {
        if (id === 'react') return reactModule
        if (id === 'style') return ''
        if (id === 'app-context') return 'export const useApp = () => globalThis.__canvasApp'
        if (id === 'shared') return 'export const useToast = () => [{}, () => {}]'
        if (id === 'exporters') return 'export const exportDoc = async () => {}; export const exportMarkdown = () => {}; export const exportPdf = () => {}'
        if (id === 'component') return 'export const Btn = () => null; export const EmptyState = () => null; export const IconBtn = () => null; export default () => null'
        if (id === 'icons') {
          const names = ['Download', 'DoorOpen', 'Frame', 'Layers', 'Link2', 'Map', 'Maximize2', 'MousePointer2', 'Network', 'Plus', 'Search', 'StickyNote', 'Trash2', 'Type', 'Wand2', 'X', 'ZoomIn', 'ZoomOut']
          return names.map((name) => `export const ${name} = () => null`).join('\n')
        }
        return null
      },
    }],
  })
  const code = result.output.find((output) => output.type === 'chunk').code
  const directory = mkdtempSync(join(tmpdir(), 'coisle-canvas-a11y-'))
  const filename = join(directory, 'bundle.mjs')
  writeFileSync(filename, code)
  try {
    return await import(pathToFileURL(filename).href)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function walk(tree, predicate, found = []) {
  if (Array.isArray(tree)) {
    for (const item of tree) walk(item, predicate, found)
    return found
  }
  if (!tree || typeof tree !== 'object') return found
  if (predicate(tree)) found.push(tree)
  walk(tree.props?.children, predicate, found)
  return found
}

const nodes = (tree, className) => walk(tree, (item) => item.props?.className?.split(' ').includes(className))
const byLabel = (tree, label) => walk(tree, (item) => item.props?.['aria-label'] === label)[0]
const canvasNode = (tree, id) => nodes(tree, 'canvas-node').find((item) => item.props['aria-label']?.includes(`节点：${id}`))
const keyEvent = (key, options = {}) => {
  const target = {}
  return { key, shiftKey: false, target, currentTarget: target, preventDefault() {}, ...options }
}

const fixture = () => ({
  version: 2,
  rooms: [
    { id: 'room_lab', name: '实验室', view: { x: 100, y: 200, zoom: 1 }, createdAt: '' },
    { id: 'room_field', name: '田野', view: { x: 300, y: 400, zoom: 1.2 }, createdAt: '' },
  ],
  activeRoomId: 'room_lab',
  overviewView: { x: 700, y: 800, zoom: 0.8 },
  view: { x: 100, y: 200, zoom: 1 },
  nodes: [
    { id: 'a', kind: 'text', title: '观察', body: '正文', x: 10, y: 20, w: 224, tone: 'cool', roomId: 'room_lab' },
    { id: 'b', kind: 'text', title: '结论', body: '正文', x: 140, y: 20, w: 224, tone: 'neutral', roomId: 'room_lab' },
    { id: 'portal_out', kind: 'portal', title: '去田野', body: '', x: 10, y: 220, w: 224, roomId: 'room_lab', targetRoomId: 'room_field', portalPairId: 'pair_1' },
    { id: 'portal_back', kind: 'portal', title: '返回实验室', body: '', x: 10, y: 220, w: 224, roomId: 'room_field', targetRoomId: 'room_lab', portalPairId: 'pair_1' },
  ],
  edges: [
    { id: 'relation', from: 'a', to: 'b', label: '支持', type: 'supports', note: '', manual: true, auto: false, bidirectional: false },
    { id: 'portal_edge', from: 'portal_out', to: 'portal_back', label: '传送门', type: 'portal', note: '', manual: true, auto: false, bidirectional: true },
  ],
})

async function settle() {
  for (let index = 0; index < 20; index += 1) await Promise.resolve()
}

async function mount(CanvasView, canvas = fixture()) {
  const saves = []
  globalThis.__canvasApp = {
    canvas,
    notes: [],
    cards: { items: [] },
    offline: false,
    status: 'ready',
    saveCanvas: async (doc) => { saves.push(doc); return doc },
  }
  const hooks = createHookHost()
  globalThis.__canvasHookHost = hooks.host
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  const timers = []
  globalThis.setTimeout = (callback) => { timers.push(callback); return timers.length }
  globalThis.clearTimeout = () => {}
  let rendered = hooks.render(CanvasView, {})
  const flush = async () => {
    while (timers.length) timers.shift()()
    await settle()
    rendered = hooks.render(CanvasView, {})
  }
  const cleanup = () => {
    rendered.cleanups.forEach((fn) => fn())
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
  return { saves, flush, cleanup, render: () => { rendered = hooks.render(CanvasView, {}); return rendered.tree } }
}

const { default: CanvasView } = await loadCanvasView()

test('canvas nodes and relations expose keyboard focus, names, and selection inspectors', async () => {
  const mounted = await mount(CanvasView)
  try {
    let tree = mounted.render()
    const node = canvasNode(tree, 'a')
    assert.ok(node, 'canvas nodes must expose an accessible group name')
    assert.equal(node.props.tabIndex, 0)
    assert.equal(node.props.role, 'group')
    assert.match(node.props['aria-label'], /观察/)
    assert.equal(node.props['aria-describedby'], 'canvas-keyboard-help')
    assert.equal(typeof node.props.onFocus, 'function')
    assert.equal(typeof node.props.onKeyDown, 'function')

    node.props.onFocus()
    tree = mounted.render()
    assert.ok(byLabel(tree, '节点检查器'), 'focus must reveal the node inspector without a pointer')
    assert.ok(nodes(tree, 'canvas-node').some((item) => item.props.className.includes('is-active')))

    const edge = nodes(tree, 'canvas-edge-hit')[0]
    assert.ok(edge, 'canvas relations must be rendered')
    assert.equal(edge.props.tabIndex, 0)
    assert.equal(edge.props.role, 'button')
    assert.match(edge.props['aria-label'], /观察.*结论.*支持/)
    assert.equal(edge.props['aria-describedby'], 'canvas-keyboard-help')
    edge.props.onFocus()
    tree = mounted.render()
    assert.ok(byLabel(tree, '关系检查器'), 'edge focus must reveal labels, notes, and bidirectional editing')
  } finally {
    mounted.cleanup()
  }
})

test('arrow keys move a keyboard-selected node, persist it, and leave nested tools alone', async () => {
  const mounted = await mount(CanvasView)
  try {
    let tree = mounted.render()
    assert.ok(canvasNode(tree, 'a')?.props.onKeyDown, 'nodes must provide a keyboard movement handler')
    canvasNode(tree, 'a').props.onKeyDown(keyEvent('ArrowRight'))
    tree = mounted.render()
    assert.equal(canvasNode(tree, 'a').props.style.left, 20)
    canvasNode(tree, 'a').props.onKeyDown(keyEvent('ArrowDown', { shiftKey: true }))
    tree = mounted.render()
    assert.equal(canvasNode(tree, 'a').props.style.top, 21)

    const tool = byLabel(tree, '移除')
    const nestedEvent = keyEvent('ArrowRight')
    nestedEvent.target = { tool: true }
    tool.props.onKeyDown(nestedEvent)
    tree = mounted.render()
    assert.equal(canvasNode(tree, 'a').props.style.left, 20, 'events from nested controls must not drag the node')

    await mounted.flush()
    assert.equal(mounted.saves.length, 1, 'rapid keyboard moves coalesce into the latest saved position')
    assert.equal(mounted.saves.at(-1).nodes.find((node) => node.id === 'a').x, 20)
    assert.equal(mounted.saves.at(-1).nodes.find((node) => node.id === 'a').y, 21)
  } finally {
    mounted.cleanup()
  }
})

test('Enter and Space activate focused nodes, including explicit portal navigation', async () => {
  const mounted = await mount(CanvasView)
  try {
    let tree = mounted.render()
    assert.ok(canvasNode(tree, 'a')?.props.onKeyDown, 'nodes must provide keyboard activation')
    canvasNode(tree, 'a').props.onKeyDown(keyEvent('Enter'))
    tree = mounted.render()
    assert.ok(byLabel(tree, '节点检查器'))
    assert.ok(canvasNode(tree, 'portal_out')?.props.onKeyDown, 'portals must provide keyboard activation')
    canvasNode(tree, 'portal_out').props.onKeyDown(keyEvent(' '))
    tree = mounted.render()
    assert.equal(byLabel(tree, '切换房间').props.value, 'room_field')
    assert.ok(!canvasNode(tree, 'portal_out'), 'portal activation must show the destination room')
    assert.ok(canvasNode(tree, 'portal_back'))
  } finally {
    mounted.cleanup()
  }
})

test('keyboard relation activation and deletion preserve the existing edge mutation contract', async () => {
  const mounted = await mount(CanvasView)
  try {
    let tree = mounted.render()
    const edge = nodes(tree, 'canvas-edge-hit').find((item) => item.props['aria-label']?.includes('支持'))
    assert.ok(edge?.props.onKeyDown, 'relations must expose named keyboard activation')
    edge.props.onKeyDown(keyEvent('Enter'))
    tree = mounted.render()
    const inspector = byLabel(tree, '关系检查器')
    assert.ok(inspector)
    assert.ok(byLabel(tree, '关系标签'))
    assert.ok(byLabel(tree, '关系注解'))

    nodes(tree, 'canvas-edge-hit').find((item) => item.props['aria-label']?.includes('支持')).props.onKeyDown(keyEvent('Delete'))
    tree = mounted.render()
    assert.ok(!byLabel(tree, '关系检查器'))
    await mounted.flush()
    assert.equal(mounted.saves.at(-1).edges.length, 2, 'deleting one relation must retain both portal directions')
    assert.deepEqual(mounted.saves.at(-1).edges.map((item) => item.id), ['portal_edge', 'portal_edge_reverse'])
  } finally {
    mounted.cleanup()
  }
})
