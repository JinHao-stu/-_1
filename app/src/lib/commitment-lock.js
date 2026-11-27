import { readScoped, removeScoped, writeScoped } from './owner-scope.js'

/**
 * 承诺 / 严格模式的学习锁状态机。
 *
 *   idle ──start──▶ active ──complete──▶ completed
 *                    └──────abort─────▶ aborted
 *
 * 状态只存 localStorage（按 owner 作用域），刷新后会恢复 active 锁，
 * 因此不能靠刷新绕过严格模式。这里不写画像、不做扣分，只做本地状态。
 */

const KEY = 'coisle.study-lock.v1'
const VERSION = 1
const STATUSES = new Set(['idle', 'active', 'completed', 'aborted'])
const LEVELS = new Set(['commit', 'strict'])
export const LOCK_TARGETS = ['chat', 'vault', 'cards', 'plan', 'palace', 'mindmap']
export const QUIZ_PASS_TARGET = 2

const str = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const clampMinutes = (value) => Math.min(120, Math.max(5, Math.round(Number(value) || 25)))

function idle() {
  return {
    version: VERSION,
    status: 'idle',
    level: 'commit',
    sessionId: '',
    startedAt: '',
    minutes: 25,
    task: null,
    quiz: { probes: [], index: 0, answered: 0, correct: 0 },
    completedAt: '',
    reason: '',
    updatedAt: 0,
  }
}

function normalizeTask(input) {
  if (!input || typeof input !== 'object') return null
  const title = str(input.title, 200)
  if (!title) return null
  return {
    title,
    target: LOCK_TARGETS.includes(input.target) ? input.target : 'chat',
    kind: str(input.kind, 40),
    conceptId: str(input.conceptId, 120),
  }
}

function normalizeProbe(input) {
  if (!input || typeof input !== 'object') return null
  const quizId = str(input.quizId, 80)
  const question = str(input.question, 2000)
  const options = (Array.isArray(input.options) ? input.options : []).slice(0, 6).map((option, index) => ({
    id: str(option?.id || `o${index + 1}`, 20),
    text: str(option?.text, 1000),
  })).filter((option) => option.text)
  if (!quizId || !question || options.length < 2) return null
  return {
    quizId,
    question,
    topic: str(input.topic, 200),
    options,
    evidenceRefs: (Array.isArray(input.evidenceRefs) ? input.evidenceRefs : []).slice(0, 8).map((ref) => str(ref, 300)),
    expiresAt: Number(input.expiresAt) || 0,
    timeLimitSec: Math.max(0, Number(input.timeLimitSec) || 0),
    deadlineAt: Number(input.deadlineAt) || 0,
  }
}

function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return idle()
  const status = STATUSES.has(raw.status) ? raw.status : 'idle'
  if (status === 'idle') return idle()
  const sessionId = str(raw.sessionId, 80)
  if (status === 'active' && !sessionId) return idle()
  const probes = (Array.isArray(raw.quiz?.probes) ? raw.quiz.probes : []).map(normalizeProbe).filter(Boolean).slice(0, 4)
  return {
    version: VERSION,
    status,
    level: LEVELS.has(raw.level) ? raw.level : 'commit',
    sessionId,
    startedAt: str(raw.startedAt, 40),
    minutes: clampMinutes(raw.minutes),
    task: normalizeTask(raw.task),
    quiz: {
      probes,
      index: Math.min(probes.length, Math.max(0, Math.round(Number(raw.quiz?.index) || 0))),
      answered: Math.min(probes.length, Math.max(0, Math.round(Number(raw.quiz?.answered) || 0))),
      correct: Math.min(probes.length, Math.max(0, Math.round(Number(raw.quiz?.correct) || 0))),
    },
    completedAt: str(raw.completedAt, 40),
    reason: str(raw.reason, 40),
    updatedAt: Number(raw.updatedAt) || 0,
  }
}

function readState() {
  try {
    const raw = JSON.parse(readScoped(KEY) || 'null')
    return sanitize(raw)
  } catch { return idle() }
}

let state = readState()
let snapshot = state
const listeners = new Set()

function notify() {
  snapshot = state
  for (const listener of listeners) {
    try { listener() } catch { /* listener 之间互不影响 */ }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent('coisle:commitment-lock', { detail: snapshot }))
    } catch { /* 无 CustomEvent 的环境忽略 */ }
  }
}

function publish(next) {
  state = next
  try {
    if (state.status === 'idle') removeScoped(KEY)
    else writeScoped(KEY, JSON.stringify(state))
  } catch { /* 存储不可用时仍保留内存状态 */ }
  notify()
}

/** 题目数量决定通过线：2–3 道题时答对 2 道即可；只有 1 道时答对 1 道。 */
export function quizPassTarget(quiz) {
  const total = Array.isArray(quiz?.probes) ? quiz.probes.length : 0
  return Math.max(1, Math.min(QUIZ_PASS_TARGET, total || QUIZ_PASS_TARGET))
}

export const commitmentLock = {
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  getSnapshot() {
    return snapshot
  },
  start({ level = 'commit', sessionId = '', minutes = 25, startedAt = '', task = null } = {}) {
    const next = idle()
    publish({
      ...next,
      status: 'active',
      level: LEVELS.has(level) ? level : 'commit',
      sessionId: str(sessionId, 80),
      startedAt: str(startedAt, 40) || new Date().toISOString(),
      minutes: clampMinutes(minutes),
      task: normalizeTask(task),
      updatedAt: Date.now(),
    })
  },
  setTask(task) {
    if (state.status !== 'active') return
    publish({ ...state, task: normalizeTask(task), updatedAt: Date.now() })
  },
  setProbes(probes) {
    if (state.status !== 'active') return
    const list = (Array.isArray(probes) ? probes : []).map(normalizeProbe).filter(Boolean).slice(0, 4)
    publish({
      ...state,
      quiz: { probes: list, index: 0, answered: 0, correct: 0 },
      updatedAt: Date.now(),
    })
  },
  recordAnswer(correct) {
    if (state.status !== 'active') return
    const quiz = state.quiz
    if (!quiz.probes.length || quiz.index >= quiz.probes.length) return
    publish({
      ...state,
      quiz: {
        ...quiz,
        index: Math.min(quiz.probes.length, quiz.index + 1),
        answered: Math.min(quiz.probes.length, quiz.answered + 1),
        correct: quiz.correct + (correct === true ? 1 : 0),
      },
      updatedAt: Date.now(),
    })
  },
  complete(reason = '') {
    if (state.status !== 'active') return
    publish({
      ...state,
      status: 'completed',
      completedAt: new Date().toISOString(),
      reason: str(reason, 40),
      updatedAt: Date.now(),
    })
  },
  abort(reason = '') {
    if (state.status !== 'active') return
    publish({
      ...state,
      status: 'aborted',
      reason: str(reason, 40),
      updatedAt: Date.now(),
    })
  },
  reset() {
    publish(idle())
  },
}

// 登录 / 切换账号后 owner scope 会变；重新读取对应命名空间的锁，避免把 guest 锁带到账号里。
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('coisle:owner-change', () => {
    const next = readState()
    state = next
    snapshot = next
    for (const listener of listeners) {
      try { listener() } catch { /* ignore */ }
    }
  })
}