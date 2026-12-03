// 主聊天接入"委派 → 并行 → 组装"的回归锁。
// 这条链路以前只存在于独立的专家团入口，日常问问题拿到的仍是单轮直答；
// 用户说的"讲授方式奇怪"根子在这里，所以要把接线本身钉住，而不是只调提示词。
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const chat = fs.readFileSync(path.join(ROOT, 'app/src/views/chat/ChatView.jsx'), 'utf8')
const delegation = fs.readFileSync(path.join(ROOT, 'functions/delegation.mjs'), 'utf8')

test('课程生成前会先规划并派单', () => {
  assert.ok(chat.includes("import { readBudgetTier } from '../../lib/budget.js'"), '档位必须读共用设置，不是各存一份')
  assert.ok(chat.includes("api('/api/supervisor/plan'"), '主聊天要调用大总管规划')
  assert.ok(chat.includes("api('/api/supervisor/dispatch'"), '主聊天要调用派单执行')
  assert.ok(/budgetTier !== 'fast'/.test(chat), 'fast 档不扇出（用户明确要直接答）')
  assert.ok(/tasks\.length >= 2/.test(chat), '至少两个独立子任务才派单，否则只是自我安慰')
})

test('取证失败不堵回答，且未验收的结论不冒充已核实', () => {
  const catchIdx = chat.indexOf('          } catch {\n            delegation = null')
  assert.ok(catchIdx > 0, '规划/派单失败必须降级为"没有委派"，不能把课程生成堵死')
  assert.ok(chat.includes('delegationBrief(delegation)'), '取证结论要通过唯一出口并入语境')
  assert.ok(chat.includes('未验收的要显式说明不确定'), '说明块必须区分已验收与未验收')
  const brief = chat.slice(chat.indexOf('function delegationBrief'), chat.indexOf('function parseAssistantOutput'))
  assert.ok(brief.includes("note.ok ? '已验收'"), 'brief 要按验收状态分别标注')
  assert.ok(brief.includes('fanoutReason'), '扇出受限要如实带出，不能假装并行过')
})

test('派单结果带上 worker 结论，而不只是几个布尔', () => {
  assert.ok(/taskTitle:/.test(delegation) && /summary:/.test(delegation), 'dispatch 结果必须携带 worker 的结论摘要')
  assert.ok(/gaps:/.test(delegation.slice(delegation.indexOf('const verdicts = results.map'))), '缺口要一起回传')
})

test('进度可见：用户能看到拆了几个任务、验收了几个', () => {
  assert.ok(/正在并行取证（档位/.test(chat), '课程占位消息要说清委派进展，避免用户以为卡住')
  assert.ok(chat.includes('delegation.accepted} 个'), '要显示已验收数量')
})

// 实测过的门槛缺陷：导演对"为什么样本量越大…"给出 move=research（score 0.96），
// 而旧条件要求 !turnRoute.move 才允许正则兜底，于是解释型问题整体绕开取证链路。
test('解释型问题不再被导演的 research 动作挡在取证链路外', () => {
  assert.ok(/\['research', 'explain', 'probe'\]\.includes\(turnRoute\.move\)/.test(chat), '研究/解释/探询类动作要允许进入取证链路')
  assert.ok(!/&& \(!turnRoute\.move && \(depthIntent === 'teach'/.test(chat), '不能继续要求"导演没有动作"才兜底')
})

test('导演的其它动作仍然被尊重（不是把一切都变成课程）', () => {
  // 事实速答、计划、协作、点名这些动作不该被顺手拉进课程链路
  assert.ok(chat.includes("route.kind === 'model'"), '只有走模型问答的路由才可能进课程链路')
  assert.ok(chat.includes('!files.length'), '带附件的问题保持原路径')
  assert.ok(chat.includes('!planMode'), '计划模式保持原路径')
})
