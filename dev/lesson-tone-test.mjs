import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildOutlinePrompt, buildSectionPrompt, sectionIntent, toneRules } from '../functions/lesson-prompt.mjs'
import { lessonDepth } from '../functions/lesson.mjs'
import { LESSON_ARCS, chooseLessonArc } from '../functions/lesson-prompt.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

// 站长反馈"讲授方式没变化、不共情"。这不是措辞问题：正文生成以前拿到的是
// 一句写死的假学生（"可能对数字紧张、想要直观、容易走神"），真实学习状态只进过大纲。
test('每一章的正文必须看见真实学生，看不见时禁止装懂', () => {
  const brief = '中心极限定理：掌握度 22%，最近 4 次里错 3 次，错在把样本均值当成总体均值。'
  const withBrief = buildSectionPrompt({ concept: '中心极限定理', chapter: { title: '为什么是钟形' }, index: 0, total: 3, learnerBrief: brief })
  assert.ok(withBrief.includes(brief), '真实学习状态要原样进入正文生成')
  assert.ok(!withBrief.includes('可能对数字紧张'), '写死的假学生句子必须彻底删掉')
  assert.ok(/调整起点、例子和节奏/.test(withBrief), '要下指令让它据此改写，而不是把数据贴上去')

  const blind = buildSectionPrompt({ concept: '中心极限定理', chapter: { title: '为什么是钟形' }, index: 0, total: 3 })
  assert.ok(/diagnostic/.test(blind), '没有学生数据时先做一次 30 秒小测，把状态问出来')
  assert.ok(/禁止\*\*假装了解|禁止/.test(blind) && /假装了解/.test(blind), '没有数据时禁止编造学生的状态')
})

test('每一节有各自的活儿，不再套同一段要求', () => {
  const first = sectionIntent(0, 4)
  const middle = sectionIntent(1, 4)
  const last = sectionIntent(3, 4)
  assert.equal(first.key, 'anchor')
  assert.equal(last.key, 'close')
  assert.notEqual(middle.key, first.key, '中间节不能和开场节干同一件事')
  assert.notEqual(middle.ask, last.ask)
  assert.equal(sectionIntent(0, 1).key, 'anchor', '单节课程按开场处理')
  assert.ok(/只做这一件/.test(buildSectionPrompt({ concept: 'x', chapter: {}, index: 0, total: 3 })), '把本节任务写进提示')
})

test('情绪翻译成写作约束，而不是安慰话', () => {
  const confused = toneRules({ state: 'confused' })
  assert.ok(confused.some((line) => /不超过 20 字|一次只讲一件事/.test(line)), '困惑 → 句子更短、一次一件事')
  const frustrated = toneRules({ state: 'frustrated' })
  assert.ok(frustrated.some((line) => /做对的那一步/.test(line)), '挫败 → 先指出做对的那一步（具体到动作）')
  assert.ok(frustrated.some((line) => /不要布置任何新作业/.test(line)), '挫败 → 这一节不加作业负担')
  const anxious = toneRules({ state: 'anxious' })
  assert.ok(anxious.some((line) => /不要出现排名、分数/.test(line)), '焦虑 → 去掉评价性压力')
  const bored = toneRules({ state: 'bored' })
  assert.ok(bored.some((line) => /跳过铺垫|提高难度/.test(line)), '无聊 → 提难度而不是重讲基础')
  assert.deepEqual(toneRules(null), [], '没有情绪时不加任何语气指令')
  assert.deepEqual(toneRules({ state: 'steady' }), [], '未知情绪不瞎猜')
})

// 接线锁：只改提示词而没人传参，等于没改（以前 learnerBrief 只进大纲）。
test('接线：情绪与学习状态真的从请求走到正文生成', () => {
  const lesson = read('functions', 'lesson.mjs')
  assert.ok(/buildSectionPrompt\(\{[^}]*learnerBrief[^}]*affect[^}]*\}\)/.test(lesson), 'generateSection 必须把 learnerBrief 与 affect 传给 buildSectionPrompt')
  assert.ok(/async function generateSection\(\{[^}]*learnerBrief[^}]*affect/.test(lesson), 'generateSection 的入参里要有这两项')
  assert.ok(/affect = null/.test(lesson) && /affect: affectSource/.test(lesson), 'handleLessonRequest 要接收并下传 affect（含请求体回落）')
  const chat = read('app', 'src', 'views', 'chat', 'ChatView.jsx')
  assert.ok(/affect: lessonAffect/.test(chat), '课程请求要带上本轮情绪')
  assert.ok(/turnAffectRef\.current = decision\.affect/.test(chat), '导演算出的情绪要留住（以前算完就丢）')
  assert.ok(!/courseQuizItems/.test(chat), '小狗题不再被剥到课程末尾集中作答')
})


