import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MODULE_SPECIALIST_IDS, SPECIALIST_LIMITS, SPECIALISTS, SPECIALIST_IDS, runSpecialist, runSpecialistTree, runSpecialistWithBackup, toBlock } from '../functions/specialists.mjs'
import { LESSON_ARCS } from '../functions/lesson-prompt.mjs'
import { lessonPlan } from '../functions/lesson.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 站长的清单：游戏/视频/知识导图/SVG/实验/测验/考试/音乐/限时（计时）。
// 每个能力必须是**一条数据**，加能力不改执行器。
test('全站能力都在名单里，且每条都有交付物与超时', () => {
  const required = ['video', 'mindmap', 'svg', 'lab', 'game', 'quiz', 'exam', 'music', 'timer', 'research']
  for (const id of required) assert.ok(SPECIALIST_IDS.includes(id), `缺专家：${id}`)
  for (const item of SPECIALISTS) {
    assert.ok(item.label && item.blockType && item.ask, `${item.id} 缺 label/blockType/ask`)
    assert.ok(Number(item.timeoutMs) > 0 && Number(item.timeoutMs) <= 25000, `${item.id} 超时必须 ≤25 秒（单请求硬顶）`)
  }
})

test('专家只能交自己的那种块，交错了就丢', () => {
  assert.equal(toBlock({ type: 'svg', elements: [] }, 'svg')?.type, 'svg')
  assert.equal(toBlock({ type: 'prose', md: 'x' }, 'svg'), null, '视频专家给散文必须被丢弃')
  assert.equal(toBlock({ block: { type: 'quiz', items: [] } }, 'quiz')?.type, 'quiz', '允许包一层 {block}')
  assert.equal(toBlock('nope', 'svg'), null)
})

test('单个专家失败不影响别人：返回 null 而不是抛', async () => {
  const ok = await runSpecialist('svg', { concept: '中心极限定理' }, {
    callModel: async () => JSON.stringify({ type: 'svg', title: '钟形', elements: [{ el: 'path', d: 'M0 0' }] }),
  })
  assert.equal(ok?.type, 'svg')

  const broken = await runSpecialist('svg', { concept: 'x' }, { callModel: async () => { throw new Error('down') } })
  assert.equal(broken, null, '模型失败必须返回 null')

  const wrong = await runSpecialist('svg', { concept: 'x' }, { callModel: async () => JSON.stringify({ type: 'prose', md: '跑题' }) })
  assert.equal(wrong, null, '交付物类型不对必须丢弃')

  const garbage = await runSpecialist('svg', { concept: 'x' }, { callModel: async () => 'not json' })
  assert.equal(garbage, null)
})

test('提示词真的把"只做这一件事"和学情弱点传下去', async () => {
  let seen = ''
  await runSpecialist('quiz', { concept: '置信区间', learnerBrief: '错 3 次', weakFacet: '覆盖概率' }, {
    callModel: async ({ messages }) => { seen = messages[0].content; return JSON.stringify({ type: 'quiz', items: [] }) },
  })
  assert.match(seen, /你只负责"检查题"这一件事/)
  assert.match(seen, /他最弱的一面：覆盖概率/)
  assert.match(seen, /学情：错 3 次/)
})
// 站长："全站不是只有我说的那些模块，每个模块都要有。"
// 名单必须覆盖 Shell 的 VIEWS：新加模块却没给专家，这条测试直接失败，不会再悄悄漏掉。
test('每个模块都有专家：名单与 Shell 的 VIEWS 对齐', () => {
  const shell = fs.readFileSync(path.join(ROOT, 'app', 'src', 'views', 'Shell.jsx'), 'utf8')
  const views = (/const VIEWS = \[([^\]]+)\]/.exec(shell)?.[1] || '').split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean)
  assert.ok(views.length >= 15, `Views 解析异常：${views.join(',')}`)
  // 这四类是"场所/设置"，不产出教具，不需要专家
  const excluded = new Set(['chat', 'settings', 'profile', 'admin'])
  const covered = new Set([...SPECIALIST_IDS, ...MODULE_SPECIALIST_IDS])
  const missing = views.filter((id) => !excluded.has(id) && !covered.has(id))
  assert.deepEqual(missing, [], `这些模块还没有专家：${missing.join(', ')}`)
})

// 站长要求：统筹要有备份，专家也要有备份。
test('每条路线都带备用专家名单，且名单里都是真专家', () => {
  for (const [arc, item] of Object.entries(LESSON_ARCS)) {
    assert.ok(Array.isArray(item.backup) && item.backup.length >= 2, `${arc} 缺备用专家`)
    for (const id of item.backup) assert.ok(SPECIALIST_IDS.includes(id), `${arc} 的备用 ${id} 不在名单里`)
  }
})

test('一级统筹挂了，备份统筹按路线名单继续派单', async () => {
  const out = await lessonPlan({ concept: '中心极限定理', arc: 'balanced', callModel: async () => { throw new Error('down') } })
  assert.equal(out.degraded, true)
  assert.equal(out.plan?.backup, true)
  assert.deepEqual(out.plan.specialists, LESSON_ARCS.balanced.backup.slice(0, 4))
})

test('专家备份：主交付失败后用最小交付再试一次', async () => {
  let calls = 0
  const block = await runSpecialistWithBackup('svg', { concept: 'x' }, {
    callModel: async () => {
      calls += 1
      if (calls === 1) throw new Error('timeout')
      return JSON.stringify({ type: 'svg', title: '简化图', elements: [] })
    },
  })
  assert.equal(calls, 2, '必须重试恰好一次')
  assert.equal(block?.title, '简化图')

  const none = await runSpecialistWithBackup('svg', { concept: 'x' }, { callModel: async () => { throw new Error('down') } })
  assert.equal(none, null, '两次都失败就返回 null，不影响其他专家')
})

// 站长要求：每个专家最多委派两个子代理，不能无限延伸。
test('委派有界：深度 2、子代理 ≤2，且先砍子代理不砍主交付', async () => {
  assert.equal(SPECIALIST_LIMITS.maxDepth, 2)
  assert.equal(SPECIALIST_LIMITS.maxChildren, 2)
  assert.ok(SPECIALIST_LIMITS.maxPerPhase >= 4 && SPECIALIST_LIMITS.maxPerPhase <= 12)

  // 主交付成功 → 一个子代理都不该跑
  let calls = 0
  const ok = await runSpecialistTree('game', { concept: 'x' }, {
    callModel: async () => { calls += 1; return JSON.stringify({ type: 'code', kind: 'html', code: '<div></div>' }) },
  })
  assert.equal(ok?.type, 'code')
  assert.equal(calls, 1, '主交付成功时不得额外花钱')

  // 主交付失败 → 用声明的子代理补位
  const ids = []
  await runSpecialistTree('lab', { concept: 'x' }, {
    callModel: async ({ messages }) => {
      ids.push(String(messages?.[0]?.content || '').slice(0, 6))
      throw new Error('down')
    },
  })
  assert.ok(ids.length >= 2, '失败后应先派子代理（svg）再最小交付重试')
})
