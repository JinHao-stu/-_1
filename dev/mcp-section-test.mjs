import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const { build } = await import('../app/node_modules/rolldown/dist/index.mjs')

function createHookHost() {
  const slots = []
  let cursor = 0
  let cleanups = []
  const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  const host = {
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], (value) => {
        slots[index] = typeof value === 'function' ? value(slots[index]) : value
      }]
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
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    useMemo(factory, deps) {
      const index = cursor++
      if (!slots[index] || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, value: factory() }
      return slots[index].value
    },
    useCallback(callback, deps) {
      const index = cursor++
      if (!slots[index] || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, value: callback }
      return slots[index].value
    },
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), ...(children.length ? { children } : {}) } }
    },
  }
  return {
    host,
    render(component) {
      cursor = 0
      cleanups = []
      return component()
    },
    unmount() {
      for (const cleanup of cleanups) cleanup?.()
      cleanups = []
    },
    reset() {
      for (const cleanup of cleanups) cleanup?.()
      cleanups = []
      slots.length = 0
      cursor = 0
    },
  }
}

const hooks = createHookHost()
globalThis.__mcpHookHost = hooks.host
const reactModule = `
const host = () => globalThis.__mcpHookHost
export const useState = (...args) => host().useState(...args)
export const useRef = (...args) => host().useRef(...args)
export const useEffect = (...args) => host().useEffect(...args)
export const useMemo = (...args) => host().useMemo(...args)
export const useCallback = (...args) => host().useCallback(...args)
export const createElement = (...args) => host().createElement(...args)
export const Fragment = 'fragment'
export default { createElement, Fragment }
`
const icons = ['Cable', 'Check', 'ClipboardPaste', 'Copy', 'KeyRound', 'Plug', 'Play', 'RefreshCw', 'Server', 'Trash2']
const result = await build({
  input: fileURLToPath(new URL('../app/src/views/settings/MCPSection.jsx', import.meta.url)),
  platform: 'node',
  output: { format: 'esm' },
  transform: { jsx: 'react' },
  logLevel: 'silent',
  plugins: [{
    name: 'mcp-section-test-runtime',
    resolveId(id) {
      if (id === 'react') return { id: 'react', external: false }
      if (/\.css$/.test(id)) return { id: 'style', external: false }
      if (id === 'lucide-react') return { id: 'icons', external: false }
      if (/components\/ui\/|components\/bits\/micro\/SwipeToast\.jsx$/.test(id)) return { id: 'component', external: false }
      if (/lib\/app-context\.jsx$/.test(id)) return { id: 'app-context', external: false }
      if (/views\/shared\.js$/.test(id)) return { id: 'shared', external: false }
      return null
    },
    load(id) {
      if (id === 'react') return reactModule
      if (id === 'style') return ''
      if (id === 'icons') return icons.map((name) => `export const ${name} = () => null`).join('\n')
      if (id === 'app-context') return 'export const useApp = () => globalThis.__mcpTestApp'
      if (id === 'shared') return 'export const useToast = () => [globalThis.__mcpTestToast || null, globalThis.__mcpTestShowToast || (() => {})]'
      if (id === 'component') return `
        export const Btn = (props) => null
        export const EmptyState = (props) => null
        export const IconBtn = (props) => null
        export const Spinner = (props) => null
        export const Switch = (props) => null
        export const Tag = (props) => null
        export default (props) => null
      `
      return null
    },
  }],
})
const code = result.output.find((output) => output.type === 'chunk').code
const directory = mkdtempSync(join(tmpdir(), 'coisle-mcp-section-'))
const filename = join(directory, 'bundle.mjs')
writeFileSync(filename, code)
const { default: MCPSection } = await import(pathToFileURL(filename).href)
rmSync(directory, { recursive: true, force: true })

function deferred() {
  let resolve
  let reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function text(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text(node.props?.children)
}

function find(node, predicate) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, predicate)
      if (match) return match
    }
    return null
  }
  if (predicate(node)) return node
  return find(node.props?.children, predicate)
}

function button(tree, label) {
  const node = find(tree, (entry) => typeof entry.type === 'function' && text(entry).includes(label) && typeof entry.props?.onClick === 'function')
  assert.ok(node, `button not found: ${label}`)
  return node
}

function serverSelect(tree) {
  const node = find(tree, (entry) => entry.props?.['aria-label'] === '选择 MCP Server')
  assert.ok(node, 'server selector not found')
  return node
}

