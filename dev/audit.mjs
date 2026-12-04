#!/usr/bin/env node
/**
 * COISLE 兼容与审计闸门
 * ------------------------------------------------
 * 用途：源码由多位搭档 / agent 并行修改。每次改动（或发现仓库有新提交）后，
 * 先跑本脚本做「兼容 + 审计 + 构建 + 测试」，通过后再让 Qoder 发布部署。
 *
 *   node dev/audit.mjs              # 增量审计（与上次通过的提交对比）
 *   node dev/audit.mjs --full       # 全量审计（忽略基线，重新检查全部）
 *   node dev/audit.mjs --json       # 机器可读输出，供其他 agent 解析
 *
 * 退出码：0 = 可以部署；1 = 有问题需要修；2 = 环境/仓库不可用。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectBackendRoutes, collectFrontendEndpoints, findUnmatchedEndpoints } from './lib/compat.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STATE = path.join(ROOT, '.audit', 'state.json')
const asJson = process.argv.includes('--json')
const full = process.argv.includes('--full')

const git = (args, allowFail = false) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (error) {
    if (allowFail) return ''
    throw new Error(`git ${args.join(' ')} 失败：${error.stderr?.trim() || error.message}`)
  }
}

const read = (rel) => {
  try { return fs.readFileSync(path.join(ROOT, rel), 'utf8') } catch { return '' }
}

const report = { ok: true, at: new Date().toISOString(), checks: [], changed: [], notes: [] }
const add = (name, ok, detail = '') => {
  report.checks.push({ name, ok, detail })
  if (!ok) report.ok = false
}

// ---------- 1. 仓库与增量 ----------
let baseline = ''
if (!full && fs.existsSync(STATE)) {
  try { baseline = JSON.parse(read('.audit/state.json')).commit || '' } catch { baseline = '' }
}
const head = git(['rev-parse', 'HEAD'])
git(['fetch', 'origin', 'main'], true)
const remote = git(['rev-parse', 'origin/main'], true)

if (baseline && baseline !== head) {
  const files = git(['diff', '--name-only', baseline, head], true).split('\n').filter(Boolean)
  report.changed = files
  report.notes.push(`相对基线 ${baseline.slice(0, 7)} 有 ${files.length} 个文件变化`)
} else if (!baseline) {
  report.changed = git(['ls-files'], true).split('\n').filter(Boolean)
  report.notes.push(full ? '全量审计' : '没有审计基线，按全量检查')
} else {
  report.notes.push('与上次审计基线一致')
}
if (remote && remote !== head) {
  add('仓库同步', false, `本地 ${head.slice(0, 7)} 与 origin/main ${remote.slice(0, 7)} 不一致，先 git pull --rebase 再审计`)
} else {
  add('仓库同步', true, remote ? '本地与 origin/main 一致' : '没有远端跟踪分支（可忽略）')
}

// ---------- 2. 密钥与隐私守卫 ----------
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9]{20,}/,
  /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"\s]{18,}['"]/i,
  /BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/,
  /AKIA[0-9A-Z]{16}/,
]
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.audit', '.tools', 'data'])
const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.DS_Store')) continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else if (entry.isFile() && fs.statSync(abs).size < 1_500_000) out.push(abs)
  }
  return out
}
const secretHits = []
for (const file of walk(ROOT)) {
  const rel = path.relative(ROOT, file)
  if (/^dev\/audit\.mjs$/.test(rel)) continue
  const text = read(rel)
  if (!text) continue
  for (const re of SECRET_PATTERNS) {
    const m = text.match(re)
    if (m) secretHits.push(`${rel}: ${m[0].slice(0, 8)}…`)
  }
}
add('密钥扫描', secretHits.length === 0, secretHits.length ? secretHits.slice(0, 8).join(' | ') : '未发现疑似真实密钥')

const trackedData = git(['-c', 'core.quotePath=false', 'ls-files', 'data'], true).split('\n').filter((f) => f && !f.startsWith('data/vault/'))
add('本地数据未入库', trackedData.length === 0, trackedData.length ? `data/ 下有非种子文件被跟踪：${trackedData.slice(0, 5).join(', ')}` : '只有 data/vault 种子库在版本库中')

// ---------- 3. 前后端接口兼容（详见 dev/lib/compat.mjs） ----------
const routesSource = read('functions/routes.mjs') + read('server/index.js')
const routes = collectBackendRoutes(routesSource)
const appFiles = []
const collect = (dir) => {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) collect(abs)
    else if (/\.(jsx?|tsx?|js)$/.test(entry.name)) appFiles.push(abs)
  }
}
collect(path.join(ROOT, 'app/src'))
const used = collectFrontendEndpoints(appFiles, (file) => fs.readFileSync(file, 'utf8'))
const unmatched = findUnmatchedEndpoints(used, routes).map((u) => `${u.endpoint} ← ${path.relative(ROOT, u.where)}`)
add('接口兼容', unmatched.length === 0, unmatched.length
  ? `前端调用了后端没有的路由：${unmatched.slice(0, 8).join(' | ')}`
  : `${used.size} 个前端调用点都能在后端找到路由（后端 ${routes.literals.size} 条精确路由 + ${routes.patterns.length} 条参数路由）`)

// 双运行时关键路由必须同名：云端与本地各自实现，容易一方新增后另一方漏掉。
const CRITICAL_ROUTES = [
  '/api/health', '/api/chat', '/api/agent', '/api/ai/json', '/api/teach/lesson',
  '/api/teams/run', '/api/mastery/attempt', '/api/transcribe', '/api/reader', '/api/web/search',
  '/api/learner-state', '/api/director/decide', '/api/capabilities',
  '/api/supervisor/plan', '/api/supervisor/dispatch',
  '/api/assembly/draft', '/api/ui/read-me',
  '/api/evolution', '/api/reading', '/api/supervisor/thread', '/api/verify/claim-package',
  '/api/palace/layout', '/api/learning/activity', '/api/learning/observation',  '/api/evidence/trace', '/api/learning/trace', '/api/embed/policy', '/api/admin/region', '/api/region/ask', '/api/teach/step',
]
const cloudSource = read('functions/routes.mjs')
const localSource = read('server/index.js')
const routeMissing = CRITICAL_ROUTES.filter((route) => !cloudSource.includes(`'${route}'`) || !localSource.includes(`'${route}'`))
add('双运行时关键路由', routeMissing.length === 0, routeMissing.length
  ? `云端/本地缺同一路由：${routeMissing.join(', ')}`
  : `${CRITICAL_ROUTES.length} 条关键路由在云端与本地都存在`)

// React Hook 必须显式导入；漏导入会在渲染时抛 ReferenceError，把整页打崩。
const HOOK_NAMES = [
  'useState', 'useEffect', 'useMemo', 'useRef', 'useCallback', 'useReducer', 'useContext',
  'useLayoutEffect', 'useId', 'useTransition', 'useDeferredValue', 'useSyncExternalStore', 'useImperativeHandle',
]
const hookOffenders = []
for (const file of appFiles) {
  const text = fs.readFileSync(file, 'utf8')
  const imported = new Set()
  for (const m of text.matchAll(/import\s+([\s\S]*?)\s+from\s+['"]react['"]/g)) {
    const braces = m[1].match(/\{([\s\S]*?)\}/)
    for (const part of (braces ? braces[1] : '').split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim()
      if (name) imported.add(name)
    }
  }
  for (const hook of HOOK_NAMES) {
    if (imported.has(hook)) continue
    if (!new RegExp(`(?:^|[^.\\w$])${hook}\\s*\\(`, 'm').test(text)) continue
    hookOffenders.push(`${path.relative(ROOT, file)} → ${hook}`)
  }
}
add('React Hook 导入', hookOffenders.length === 0, hookOffenders.length
  ? `调用了未导入的 Hook：${hookOffenders.slice(0, 8).join(' | ')}`
  : `app/src 中 ${HOOK_NAMES.length} 类 Hook 的调用都已在模块内导入`)


// ---------- 4. 数据库结构兼容 ----------
const schemaSql = read('schema.sql')
const sqlTables = new Set(
  [...schemaSql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?[`"']?(?:\w+\.)?[`"']?(\w+)/gi)].map((m) => m[1]),
)
const functionSource = fs.readdirSync(path.join(ROOT, 'functions'))
  .filter((f) => f.endsWith('.mjs'))
  .map((f) => read(`functions/${f}`))
  .join('\n')
const codeTables = new Set([
  ...[...functionSource.matchAll(/\.from\(\s*['"`](\w+)['"`]\s*\)/g)].map((m) => m[1]),
  ...[...functionSource.matchAll(/(?:const|let|var)\s+TABLE\s*=\s*['"`](\w+)['"`]/g)].map((m) => m[1]),
])
const missingTables = [...codeTables].filter((t) => sqlTables.size && !sqlTables.has(t))
add('数据库结构', missingTables.length === 0 && sqlTables.size > 0, missingTables.length
  ? `代码引用了 schema.sql 里没有的表：${missingTables.join(', ')}`
  : `schema.sql ${sqlTables.size} 张表，代码引用 ${codeTables.size} 张：${[...codeTables].join(', ') || '（无）'}`)

// ---------- 5. 版本与依赖 ----------
const version = (read('functions/cloud-docs.mjs').match(/VERSION = '([\d.]+)'/) || [])[1] || ''
const rootPkgVersion = (() => {
  try { return JSON.parse(read('package.json')).version || '' } catch { return '' }
})()
const appPkgVersion = (() => {
  try { return JSON.parse(read('app/package.json')).version || '' } catch { return '' }
})()
const appPkg = JSON.parse(read('app/package.json') || '{}')
const declaredDeps = new Set([...Object.keys(appPkg.dependencies || {}), ...Object.keys(appPkg.devDependencies || {})])
const imports = new Set()
for (const file of appFiles) {
  const text = fs.readFileSync(file, 'utf8')
  for (const m of text.matchAll(/from ['"]([^./'"][^'"]*)['"]/g)) {
    // 作用域包（@scope/name）要保留两段，否则 @excalidraw/excalidraw 会被截成 @excalidraw，
    // 导致「用了未声明的依赖」误报。
    const spec = m[1]
    const parts = spec.split('/')
    imports.add(spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0])
  }
}
const bareImports = [...imports].filter((i) => !i.startsWith('@') ? true : true)
const externalMissing = [...imports].filter((i) => !declaredDeps.has(i) && !['react', 'react-dom'].includes(i))
add('依赖声明', externalMissing.length === 0, externalMissing.length ? `app/src 用了未声明的依赖：${externalMissing.join(', ')}` : `外部依赖 ${imports.size} 个都在 package.json 中`)
// 本地服务不许再抄一份版本号：它必须通过 functions/cloud-version.cjs 读 cloud-docs.mjs。
// 以前 server/index.js 写死 '6.2.0'，与云端差二十多个版本，"用 /api/health 校验线上一致"在本地侧是假的。
const bridgeSource = fs.existsSync(path.join(ROOT, 'functions', 'cloud-version.cjs')) ? read('functions/cloud-version.cjs') : ''
const bridgeParses = /cloud-docs\.mjs/.test(bridgeSource) && /module\.exports\s*=\s*version/.test(bridgeSource)
const serverUsesBridge = /const VERSION = require\('\.\.\/functions\/cloud-version\.cjs'\)/.test(read('server/index.js'))
const serverHardcodes = /const VERSION = '\d+\.\d+\.\d+'/.test(read('server/index.js'))
add('版本号（本地服务同源）', Boolean(version) && bridgeParses && serverUsesBridge && !serverHardcodes,
  !bridgeParses ? 'functions/cloud-version.cjs 缺失或不再从 cloud-docs.mjs 取版本'
    : serverHardcodes ? 'server/index.js 里还写死了一份版本号'
      : !serverUsesBridge ? 'server/index.js 没有引用 functions/cloud-version.cjs'
        : `本地与云端同源：${version}`)
add('版本号', Boolean(version) && rootPkgVersion === version && appPkgVersion === version, version
  ? `云端 ${version} / 根 package ${rootPkgVersion || '缺失'} / 前端 package ${appPkgVersion || '缺失'}（三者必须一致）`
  : '没有找到 functions/cloud-docs.mjs 的 VERSION')
void bareImports

// ---------- 5b. 文档契约 ----------
const uiContract = read('docs/UI-CONTRACT.md')
const auditBaseline = read('docs/AUDIT-BASELINE.md')
add('UI 契约与审计基线', Boolean(uiContract) && Boolean(auditBaseline),
  uiContract && auditBaseline ? 'docs/UI-CONTRACT.md 与 docs/AUDIT-BASELINE.md 已存在' : '缺少 UI 契约或审计基线文档')

// v7 S12/S13/S17：查证隔离、块级复用、统一观测写回必须真的挂在链路上，不能只是躺在模块里没人调。
const w5 = (file) => read(file)
const verifierWired = ['functions/routes.mjs', 'server/index.js'].filter((file) => {
  const src = w5(file)
  return src.includes("'/api/verify/claim-package'") && /createVerifierContext\(/.test(src) && /verifyClaimPackage\(/.test(src)
})
add('查证者结构隔离已接线', verifierWired.length === 2 && fs.existsSync(path.join(ROOT, 'functions/verifier.mjs')) && fs.existsSync(path.join(ROOT, 'dev/verifier-test.mjs')),
  verifierWired.length === 2 ? '云端与本地都暴露 /api/verify/claim-package 并调用 createVerifierContext/verifyClaimPackage' : '缺运行时接线：' + verifierWired.join(', '))
const regenWired = ['functions/routes.mjs', 'server/index.js'].filter((file) => /conversationRegen\(/.test(w5(file)))
add('块级重生成复用判定已接线', regenWired.length === 2 && fs.existsSync(path.join(ROOT, 'functions/atom-diff.mjs')) && fs.existsSync(path.join(ROOT, 'dev/atom-diff-test.mjs')),
  regenWired.length === 2 ? '会话保存口在云端与本地都跑 GUI.REGEN→G2 原子 diff，新增原子/换来源不得沿用旧戳' : '缺运行时接线：' + regenWired.join(', '))
const observationWired = ['functions/routes.mjs', 'server/index.js'].filter((file) => /recordObservation/.test(w5(file)))
add('统一观测写回已接线', observationWired.length === 2 && fs.existsSync(path.join(ROOT, 'functions/observation.mjs')) && fs.existsSync(path.join(ROOT, 'dev/observation-test.mjs')),
  observationWired.length === 2 ? 'canvas / dream / workflow 三面复用同一观测写回口径（云端与本地都有）' : '缺运行时接线：' + observationWired.join(', '))
add('交付前自动盖戳已接线', ['functions/routes.mjs', 'server/index.js'].filter((file) => /runAutoVerify\(/.test(w5(file))).length === 2,
  '组装交付时自动过三轮核验并落戳（云端与本地同一份纯函数），查不过也留记录')
add('嵌入面调度已接线', ['functions/routes.mjs', 'server/index.js'].filter((file) => w5(file).includes("'/api/embed/policy'") && /routeEmbed\(/.test(w5(file))).length === 2 && fs.existsSync(path.join(ROOT, 'functions/embed-router.mjs')) && fs.existsSync(path.join(ROOT, 'dev/embed-router-test.mjs')),
  'iframe 类界面统一向 /api/embed/policy 申请额度：分流看平台能力，节流看用户档位，超限给可读降级出口')
add('证据抽屉读侧已接线', ['functions/routes.mjs', 'server/index.js'].filter((file) => w5(file).includes("'/api/evidence/trace'") && /traceEvidence\(/.test(w5(file))).length === 2 && fs.existsSync(path.join(ROOT, 'functions/evidence-trace.mjs')) && fs.existsSync(path.join(ROOT, 'dev/evidence-trace-test.mjs')),
  '论断→来源→戳→决策回放在云端与本地都有入口，限流走同一份纯函数')

// ---------- 6. 构建与测试 ----------
const summarize = (output) => {
  const lines = output.split('\n').filter(Boolean)
  // node:test 的最后一行是耗时，审计里更该看到的是通过/失败数。
  const passed = (lines.findLast((line) => /ℹ pass (\d+)/.test(line)) || '').match(/ℹ pass (\d+)/)?.[1]
  const failed = (lines.findLast((line) => /ℹ fail (\d+)/.test(line)) || '').match(/ℹ fail (\d+)/)?.[1]
  if (passed !== undefined && failed !== undefined) return `${passed} passed · ${failed} failed`
  return lines.slice(-1)[0]?.slice(0, 120) || 'ok'
}
const run = (cmd, args, name, cwd = ROOT) => {
  try {
    const out = execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    add(name, true, summarize(out))
    return true
  } catch (error) {
    add(name, false, (error.stdout?.toString() || '').concat(error.stderr?.toString() || '').split('\n').filter(Boolean).slice(-4).join(' | ').slice(0, 400))
    return false
  }
}
if (!fs.existsSync(path.join(ROOT, 'app/node_modules'))) {
  add('构建', false, 'app/node_modules 不存在，先执行 npm --prefix app install')
  add('测试', false, '依赖缺失，跳过 dev/cloud-harness.mjs')
} else {
  run('npm', ['run', 'build'], '构建', path.join(ROOT, 'app'))
  // vite build 会清空 app/dist，自治区产物必须在其后重新注入，否则发出去就是「接口在、界面 404」
  if (fs.existsSync(path.join(ROOT, 'functions', 'region-api.mjs'))) {
    run('node', ['dev/region-sync.mjs'], '自治区产物注入')
    const regionIndex = path.join(ROOT, 'app', 'dist', 'region', 'index.html')
    add('自治区入口存在', fs.existsSync(regionIndex), fs.existsSync(regionIndex) ? 'app/dist/region/index.html 就绪' : '注入后仍找不到 region/index.html，检查 dev/region-sync.mjs 输出')
  }
  run('node', ['dev/cloud-harness.mjs'], '接口与调度测试')
  // 纯函数门禁：只跑 harness 会漏掉账本纪律、能力索引与课程状态机的回归。
  // 全量测试回归：以前审计只跑十几个文件，其余 78 个测试文件里的回归没人看守。
  const suites = fs.readdirSync(path.join(ROOT, 'dev')).filter((name) => name.endsWith('-test.mjs')).sort()
  let suitePass = 0
  let suiteFail = 0
  const suiteBroken = []
  for (const name of suites) {
    let out = ''
    try {
      out = execFileSync('node', [`dev/${name}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      suiteBroken.push(name)
      out = String(error.stdout || '') + String(error.stderr || '')
    }
    suitePass += Number((out.match(/ℹ pass (\d+)/) || [])[1] || 0)
    suiteFail += Number((out.match(/ℹ fail (\d+)/) || [])[1] || 0)
  }
  add('全量测试回归', suiteFail === 0 && suiteBroken.length === 0,
    `${suites.length} 个测试文件 · ${suitePass} passed · ${suiteFail} failed${suiteBroken.length ? ` · 异常退出：${suiteBroken.join(', ')}` : ''}`)}

// ---------- 7. 输出与基线 ----------
if (asJson) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`\nCOISLE 兼容与审计 · HEAD ${head.slice(0, 7)}`)
  console.log(`变化文件：${report.changed.length}　${report.notes.join('；')}`)
  for (const c of report.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`)
  console.log(report.ok ? '\n审计通过：可以让 Qoder 构建并发布部署。' : '\n审计未通过：先修上面 FAIL 的项，再重新运行。')
}

if (report.ok && !asJson) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true })
  fs.writeFileSync(STATE, JSON.stringify({ commit: head, at: report.at, version }, null, 2))
  if (!read('.gitignore').includes('.audit/')) {
    fs.appendFileSync(path.join(ROOT, '.gitignore'), '\n# 审计基线（本机）\n.audit/\n')
  }
  console.log(`基线已记录：${head.slice(0, 7)}`)
}
process.exit(report.ok ? 0 : 1)
