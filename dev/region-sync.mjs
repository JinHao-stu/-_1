#!/usr/bin/env node
/**
 * 自治区同步（OpenMausBot 前端 → 共屿 /region）
 * ------------------------------------------------------------
 * 只做四件事，且完全可重跑：
 *   1. 把上游构建产物（默认 /Users/fjakamacbook/Desktop/mybot/dist）复制进 app/dist/region；
 *   2. 命名空间隔离：所有绝对资源路径与 API 路径加 /region 前缀，避免与共屿自己的 /api/* 撞车；
 *   3. 私有化去品牌：产品名、订阅/云厂商链接、深度链接、遥测、公告与桌面壳入口全部去掉；
 *   4. 写 ATTRIBUTION（Apache-2.0 与 NOTICE 原文保留）与本次改写清单，便于审计。
 *
 * 产物不进版本库（app/dist 本身就被忽略）；上游更新后重跑本脚本即可。
 *
 *   node dev/region-sync.mjs [--source <dist目录>] [--dry]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}
const SOURCE = path.resolve(arg('source', '/Users/fjakamacbook/Desktop/mybot/dist'))
const NOTICE_SOURCE = path.resolve(arg('notices', path.join(path.dirname(SOURCE), 'NOTICE')))
const LICENSE_SOURCE = path.resolve(arg('license', path.join(path.dirname(SOURCE), 'LICENSE')))
const TARGET = path.join(ROOT, 'app', 'dist', 'region')
// 站点函数挂在 /functions/v1/app/* 下，静态资源在根路径：两条前缀必须分开处理，
// 否则自治区的界面能加载、但所有请求都会打到静态托管上 404。
const PREFIX = '/region'
const API_PREFIX = '/functions/v1/app/region'
const dryRun = process.argv.includes('--skip-if-fresh')
const dry = argv.includes('--dry')

/** 去品牌与去外链清单：命中即替换或删除，全部记录进报告。 */
const REPLACEMENTS = [
  // 命名空间隔离：资源与接口都挂到 /region 下
  [/(["'`(])\/assets\//g, '$1' + PREFIX + '/assets/'],
  // Vite 预加载依赖表用的是相对路径（"assets/xxx.css"），运行时按 base('/') 解析成 /assets/… 而 404，
  // 自治区界面会直接报「此页面出错了」。这里同样加前缀。
  [/(["'])assets\//g, '$1' + PREFIX + '/assets/'],
  // 上一条把依赖表里的路径改成了绝对路径（"/region/assets/…"），但 Vite 的预加载助手
  // 在 base 为空时还会再补一个斜杠："/" + "/region/assets/x.css" = "//region/assets/x.css"。
  // 浏览器把 // 开头当成协议相对 URL，去请求主机名为 region 的地址，CSS 预加载必然失败，
  // 自治区一打开就是「此页面出错了」。这里让助手只在路径不是绝对的时候才补斜杠。
  [/function\((\w)\)\{return"\/"\+\1\}/g, 'function($1){return $1.charAt(0)==="/"?$1:"/"+$1}'],
  [/(["'`(])\/api\//g, '$1' + API_PREFIX + '/api/'],
  [/(["'`(])\/\.well-known\/openmausbot\//g, '$1' + API_PREFIX + '/.well-known/'],
  [/(["'`(])\/manifest\.webmanifest/g, '$1' + PREFIX + '/manifest.webmanifest'],
  [/(["'`(])\/app-icon\.svg/g, '$1' + PREFIX + '/app-icon.svg'],
  // 品牌与厂商：一律换成共屿自治区，且不留任何指向原产品的链接
  [/\bOpenMausBot\b/g, 'CoisleRegion'],
  /*
   * 传输回落：共屿的函数运行时（边缘 Deno / 网关）无法把 HTTP 请求升级成 WebSocket，
   * 而上游只要发现"这是直连浏览器"就优先建 WS（src/lib/live-events.ts:190 是
   * isDirectWebBrowser 的唯一调用点）。WS 被拒后它不会自己回落到 SSE，
   * 于是界面永远挂着「正在重新连接 / 仍然无法连接」。
   * 把这台沙箱判成"非直连浏览器"，上游就会走它本来就写好的 EventSource 路径——
   * 而 EventSource 我们答得上来（同一个 /region/api/events，带真消息帧与 ping）。
   */
  [/(function )(\w+)\(\)\{return typeof window<"u"&&typeof WebSocket=="function"&&[^{}]*location\?\.hostname[^{}]*\)\}/g, '$1$2(){return false}'],
  [/\bopenmausbot\b/g, 'coisleRegion'],
  [/\bMausBot\b/g, 'CoisleRegion'],
  [/\bmausbot\b/g, 'coisleRegion'],
  [/\bMyBot\b/g, 'CoisleRegion'],
  // 云端/订阅/签名与深度链接：私有部署里不允许跳转到别人家服务
  [/https:\/\/cloud\.openmausbot\.com[^\s"'`)\\]*/g, 'about:blank'],
  [/https:\/\/[a-z0-9.-]*openmausbot\.com[^\s"'`)\\]*/g, 'about:blank'],
  [/openmausbot:\/\/[a-z|:\/?=&_-]*/gi, 'about:blank'],
  [/https:\/\/us\.i\.posthog\.com[^\s"'`)\\]*/g, 'about:blank'],
  [/https:\/\/app\.posthog\.com[^\s"'`)\\]*/g, 'about:blank'],
  [/\bposthog\b/gi, 'disabledAnalytics'],
]

// 宿主桥注入：上游界面根本不知道共屿的存在，所以它不会主动发 coisle:ready，
// 宿主的看门狗就把"界面其实已经跑起来了"判成崩溃，表现为「自治区一直有问题」。
// 这里在同步阶段补一段最小协议实现（不改上游源码，升级上游只需重跑本脚本）：
// 就绪握手 + 主题下行；产物上行等上游真有对应能力时再扩，不假装已支持。
// 传输探针单独放在 dev/region-probe.js 里维护（它是一段要跑在上游页面里的真实脚本），
// 这里只负责读进来、包成 <script> 注到 <head> 开头。
const PROBE_SCRIPT = (() => {
  const file = path.join(ROOT, 'dev', 'region-probe.js')
  if (!fs.existsSync(file)) return ''
  const code = fs.readFileSync(file, 'utf8')
  // 探针里不能出现 </script>，否则会把 script 标签提前关掉
  if (/<\/script/i.test(code)) return ''
  return `<script>${code}</script>`
})()

const BRIDGE_SHIM = [
  '<script type="module">',
  '(() => {',
  '  const BRIDGE = \'coisle.region.v1\'',
  // 站长封禁：静态产物绕过函数直接打开时，界面本身必须自己关掉——
  // 光靠 /region/api/* 返回 410 只会让上游弹它自己的错误页，看不出是"被站长撤了"。
  '  const GATE = [\'/region/api/health\', \'' + API_PREFIX + '/api/health\']',
  '  const shutdown = () => {',
  '    document.documentElement.dataset.coisleRegion = \'banned\'',
  '    document.title = \'自治区已关闭\'',
  '    document.body.innerHTML = \'<div style="min-height:100vh;display:grid;place-items:center;font:15px/1.7 system-ui"><div style="max-width:34em;text-align:center"><h2 style="margin:0 0 8px">自治区已被站长关闭</h2><p style="margin:0;opacity:.75">这一片区域暂时不对外开放。需要恢复请在管理面板里重新开启自治区。</p></div></div>\'',
  '  }',
  '  const checkGate = async () => {',
  '    for (const url of GATE) {',
  '      let res = null',
  '      try { res = await fetch(url, { credentials: \'same-origin\' }) } catch (e) { continue }',
  '      if (res.status === 410) { shutdown(); return }',
  '      // 静态托管会把没命中的路径 SPA 兜底成 200 的 HTML：那不代表接口答过。',
  '      // 以前这里看见 200 就 return，于是封禁状态下界面照常渲染（云上实测过）。',
  '      const ct = (res.headers && res.headers.get(\'content-type\')) || \'\'',
  '      if (res.ok && ct.indexOf(\'json\') >= 0) return',
  '    }',
  '  }',
  '  void checkGate()',
  '  const post = (type, extra) => { try { parent.postMessage(Object.assign({ bridge: BRIDGE, type }, extra || {}), \'*\') } catch (e) {} }',
  '  const applyTheme = (theme) => {',
  '    const root = document.documentElement',
  '    if (!root) return',
  '    // 只声明自己的配色倾向，不去改上游主题系统的 class：两边抢同一个开关会闪屏',
  '    root.dataset.coisleTheme = theme === \'dark\' ? \'dark\' : \'light\'',
  '    root.style.colorScheme = theme === \'dark\' ? \'dark\' : \'light\'',
  '  }',
  '  addEventListener(\'message\', (event) => {',
  '    const data = event.data',
  '    if (!data || data.bridge !== BRIDGE) return',
  '    if (data.type === \'coisle:context\') { applyTheme(data.theme); window.__coisleContext = data }',
  '    // 宿主在没等到 ready 时会反复 ping，所以握手是电平的、不是一次性的边沿：',
  '    // 只靠 load 那一次 postMessage 会丢（宿主的监听器可能比我晚挂上），',
  '    // 一丢就被判成「桥未响应」，用户只能手动点重载。',
  '    if (data.type === \'coisle:ping\' || data.type === \'coisle:hello\') announce()',
  '  })',
  '  const announce = () => post(\'coisle:ready\', { path: location.pathname, title: document.title })',
  '  if (document.readyState === \'complete\') announce()',
  '  else addEventListener(\'load\', announce, { once: true })',
  '})()',
  '</' + 'script>',
].join('\n')
const DROP_FILES = new Set(['rail.html'])
const EXTENSIONS = new Set(['.js', '.css', '.html', '.webmanifest', '.json'])

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else out.push(abs)
  }
  return out
}

if (!fs.existsSync(SOURCE)) {
  console.error(`找不到上游构建产物：${SOURCE}\n先在 mybot 里执行 pnpm build，或用 --source 指定 dist 目录。`)
  process.exit(2)
}

/*
 * 语言包裁剪：只保留中英文，其余语言块删掉，并把加载表里的对应项改指向英文兜底块。
 *
 * 为什么不能只删文件：上游用 `locale: () => C(() => import("./xx-hash.js"))` 的懒加载表按语言取块。
 * 删文件本身安全（只有该语言被选中时才会加载），但表里留着引用——德语/泰语浏览器打开时会加载失败，
 * 所以删文件必须同时改写表项。
 *
 * 为什么还要造兜底块：各语言块结尾是 `export{e as default}`，而英文基础块是 `export{e}`（没有 default）。
 * 直接把别的语言指向英文块，加载器拿到的 default 是 undefined，界面会空文案。
 * 因此生成一个只有一行转发的小块，把英文字典按 default 再导出一次。
 */
const LOCALE_KEEP = new Set(['en', 'zh', 'zh-tw'])
const localeReport = { kept: [], redirected: [], deletedBytes: 0, shim: '', note: '' }

function englishShimChunk(assetsDir, files) {
  const base = files.filter((f) => /^locale-en-[\w-]+\.js$/.test(f)).sort()[0]
  if (!base) return ''
  const text = fs.readFileSync(path.join(assetsDir, base), 'utf8')
  const exported = /export\{(\w+)\}/.exec(text)
  if (!exported) return ''
  const name = 'locale-en-default-shim.js'
  fs.writeFileSync(
    path.join(assetsDir, name),
    `import{${exported[1]} as __en} from "./${base}";export default __en;\n`,
  )
  return name
}

function dedupeExportAliases(code) {
  let dropped = 0
  const out = code.replace(/\bexport\s*\{([^}]*)\}/g, (whole, clause) => {
    const specs = clause.split(',').map((spec) => spec.trim()).filter(Boolean)
    if (specs.length < 2) return whole
    const seen = new Set()
    const kept = []
    for (const spec of specs) {
      const alias = spec.includes(' as ') ? spec.slice(spec.lastIndexOf(' as ') + 4).trim() : spec
      if (seen.has(alias)) { dropped += 1; continue }
      seen.add(alias)
      kept.push(spec)
    }
    return kept.length === specs.length ? whole : `export{${kept.join(',')}}`
  })
  return { code: out, dropped }
}

function chunkParses(code) {
  const tmp = path.join(os.tmpdir(), `coisle-region-syntax-${process.pid}.mjs`)
  fs.writeFileSync(tmp, code)
  try {
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'ignore' })
    return true
  } catch {
    return false
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

function trimLocales() {
  const assetsDir = path.join(TARGET, 'assets')
  if (!fs.existsSync(assetsDir)) return
  const files = fs.readdirSync(assetsDir)
  const holder = files.find((f) => {
    if (!f.endsWith('.js')) return false
    const body = fs.readFileSync(path.join(assetsDir, f), 'utf8')
    return /[a-z-]+:\(\)=>C\(\(\)=>import\("\.\/[^"]+\.js"\)/.test(body)
  })
  if (!holder) { localeReport.note = '没找到语言懒加载表，跳过裁剪（不猜路径）'; return }

  const shim = englishShimChunk(assetsDir, files)
  if (!shim) { localeReport.note = '没找到英文基础块或其导出名，跳过裁剪'; return }
  localeReport.shim = shim

  // 必须整段吃掉 `:()=>C(()=>import("./xx.js"),[])`，包括尾部依赖数组：
  // 只匹配到 import(...) 会把原来的 ,[]) 留在原地，替换后再补一份就变成 `),[])`，
  // 整个块语法崩掉，自治区一打开就是白屏。
  const entry = /(?:"([a-z-]+)"|([a-z-]+)):\(\)=>C\(\(\)=>import\("\.\/([^"]+\.js)"\),\[\]\)/g
  const target = path.join(assetsDir, holder)
  const before = fs.readFileSync(target, 'utf8')
  const doomed = new Set()
  const after = before.replace(entry, (whole, quotedKey, bareKey, file) => {
    const key = quotedKey || bareKey
    if (LOCALE_KEEP.has(key)) { localeReport.kept.push(key); return whole }
    doomed.add(file)
    localeReport.redirected.push(`${key}（原 ${file}）`)
    return `"${key}":()=>C(()=>import("./${shim}"),[])`
  })
  if (!localeReport.redirected.length) { localeReport.note = '加载表里没有可裁剪的语言项'; return }
  // 正常条目结尾是 `"),[])`；正则没吃干净时会多出 `"),[]),[])`
  if (/import\("\.\/locale-en-default-shim\.js"\),\[\]\),\[\]/.test(after)) {
    localeReport.note = '改写后出现重复的依赖数组，判定为正则没吃干净，已放弃本次裁剪';
    return;
  }
  if ((after.match(/locale-en-default-shim\.js/g) || []).length !== localeReport.redirected.length) {
    localeReport.note = '改写条数与 shim 引用数不一致，已放弃本次裁剪';
    return;
  }
  if (!chunkParses(after)) {
    localeReport.note = '改写后的块无法通过语法检查，已放弃本次裁剪';
    return;
  }
  fs.writeFileSync(target, after);


  for (const file of doomed) {
    const abs = path.join(assetsDir, file)
    if (!fs.existsSync(abs)) continue
    // 还被别的块引用就不能删：宁可少省一点空间，也不留悬空 import
    const referenced = fs.readdirSync(assetsDir).some((other) => {
      if (!other.endsWith('.js') || other === holder) return false
      return fs.readFileSync(path.join(assetsDir, other), 'utf8').includes(file)
    })
    if (referenced) { localeReport.note = `${file} 仍被其它块引用，保留`; continue }
    localeReport.deletedBytes += fs.statSync(abs).size
    fs.rmSync(abs)
  }
}

const files = walk(SOURCE)
const report = { copied: 0, patched: 0, dropped: [], rewrites: {}, bytes: 0 }

const copy = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

/*
 * vite build 会把整个 app/dist 清空（emptyOutDir），自治区产物就在里面：
 * 所以每次前端构建之后，/region 都会消失，界面必然报"此页面出错了/桥未响应"。
 * 这不是上游问题，是构建顺序问题——因此 postbuild 必须重跑本脚本，
 * 而重跑要便宜：源没变就直接跳过（--skip-if-fresh）。
 */
const sourceStamp = () => {
  const files = walk(SOURCE)
  let bytes = 0
  let newest = 0
  for (const file of files) {
    try { const stat = fs.statSync(file); bytes += stat.size; newest = Math.max(newest, Math.floor(stat.mtimeMs)) } catch { /* 读不到就当作变了 */ }
  }
  return `${files.length}:${bytes}:${newest}`
}

if (dryRun && fs.existsSync(path.join(TARGET, 'index.html'))) {
  try {
    const previous = JSON.parse(fs.readFileSync(path.join(TARGET, 'region-manifest.json'), 'utf8'))
    if (previous.sourceStamp === sourceStamp()) {
      console.log(`自治区产物已是最新（${previous.sourceStamp}），跳过重同步。`)
      process.exit(0)
    }
    console.log(`产物过期：源指纹 ${previous.sourceStamp || '（无）'} → ${sourceStamp()}，重新同步。`)
  } catch { console.log('清单读不到，重新同步。') }
}

if (!dry) fs.rmSync(TARGET, { recursive: true, force: true })
if (!dry) fs.mkdirSync(TARGET, { recursive: true })

for (const file of files) {
  const rel = path.relative(SOURCE, file)
  const base = path.basename(rel)
  if (DROP_FILES.has(base)) { report.dropped.push(rel); continue }
  const target = path.join(TARGET, rel)
  const ext = path.extname(rel)
  if (!EXTENSIONS.has(ext)) {
    if (!dry) copy(file, target)
    report.copied += 1
    report.bytes += fs.statSync(file).size
    continue
  }
  const text = fs.readFileSync(file, 'utf8')
  let next = text
  for (const [pattern, replacement] of REPLACEMENTS) {
    const matches = next.match(pattern)
    if (matches?.length) {
      report.rewrites[pattern.source.slice(0, 42)] = (report.rewrites[pattern.source.slice(0, 42)] || 0) + matches.length
      next = next.replace(pattern, replacement)
    }
  }
  // 改名可能把两个上游符号压成同一个导出别名（PostHog SDK 里 `X as PostHog` 与
  // `Y as PostHog` 同时命中 posthog），重复导出是语法错误、整块崩掉。
  // 上游产物不可能自带重复，所以撞名一定是本次改写造成的：保留先绑定的那个。
  if (ext === '.js' && next.includes('export{')) {
    const deduped = dedupeExportAliases(next)
    if (deduped.dropped) {
      report.rewrites['导出别名去重'] = (report.rewrites['导出别名去重'] || 0) + deduped.dropped
      next = deduped.code
    }
  }
  // 桌面壳与云登录入口在浏览器沙箱里没有意义：整段摘掉，避免留下半截按钮
  if (/<title>/.test(next)) next = next.replace(/<title>[^<]*<\/title>/, `<title>共屿自治区</title>`)
  // 入口 HTML 注入两段，各自只加一次：
  // 探针必须在应用模块之前（放 <head> 开头），桥负责握手与主题下行（放 </body> 前）。
  if (/index\.html$/.test(rel) && /<title>/.test(next)) {
    if (!next.includes('__coisleLive') && PROBE_SCRIPT) {
      if (/<head[^>]*>/i.test(next)) next = next.replace(/<head[^>]*>/i, (m) => `${m}\n${PROBE_SCRIPT}`)
      else next = `${PROBE_SCRIPT}\n${next}`
      report.rewrites['宿主探针注入'] = (report.rewrites['宿主探针注入'] || 0) + 1
    }
    if (!next.includes('coisle.region.v1')) {
      if (/<\/body>/i.test(next)) next = next.replace(/<\/body>/i, BRIDGE_SHIM + '</body>')
      else next += BRIDGE_SHIM
      report.rewrites['宿主桥注入'] = (report.rewrites['宿主桥注入'] || 0) + 1
    }
  }

  if (next !== text) report.patched += 1
  if (!dry) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, next) }
  report.copied += 1
  report.bytes += Buffer.byteLength(next)
}

const attribution = `# 共屿自治区 · 第三方来源与许可

本目录（\`/region\`）内的界面代码来自 OpenMausBot（Apache License 2.0），
上游：https://github.com/milind-soni/OpenMausBot

- 完整许可原文见同目录 \`LICENSE.upstream.txt\`（若存在）。
- 上游 NOTICE 的第三方署名见 \`NOTICE.upstream.txt\`（若存在），逐条保留、未删减。
- 本仓库对上游产物做了如下**机械改写**（不改变其许可条款）：
  - 资源与接口路径加 \`${PREFIX}\` 前缀，与共屿自身的 \`/api/*\` 命名空间隔离；
  - 私有化去品牌：产品名/商标/吉祥物相关字符串替换为「共屿自治区」；
  - 移除指向厂商云服务、订阅页、第三方签名页与深度链接的 URL（改写为 about:blank）；
  - 关闭遥测（PostHog）调用点；不打包桌面端专用入口（rail.html）。
- 未使用上游 \`enterprise/\` 目录的任何代码：该目录不是 Apache-2.0 许可。
- 商标归属原权利人；本项目不复用其名称与标识，仅按 Apache-2.0 复用代码并保留署名。
`

/**
 * 产物自检：机械改写最容易留下「看起来成功、运行时才崩」的隐患。
 * 这几项都是确定性字符串检查，命中即写进 manifest.warnings，
 * RegionView 与站长巡检据此把「白屏」变成「有原因的降级面板」。
 */
function inspectBundle(target) {
  const warnings = []
  const indexFile = path.join(target, 'index.html')
  if (!fs.existsSync(indexFile)) return { warnings: ['缺少 index.html：自治区界面必然 404'] }
  const index = fs.readFileSync(indexFile, 'utf8')
  // 注入的封禁自检必须"只有 JSON 才算接口答过"：静态托管会把未知路径兜底成 200 的 HTML，
  // 早先版本见到 200 就停，结果封禁后界面照常渲染（云上实测复现过）。
  if (!/indexOf\('json'\)/.test(index)) warnings.push('封禁自检缺少 content-type 判定：SPA 兜底会把它骗过去')
  const entry = index.match(/<script[^>]+src="([^"]+\.js)"/)
  if (!entry) warnings.push('index.html 找不到入口 script 标签')
  else if (!fs.existsSync(path.join(target, entry[1].replace(/^\/region\//, '')))) warnings.push(`入口脚本缺失：${entry[1]}`)
  let unprefixedApi = 0
  let unprefixedAssets = 0
  let wsTransport = 0
  for (const file of walk(target)) {
    if (!['.js', '.css', '.html', '.webmanifest'].includes(path.extname(file))) continue
    const text = fs.readFileSync(file, 'utf8')
    unprefixedApi += (text.match(/["'`(](?!\/functions\/v1\/app)\/api\//g) || []).length
    unprefixedAssets += (text.match(/["'`(](?!\/region)\/assets\//g) || []).length
    // 上游仍按"直连浏览器优先 WebSocket"选传输：这个部署形态升级不了 WS，
    // 不改掉就会一直挂「仍然无法连接」，所以规则失效必须说出来。
    wsTransport += (text.match(/typeof WebSocket=="function"&&[^{}]*location\?\.hostname/g) || []).length
  }
  if (wsTransport) warnings.push(`${wsTransport} 处仍在直连 WebSocket 选传输：SSE 回落规则没命中，上游压缩名可能变了`)
  if (unprefixedApi) warnings.push(`${unprefixedApi} 处 /api/ 未加前缀，本地会命中主站 HTML 导致 JSON 解析崩溃`)
  if (unprefixedAssets) warnings.push(`${unprefixedAssets} 处 /assets/ 未加前缀，静态资源会 404`)
  return {
    indexHash: crypto.createHash('sha256').update(index).digest('hex').slice(0, 16),
    entry: entry ? entry[1] : '',
    warnings,
  }
}

if (!dry) trimLocales()

const inspection = dry ? { warnings: [] } : inspectBundle(TARGET)
const manifest = {
  product: 'coisle-region',
  builtAt: new Date().toISOString(),
  source: SOURCE,
  files: report.copied,
  patched: report.patched,
  bytes: report.bytes,
  indexHash: inspection.indexHash || '',
  entry: inspection.entry || '',
  warnings: inspection.warnings || [],
  bridge: 'coisle.region.v1',
  sourceStamp: sourceStamp(),
  locales: { kept: localeReport.kept, redirected: localeReport.redirected.length, shim: localeReport.shim },
}

if (!dry) {
  fs.writeFileSync(path.join(TARGET, 'ATTRIBUTION.md'), attribution)
  fs.writeFileSync(path.join(TARGET, 'region-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  for (const [from, name] of [[LICENSE_SOURCE, 'LICENSE.upstream.txt'], [NOTICE_SOURCE, 'NOTICE.upstream.txt']]) {
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(TARGET, name))
  }
}

/*
 * 同步后的机械自检：入口指纹看不出"助手把绝对路径又拼了一次斜杠"这类问题，
 * 也看不出"改名撞出重复导出"或"正则没吃干净留下孤括号"，而这三类正好都会让
 * 自治区一打开就报「此页面出错了」。所以直接扫产物 + 逐块 parse：
 * 有问题当场失败，而不是等用户去点。
 */
if (!dry) {
  const brokenHelpers = []
  const doubleSlash = []
  const scan = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) { scan(abs); continue }
      if (!/\.(js|css|html)$/.test(entry.name)) continue
      const body = fs.readFileSync(abs, 'utf8')
      if (/function\(\w\)\{return"\/"\+\w\}/.test(body)) brokenHelpers.push(path.relative(TARGET, abs))
      if (/["'`(]{1}\/\/region\/(assets|api)\//.test(body)) doubleSlash.push(path.relative(TARGET, abs))
    }
  }
  scan(TARGET)
  if (brokenHelpers.length) {
    console.error(`自治区产物仍有会拼出 //region/… 的预加载助手：${brokenHelpers.slice(0, 5).join(', ')}`)
    console.error('请检查 REPLACEMENTS 里那条 charAt(0) 规则是否还生效。')
    process.exit(1)
  }
  if (doubleSlash.length) {
    console.error(`自治区产物里出现了硬编码的 //region/… 路径：${doubleSlash.slice(0, 5).join(', ')}`)
    process.exit(1)
  }
  // 逐块 ESM 语法自检：任何一块解析失败，浏览器里就是整页白屏
  let syntax = { checked: 0, broken: [] }
  try {
    const out = execFileSync(
      process.execPath,
      ['--experimental-vm-modules', path.join(ROOT, 'dev', 'region-syntax-check.mjs'), TARGET],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    )
    const matched = /checked=(\d+) bad=(\d+)/.exec(out || '')
    syntax = { checked: matched ? Number(matched[1]) : 0, broken: [], passed: !matched || matched[2] === '0' }
  } catch (error) {
    const out = `${error.stdout || ''}`
    syntax = {
      checked: 0,
      passed: false,
      broken: out.split('\n').filter((line) => line.trim().startsWith('assets/') || line.trim().startsWith('region')).slice(0, 8),
    }
  }
  manifest.selfCheck = {
    brokenPreloadHelpers: 0,
    doubleSlashPaths: 0,
    chunksChecked: syntax.checked,
    brokenChunks: syntax.broken,
    at: new Date().toISOString(),
  }
  fs.writeFileSync(path.join(TARGET, 'region-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  if (!syntax.passed || !syntax.checked) {
    console.error(`自治区产物语法自检未通过（解析 ${syntax.checked} 块）：${syntax.broken.slice(0, 5).join(' | ') || '未产出结果'}`)
    console.error('请检查 REPLACEMENTS 与语言包裁剪的正则；宁可保留原产物，也不要上传坏块。')
    process.exit(1)
  }
}

console.log(`自治区同步${dry ? '（试运行）' : ''}：${report.copied} 个文件，${report.patched} 个已改写，${(report.bytes / 1048576).toFixed(1)} MB → app/dist/region`)
console.log('丢弃：', report.dropped.join(', ') || '无')
for (const [key, count] of Object.entries(report.rewrites)) console.log(`  ${String(count).padStart(5)} × ${key}`)
if (manifest.indexHash) console.log(`  入口指纹 ${manifest.indexHash} · ${manifest.entry}`)
for (const warning of manifest.warnings) console.log(`  ⚠ ${warning}`)
if (!dry) {
  console.log(`  语言包：保留 ${localeReport.kept.join("/") || "（未识别）"}，改指英文 ${localeReport.redirected.length} 种，释放 ${(localeReport.deletedBytes / 1048576).toFixed(1)} MB`)
  if (localeReport.note) console.log(`  语言包说明：${localeReport.note}`)
}