function installApp(executeMcp, servers) {
  globalThis.__mcpTestApp = {
    mcp: { servers },
    importMcp: async () => ({}),
    updateMcp: async () => ({}),
    deleteMcp: async () => ({}),
    executeMcp,
    offline: false,
  }
  globalThis.__mcpTestToast = null
  globalThis.__mcpTestShowToast = () => {}
}

test.beforeEach(() => hooks.reset())

const servers = [
  { id: 'a', name: 'Server A', transport: 'http', enabled: true, url: 'https://a.example.com/mcp' },
  { id: 'b', name: 'Server B', transport: 'http', enabled: true, url: 'https://b.example.com/mcp' },
]
const connected = (name) => ({ tools: [{ name, inputSchema: { type: 'object' } }], serverInfo: { name }, ms: 1 })

test('selection changes abort and ignore stale MCP connect/list completions', async () => {
  const first = deferred()
  const second = deferred()
  const calls = []
  installApp((...args) => {
    calls.push(args)
    return calls.length === 1 ? first.promise : second.promise
  }, servers)
  hooks.render(() => MCPSection({ cloud: false }))
  let tree = hooks.render(() => MCPSection({ cloud: false }))
  const firstRun = button(tree, '连接并测试').props.onClick()
  assert.equal(calls[0][3].signal.aborted, false)
  serverSelect(tree).props.onChange({ target: { value: 'b' } })
  tree = hooks.render(() => MCPSection({ cloud: false }))
  assert.equal(calls[0][3].signal.aborted, true)
  const secondRun = button(tree, '连接并测试').props.onClick()
  first.resolve(connected('old-tool'))
  await firstRun
  tree = hooks.render(() => MCPSection({ cloud: false }))
  assert.equal(text(tree).includes('old-tool'), false)
  assert.equal(text(tree).includes('已连接'), false)
  assert.equal(text(tree).includes('连接中'), true)
  second.resolve(connected('new-tool'))
  await secondRun
  tree = hooks.render(() => MCPSection({ cloud: false }))
  assert.equal(text(tree).includes('new-tool'), true)
  assert.equal(text(tree).includes('Server B'), true)
  hooks.unmount()
})

test('selection changes abort and ignore stale MCP call failures and results', async () => {
  const pendingCall = deferred()
  const calls = []
  installApp((...args) => {
    calls.push(args)
    if (args[1] === 'call') return pendingCall.promise
    return Promise.resolve(connected('echo'))
  }, servers)
  hooks.render(() => MCPSection({ cloud: false }))
  let tree = hooks.render(() => MCPSection({ cloud: false }))
  await button(tree, '连接并测试').props.onClick()
  tree = hooks.render(() => MCPSection({ cloud: false }))
  const callRun = button(tree, '调用工具').props.onClick()
  assert.equal(calls.at(-1)[3].signal.aborted, false)
  serverSelect(tree).props.onChange({ target: { value: 'b' } })
  tree = hooks.render(() => MCPSection({ cloud: false }))
  assert.equal(calls.at(-1)[3].signal.aborted, true)
  pendingCall.reject(new Error('stale server failure'))
  await callRun
  tree = hooks.render(() => MCPSection({ cloud: false }))
  assert.equal(text(tree).includes('stale server failure'), false)
  assert.equal(find(tree, (entry) => entry.props?.role === 'alert'), null)
  hooks.unmount()
})

test('MCP settings defensively redact URL credentials from display and copied skeletons', async () => {
  installApp(async () => connected('echo'), [{
    id: 'legacy', name: 'Legacy', transport: 'http', enabled: true,
    url: 'https://user:password@mcp.example.com/mcp',
  }])
  const writes = []
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => writes.push(value) } } })
  hooks.render(() => MCPSection({ cloud: false }))
  const tree = hooks.render(() => MCPSection({ cloud: false }))
  assert.equal(text(tree).includes('password'), false)
  assert.equal(text(tree).includes('https://mcp.example.com/mcp'), true)
  const copy = find(tree, (entry) => entry.props?.label === '复制配置骨架')
  assert.ok(copy)
  await copy.props.onClick()
  assert.equal(writes[0].includes('password'), false)
  assert.equal(writes[0].includes('https://mcp.example.com/mcp'), true)
  hooks.unmount()
  delete globalThis.navigator
})
