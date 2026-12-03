// 回归：视图里调用跨模块的共享函数，必须有真的绑定来源。
// 起因是真实故障：Excalidraw 白板直接调用 loadScene/pullScene/saveScene 却没导入，
// 只在用户打开白板那一刻抛 ReferenceError，构建与所有其它测试全绿（见截图「pullScene is not defined」）。
//
// 这里刻意用"定向名单 + 宽松绑定判定"，不做通用未定义标识符扫描：
// 通用扫描要靠手写词法分析，实测会在一堆合法写法上误报
// （默认+具名混合导入、export class、动态 .then(({ x }) => ...)、hook 解构重命名、
// 模板字符串里的 mermaid 文本 api(cloud)[API]），噪声大的检查最后没人信。
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', 'app', 'src')

// 必须显式绑定才能调用的共享 helper（按模块分组，便于定位）
const REQUIRED_BINDINGS = {
  './doc-library.js': ['loadScene', 'saveScene', 'pullScene', 'loadLibrary', 'saveLibrary', 'loadDocBody', 'saveDocBody', 'addDocument', 'renameDocument', 'deleteDocument', 'crossLinkDocs'],
  './observation.js': ['observeSeed', 'observeCanvasProposals', 'observeWorkflowStep', 'recordSurfaceObservation'],
  '../../lib/observation.js': ['observeSeed', 'observeCanvasProposals', 'observeWorkflowStep', 'recordSurfaceObservation'],
  '../../lib/embed-schedule.js': ['useEmbedSlot', 'ensureEmbedSlot', 'holdEmbedSlot', 'releaseEmbedSlot'],
  '../../lib/api.js': ['recordMasteryApi', 'appendEventsApi', 'saveMasteryApi'],
}

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else if (/\.(js|jsx)$/.test(entry.name)) out.push(abs)
  }
  return out
}

const files = walk(ROOT)
const sources = new Map(files.map((file) => [file, fs.readFileSync(file, 'utf8')]))

/** 这个文件里 name 是否有任一合法绑定：静态导入、动态导入解构、hook 解构、本地声明。 */
function boundIn(text, name) {
  const patterns = [
    new RegExp(`import\\s+[^;]*\\b${name}\\b[^;]*from`, 's'), // 默认+具名混合也算
    new RegExp(`import\\s*\\([^)]*\\)[\\s\\S]{0,120}?\\b${name}\\b`), // .then(({ name }) => ...) 的动态导入
    new RegExp(`\\{[^{}]*\\b${name}\\b[^{}]*\\}\\s*=`, 's'), // 解构绑定（含重命名的源名）
    new RegExp(`(?:function|class)\\s+${name}\\b`),
    new RegExp(`(?:const|let|var)\\s+${name}\\s*=`),
  ]
  return patterns.some((re) => re.test(text))
}

const offenders = []
for (const [file, text] of sources) {
  for (const [module, names] of Object.entries(REQUIRED_BINDINGS)) {
    for (const name of names) {
      const called = new RegExp(`(?<![.\\w$'"\`])${name}\\s*\\(`).test(text)
      if (!called) continue
      if (file.endsWith(`${module.split('/').pop()}`) && text.includes(`export function ${name}`)) continue // 定义处
      if (boundIn(text, name)) continue
      offenders.push(`${path.relative(ROOT, file)} 调用了 ${name}()（来自 ${module}）但没有任何绑定`)
    }
  }
}

test('共享 helper 的调用点都有绑定来源', () => {
  assert.deepEqual(offenders, [], `发现未绑定就调用的共享函数：\n${offenders.join('\n')}`)
})

test('定向名单确实覆盖到了场景函数（防止检查静默失效）', () => {
  const docLibrary = REQUIRED_BINDINGS['./doc-library.js']
  for (const name of ['loadScene', 'saveScene', 'pullScene']) assert.ok(docLibrary.includes(name), `${name} 必须在名单里`)
  assert.ok(files.length > 80, `只扫到 ${files.length} 个文件，路径可能错了：${ROOT}`)
  // boundIn 必须认得这些真实写法，否则名单形同虚设
  assert.ok(boundIn("import A, { pullScene } from './x.js'", 'pullScene'), '默认+具名混合导入要认')
  assert.ok(boundIn('const { ensure: ensureSession } = useSession()', 'ensureSession'), '解构要认')
  assert.ok(boundIn("import('../lib/api.js').then(({ appendEventsApi }) => 1)", 'appendEventsApi'), '动态导入要认')
  assert.ok(boundIn('export class ApiError extends Error {}', 'ApiError'), 'class 声明要认')
  assert.ok(!boundIn("const html = 'pullScene(1)'", 'pullScene'), '纯字符串内容不该算绑定')
})

test('Excalidraw 白板导入了场景三件套（这条曾经真的漏了）', () => {
  const text = sources.get(path.join(ROOT, 'views', 'mindmap', 'ExcalidrawCanvas.jsx'))
  assert.ok(text, '找不到 ExcalidrawCanvas.jsx')
  for (const name of ['loadScene', 'pullScene', 'saveScene']) {
    assert.ok(new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'\\./doc-library\\.js'`).test(text), `${name} 必须从 doc-library 导入`)
  }
})
