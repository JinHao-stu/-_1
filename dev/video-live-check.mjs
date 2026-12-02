#!/usr/bin/env node
/**
 * search_video 的在线复验（可选运行，需要外网；不进审计门禁——审计必须离线可复现）。
 *
 * 为什么需要它：functions/video-search.mjs 的判据来自"某一次实测"。
 * B 站风控是会变的状态：/x/web-interface/search/all/v2 在高频时会返回只有 v_voucher 的空壳，
 * 那时候产品能做的只有降级到搜索页，不能编 bvid。这个脚本把"实测过一次"变成
 * 一条可以随时重跑、并且会把上次结果落盘的机械检查，避免我们拿几个月前的快照当现状。
 *
 * 用法：
 *   node dev/video-live-check.mjs                 # 默认三个查询
 *   QUERY_ARGS="量子力学 线性回归 供需曲线" node dev/video-live-check.mjs
 *   node dev/video-live-check.mjs --json          # 只输出 JSON（给巡检脚本用）
 *
 * 退出码：0 全部命中且 bvid 可解析；1 出现风控空壳/解析失败；2 网络完全不可用（区别于"被拦"）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { searchVideos, VIDEO_SEARCH_RULES } from '../functions/video-search.mjs'
import { videoMeta } from '../functions/video-meta.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'data', 'video-livecheck.json')
const BV = /^BV[0-9A-Za-z]{5,12}$/

const queries = String(process.env.QUERY_ARGS || '中心极限定理 直观解释|傅里叶变换 讲解|贝叶斯 先验 后验')
  .split('|').map((item) => item.trim()).filter(Boolean).slice(0, 6)
const jsonOnly = process.argv.includes('--json')
const started = Date.now()
const rows = []
let networkDown = 0
let riskControlled = 0

const log = (...args) => { if (!jsonOnly) console.log(...args) }

log(`search_video 在线复验 · ${queries.length} 个查询 · 规则版本 ${VIDEO_SEARCH_RULES?.length ?? 0} 条`)
for (const query of queries) {
  let result = null
  let error = ''
  try {
    result = await searchVideos(query, { limit: 4, timeoutMs: 9000 })
  } catch (err) {
    error = String(err?.message || err).slice(0, 160)
    const net = /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONN|network|fetch failed/i.test(error)
    if (net) networkDown += 1
    else riskControlled += 1
  }
  const hits = (result?.results || []).filter((item) => BV.test(String(item.bvid || item.id || ''))).slice(0, 2)
  const resolved = []
  for (const hit of hits) {
    const bvid = String(hit.bvid || hit.id)
    try {
      const meta = await videoMeta(`https://www.bilibili.com/video/${bvid}`)
      resolved.push({ bvid, title: String(meta?.title || '').slice(0, 60), ok: Boolean(meta?.title) })
    } catch (err) {
      resolved.push({ bvid, title: '', ok: false, error: String(err?.message || err).slice(0, 80) })
    }
  }
  const row = {
    query,
    searched: Boolean(result?.ok),
    results: (result?.results || []).length,
    validBvids: hits.length,
    resolvedOk: resolved.filter((item) => item.ok).length,
    sample: resolved.slice(0, 2),
    error,
    degraded: Boolean(result && !result.ok) || (!hits.length && !error),
  }
  rows.push(row)
  log(` - ${query}：命中 ${(result?.results || []).length} 条，bvid 合法 ${hits.length} 条，可解析 ${row.resolvedOk} 条${row.error ? `（${row.error}）` : ''}`)
}

const verdict = networkDown === queries.length
  ? { status: 'network_unavailable', code: 2 }
  : rows.every((row) => row.searched && row.resolvedOk >= 1)
    ? { status: 'live_ok', code: 0 }
    : { status: 'degraded', code: 1 }

const record = {
  version: 1,
  checkedAt: new Date().toISOString(),
  elapsedMs: Date.now() - started,
  status: verdict.status,
  queries: rows,
  note: verdict.status === 'live_ok'
    ? '搜索接口未被风控，返回的 bvid 都能解析到真实视频页；产品路径可以给可播放块。'
    : verdict.status === 'degraded'
      ? '出现风控空壳或解析失败：产品路径必须只给搜索页并如实说"没查到"，绝不编造 bvid。'
      : '本机无法访问外网：这次复验不构成任何结论，现状未知。',
}
try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`)
} catch (err) {
  log(`（结果没能落盘：${String(err?.message || err).slice(0, 80)}）`)
}

if (jsonOnly) console.log(JSON.stringify(record))
else console.log(`${verdict.status === 'live_ok' ? 'PASS' : verdict.status === 'degraded' ? 'FAIL' : 'SKIP'} ${verdict.status} · ${record.note} · 已写入 data/video-livecheck.json`)
process.exit(verdict.code)
