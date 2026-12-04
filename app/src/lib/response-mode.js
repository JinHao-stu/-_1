/**
 * 回答模式：把"一次提问要花多久、做到多实"交回用户手里。
 * ------------------------------------------------------------
 * 之前的预算/深度是分开的两套开关，用户看不见也调不动，于是只能被动接受
 * "等五十秒然后被平台掐断、退回一段纯文本"。这里合成三个用户能理解的名字：
 *
 *   chat  聊天模式：不生成课程、不并行取证 —— 快问快答，秒回。
 *   full  满血模式：生成完整课程与实验，不跑并行取证 —— 慢一点，但内容做满。
 *   smart 全能模式：默认——能讲就讲，必要时并行取证、叫专家团。
 *
 * 它同时写 `budget` 档位（'fast' 会让主聊天跳过委派），所以两边永远一致，
 * 不会出现"选了聊天模式但后台仍在扇出"这种自欺。
 */
import { readBudgetTier, writeBudgetTier } from './budget.js'
import { readScoped, writeScoped } from './owner-scope.js'

const KEY = 'coisle.response.mode.v1'

export const RESPONSE_MODES = [
  // maxTokens 是本项目自己的输出上限（不是平台限制）：聊天够用就行，满血给到模型上限。
  { id: 'chat', label: '聊天模式', hint: '快问快答，不生成课程与实验', tier: 'fast', lesson: 'off', maxTokens: 1200 },
  { id: 'full', label: '满血模式', hint: '完整课程与实验，不并行取证', tier: 'fast', lesson: 'full', maxTokens: 8192 },
  { id: 'smart', label: '全能模式', hint: '默认：能讲就讲，必要时并行取证', tier: 'deep', lesson: 'auto', maxTokens: 4096 },
]

const VALID = new Set(RESPONSE_MODES.map((mode) => mode.id))

export function readResponseMode() {
  let raw = ''
  try { raw = readScoped(KEY) } catch { raw = '' }
  if (VALID.has(raw)) return raw
  // 没选过：沿用已有的预算档位推断，老用户不会因为升级突然变慢或变快
  const tier = readBudgetTier()
  return tier === 'fast' ? 'chat' : tier === 'deep' || tier === 'max' ? 'smart' : 'smart'
}

export function writeResponseMode(id) {
  const mode = RESPONSE_MODES.find((item) => item.id === id) || RESPONSE_MODES[2]
  try { writeScoped(KEY, mode.id) } catch { /* 存储不可用时保持默认 */ }
  try { writeBudgetTier(mode.tier) } catch { /* 同上 */ }
  return mode
}

/** 发送时读一次，给课程闸门与深度选择用。 */
export function responseModePlan() {
  const id = readResponseMode()
  return RESPONSE_MODES.find((mode) => mode.id === id) || RESPONSE_MODES[2]
}
/*
 * 讲法偏好：学生自己点"这次怎么讲"。空串=交给数据自动选（学情+问题类型+情绪）。
 * 服务端 chooseLessonArc 里 preferred 优先级最高——用户的选择永远压过算法。
 */
const ARC_KEY = 'coisle.lesson.arc.v1'
export const LESSON_ARC_OPTIONS = [
  { id: '', label: '自动', hint: '按你的错题和问题类型选' },
  { id: 'intuition', label: '先玩后讲', hint: '游戏/案例 → 图 → 实验' },
  { id: 'rigor', label: '先证后练', hint: '定义 → 推导 → 反例' },
  { id: 'detective', label: '当侦探', hint: '案例/文献 → 找矛盾' },
  { id: 'exam', label: '模拟考', hint: '诊断 → 强制作答 → 错题' },
  { id: 'balanced', label: '均衡', hint: '锚点 → 图 → 实验' },
]

export function readLessonArc() {
  let raw = ''
  try { raw = readScoped(ARC_KEY) } catch { raw = '' }
  return LESSON_ARC_OPTIONS.some((option) => option.id === raw) ? raw : ''
}

export function writeLessonArc(id) {
  const next = LESSON_ARC_OPTIONS.some((option) => option.id === id) ? id : ''
  try { writeScoped(ARC_KEY, next) } catch { /* 存储不可用时保持自动 */ }
  return next
}
