import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, ArrowRight, BookOpen, Check, Clock3, GraduationCap, RotateCcw, Square, Target, X } from 'lucide-react'
import { useApp } from '../lib/app-context.jsx'
import { api } from '../lib/api.js'
import { buildMasteryLessonContext } from '../lib/mastery.js'
import { createLessonAssistant, createLessonSession, LESSON_SESSION_LIMITS } from '../lib/lesson-session.js'
import { ownerScopedKey } from '../lib/owner-scope.js'
import { GRADES } from '../lib/srs.js'
import Markdown from '../lib/markdown.jsx'
import { MathText } from '../lib/math.jsx'
import { buildPersona, loadProfileSettings, personaPrompt } from './personalization.js'
import { Btn, IconBtn, Spinner, Tag } from './ui/ui.jsx'
import StudyMethodPicker, { StudyMethodFlow } from './StudyMethodPicker.jsx'
import MarkerText from '../motion/MarkerText.jsx'
import { STUDY_METHODS, normalizeStudyMethods, studyMethodPrompt } from '../lib/learning-methods.js'

const STORAGE_BASE = 'coisle.lesson-session.v1'
const PHASE_LABELS = {
  idle: '准备开始', diagnosing: '诊断前置知识', 'card-review': '针对性卡片复习', teaching: '讲解概念',
  generating: '生成练习', practice: '主动作答', grading: '模型评分中', recording: '保存学习结果',
  feedback: '反馈与调整', complete: '本次完成', cancelled: '已取消', error: '需要处理',
}
const ACTIVE_PHASES = new Set(['idle', 'diagnosing', 'card-review', 'teaching', 'generating', 'practice', 'grading', 'recording', 'feedback'])

function readStored() {
  try {
    const value = JSON.parse(localStorage.getItem(ownerScopedKey(STORAGE_BASE)) || localStorage.getItem(STORAGE_BASE) || 'null')
    return value?.version === 1 && value.conceptId && value.dismissed !== true ? value : null
  } catch { return null }
}

const storage = {
  load: readStored,
  save: (snapshot) => {
    const current = readStored()
    if (current && current.sessionId === snapshot.sessionId && Number(current.revision) > Number(snapshot.revision)) return
    localStorage.setItem(ownerScopedKey(STORAGE_BASE), JSON.stringify(snapshot))
  },
}
const requestJson = (body, { signal }) => api('/api/ai/json', { method: 'POST', body, signal })

export function shouldShowLessonSession(conceptId, stored, dismissedSessionId) {
  if (conceptId) return true
  return Boolean(stored?.sessionId && stored.dismissed !== true && stored.sessionId !== dismissedSessionId)
}