// 站长反馈："我只要问一个问题你们就分流为简单的问题，万一想要系统讲呢"。
// 旧规则把任何以"为什么/什么是"开头、≤32 字的问题一律压成 brief，
// 而且客户端传的是 'teach'/'solve' 这种 lessonDepth 根本不认的词——选择器一直是空转的。
test('短问句不再被长度规则误判成一屏短答', () => {
  assert.equal(lessonDepth({ question: '为什么置信区间不等于 95% 概率' }), 'full', '对比型问句一屏答不完')
  assert.equal(lessonDepth({ question: '为什么样本方差不除以 n' }), 'full')
  assert.equal(lessonDepth({ question: '什么是 p 值' }), 'brief', '纯定义型短问句仍然给短答')
  assert.equal(lessonDepth({ question: '系统讲讲中心极限定理' }), 'full')
  assert.equal(lessonDepth({ question: '什么是 p 值，简单点' }), 'brief', '明确要短的必须赢过其它规则')
  assert.equal(lessonDepth({ question: '什么是 p 值', explicit: true }), 'full', '用户点名要讲，长度启发式必须让路')
  assert.equal(lessonDepth({ question: '什么是 p 值', depth: 'brief', explicit: true }), 'brief', '显式 depth 优先于 explicit')
})

// 站长原话："总是内置的原本的东西，一个中心极限定理的实验我问啥他都有。"
// 根因是提示词自相矛盾：一条要求"每节课开头放一个实验库"，另一条要求
// "不许每节课都同一个固定实验"。强制那条赢了，于是目录变成固定片头。
test('实验库不再是每节课的强制开场，也不许整张目录照搬', () => {
  const cheatsheet = buildSectionPrompt({ concept: '光合作用', chapter: {}, index: 0, total: 2 })
  assert.ok(!/每节课开头放一个/.test(cheatsheet), '强制片头那条必须删掉')
  assert.ok(/只在.*本课概念真能落到|只在/.test(cheatsheet) && /只列相关的那一两个/.test(cheatsheet), '要约束成"相关才放、只列相关的"')
  assert.ok(/别再重复放/.test(cheatsheet), '本轮用过就不再塞')
})

// 生产日志铁证：POST /api/teach/lesson → 502 · 53608ms（平台 60 秒硬顶）。
// 根因是章节串行生成（每章一次模型调用、每次上限 30 秒），章一多必然超顶，
// 前端退回纯文本——用户看到的"讲得跟豆包一样、实验一个都不出来"就是这么来的。
test('章节生成必须并发，且总预算留在平台硬顶之内', () => {
  const source = read('functions', 'lesson.mjs')
  assert.ok(/SECTION_CONCURRENCY = 3/.test(source), '章节要并发 3 路，否则三章就顶穿 60 秒')
  assert.ok(!/for \(const \[index, chapter\] of chapters\.entries\(\)\)/.test(source), '不能退回串行 for 循环')
  // 硬顶 60 秒、实测 502 出现在 53.6 秒：生成阶段必须 ≤30 秒，其余留给组装与回传。
  // 预算上限 40 秒：大纲单次可占 30 秒，其余靠"章节按剩余时间跳过"保证返回；
  // 真正的保护是"失败即降级"，不再抛 502。
  const deadline = /const deadline = Date\.now\(\) \+ (\d+)/.exec(source)
  assert.ok(deadline && Number(deadline[1]) <= 40000, '生成阶段预算必须 ≤40 秒')
  assert.ok(!/failure\.statusCode = 502/.test(source), '模型失败不许再抛 502，必须降级交付')
  assert.ok(/buildLessonFallback\(topic, \{ question: asked, plan, now, reason \}\)/.test(source), '失败时返回内置课')
  assert.ok(/Promise\.all\(sectionWorkers\)/.test(source), '并发任务必须被等待')
})

