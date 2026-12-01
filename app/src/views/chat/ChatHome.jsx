import React, { useMemo, useState } from 'react'
import {
  ArrowUpRight, BookOpen, CalendarCheck, Clock3, FlaskConical, Frame, Gamepad2, Globe2, GraduationCap, KeyRound, Layers, Music2, ReceiptText,
  Search, Stethoscope, StickyNote, WifiOff,
} from 'lucide-react'
import Composer from './Composer.jsx'
import Sparkline from '../../components/ui/Sparkline.jsx'
import { Btn } from '../../components/ui/ui.jsx'
import SpotlightCard from '../../components/bits/comp/SpotlightCard.jsx'
import MagicBento from '../../components/bits/comp/MagicBento.jsx'
import RotatingText from '../../components/bits/text/RotatingText.jsx'
import SplitText from '../../components/bits/text/SplitText.jsx'
import BorderGlow from '../../components/bits/comp/BorderGlow.jsx'
import Counter from '../../components/bits/comp/Counter.jsx'
import MarkerText, { Mark } from '../../components/motion/MarkerText.jsx'
import { SwipeDeck, BoardingPass } from '../../components/motion-kit/index.js'
import LoopStrip from '../../components/LoopStrip.jsx'
import TodayCoach from '../../components/TodayCoach.jsx'
import { useApp } from '../../lib/app-context.jsx'
import { serverDayKey } from '../../components/usage/utils.js'
import '../../components/usage/today-home.css'

const DAY_MS = 86400000
const IS_STATIC_PREVIEW = !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)