export default function LessonSession({ conceptId = null, dismissedSessionId = null, onClose, onStartConcept, onNavigate, onScheduleReview, overlay = false }) {
  const { plan, notes, cards, recordMastery, reviewCard, canChat, offline, config, saveConfig } = useApp()
  const [initialStored] = useState(readStored)
  const [answer, setAnswer] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [reviewScheduled, setReviewScheduled] = useState(false)
  // 「我已理解」不再算数：必须自己复述一句，才算过了这一点。
  const [recap, setRecap] = useState('')
  const controllerRef = useRef(null)
  const visible = shouldShowLessonSession(conceptId, initialStored, dismissedSessionId)

  // 概念可能来自对话而不是伴学计划；此时 buildMasteryLessonContext 会抛错。
  // 这里兜住，避免整个对话页被一个不存在于计划里的概念炸掉。
  const context = useMemo(() => {
    if (!conceptId) return initialStored?.context || null
    try {
      return buildMasteryLessonContext(plan?.mastery, conceptId, {
        notes,
        cards: cards.items,
        courses: plan?.courses || [],
      })
    } catch {
      return null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conceptId])
  const profileId = config?.profiles?.find((profile) => profile.id === config.activeProfileId)?.id || config?.profiles?.[0]?.id
  const configRef = useRef(config)
  configRef.current = config
  const basePersonaRef = useRef('')
  basePersonaRef.current = personaPrompt(buildPersona(loadProfileSettings()))
  const assistant = useMemo(() => createLessonAssistant(requestJson, {
    profileId,
    getPersona: () => [basePersonaRef.current, studyMethodPrompt(configRef.current?.prefs)].filter(Boolean).join('\n\n'),
  }), [profileId])

  const controller = useMemo(() => {
    // 概念不在计划里（例如直接在对话里点「掌握检查」）时没有上下文，就不起会话。
    if (conceptId && !context) return null
    if (!conceptId && !initialStored) return null
    try {
      return createLessonSession({
        conceptId: conceptId || '',
        mastery: plan?.mastery,
        context,
        assistant,
        recordMastery,
        reviewCard,
        storage,
        studyMethods: normalizeStudyMethods(configRef.current?.prefs?.studyMethods),
      })
    } catch (error) {
      return { error, getSnapshot: () => null, subscribe: () => () => {}, start: async () => {} }
    }
    // A controller owns one bounded run; changing the selected concept creates a new run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conceptId])
  controllerRef.current = controller

  const subscribe = useCallback((listener) => controller?.subscribe(listener) || (() => {}), [controller])
  const getSnapshot = useCallback(() => controller?.getSnapshot() || null, [controller])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  useEffect(() => {
    controller?.syncMastery(plan?.mastery)
  }, [controller, plan?.mastery])
  useEffect(() => {
    controller?.syncMethods?.(normalizeStudyMethods(config?.prefs?.studyMethods))
  }, [controller, config?.prefs?.studyMethods])
  useEffect(() => {
    setAnswer('')
    setRevealed(false)
  }, [controller, snapshot?.questionIndex, snapshot?.cardIndex])
  useEffect(() => { setRecap('') }, [snapshot?.pointIndex])
  useEffect(() => {
    if (!visible || !controller || !snapshot || snapshot.phase !== 'idle' || !canChat) return
    controller.start()
  }, [controller, visible, snapshot?.phase, canChat])
  useEffect(() => {
    if (!snapshot?.expiresAt || snapshot.phase === 'complete') return undefined
    const remaining = Date.parse(snapshot.expiresAt) - Date.now()
    if (remaining <= 0) return undefined
    const timer = setTimeout(() => controller?.cancel(), remaining)
    return () => clearTimeout(timer)
  }, [controller, snapshot?.expiresAt, snapshot?.phase])

  // 每次完成的会话只计一次：在本地记一个去重标记，再同步到云端 config。
  useEffect(() => {
    if (!snapshot || snapshot.phase !== 'complete' || !snapshot.methods?.length) return
    const dedupeKey = `coisle.methodStats.${snapshot.sessionId}`
    try { if (localStorage.getItem(dedupeKey)) return } catch { /* 本地去重尽力而为 */ }
    const answers = snapshot.answers || []
    const total = answers.length
    const correct = answers.filter((answer) => answer.grade?.correct).length
    const previous = configRef.current?.prefs?.methodStats || {}
    const next = { ...previous }
    for (const id of snapshot.methods) {
      const before = next[id] || { sessions: 0, correct: 0, total: 0 }
      next[id] = {
        sessions: (Number(before.sessions) || 0) + 1,
        correct: (Number(before.correct) || 0) + correct,
        total: (Number(before.total) || 0) + total,
        lastAt: new Date().toISOString(),
      }
    }
    try { localStorage.setItem(dedupeKey, '1') } catch { /* ignore */ }
    saveConfig?.({ prefs: { methodStats: next } }).catch(() => {
      try { localStorage.removeItem(dedupeKey) } catch { /* ignore */ }
    })
  }, [snapshot?.phase, snapshot?.sessionId])

  // 浮层由组件自己在「真的有内容要显示」时包上：
  // 之前浮层由调用方无条件渲染，会话被关掉或还没建立时，全屏遮罩会盖住整站，看起来就是“点什么都没反应，只能刷新”。
  const shell = (node) => (overlay
    ? <div className="lesson-overlay" role="dialog" aria-modal="true" aria-label="掌握检查"><div className="lesson-overlay-inner">{node}</div></div>
    : node)
  if (!visible || !controller) return null
  if (controller.error) {
    return shell(<section className="glass lesson-session" role="alert">
        <div className="ui-between"><span className="ui-row"><AlertCircle size={16} /> 自动学习无法开始</span><IconBtn label="关闭" onClick={() => onClose?.(initialStored?.sessionId)}><X size={14} /></IconBtn></div>
        <p className="ui-muted">{controller.error.message}</p>
        {onNavigate ? <Btn size="sm" variant="ghost" onClick={() => onNavigate('settings')}>检查模型设置</Btn> : null}
      </section>)
  }
  if (!snapshot) return null

  const concept = snapshot.context.concept
  const methodRows = (snapshot.methods || []).map((id) => STUDY_METHODS.find((method) => method.id === id)).filter(Boolean)
  const reviewDay = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
  const reviewDays = methodRows.some((method) => method.id === 'spaced-practice')
    ? [2, 7]
    : methodRows.some((method) => method.id === 'retrieval-practice')
      ? [1, 3]
      : [2]
  const nextReviewText = reviewDays.length > 1
    ? `间隔练习：${reviewDay(reviewDays[0])} 前后做一次短测，${reviewDay(reviewDays[1])} 再混合复习。`
    : `建议 ${reviewDay(2)} 前做一次不看材料的短测，再把错题归类。`
  const question = snapshot.questions[snapshot.questionIndex]
  const point = snapshot.lessonPoints[snapshot.pointIndex]
  const card = snapshot.targetedCards[snapshot.cardIndex]
  const lastAnswer = snapshot.answers.at(-1)
  const busy = ['diagnosing', 'generating', 'grading', 'recording'].includes(snapshot.phase) || (snapshot.phase === 'teaching' && !point)
  const close = () => {
    if (ACTIVE_PHASES.has(snapshot.phase)) controller.cancel()
    controller.dismiss()
    onClose?.(snapshot.sessionId)
  }
  const retry = () => controller.retry()

  return shell(
    <section className="glass lesson-session" aria-label="自动学习会话">
      <header className="lesson-session-head">
        <div>
          <span className="ui-mono plan-path-overline"><GraduationCap size={14} /> DEEPTUTOR · 自动学习会话</span>
          <h2 className="serif-display">{concept.name || '恢复学习'}</h2>
          <div className="ui-row lesson-session-meta">
            {concept.subject ? <Tag tone="accent">{concept.subject}</Tag> : null}
            {concept.examName ? <Tag>{concept.examName}</Tag> : null}
            <Tag tone={snapshot.mode === 'remediation' ? 'warn' : 'outline'}>{snapshot.mode === 'remediation' ? '薄弱 · 慢速定向复习' : '标准学习'}</Tag>
            <span className="ui-muted">目标 {Math.round((concept.examGoal ?? 0.8) * 100)}%{concept.examDueDate ? ` · 考试 ${concept.examDueDate}` : ''}</span>
          </div>
          <StudyMethodFlow />
        </div>
        <div className="ui-row">
          <StudyMethodPicker />
          <Tag tone="outline"><Clock3 size={11} /> {snapshot.modelCalls}/{LESSON_SESSION_LIMITS.maxModelCalls} 次模型调用</Tag>
          <IconBtn label="结束并取消学习" onClick={close}><X size={15} /></IconBtn>
        </div>
      </header>

      <div className="lesson-session-progress" aria-label={`当前阶段：${PHASE_LABELS[snapshot.phase] || snapshot.phase}`}>
        {['diagnosing', 'card-review', 'teaching', 'generating', 'practice', 'grading', 'recording', 'feedback', 'complete'].map((phase) => (
          <i key={phase} className={snapshot.phase === phase ? 'is-on' : ''} />
        ))}
      </div>

      {!canChat ? <div className="lesson-session-alert" role="alert"><AlertCircle size={15} /> {offline ? '离线模式不会模拟模型教学或评分，请连接模型后重试。' : '尚未接入可用模型，不会模拟讲解、练习或评分。'}</div> : null}
      {snapshot.persistenceError ? <div className="lesson-session-alert" role="alert"><AlertCircle size={15} /> 学习状态保存失败：{snapshot.persistenceError}<Btn size="sm" variant="ghost" onClick={retry}>重试保存</Btn></div> : null}

      {snapshot.phase === 'idle' ? <div className="lesson-session-empty"><p>将先诊断前置知识，再依据来源讲解、生成自由作答练习并由模型评分。</p><Btn variant="primary" disabled={!canChat} onClick={() => controller.start()}>开始自动学习</Btn></div> : null}

      {busy ? <div className="lesson-session-busy" role="status"><Spinner size={16} /> {PHASE_LABELS[snapshot.phase]}…<Btn size="sm" variant="ghost" icon={<Square size={11} />} onClick={() => controller.cancel()}>取消</Btn></div> : null}

      {snapshot.diagnosis.focus || snapshot.diagnosis.prerequisites.length ? (
        <div className="lesson-session-diagnosis">
          <span className="ui-mono"><Target size={12} /> 先修诊断</span>
          {snapshot.diagnosis.focus ? <p>{snapshot.diagnosis.focus}</p> : null}
          <div className="ui-row">{snapshot.diagnosis.prerequisites.map((item) => <Tag key={item.id} tone={item.status === 'weak' ? 'warn' : item.status === 'mastered' ? 'mastered' : 'outline'}>{item.id} · {item.status === 'weak' ? '薄弱' : item.status === 'mastered' ? '已掌握' : '待验证'}</Tag>)}</div>
        </div>
      ) : null}

      {snapshot.phase === 'card-review' && card ? (
        <div className="lesson-session-card-review">
          <span className="ui-mono">TARGETED REVIEW · 先修复薄弱点</span>
          <h3><MathText text={card.front} /></h3>
          {!revealed ? <Btn variant="primary" onClick={() => setRevealed(true)}>查看答案并自评</Btn> : (
            <>
              <div className="lesson-session-card-back"><MathText text={card.back} /></div>
              <p className="ui-muted">请根据真实回忆评分；评分会通过现有闪卡 API 保存并更新掌握度。</p>
              <div className="ui-row">{GRADES.map((grade) => <Btn key={grade.value} size="sm" variant={grade.value < 2 ? 'ghost' : 'primary'} onClick={() => controller.gradeCard(card.id, grade.value)}>{grade.label} · {grade.key}</Btn>)}</div>
            </>
          )}
          <Btn size="sm" variant="ghost" onClick={() => controller.skipCards()}>跳过卡片，直接学习</Btn>
        </div>
      ) : null}

      {point && ['teaching', 'generating'].includes(snapshot.phase) ? (
        <article className="lesson-session-lesson">
          <span className="ui-mono"><BookOpen size={12} /> 概念讲解 · 第 {snapshot.pointIndex + 1}/{snapshot.lessonPoints.length} 点 · 依据本地来源</span>
          <h3>{point.title}</h3>
          <Markdown text={point.body} />
          <p className="ui-muted"><MarkerText>理解检查</MarkerText>：{point.understandingCheck}</p>
          {snapshot.phase === 'teaching' ? (
            <div className="lesson-recap">
              <label className="lesson-recap-label" htmlFor="lesson-recap-input">先别翻回去，用一句话复述这一点：</label>
              <textarea
                id="lesson-recap-input"
                className="ui-textarea"
                rows={2}
                maxLength={200}
                value={recap}
                onChange={(event) => setRecap(event.target.value)}
                placeholder={point.understandingCheck || '写下你记住的那一句'}
              />
              <div className="lesson-recap-foot">
                <span className="ui-muted">
                  {recap.trim().length ? `${recap.trim().length} 字` : '不写不能继续 · 这是检索练习，不是形式'}
                </span>
                <Btn
                  variant="primary"
                  disabled={!canChat || recap.trim().length < 6}
                  onClick={() => { setRecap(''); controller.acknowledgePoint() }}
                >
                  {snapshot.pointIndex + 1 >= snapshot.lessonPoints.length ? '复述完了，开始练习' : '复述完了，继续下一点'}
                  <ArrowRight size={12} />
                </Btn>
              </div>
            </div>
          ) : null}
        </article>
      ) : null}

      {snapshot.context.sources.length ? (
        <details className="lesson-session-sources"><summary>本轮来源与上下文（{snapshot.context.sources.length}）</summary>
          <ul>{snapshot.context.sources.map((source) => <li key={`${source.path}-${source.title}`}><b>{source.title || source.path}</b>{source.subject ? ` · ${source.subject}` : ''}<span>{source.excerpt}</span></li>)}</ul>
        </details>
      ) : <p className="ui-muted">本轮没有匹配的本地来源；模型已被要求明确证据限制，不得编造引文。</p>}

      {snapshot.phase === 'practice' && question ? (
        <div className="lesson-session-practice">
          <div className="ui-between"><span className="ui-mono">{question.id === snapshot.verificationQuestionId ? 'VERIFICATION · 唯一复验' : `PRACTICE · 第 ${snapshot.questionIndex + 1}/${snapshot.questions.length} 题`}</span><Tag tone="outline">{question.id === snapshot.verificationQuestionId ? '定向复验 · 必须真实作答' : '自由作答 · 模型评分'}</Tag></div>
          <h3>{question.prompt}</h3>
          <p className="ui-muted">评分标准：{question.rubric}</p>
          <textarea className="ui-textarea" rows={6} maxLength={LESSON_SESSION_LIMITS.maxAnswerChars} value={answer} onChange={(event) => setAnswer(event.target.value)} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && answer.trim()) controller.submitAnswer(answer) }} placeholder="用自己的话真实作答；系统不会替你作答或自动判对。" />
          <div className="ui-between"><span className="ui-muted">{answer.length}/{LESSON_SESSION_LIMITS.maxAnswerChars} · Ctrl/⌘ + Enter 提交</span><Btn variant="primary" disabled={!answer.trim() || !canChat} onClick={() => controller.submitAnswer(answer)}>提交答案并评分</Btn></div>
        </div>
      ) : null}

      {['grading', 'recording'].includes(snapshot.phase) ? <div className="lesson-session-pending"><span className="ui-mono">正在处理你的真实答案</span><blockquote>{snapshot.draftAnswer}</blockquote></div> : null}

      {snapshot.phase === 'feedback' && lastAnswer ? (
        <div className={`lesson-session-feedback ${lastAnswer.grade.correct ? 'is-correct' : 'is-weak'}`}>
          <div className="ui-row"><Tag tone={lastAnswer.grade.correct ? 'mastered' : 'warn'}>{lastAnswer.grade.correct ? <Check size={11} /> : <RotateCcw size={11} />}{lastAnswer.grade.correct ? '模型判定正确' : '模型判定需要回看'}</Tag><span className="ui-muted">评分 {Math.round(lastAnswer.grade.score * 100)}/100 · 学习结果已保存</span></div>
          <p>{lastAnswer.grade.feedback}</p>
          {snapshot.adaptation === 'targeted-review' ? <p className="ui-muted">{snapshot.verificationResult === true ? '定向复验已由模型判定正确；继续完成剩余题目。' : '已放慢节奏并补充针对性讲解；后续练习继续验证。'}</p> : null}
          <Btn variant="primary" onClick={() => controller.continueLesson()}>{snapshot.questionIndex + 1 >= snapshot.questions.length ? '完成本次学习' : '继续下一题'}<ArrowRight size={12} /></Btn>
        </div>
      ) : null}

      {snapshot.phase === 'error' ? (
        <div className="lesson-session-alert" role="alert"><AlertCircle size={16} /><div><b>{snapshot.error.operation === 'record' ? '学习结果保存失败' : snapshot.error.operation === 'grade' ? '模型评分失败' : '学习步骤失败'}</b><p>{snapshot.error.message}</p>{snapshot.error.retryable ? <Btn size="sm" variant="primary" onClick={retry}>重试此步骤</Btn> : null}</div></div>
      ) : null}

      {snapshot.phase === 'cancelled' ? <div className="lesson-session-empty"><p>已取消本次生成；已完成答案与当前进度已保留。</p><Btn variant="primary" disabled={!canChat} onClick={() => controller.resume()}>继续本次学习</Btn></div> : null}

      {snapshot.phase === 'complete' ? (
        <div className="lesson-session-complete">
          <Tag tone={['targeted-review', 'needs-review'].includes(snapshot.adaptation) ? 'warn' : 'mastered'}>{snapshot.adaptation === 'fast-forwarded' ? '已快进' : snapshot.adaptation === 'needs-review' ? '仍需复习' : snapshot.adaptation === 'targeted-review' ? '需要定向复习' : '本次完成'}</Tag>
          <h3>{snapshot.adaptation === 'fast-forwarded' ? '掌握证据已达到目标，系统跳过了重复练习。' : snapshot.adaptation === 'needs-review' ? '复验仍未通过，本次未达到掌握目标；已如实记录为需要复习，不会标记为掌握。' : snapshot.adaptation === 'targeted-review' ? '已记录薄弱点；下次会优先安排慢速定向复习。' : '本次练习已记录；达到考试目标后会自动快进。'}</h3>
          <p className="ui-muted">完成 {snapshot.answers.length} 次真实作答 · {snapshot.fastForwarded.length} 个概念已快进</p>
          {methodRows.length ? (
            <div className="lesson-method-receipt">
              <div className="lesson-method-receipt-head"><span className="ui-mono">METHOD RECEIPT · 本次学习法</span><Tag tone="outline">{methodRows.length} 个</Tag></div>
              <div className="ui-row">{methodRows.map((method) => <Tag key={method.id} tone={method.evidence.level === 'A' ? 'mastered' : method.evidence.level === 'B' ? 'accent' : 'warn'}>{method.name} · 证据 {method.evidence.level}</Tag>)}</div>
              <p className="ui-muted">{nextReviewText}</p>
              <div className="ui-row">
                <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('cards', { review: true })}>去闪卡复习 →</Btn>
                {onScheduleReview ? (
                  <Btn
                    size="sm"
                    variant={reviewScheduled ? 'subtle' : 'primary'}
                    disabled={reviewScheduled}
                    onClick={() => { onScheduleReview?.(concept.name, reviewDays); setReviewScheduled(true) }}
                  >
                    {reviewScheduled ? '已加入复习计划' : '加入复习计划'}
                  </Btn>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="ui-row">{snapshot.nextConceptId ? <Btn variant="primary" onClick={() => onStartConcept?.(snapshot.nextConceptId)}>学习下一个概念<ArrowRight size={12} /></Btn> : null}<Btn variant="ghost" onClick={close}>关闭</Btn></div>
        </div>
      ) : null}

      <footer className="lesson-session-footer">上限：{LESSON_SESSION_LIMITS.maxQuestions} 题 + 至多 1 道定向复验 · {LESSON_SESSION_LIMITS.maxModelCalls} 次模型调用 · 15 分钟；可随时取消。自由文本只由模型判定，复验未通过不会标记为掌握。</footer>
    </section>
  )
}