// 站长要"多元路径，不是死的"：同一道题按问题类型与情绪走不同路线，
// 而不是第 N 次同一个骨架。
test('课程路线能按问题与情绪分流，且每条路线有不同章序', () => {
  assert.deepEqual(Object.keys(LESSON_ARCS).sort(), ['balanced', 'detective', 'exam', 'intuition', 'rigor'])
  assert.equal(chooseLessonArc({ question: '请证明这个不等式' }), 'rigor')
  assert.equal(chooseLessonArc({ question: '这篇文献的结论可靠吗' }), 'detective')
  assert.equal(chooseLessonArc({ question: '快要考试了，帮我复习' }), 'exam')
  assert.equal(chooseLessonArc({ question: '为什么置信区间不等于95%概率', affect: { state: 'confused' } }), 'intuition')
  assert.equal(chooseLessonArc({ question: '随便讲讲' }), 'balanced')
  // 学生自己点的讲法永远优先于算法
  assert.equal(chooseLessonArc({ question: '请证明这个定理', preferred: 'detective' }), 'detective')
  // 学情：最近错得多 → 直觉线；掌握度高 → 严谨线
  assert.equal(chooseLessonArc({ question: '讲讲方差', learner: { recentErrors: 4 } }), 'intuition')
  assert.equal(chooseLessonArc({ question: '讲讲方差', learner: { mastery: 0.8 } }), 'rigor')
  const orders = new Set(Object.values(LESSON_ARCS).map((arc) => arc.order))
  assert.equal(orders.size, 5, '五条路线的章序必须真的不同，否则还是同一个骨架')
})

test('路线真的进了提示词与 meta，而不是只定义没用', () => {
  const source = read('functions', 'lesson.mjs')
  assert.ok(/chooseLessonArc\(\{ question: asked, affect, plan, learner: learnerState, preferred: preferredArc \}\)/.test(source), '生成时必须带上学生点名的讲法与真实学情')
  assert.ok(/buildSectionPrompt\(\{ concept, outline, chapter, index, total, learnerBrief, affect, arc, support \}\)/.test(source), '章节提示必须带路线与学情起点')
  assert.ok(/result\.meta\.arc = chooseLessonArc/.test(source), '路线要写进 meta，便于验收')
})

// 站长原话："教学链路和方式很不好，不是顶尖技术。"
// 顶尖与"搜索式回答"的分界：起点来自真实学情（先诊断/先补前置）、
// 坡度是示范→半扶→独立、练习打最弱的那一面。
test('教学起点必须由真实学情决定，而不是默认从零讲', () => {
  const blind = buildOutlinePrompt({ concept: '期望', arc: 'balanced', support: { diagnoseFirst: true, prereq: '', weakFacet: '' } })
  assert.match(blind, /第一章必须是诊断/, '没有作答记录时必须先诊断')
  assert.ok(!/必须先补这个前置/.test(blind), '没有前置缺口时不能凭空补前置')

  const withPrereq = buildOutlinePrompt({ concept: '期望', arc: 'balanced', support: { diagnoseFirst: false, prereq: '联合分布', weakFacet: '' } })
  assert.match(withPrereq, /「联合分布」还没掌握/)
  assert.match(withPrereq, /第一章必须先补这个前置/)
  assert.ok(!/第一章必须是诊断/.test(withPrereq), '有前置缺口时第一章讲前置，不是讲诊断')

  const known = buildOutlinePrompt({ concept: '期望', arc: 'balanced', support: { diagnoseFirst: false, prereq: '', weakFacet: '' } })
  assert.ok(!/第一章必须是诊断|必须先补这个前置/.test(known))
})

test('每节都要有"示范→半扶→独立"的坡度，练习打最弱面', () => {
  const plain = buildSectionPrompt({ concept: '期望', chapter: {}, arc: 'balanced' })
  assert.match(plain, /完整示范 → 半扶 → 独立/, '坡度是硬规则，没有学情数据也要有')

  const targeted = buildSectionPrompt({ concept: '期望', chapter: {}, arc: 'balanced', support: { weakFacet: '条件化' } })
  assert.match(targeted, /最弱的那一面「条件化」/)
  assert.match(targeted, /错误选项写成最常见的两种误用/)
})

test('学情起点在主链路里真的被计算并传下去', () => {
  const source = read('functions', 'lesson.mjs')
  assert.ok(/diagnoseFirst: !stateConcept \|\| Number\(stateConcept\.attempts\) < 1/.test(source), '无记录才诊断')
  assert.ok(/Number\(item\.attempts\) >= 2 && Number\(item\.mastery\) < 0\.5/.test(source), '前置判断用真实作答与掌握度')
  assert.ok(/weakFacet: facetEntry/.test(source), '最弱面来自 facets')
  assert.ok(/buildOutlinePrompt\(\{ concept, question, context, learnerBrief, arc, support \}\)/.test(source), '大纲必须收到起点')
  assert.ok(/buildSectionPrompt\(\{ concept, outline, chapter, index, total, learnerBrief, affect, arc, support \}\)/.test(source), '章节必须收到弱面')
})