function timeAgo(iso) {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.round(diff / 60000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.round(h / 24)
  if (d < 30) return `${d} 天前`
  return new Date(iso).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function startOfDay(value) {
  const d = new Date(value)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}


const QUICK = [
  { icon: Stethoscope, label: '诊断我卡住的地方', text: '我卡在……请先用一道最小探针帮我判断：这是知识缺口、推理跳步，还是题意理解问题？' },
  { icon: Layers, label: '开始今日复习', view: 'cards', payload: { review: true } },
  { icon: StickyNote, label: '整理一篇笔记', view: 'vault' },
  { icon: BookOpen, label: '搜索我的笔记', view: 'vault', payload: { search: true } },
]

const ROTATING = ['弄懂一个概念', '拆开一段材料', '补齐一个卡点', '把笔记变成闪卡', '把问题问到底']

export default function ChatHome({
  input, onInputChange, onSend, streaming, attachments, onAttachmentsChange,
  mentionItems, onMentionSelect,
  canChat, profileLabel, profiles = [], activeProfileId, onSelectProfile, onManageModels, onCreateProfile,
  sttProfileId, sttModel, sttPreferServer = false, onOpenSettings, onResearch, onOpenLab, onOpenExperiment, onOpenGame, onTimer, strict, onToggleStrict, onNavigate,
  onOpenConversation, dueCards, notes, conversations, offline, needsLogin, onLogin, cloud, statusError,
  planMode, onTogglePlan, toolChips, onAddToolChip, onRemoveToolChip, skills, plugins, mcp = null, onAttachContext,
  quotes = [], onUpdateQuote, onRemoveQuote, onPickTool, slashItems = [],
}) {
  const app = useApp()
  const reviewCard = app.reviewCard
  const plan = app?.plan || {}
  const [deckNote, setDeckNote] = useState('')
  const dateNow = new Date()
  const dateLabel = dateNow.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
  const monthDay = dateNow.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
  const weekdayLabel = dateNow.toLocaleDateString('zh-CN', { weekday: 'long' })

  // 近 14 天的真实活动（笔记修改 + 对话更新），用于 TODAY 卡的 sparkline
  const activity = useMemo(() => {
    const today0 = startOfDay(Date.now())
    const days = Array.from({ length: 14 }, () => 0)
    const bump = (ts) => {
      if (!ts) return
      const t = typeof ts === 'number' ? ts : new Date(ts).getTime()
      if (!Number.isFinite(t)) return
      const idx = 13 - Math.round((today0 - startOfDay(t)) / DAY_MS)
      if (idx >= 0 && idx < 14) days[idx] += 1
    }
    for (const n of notes) bump(n.mtime)
    for (const c of conversations) bump(c.updatedAt)
    return days
  }, [notes, conversations])

  const activityDates = useMemo(() => {
    const today0 = startOfDay(Date.now())
    return Array.from({ length: 14 }, (_, i) => new Date(today0 - (13 - i) * DAY_MS))
  }, [])
  const activityTotal = useMemo(() => activity.reduce((sum, count) => sum + count, 0), [activity])

  // TODAY 卡：只使用 app-context 里真实存在的 plan 字段；缺数据时呈现明确空态。
  const todayPlan = useMemo(() => {
    const now = new Date()
    const key = serverDayKey(now)
    const weekday = ((now.getDay() + 6) % 7) + 1
    const planToday = plan?.today && plan.today.date === key ? plan.today : null
    const rawCourses = planToday?.courses?.length ? planToday.courses : (plan?.courses || [])
    const courses = [...rawCourses]
      .filter((course) => Number(course.weekday) === weekday)
      .sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')))
    const assignments = (plan?.assignments || []).filter((item) => item.status !== 'done')
    const dueToday = assignments.filter((item) => item.due === key)
    const overdue = assignments.filter((item) => item.due && item.due < key)
    const todos = (plan?.todos || []).filter((item) => !item.done)
    return { key, weekday, courses, dueToday, overdue, todos }
  }, [plan])

  const agendaData = useMemo(() => {
    const items = []
    for (const course of todayPlan.courses.slice(0, 3)) {
      items.push({
        key: `course-${course.id || items.length}`,
        time: course.start ? `${course.start}${course.end ? `–${course.end}` : ''}` : '课程',
        title: course.name || course.title || '未命名课程',
        meta: [course.location, course.teacher].filter(Boolean).join(' · '),
        tone: 'course',
        view: 'plan',
      })
    }
    for (const item of todayPlan.dueToday.slice(0, 2)) {
      items.push({
        key: `due-${item.id || items.length}`,
        time: '截止',
        title: item.title || item.name || '未命名作业',
        meta: item.course || '',
        tone: 'due',
        view: 'plan',
      })
    }
    for (const item of todayPlan.overdue.slice(0, 1)) {
      items.push({
        key: `overdue-${item.id || items.length}`,
        time: '逾期',
        title: item.title || item.name || '未命名作业',
        meta: item.due || '',
        tone: 'overdue',
        view: 'plan',
      })
    }
    for (const item of todayPlan.todos.slice(0, 2)) {
      items.push({
        key: `todo-${item.id || items.length}`,
        time: '待办',
        title: item.title || item.text || '未命名待办',
        meta: item.due || '',
        tone: 'todo',
        view: 'plan',
      })
    }
    if (items.length) return { items: items.slice(0, 5), fallback: false }

    // 没有课程与任务时，用真实的最近笔记 / 对话补位，而不是留一块空白。
    for (const note of notes.slice(0, 2)) {
      items.push({
        key: `note-${note.path || items.length}`,
        time: '笔记',
        title: note.title || note.name || '未命名笔记',
        meta: note.mtime ? timeAgo(note.mtime) : '',
        tone: 'note',
        view: 'vault',
        payload: { path: note.path },
      })
    }
    for (const conversation of conversations.slice(0, 2)) {
      items.push({
        key: `conversation-${conversation.id || items.length}`,
        time: '对话',
        title: conversation.title || '未命名对话',
        meta: conversation.updatedAt ? timeAgo(conversation.updatedAt) : '',
        tone: 'conversation',
        conversationId: conversation.id,
      })
    }
    return { items: items.slice(0, 5), fallback: true }
  }, [todayPlan, notes, conversations])

  const agenda = agendaData.items

  const todayMetrics = [
    {
      key: 'courses',
      icon: BookOpen,
      label: '今日课程',
      value: todayPlan.courses.length,
      unit: '节',
      sub: todayPlan.courses[0]
        ? `${todayPlan.courses[0].start || '—'} ${todayPlan.courses[0].name || todayPlan.courses[0].title || ''}`.trim()
        : '今天没有排课',
      view: 'plan',
    },
    {
      key: 'due',
      icon: CalendarCheck,
      label: '今日截止',
      value: todayPlan.dueToday.length,
      unit: '项',
      sub: todayPlan.overdue.length ? `另有 ${todayPlan.overdue.length} 项逾期` : '没有逾期作业',
      view: 'plan',
    },
    {
      key: 'todos',
      icon: Clock3,
      label: '待办',
      value: todayPlan.todos.length,
      unit: '项',
      sub: todayPlan.todos[0]
        ? (todayPlan.todos[0].title || todayPlan.todos[0].text || '未命名待办')
        : '待办已清空',
      view: 'plan',
    },
    {
      key: 'review',
      icon: Layers,
      label: '待复习',
      value: dueCards.length,
      unit: '张',
      sub: dueCards.length ? (dueCards[0].front || '到期闪卡') : '今天没有到期卡',
      view: 'cards',
      payload: { review: true },
    },
  ]

  const bentoCells = [
    {
      span: [1, 2],
      content: (
        <div className="bento-body">
          <div className="bento-head">
            <span className="bento-kicker">NOTES</span>
            <span className="ui-mono">{notes.length} 篇</span>
          </div>
          <div className="bento-title">最近笔记</div>
          {notes.length ? (
            <div className="bento-list">
              {notes.slice(0, 4).map((n) => (
                <button key={n.path} type="button" className="bento-item" onClick={() => onNavigate?.('vault', { path: n.path })}>
                  <span>{n.title}</span>
                  <span className="ui-mono">{timeAgo(n.mtime)}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="bento-note">还没有笔记。可以在「笔记与图谱」中新建，或连接已有的 Obsidian 库。</div>
          )}
          <button type="button" className="bento-foot-link" onClick={() => onNavigate?.('vault')}>
            打开笔记库 <ArrowUpRight size={12} />
          </button>
        </div>
      ),
    },
    {
      content: (
        <div className="bento-body">
          <div className="bento-head">
            <span className="bento-kicker">CONVERSATIONS</span>
            <span className="ui-mono">{conversations.length}</span>
          </div>
          <div className="bento-title">继续上次</div>
          {conversations.length ? (
            <>
              <BoardingPass
                kicker="CONTINUE"
                title={conversations[0].title || '未命名对话'}
                meta={`${conversations[0].messageCount || 0} 条 · ${timeAgo(conversations[0].updatedAt)}`}
                code="CHAT"
                onClick={() => onOpenConversation?.(conversations[0].id)}
              />
              {conversations.length > 1 ? (
                <div className="bento-list" style={{ marginTop: 6 }}>
                  {conversations.slice(1, 3).map((c) => (
                    <button key={c.id} type="button" className="bento-item" onClick={() => onOpenConversation?.(c.id)}>
                      <span>{c.title}</span>
                      <span className="ui-mono">{timeAgo(c.updatedAt)}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <div className="bento-note">还没有历史对话。发出第一条消息后，它会出现在这里。</div>
          )}
          <button type="button" className="bento-foot-link" onClick={() => onNavigate?.('chat', { newChat: true })}>
            开始新对话 <ArrowUpRight size={12} />
          </button>
        </div>
      ),
    },
    {
      content: (
        <div className="bento-body bento-receipt">
          <div className="bento-head">
            <span className="bento-kicker">RECEIPT</span>
            <ReceiptText size={13} color="var(--accent)" />
          </div>
          <div>
            <div className="bento-receipt-num">
              <Counter value={conversations.length} duration={1.1} />
              <small>段学习记录</small>
            </div>
            <div className="bento-note" style={{ marginTop: 8 }}>
              每次对话都会留下可复核的步骤：上下文、模型、耗时与证据。
            </div>
          </div>
          <button type="button" className="bento-foot-link" onClick={() => onNavigate?.('receipt')}>
            查看学习回执 <ArrowUpRight size={12} />
          </button>
        </div>
      ),
    },
  ]

  return (
    <div className="home-wrap">
      <div className="hero-atmos" aria-hidden="true" />

      <div className="home-hero-grid">
        <div className="hero-ghost" aria-hidden="true">COISLE</div>
        <div className="home-hero-copy">
          <div className="hero-eyebrow">{dateLabel} · COISLE 共屿</div>
          <h1 className="hero-title">
            <MarkerText className="hero-title-marker" delay={0.45}>
              <Mark variant="underline">
                <SplitText text="今天，想" className="hero-title-main" delay={0.08} />
              </Mark>
            </MarkerText>
            <span className="hero-rotor">
              <RotatingText className="hero-rotor-text" words={ROTATING} interval={2800} />
            </span>
          </h1>
          <p className="hero-sub">
            不只回答问题：诊断你卡在哪，把答案长成 Obsidian 笔记与可复习的闪卡，并留下可导出的学习回执。
          </p>

          <div className="hero-composer-wrap">
            <div className="hero-composer-caption">
              <span>ASK COISLE</span>
              <span>{profileLabel || (cloud ? '云端同步 · 无遥测' : '本地优先 · 无遥测')}</span>
            </div>
            <BorderGlow className="hero-border-glow" color="var(--glow)">
              <Composer
                large
                autoFocus
                value={input}
                onChange={onInputChange}
                onSend={onSend}
                mentionItems={mentionItems}
                onMentionSelect={onMentionSelect}
                streaming={streaming}
                placeholder="问一个问题，或描述你卡住的地方…"
                attachments={attachments}
                onAttachmentsChange={onAttachmentsChange}
                toolChips={toolChips}
                onAddToolChip={onAddToolChip}
                onAttachContext={onAttachContext}
                onRemoveToolChip={onRemoveToolChip}
                quotes={quotes}
                onUpdateQuote={onUpdateQuote}
                onRemoveQuote={onRemoveQuote}
                onPickTool={onPickTool}
                slashItems={slashItems}
                planMode={planMode}
                onTogglePlan={onTogglePlan}
                skills={skills}
                plugins={plugins}
                mcp={mcp}
                onResearch={onResearch}
                onLab={onOpenLab}
                onTimer={onTimer}
                strict={strict}
                onToggleStrict={onToggleStrict}
                onNavigate={onNavigate}
                profiles={profiles}
                activeProfileId={activeProfileId}
                onSelectProfile={onSelectProfile}
                onManageModels={onManageModels}
                onCreateProfile={onCreateProfile}
                sttProfileId={sttProfileId}
                sttModel={sttModel}
                sttPreferServer={sttPreferServer}
                offline={offline}
                hint="Enter 发送 · Shift + Enter 换行 · 支持 PDF / DOCX / MD 附件"
              />
            </BorderGlow>
          </div>

          {!canChat && (
            <div className="setup-banner" style={{ marginTop: 14, width: '100%' }}>
              {offline ? <WifiOff size={15} color="var(--sem-warn)" /> : <KeyRound size={15} color="var(--accent)" />}
              <span style={{ flex: 1, minWidth: 220 }}>
                {needsLogin ? (
                  <>登录 Qoder 后即可把笔记、闪卡和对话同步到云端，并使用 AI 对话。你已在本地配置过的 API Key 不会上传；登录后在「设置」重新填写即可。</>
                ) : offline ? (
                  <>当前为演示数据模式：可浏览示例内容。云端服务暂不可用，请稍后刷新重试。</>
                ) : (
                  <>还没有接入模型。配置自己的 API，或由站点管理员配置公共 API 后即可开始真实对话；密钥只保存在服务端。</>
                )}
              </span>
              {needsLogin
                ? <Btn size="sm" variant="primary" onClick={onLogin}>登录 Qoder</Btn>
                : <Btn size="sm" variant="ghost" onClick={onOpenSettings}>去设置</Btn>}
            </div>
          )}

          <div className="quick-chips">
            {QUICK.map((q) => (
              <button
                key={q.label}
                type="button"
                className="quick-chip"
                onClick={() => {
                  if (q.text) onInputChange(q.text)
                  else onNavigate?.(q.view, q.payload)
                }}
              >
                <q.icon size={13} /> {q.label}
              </button>
            ))}
            <button type="button" className="quick-chip" onClick={onResearch}>
              <BookOpen size={13} /> 查文献
            </button>
            <button type="button" className="quick-chip" onClick={onOpenLab}>
              <FlaskConical size={13} /> 交互实验
            </button>
            <button type="button" className="quick-chip" onClick={onOpenExperiment}>
              <FlaskConical size={13} /> 现场实验
            </button>
            <button type="button" className="quick-chip" onClick={onOpenGame}>
              <Gamepad2 size={13} /> 现场编游戏
            </button>
            <button type="button" className="quick-chip" onClick={onTimer}>
              <Clock3 size={13} /> 专注计时
            </button>
            <button type="button" className="quick-chip" onClick={() => onNavigate?.('canvas')}>
              <Frame size={13} /> 画图
            </button>
            <button type="button" className="quick-chip" onClick={() => window.dispatchEvent(new CustomEvent('coisle:player-open'))}>
              <Music2 size={13} /> 音乐
            </button>
            <button type="button" className="quick-chip" onClick={() => onNavigate?.('browser')}>
              <Globe2 size={13} /> 网页快照
            </button>
            <button type="button" className="quick-chip" onClick={() => onNavigate?.('cards', { review: true })}>
              <GraduationCap size={13} /> 考试
            </button>
          </div>
        </div>

        <SpotlightCard className="today-card">
          <div className="today2">
            <header className="today2-head">
              <div className="today2-head-main">
                <span className="today2-kicker">TODAY · 今日</span>
                <h2 className="today2-title">
                  {monthDay}
                  <em>{weekdayLabel}</em>
                </h2>
              </div>
              <div className="today2-head-note">
                <span>{todayPlan.courses.length ? `第一节 ${todayPlan.courses[0].start || '—'}` : '今天没有排课'}</span>
                <small>{todayPlan.dueToday.length ? `${todayPlan.dueToday.length} 项今天截止` : '没有今天截止的作业'}</small>
              </div>
            </header>

            <div className="today2-metrics">
              {todayMetrics.map((metric) => (
                <button
                  key={metric.key}
                  type="button"
                  className="today2-metric"
                  onClick={() => onNavigate?.(metric.view, metric.payload)}
                >
                  <span className="today2-metric-label">
                    <metric.icon size={11} aria-hidden="true" />
                    {metric.label}
                  </span>
                  <span className="today2-metric-value">
                    <b>{metric.value}</b>
                    <em>{metric.unit}</em>
                  </span>
                  <span className="today2-metric-sub" title={metric.sub}>{metric.sub}</span>
                </button>
              ))}
            </div>

            <div className="today2-body">
              <section className="today2-agenda" aria-label={agendaData.fallback ? '最近打开' : '今日安排'}>
                <div className="today2-section-head">
                  <span>{agendaData.fallback ? '最近打开' : '今日安排'}</span>
                  <span className="ui-mono">{agenda.length ? `${agenda.length} 项` : '—'}</span>
                </div>
                {agenda.length ? (
                  <ul className="today2-agenda-list">
                    {agenda.map((item) => (
                      <li key={item.key}>
                        <button
                          type="button"
                          className="today2-agenda-row"
                          onClick={() => {
                            if (item.conversationId) onOpenConversation?.(item.conversationId)
                            else onNavigate?.(item.view || 'plan', item.payload)
                          }}
                        >
                          <span className={`today2-agenda-time is-${item.tone}`}>{item.time}</span>
                          <span className="today2-agenda-title">{item.title}</span>
                          {item.meta ? <span className="today2-agenda-meta">{item.meta}</span> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="today2-empty">今天没有课程或到期任务。可以在「计划」里添加，或继续一次学习对话。</p>
                )}
              </section>

              <div className="today2-side">
                <TodayCoach compact onNavigate={onNavigate} />
                <div className="today2-activity">
                  <div className="today2-activity-head">
                    <span>近 14 天活动</span>
                    <span className="ui-mono">{activityTotal} 次</span>
                  </div>
                  <Sparkline
                    values={activity}
                    dates={activityDates}
                    height={48}
                    unit="次"
                    showAxis={false}
                    emptyLabel="近 14 天还没有笔记或对话活动"
                    ariaLabel="近 14 天笔记与对话活动趋势"
                  />
                </div>
              </div>
            </div>
          </div>
        </SpotlightCard>
      </div>

      <LoopStrip current="chat" onNavigate={onNavigate} />

      {dueCards?.length ? (
        <section className="home-deck">
          <div className="home-deck-copy">
            <div className="bento-kicker">TODAY · REVIEW</div>
            <h2 className="home-deck-title">今天的 {dueCards.length} 张卡，左右滑一下就过一遍</h2>
            <p className="home-deck-sub">右滑记住、左滑跳过；卡片来自你的笔记与对话，不是写死的示例。</p>
            {deckNote ? <div className="home-deck-note">{deckNote}</div> : null}
            <button type="button" className="quick-chip" onClick={() => onNavigate?.('cards', { review: true })}>
              <Layers size={13} /> 进入完整复习
            </button>
          </div>
          <SwipeDeck
            cards={dueCards.slice(0, 6).map((card, index) => ({
              id: String(card.id || card.front || index),
              title: card.front || card.topic || '未命名卡片',
              meta: card.topic || card.noteTitle || '来自学习记录',
              metaRight: card.due ? '到期' : '',
              tags: [card.topic, card.concept].filter(Boolean),
              body: card.back ? String(card.back).slice(0, 140) : '',
            }))}
            onSwipe={(card, dir) => {
              try { if (card?.id) reviewCard?.(card.id, dir > 0 ? 2 : 0, card.topic || card.concept || '') } catch { /* ignore */ }
              setDeckNote(dir > 0 ? `已记住 · ${card.title}` : `标为待复习 · ${card.title}`)
              window.setTimeout(() => setDeckNote(''), 2200)
            }}
          />
        </section>
      ) : null}

      <MagicBento
        className="home-bento"
        style={{ gridTemplateColumns: '1.22fr 1fr', gridAutoRows: 'minmax(168px, auto)' }}
        cells={bentoCells}
      />

      <section className="design-note">
        <div className="design-note-expand is-open">
          <div className="design-note-inner">
            <div className="design-note-eyebrow">DESIGN NOTE · 设计立场</div>
            <h2 className="design-note-title">为什么 COISLE 不是另一个聊天框</h2>
            <p>
              COISLE 把一次提问变成一条可回看的成长链：诊断卡点 → 讲解与探针 → 沉淀为 Obsidian 笔记 → 生成可调度的闪卡 → 留下可导出的学习回执。
              对话不是终点，而是知识库、记忆与复习计划的入口。视觉上保留纸张的温度和书的层级——衬线负责叙事，无衬线负责效率，玫瑰色只标记你此刻的注意力。
            </p>
            <div className="design-note-points">
              <div>
                <div className="design-note-idx">01</div>
                <h3>Why-Stuck 卡点诊断</h3>
                <p>不是贴「你不会」，而是给出 K1–K8 假设、置信度与一道最小探针；诊断可证伪、可讨论，答错也不算失败。</p>
              </div>
              <div>
                <div className="design-note-idx">02</div>
                <h3>Obsidian-native 知识库</h3>
                <p>直接读写你的 .md：[[双链]]、反链、标签、frontmatter 与力导向图谱；重命名会同步改写全库链接，不把你锁进新软件。</p>
              </div>
              <div>
                <div className="design-note-idx">03</div>
                <h3>会学习的记忆</h3>
                <p>Fact / Lesson / Pattern 三类记忆，只有允许引用的条目进入上下文；你随时可改、可删、可停用。</p>
              </div>
              <div>
                <div className="design-note-idx">04</div>
                <h3>SM-2 智能复习</h3>
                <p>从笔记或对话生成最小问答卡，按真实回忆评分调度；热力图与记得率只服务学习，不制造打卡焦虑。</p>
              </div>
              <div>
                <div className="design-note-idx">05</div>
                <h3>Auditable Growth 回执</h3>
                <p>每次真实调用留下 AgentRun：问了什么、检索了哪些笔记、用了哪个模型、是否失败；可导出 Markdown，学术诚信友好。</p>
              </div>
              <div>
                <div className="design-note-idx">06</div>
                <h3>{cloud ? 'Cloud sync · BYO API' : 'Local-first · BYO API'}</h3>
                <p>{cloud
                  ? 'OpenAI 兼容 / Anthropic / Gemini / 百炼任选，密钥只在服务端；笔记、闪卡、对话与回执随 Qoder 账号同步。'
                  : 'OpenAI 兼容 / Anthropic / Gemini / Ollama 任选，密钥只在本机；笔记、闪卡、对话与回执都在你的磁盘上。'}</p>
              </div>
            </div>
            <div className="design-note-foot">DESIGN NOTE · 完整说明，无需展开</div>
          </div>
        </div>
      </section>

      {offline && statusError && (
        <div className="ui-muted" style={{ marginTop: 18, textAlign: 'center', maxWidth: 640 }}>
          {statusError}
        </div>
      )}

      <div className="ui-mono" style={{ marginTop: 22, textAlign: 'center' }}>
        <Search size={10} style={{ verticalAlign: '-1px' }} /> {cloud ? '笔记、闪卡、对话随 Qoder 账号云端同步；API Key 只在服务端使用。' : '笔记、闪卡、对话都保存在本机；没有云端上传。'}
      </div>
    </div>
  )
}