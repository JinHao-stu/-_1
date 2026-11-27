import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, BookOpen, CalendarDays, Check, ChevronDown, ChevronRight, Clapperboard, Clock3, Coffee, Compass, GraduationCap,
  ListTodo, Plus, Route, Sparkles, StickyNote, Target, Trash2, Upload, Wand2, X,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import SpringCheck from '../../components/bits/micro/SpringCheck.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import LoopStrip from '../../components/LoopStrip.jsx'
import MasteryPanel from '../../components/MasteryPanel.jsx'
import LessonSession from '../../components/LessonSession.jsx'
import StudyMethodPicker, { StudyMethodFlow, StudyPrescription } from '../../components/StudyMethodPicker.jsx'
import { studyMethodPrompt } from '../../lib/learning-methods.js'
import { deleteTextbook, getJson, getTextbookChapter, getTextbooks, ingestTextbook } from '../../lib/api.js'
import { parseDocumentFile } from '../../lib/parse-file.js'
import { collectImportSources, extractCandidates, mergeCandidates, buildVideoNoteMarkdown, collectImportedVideos, MAX_IMPORT_FILES } from '../../lib/plan-import.js'
import '../../components/bits/bits.css'
import '../../styles/plan-teams.css'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const MOODS = [
  { key: 'focused', label: '专注' },
  { key: 'steady', label: '平稳' },
  { key: 'tired', label: '有点累' },
  { key: 'stuck', label: '卡住了' },
]

const todayKey = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const weekdayOf = (d = new Date()) => ((d.getDay() + 6) % 7) + 1
const daysUntil = (due) => {
  if (!due) return null
  const target = new Date(`${due}T00:00:00`)
  if (Number.isNaN(target.getTime())) return null
  const now = new Date()
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target - base) / 86400000)
}
const dueLabel = (due) => {
  const diff = daysUntil(due)
  if (diff == null) return '未设截止'
  if (diff < 0) return `逾期 ${Math.abs(diff)} 天`
  if (diff === 0) return '今天截止'
  if (diff === 1) return '明天截止'
  return `${diff} 天后`
}
const emptyCourse = () => ({ name: '', teacher: '', location: '', weekday: weekdayOf(), start: '08:00', end: '09:40', weeks: '', color: '' })

function Markdownish({ text }) {
  if (!text) return null
  return (
    <div className="plan-ai-text">
      {String(text).split('\n').map((line, i) => {
        const t = line.trim()
        if (!t) return <div key={i} style={{ height: 6 }} />
        if (/^#{1,3}\s/.test(t)) return <div key={i} className="plan-ai-h">{t.replace(/^#{1,3}\s/, '')}</div>
        if (/^[-*•]\s/.test(t)) return <div key={i} className="plan-ai-li">· {t.replace(/^[-*•]\s/, '')}</div>
        if (/^\d+[.、]\s/.test(t)) return <div key={i} className="plan-ai-li">{t}</div>
        return <div key={i}>{t.replace(/\*\*/g, '')}</div>
      })}
    </div>
  )
}

export default function PlanView({ payload, onConsumePayload, onNavigate }) {
  const { plan, savePlan, saveMastery, importPlan, canChat, offline, signals, refreshSignals, cards, createNote, notes } = useApp()
  const [tab, setTab] = useState('today')
  const [toast, showToast] = useToast()
  const [courseOpen, setCourseOpen] = useState(false)
  const [courseDraft, setCourseDraft] = useState(emptyCourse)
  const [assignOpen, setAssignOpen] = useState(false)
  const [assignDraft, setAssignDraft] = useState({ title: '', course: '', due: '', note: '' })
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importUrls, setImportUrls] = useState('')
  const [importFiles, setImportFiles] = useState([])
  const [importDrag, setImportDrag] = useState(false)
  const [importSkipped, setImportSkipped] = useState([])
  const [importStatuses, setImportStatuses] = useState([])
  const [importBusy, setImportBusy] = useState(false)
  const [importPreview, setImportPreview] = useState(null)
  const [videoUrl, setVideoUrl] = useState('')
  const [videoName, setVideoName] = useState('')
  const [videoTime, setVideoTime] = useState(0)
  const [videoNote, setVideoNote] = useState('')
  const [videoNotes, setVideoNotes] = useState([])
  const [externalVideo, setExternalVideo] = useState(null)
  const [externalNote, setExternalNote] = useState('')
  const [externalTime, setExternalTime] = useState('00:00')
  const videoRef = React.useRef(null)
  const [todoText, setTodoText] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiText, setAiText] = useState('')
  const [checkinOpen, setCheckinOpen] = useState(false)
  const [checkin, setCheckin] = useState({ mood: 'steady', note: '' })
  const [sessionConceptId, setSessionConceptId] = useState(null)
  const [dismissedSessionId, setDismissedSessionId] = useState(null)
  const [books, setBooks] = useState([])
  const [booksBusy, setBooksBusy] = useState(false)
  const [bookOpen, setBookOpen] = useState(false)
  const [bookTitle, setBookTitle] = useState('')
  const [bookText, setBookText] = useState('')
  const [bookFileBusy, setBookFileBusy] = useState(false)
  const [openBook, setOpenBook] = useState('')
  const [teachingChapter, setTeachingChapter] = useState('')
  const [reader, setReader] = useState(null)
  const [readerBusy, setReaderBusy] = useState(false)

  const loadBooks = async () => {
    setBooksBusy(true)
    try {
      const data = await getTextbooks()
      setBooks(Array.isArray(data?.books) ? data.books : [])
    } catch (err) {
      showToast(err.message || '课本列表读取失败')
    } finally {
      setBooksBusy(false)
    }
  }

  useEffect(() => {
    if (tab === 'textbook') loadBooks()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  const ingestBookFile = async (event) => {
    const files = [...(event.target.files || [])].slice(0, 3)
    if (event.target) event.target.value = ''
    if (!files.length) return
    setBookFileBusy(true)
    try {
      const parts = []
      for (const file of files) {
        const parsed = await parseDocumentFile(file, { ocr: true })
        const text = String(parsed?.text || '').trim()
        if (text) parts.push(`# ${file.name}\n${text}`)
      }
      if (!parts.length) throw new Error('没有从文件中识别出文字')
      setBookText((current) => [current.trim(), ...parts].filter(Boolean).join('\n\n').slice(0, 120000))
      if (files.length === 1 && !bookTitle) setBookTitle(files[0].name.replace(/\.[^.]+$/, ''))
      showToast('文件已解析，请检查章节标题与正文', 'success')
    } catch (err) {
      showToast(err.message || '文件解析失败')
    } finally {
      setBookFileBusy(false)
    }
  }

  const submitBook = async () => {
    if (bookText.trim().length < 200) { showToast('课本正文至少需要 200 个字符', 'info'); return }
    setBooksBusy(true)
    try {
      const data = await ingestTextbook({ title: bookTitle.trim() || '未命名课本', text: bookText })
      setBooks((current) => [...current, data.book])
      setBookOpen(false)
      setBookTitle('')
      setBookText('')
      setOpenBook(data.book.id)
      showToast(`已拆成 ${data.book.chapterCount} 章，可逐章让 AI 讲透`, 'success')
    } catch (err) {
      showToast(err.message || '课本导入失败')
    } finally {
      setBooksBusy(false)
    }
  }

  const teachChapter = async (book, chapter) => {
    setTeachingChapter(chapter.id)
    try {
      const data = await getTextbookChapter(book.id, chapter.id)
      const body = String(data?.chapter?.body || '').slice(0, 6000)
      onNavigate?.('chat', {
        prompt: `我刚上传了课本《${book.title}》的「${chapter.title}」。请不要只做总结：先判断我此刻真正需要什么，再按我偏好的讲解习惯完整讲透这一章，然后出一道我提交答案后才显示解析的检查题。\n\n章节内容：\n${body}`,
      })
    } catch (err) {
      showToast(err.message || '章节读取失败')
    } finally {
      setTeachingChapter('')
    }
  }

  const openReader = async (book, chapter) => {
    setReaderBusy(true)
    try {
      const data = await getTextbookChapter(book.id, chapter.id)
      setReader({ book, chapter: data.chapter })
    } catch (err) {
      showToast(err.message || '章节读取失败')
    } finally {
      setReaderBusy(false)
    }
  }

  const removeBook = async (book) => {
    setBooksBusy(true)
    try {
      await deleteTextbook(book.id)
      setBooks((current) => current.filter((item) => item.id !== book.id))
      showToast('课本已删除', 'info')
    } catch (err) {
      showToast(err.message || '删除失败')
    } finally {
      setBooksBusy(false)
    }
  }

  useEffect(() => {
    refreshSignals?.()
  }, [refreshSignals])

  useEffect(() => {
    if (payload?.lessonSession && payload.conceptId) {
      setSessionConceptId(String(payload.conceptId))
      setTab('mastery')
      onConsumePayload?.()
      return
    }
    if (payload?.addTodo) {
      setTab('todos')
      if (payload.text) setTodoText(String(payload.text))
      setTimeout(() => document.querySelector('.plan-todo-add input')?.focus(), 140)
      onConsumePayload?.()
      return
    }
    if (payload?.addAssignment) {
      setTab('assignments')
      if (payload.title) setAssignDraft((d) => ({ ...d, title: String(payload.title) }))
      setAssignOpen(true)
      onConsumePayload?.()
      return
    }
    if (payload?.import) {
      setImportOpen(true)
      onConsumePayload?.()
      return
    }
    if (payload?.importLink) {
      // 全局 AI / 外部入口把链接交给导入器：填好链接并自动解析一次
      const link = String(payload.importLink)
      setImportOpen(true)
      setImportUrls(link)
      onConsumePayload?.()
      setTimeout(() => { runImport(false, { links: link, text: '' }).catch(() => {}) }, 120)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  const courses = plan?.courses || []
  const assignments = plan?.assignments || []
  const todos = plan?.todos || []
  const checkins = plan?.checkins || []
  const importedVideos = useMemo(() => collectImportedVideos(notes), [notes])

  const today = todayKey()
  const wd = weekdayOf()
  const todayCourses = useMemo(() => courses.filter((c) => c.weekday === wd).sort((a, b) => a.start.localeCompare(b.start)), [courses, wd])
  const openAssignments = useMemo(() => assignments
    .filter((a) => a.status !== 'done')
    .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999'))), [assignments])
  const overdue = openAssignments.filter((a) => a.due && a.due < today)
  const todayDue = openAssignments.filter((a) => a.due === today)
  const openTodos = todos.filter((t) => !t.done)
  const doneTodos = todos.filter((t) => t.done)
  const pathSteps = Array.isArray(signals?.path?.steps) ? signals.path.steps : []
  const pathTopics = Array.isArray(signals?.path?.topics) ? signals.path.topics.slice(0, 4) : []
  const pathSummary = signals?.path?.summary

  const persist = async (next) => {
    try {
      await savePlan({ ...plan, ...next })
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const addCourse = async () => {
    if (!courseDraft.name.trim()) { showToast('请填写课程名', 'warn'); return }
    const next = { ...plan, courses: [...courses, { ...courseDraft, id: `course_${Date.now().toString(36)}` }] }
    setCourseOpen(false)
    setCourseDraft(emptyCourse())
    await persist(next)
    showToast('课程已加入课程表', 'success')
  }

  const removeCourse = async (id) => {
    await persist({ ...plan, courses: courses.filter((c) => c.id !== id) })
  }

  const addAssignment = async () => {
    if (!assignDraft.title.trim()) { showToast('请填写作业标题', 'warn'); return }
    const next = { ...plan, assignments: [...assignments, { ...assignDraft, id: `assignment_${Date.now().toString(36)}`, status: 'todo', createdAt: new Date().toISOString() }] }
    setAssignOpen(false)
    setAssignDraft({ title: '', course: '', due: '', note: '' })
    await persist(next)
    showToast('作业已记录', 'success')
  }

  const setAssignmentStatus = async (id, status) => {
    await persist({ ...plan, assignments: assignments.map((a) => (a.id === id ? { ...a, status } : a)) })
  }
  const removeAssignment = async (id) => {
    await persist({ ...plan, assignments: assignments.filter((a) => a.id !== id) })
  }

  const scheduleReview = async (name, days = [2]) => {
    const safeName = String(name || '当前概念').slice(0, 40)
    const stamp = Date.now().toString(36)
    const created = days.map((day, index) => {
      const d = new Date(Date.now() + day * 86400000)
      const due = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      return {
        id: `todo_review_${stamp}_${index}`,
        text: index === 0 ? `复习「${safeName}」：不看材料做短测` : `复习「${safeName}」：混合两道旧题`,
        done: false,
        due,
        createdAt: new Date().toISOString(),
      }
    })
    await persist({ ...plan, todos: [...created, ...todos] })
    showToast(`已加入 ${created.length} 条复习待办 · ${days.map((day) => `+${day} 天`).join(' / ')}`)
  }

  const addTodo = async () => {
    const text = todoText.trim()
    if (!text) return
    setTodoText('')
    await persist({ ...plan, todos: [{ id: `todo_${Date.now().toString(36)}`, text, done: false, createdAt: new Date().toISOString() }, ...todos] })
  }
  const toggleTodo = async (id) => {
    await persist({ ...plan, todos: todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)) })
  }
  const removeTodo = async (id) => {
    await persist({ ...plan, todos: todos.filter((t) => t.id !== id) })
  }

  const runCheckin = async () => {
    if (!canChat) { showToast('先在设置里配置一个模型，才能生成学习建议', 'warn'); onNavigate?.('settings'); return }
    setAiBusy(true)
    try {
      const context = [
        `今天是 ${today}（${WEEKDAYS[wd - 1]}）。`,
        `今日课程：${todayCourses.length ? todayCourses.map((c) => `${c.start}-${c.end} ${c.name}${c.location ? ` @${c.location}` : ''}`).join('；') : '无'}`,
        `今天截止的作业：${todayDue.length ? todayDue.map((a) => a.title).join('、') : '无'}`,
        `逾期作业：${overdue.length ? overdue.map((a) => `${a.title}（${a.due}）`).join('、') : '无'}`,
        `未完成待办：${openTodos.slice(0, 8).map((t) => t.text).join('、') || '无'}`,
        `最近打卡：${checkins.slice(0, 3).map((c) => `${c.at.slice(0, 10)} ${MOODS.find((m) => m.key === c.mood)?.label || ''} ${c.note || ''}`.trim()).join('；') || '暂无'}`,
      ].join('\n')
      const data = await getJson({
        system: `你是 COISLE 的伴学教练。基于用户今天的真实安排，给出可执行的一天节奏。不要编造用户没提供的课程或作业，不要泛泛鼓励。用中文 Markdown，最多 260 字。${studyMethodPrompt(config?.prefs) ? `\n\n${studyMethodPrompt(config?.prefs)}\n请在时间块里体现这些学习法，不要另起一段罗列方法名。` : ''}`,
        messages: [{ role: 'user', content: `${context}\n\n请给：1) 今天最关键的一件事；2) 一段 25–50 分钟的时间块安排；3) 一个防止疲劳的休息点；4) 如果只能完成一件事，选哪件。` }],
        temperature: 0.5,
        maxTokens: 700,
      })
      const text = String(data?.text || '').trim()
      setAiText(text || '模型返回了空内容。')
    } catch (err) {
      showToast(err.message || '生成失败', 'warn')
    } finally {
      setAiBusy(false)
    }
  }

  const saveCheckin = async () => {
    const noteText = checkin.note.trim().slice(0, 400)
    const record = { id: `checkin_${Date.now().toString(36)}`, at: new Date().toISOString(), mood: checkin.mood, note: noteText }
    setCheckinOpen(false)
    setCheckin({ mood: 'steady', note: '' })
    await persist({ ...plan, checkins: [record, ...checkins].slice(0, 120) })
    if (noteText && createNote) {
      const day = new Date().toISOString().slice(0, 10)
      const moodLabel = MOODS.find((item) => item.key === record.mood)?.label || ''
      try {
        await createNote({
          title: `${day} 学习日记`,
          folder: '日记',
          content: `---\ntitle: ${day} 学习日记\ntags: [日记, 学习]\ncreated: ${day}\n---\n\n# ${day} 学习日记\n\n**状态**：${moodLabel}\n\n${noteText}\n\n## 明天要接上的一步\n\n- \n`,
        })
        showToast('已打卡并写入日记', 'success')
        return
      } catch { /* 日记失败不影响打卡 */ }
    }
    showToast('已打卡', 'success')
  }

  const skippedSummary = (skipped) => skipped.slice(0, 2).map((item) => `${item.name}：${item.reason}`).join('；') + (skipped.length > 2 ? ` 等 ${skipped.length} 项` : '')

  const addImportFiles = (incoming) => {
    const next = [...importFiles]
    let overflow = false
    for (const file of Array.isArray(incoming) ? incoming : []) {
      if (!file) continue
      const key = `${file.name}\u0000${file.size}\u0000${file.lastModified || 0}`
      if (next.some((item) => `${item.name}\u0000${item.size}\u0000${item.lastModified || 0}` === key)) continue
      if (next.length >= MAX_IMPORT_FILES) { overflow = true; continue }
      next.push(file)
    }
    setImportFiles(next)
    if (overflow) showToast(`单次最多 ${MAX_IMPORT_FILES} 个文件，超出部分已忽略`, 'warn')
  }

  const removeImportFile = (index) => setImportFiles((current) => current.filter((_, i) => i !== index))

  const runImport = async (useAI, overrides = {}) => {
    const text = String(overrides.text ?? importText).trim()
    const links = String(overrides.links ?? importUrls).trim()
    if (!text && !links && !importFiles.length) { showToast('先粘贴课程表/作业清单、选择或拖入文件，或添加链接', 'warn'); return }
    setImportBusy(true)
    setImportSkipped([])
    setImportStatuses([])
    try {
      const existingUrls = [
        ...assignments.map((item) => item.sourceUrl),
        ...todos.map((item) => item.sourceUrl),
      ].filter(Boolean)
      const { sources, skipped } = await collectImportSources({ files: importFiles, text, urls: links, existingUrls })
      setImportSkipped(skipped)
      setImportStatuses(sources.map((source) => ({
        name: source.name || source.title || source.url || source.kind || '来源',
        status: source.status || (source.error ? 'failed' : source.partial ? 'degraded' : 'success'),
        reason: source.statusReason || source.error || source.hint || '',
        type: source.type,
      })))
      if (skipped.length) showToast(`有 ${skipped.length} 个来源未导入：${skippedSummary(skipped)}`.slice(0, 220), 'warn')
      if (!sources.length) { showToast('没有可解析的来源，检查下面的原因后可重试', 'warn'); return }
      const ai = useAI && canChat
      if (useAI && !canChat) showToast('AI 解析需要先配置模型，已改用本地解析', 'warn')
      const candidates = []
      for (const source of sources) {
        try {
          candidates.push(...await extractCandidates(source, { useAI: ai, aiJson: getJson }))
        } catch {
          candidates.push(...await extractCandidates(source, { useAI: false }))
        }
      }
      const merged = mergeCandidates(candidates)
      if (!merged.length) { showToast('没有识别到可导入的条目，检查格式或链接后可重试', 'warn'); return }
      setImportPreview(merged.map((item, index) => ({ ...item, key: `imp_${index}` })))
      showToast(`已识别 ${merged.length} 条，请检查并修改后再确认导入`, 'success')
    } catch (err) {
      showToast(err.message || '导入失败', 'warn')
    } finally {
      setImportBusy(false)
    }
  }

  const confirmImport = async () => {
    if (!importPreview?.length) return
    setImportBusy(true)
    try {
      const result = await importPlan(importPreview.map(({ key, partial, sourceType, sourceName, hint, error, videoPlan, ...item }) => item))
      const videoPlans = []
      const seenVideos = new Set()
      for (const item of importPreview) {
        if (!item.videoPlan) continue
        const key = item.videoPlan.sourceUrl || item.videoPlan.title
        if (!key || seenVideos.has(key)) continue
        seenVideos.add(key)
        videoPlans.push(item.videoPlan)
      }
      let noteFailures = 0
      for (const videoPlan of videoPlans) {
        try {
          await createNote({
            title: `${videoPlan.title} · 视频伴学`,
            folder: '视频伴学',
            content: buildVideoNoteMarkdown(videoPlan),
          })
        } catch {
          noteFailures += 1
        }
      }
      const count = result?.imported ? (result.imported.courses + result.imported.assignments + result.imported.todos) : importPreview.length
      setImportOpen(false)
      setImportText('')
      setImportUrls('')
      setImportFiles([])
      setImportSkipped([])
      setImportStatuses([])
      setImportPreview(null)
      if (noteFailures) {
        showToast(`已导入 ${count} 条，但有 ${noteFailures} 份视频伴学笔记写入失败；请检查笔记目录权限后重试`, 'warn')
      } else {
        showToast(`已导入 ${count} 条${videoPlans.length ? ` · ${videoPlans.length} 份视频伴学笔记` : ''}（课程 ${result?.imported?.courses ?? '—'} · 作业 ${result?.imported?.assignments ?? '—'} · 待办 ${result?.imported?.todos ?? '—'}）`, 'success')
      }
    } catch (err) {
      showToast(err.message || '导入失败', 'warn')
    } finally {
      setImportBusy(false)
    }
  }

  const updatePreview = (key, patch) => setImportPreview((current) => (current || []).map((item) => item.key === key ? { ...item, ...patch } : item))
  const removePreview = (key) => setImportPreview((current) => (current || []).filter((item) => item.key !== key))

  const renderImportSkipped = () => importSkipped.length ? (
    <div style={{ display: 'grid', gap: 4, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--bg-1)', fontSize: 12.5 }}>
      <div className="ui-mono">未导入 {importSkipped.length} 项及原因</div>
      {importSkipped.map((item, index) => (
        <div key={`${item.name}_${index}`} style={{ color: 'var(--ink-2)' }}>{item.name}：{item.reason}</div>
      ))}
    </div>
  ) : null

  const STATUS_LABELS = { success: '成功', degraded: '降级', failed: '失败' }
  const renderImportStatuses = () => importStatuses.length ? (
    <div style={{ display: 'grid', gap: 4, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--bg-1)', fontSize: 12.5 }}>
      <div className="ui-mono">逐个来源解析状态</div>
      {importStatuses.map((item, index) => (
        <div key={`${item.name}_${index}`} className="ui-row" style={{ gap: 6, alignItems: 'flex-start' }}>
          <Tag tone={item.status === 'success' ? 'mastered' : item.status === 'failed' ? 'warn' : 'accent'}>{STATUS_LABELS[item.status] || item.status}</Tag>
          <span style={{ color: 'var(--ink-2)', wordBreak: 'break-word' }}>
            {item.type === 'file' ? '文件' : item.type === 'url' ? '链接' : '文本'} · {item.name}
            {item.reason ? `：${item.reason}` : ''}
          </span>
        </div>
      ))}
    </div>
  ) : null

  const importFile = (event) => {
    const files = [...(event.target.files || [])]
    if (event.target) event.target.value = ''
    if (files.length) addImportFiles(files)
  }

  const dropImportFiles = (event) => {
    event.preventDefault()
    setImportDrag(false)
    const files = [...(event.dataTransfer?.files || [])]
    if (files.length) addImportFiles(files)
  }

  const weekCourses = (day) => courses.filter((c) => c.weekday === day).sort((a, b) => a.start.localeCompare(b.start))

  const renderToday = () => (
    <div className="plan-grid">
      <section className="glass plan-card">
        <div className="plan-card-head">
          <span className="ui-mono">TODAY · {today} {WEEKDAYS[wd - 1]}</span>
          <Tag tone={todayCourses.length ? 'accent' : 'neutral'}>{todayCourses.length} 节课</Tag>
        </div>
        <h2 className="serif-display plan-card-title">今天的课</h2>
        {todayCourses.length ? (
          <div className="plan-timeline">
            {todayCourses.map((c) => (
              <div key={c.id} className="plan-timeline-row">
                <span className="plan-time">{c.start}<br /><em>{c.end}</em></span>
                <span className="plan-timeline-dot" />
                <div className="plan-timeline-body">
                  <div className="plan-timeline-name">{c.name}</div>
                  <div className="ui-muted">{[c.location, c.teacher, c.weeks].filter(Boolean).join(' · ') || '未填写地点与教师'}</div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={<Coffee size={20} />} title="今天没有课" desc="空出来的一天，可以处理截止作业，或者把待办清两件。" />
        )}
      </section>

      <section className="glass plan-card">
        <div className="plan-card-head">
          <span className="ui-mono">DUE · 截止</span>
          {overdue.length ? <Tag tone="warn">逾期 {overdue.length}</Tag> : <Tag tone="mastered">无逾期</Tag>}
        </div>
        <h2 className="serif-display plan-card-title">要交的东西</h2>
        {openAssignments.length ? (
          <div className="plan-list">
            {openAssignments.slice(0, 6).map((a) => (
              <div key={a.id} className={`plan-list-row${a.due && a.due < today ? ' is-overdue' : ''}`}>
                <button type="button" className="plan-check" onClick={() => setAssignmentStatus(a.id, 'done')} aria-label="标记完成"><Check size={12} /></button>
                <div className="plan-list-main">
                  <div className="plan-list-title">{a.title}</div>
                  <div className="plan-list-meta">{[a.course, dueLabel(a.due)].filter(Boolean).join(' · ')}</div>
                </div>
                <span className="ui-mono plan-due">{a.due || '—'}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={<Check size={20} />} title="没有未完成作业" desc="新的作业可以手动添加，或从教务文本导入。" />
        )}
      </section>

      <section className="glass plan-card plan-ai-card">
        <div className="plan-card-head">
          <span className="ui-mono">COMPANION · 伴学</span>
          <Sparkles size={14} style={{ color: 'var(--accent)' }} />
        </div>
        <h2 className="serif-display plan-card-title">今天怎么安排</h2>
        {aiText ? <Markdownish text={aiText} /> : (
          <p className="ui-muted" style={{ marginBottom: 12 }}>
            让我看一眼你的课程、截止作业和待办，给出一段不夸张的今日节奏。
          </p>
        )}
        <div className="ui-row" style={{ flexWrap: 'wrap' }}>
          <Btn size="sm" variant="primary" onClick={runCheckin} disabled={aiBusy} icon={aiBusy ? <Spinner size={12} /> : <Wand2 size={12} />}>{aiBusy ? '正在看…' : aiText ? '重新生成' : '生成今日节奏'}</Btn>
          <Btn size="sm" variant="ghost" onClick={() => setCheckinOpen(true)} icon={<Coffee size={12} />}>打卡</Btn>
          {aiText && <Btn size="sm" variant="ghost" onClick={() => setAiText('')}>收起</Btn>}
        </div>
        {checkins.length ? (
          <div className="plan-checkins">
            <div className="ui-mono">最近打卡</div>
            <div className="plan-checkin-row">
              {checkins.slice(0, 4).map((c) => (
                <span key={c.id} className="plan-checkin-chip" title={c.note || ''}>
                  {c.at.slice(5, 10)} · {MOODS.find((m) => m.key === c.mood)?.label || '平稳'}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="glass plan-card">
        <div className="plan-card-head">
          <span className="ui-mono">TODOS · 待办</span>
          <Tag tone="neutral">{openTodos.length} 项未完成</Tag>
        </div>
        <div className="plan-todo-add">
          <input
            className="ui-input"
            value={todoText}
            onChange={(e) => setTodoText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addTodo() }}
            placeholder="记一件小事，回车添加"
          />
          <Btn size="sm" variant="ghost" onClick={addTodo} icon={<Plus size={12} />}>添加</Btn>
        </div>
        <div className="plan-todo-list">
          {openTodos.slice(0, 10).map((t) => (
            <div key={t.id} className="plan-todo-row">
              <SpringCheck
                checked={false}
                onChange={() => toggleTodo(t.id)}
                label={t.text}
                boxSize={20}
                boxRadius={7}
                fontSize={13.5}
                color="var(--ink-1)"
                fillColor="var(--accent)"
                checkColor="#fff"
              />
              <IconBtn label="删除" onClick={() => removeTodo(t.id)}><X size={12} /></IconBtn>
            </div>
          ))}
          {doneTodos.length ? <div className="plan-todo-done">已完成 {doneTodos.length} 项</div> : null}
          {!todos.length && <div className="ui-muted">还没有待办。今天只需要记三件真正重要的事。</div>}
        </div>
      </section>
    </div>
  )

  const renderWeek = () => (
    <div className="glass plan-week">
      <div className="plan-card-head">
        <span className="ui-mono">TIMETABLE · 课程表</span>
        <Btn size="sm" variant="ghost" onClick={() => { setCourseDraft(emptyCourse()); setCourseOpen(true) }} icon={<Plus size={12} />}>添加课程</Btn>
      </div>
      <div className="plan-week-grid">
        {WEEKDAYS.map((label, i) => (
          <div key={label} className={`plan-week-col${i + 1 === wd ? ' is-today' : ''}`}>
            <div className="plan-week-head">{label}{i + 1 === wd ? ' · 今天' : ''}</div>
            {weekCourses(i + 1).length ? weekCourses(i + 1).map((c) => (
              <div key={c.id} className="plan-week-course">
                <div className="plan-week-time">{c.start}–{c.end}</div>
                <div className="plan-week-name">{c.name}</div>
                {c.location ? <div className="plan-week-loc">{c.location}</div> : null}
                <button type="button" className="plan-week-del" onClick={() => removeCourse(c.id)} aria-label="删除课程"><Trash2 size={10} /></button>
              </div>
            )) : <div className="plan-week-empty">—</div>}
          </div>
        ))}
      </div>
    </div>
  )

  const renderAssignments = () => (
    <div className="glass plan-panel">
      <div className="plan-card-head">
        <span className="ui-mono">ASSIGNMENTS · 作业</span>
        <Btn size="sm" variant="primary" onClick={() => setAssignOpen(true)} icon={<Plus size={12} />}>添加作业</Btn>
      </div>
      {assignments.length ? (
        <div className="plan-assign-list">
          {[...assignments].sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999'))).map((a) => (
            <div key={a.id} className={`plan-assign-row${a.status === 'done' ? ' is-done' : ''}`}>
              <button type="button" className={`plan-check${a.status === 'done' ? ' is-on' : ''}`} onClick={() => setAssignmentStatus(a.id, a.status === 'done' ? 'todo' : 'done')} aria-label="切换完成">
                {a.status === 'done' ? <Check size={12} /> : null}
              </button>
              <div className="plan-assign-main">
                <div className="plan-assign-title">{a.title}</div>
                <div className="plan-list-meta">{[a.course, a.note].filter(Boolean).join(' · ') || '未填写课程'}</div>
              </div>
              <div className="plan-assign-side">
                <span className={`plan-due-badge${a.due && a.due < today && a.status !== 'done' ? ' is-overdue' : ''}`}>{dueLabel(a.due)}</span>
                <span className="ui-mono plan-due">{a.due || '—'}</span>
              </div>
              <IconBtn label="删除" onClick={() => removeAssignment(a.id)}><Trash2 size={13} /></IconBtn>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<GraduationCap size={22} />}
          title="还没有作业记录"
          desc="手动添加，或把教务系统里的作业清单粘贴到「导入」里。"
          actions={<Btn variant="primary" onClick={() => setAssignOpen(true)} icon={<Plus size={13} />}>添加第一条作业</Btn>}
        />
      )}
    </div>
  )

  const renderImport = () => (
    <div className="glass plan-panel">
      <div className="plan-card-head">
        <span className="ui-mono">IMPORT · 导入</span>
        <Tag tone="accent">课程表 / 作业 / 待办</Tag>
      </div>
      <h2 className="serif-display plan-card-title">把清单贴进来</h2>
      <p className="ui-muted" style={{ marginBottom: 12 }}>
        每行一条，也可以选择文件或粘贴链接。支持的格式示例：<span className="ui-mono">周一 08:00-09:40 高等数学 @A101</span>、
        <span className="ui-mono">作业：第三章习题 截止 2026-11-25 课程：高数</span>、
        <span className="ui-mono">待办：预约图书馆</span>。
      </p>
      <textarea className="ui-textarea" rows={8} value={importText} onChange={(e) => setImportText(e.target.value)} placeholder={'周一 08:00-09:40 高等数学 @A101\n周三 14:00-15:40 学术英语 @B203\n作业：实验报告 截止 2026-11-28 课程：物理\n待办：整理错题本'} />
      <textarea className="ui-textarea" rows={2} style={{ marginTop: 8 }} value={importUrls} onChange={(e) => setImportUrls(e.target.value)} placeholder="链接（可选，一行一个，最多 5 条）：https://www.bilibili.com/video/BV..." />
      <div className="ui-row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
        <Btn size="sm" variant="primary" onClick={() => runImport(false)} disabled={importBusy} icon={<Upload size={12} />}>本地解析并导入</Btn>
        <Btn size="sm" variant="ghost" onClick={() => runImport(true)} disabled={importBusy || !canChat} icon={importBusy ? <Spinner size={12} /> : <Sparkles size={12} />}>AI 解析（更宽松）</Btn>
      </div>
    </div>
  )

  const pickVideo = (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    if (videoUrl) URL.revokeObjectURL(videoUrl)
    setVideoUrl(URL.createObjectURL(file))
    setVideoName(file.name.replace(/\.[^.]+$/, ''))
    setVideoNotes([])
    setVideoTime(0)
  }

  const stamp = (seconds) => {
    const m = Math.floor(seconds / 60)
    const s = Math.floor(seconds % 60)
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }

  const seek = (seconds) => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = seconds
    video.play().catch(() => {})
  }

  const saveVideoNote = async () => {
    const text = videoNote.trim()
    if (!text || !videoName) { showToast('先播放视频并写一句笔记', 'info'); return }
    const at = stamp(videoTime)
    const record = { at, text, id: `vn_${Date.now().toString(36)}` }
    setVideoNotes((current) => [record, ...current])
    setVideoNote('')
    try {
      await createNote({
        title: `${videoName} · ${at}`,
        folder: '视频笔记',
        content: `---\ntitle: ${videoName} · ${at}\ntags: [视频笔记, 观看]\ncreated: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${videoName} · ${at}\n\n来源视频：${videoName}\n\n${text}\n\n> 打开原视频后跳到 ${at} 复盘。\n`,
      })
      showToast('已写入视频笔记', 'success')
    } catch (err) {
      showToast(err.message || '视频笔记保存失败')
    }
  }

  const saveExternalNote = async () => {
    const text = externalNote.trim()
    if (!externalVideo || !text) { showToast('先选中一个导入的视频并写一句笔记', 'info'); return }
    const rawTime = externalTime.trim()
    if (rawTime && !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(rawTime)) { showToast('时间戳格式应为 mm:ss 或 hh:mm:ss', 'warn'); return }
    const at = rawTime || '00:00'
    try {
      await createNote({
        title: `${externalVideo.title} · ${at}`,
        folder: '视频笔记',
        content: `---\ntitle: ${externalVideo.title} · ${at}\ntags: [视频笔记, 伴学]\ncreated: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${externalVideo.title} · ${at}\n\n来源视频：${externalVideo.sourceUrl || externalVideo.title}\n平台：${externalVideo.platform || '网页'}\n\n${text}\n\n> 回到原视频后跳到 ${at} 复盘。\n`,
      })
      setExternalNote('')
      showToast('已写入视频笔记', 'success')
    } catch (err) {
      showToast(err.message || '视频笔记保存失败')
    }
  }

  const askExternalPlan = () => {
    if (!externalVideo) return
    const chapters = (externalVideo.chapters || []).map((chapter) => `${chapter.start ? `[${chapter.start}] ` : ''}${chapter.title}`).join('\n')
    const questions = (externalVideo.questions || []).map((question, index) => `${index + 1}. ${question}`).join('\n')
    onNavigate?.('chat', {
      prompt: `我正在学视频《${externalVideo.title}》${externalVideo.sourceUrl ? `（${externalVideo.sourceUrl}）` : ''}。\n\n这份伴学计划来自导入时读取的${externalVideo.transcriptAvailable ? '字幕' : '标题与简介（没有字幕，不要假装看过视频）'}：\n\n摘要：${externalVideo.summary || '无'}\n\n章节：\n${chapters || '无'}\n\n检查点：\n${questions || '无'}\n\n请先判断我最可能卡在哪，再按我偏好的讲解习惯讲透一个关键点，并出一道提交答案后才显示解析的检查题。不要编造视频里没有的内容。`,
    })
  }

  const askVideoAi = () => {
    if (!videoName) { showToast('先选择一个本地视频', 'info'); return }
    const at = stamp(videoTime)
    const note = videoNote.trim() || videoNotes[0]?.text || ''
    onNavigate?.('chat', {
      prompt: `我正在看视频《${videoName}》的 ${at}。${note ? `我在这里记下：${note}。` : ''}请先判断这段内容最可能想讲什么，再按我偏好的讲解习惯拆解关键概念，并给我一道提交答案后才显示解析的检查题。不要假装看过视频，只根据我提供的描述推理。`,
    })
  }

  const tabs = [
    { id: 'today', label: '今日', icon: CalendarDays },
    { id: 'week', label: '课程表', icon: Clock3 },
    { id: 'assignments', label: '作业', icon: GraduationCap },
    { id: 'todos', label: '待办', icon: ListTodo },
    { id: 'textbook', label: '课本', icon: BookOpen },
    { id: 'video', label: '观看', icon: Clapperboard },
    { id: 'mastery', label: '掌握度', icon: Target },
    { id: 'import', label: '导入', icon: Upload },
  ]

  return (
    <div className="plan-view">
      <header className="plan-header">
        <div>
          <div className="ui-mono plan-overline">COMPANION PLAN · 伴学计划</div>
          <h1 className="serif-display plan-title">今天要做什么</h1>
          <p className="ui-muted">
            {overdue.length ? `${overdue.length} 个作业已逾期 · ` : ''}
            {todayDue.length} 个今天截止 · {openTodos.length} 项待办 · {todayCourses.length} 节课
            {offline ? ' · 离线模式只保存在浏览器' : ''}
          </p>
        </div>
        <div className="ui-row" style={{ flexWrap: 'wrap' }}>
          <StudyMethodPicker />
          <Btn size="sm" variant="ghost" onClick={() => setImportOpen(true)} icon={<Upload size={12} />}>快速导入</Btn>
          <Btn size="sm" variant="primary" onClick={() => setAssignOpen(true)} icon={<Plus size={12} />}>添加作业</Btn>
        </div>
      </header>

      <div className="plan-tabs">
        {tabs.map((t) => (
          <button key={t.id} type="button" className={`plan-tab${tab === t.id ? ' is-on' : ''}`} onClick={() => setTab(t.id)}>
            <t.icon size={13} /> {t.label}
          </button>
        ))}
      </div>

      <StudyMethodFlow limit={3} />
      <StudyPrescription onNavigate={onNavigate} dueCount={signals?.path?.summary?.due || 0} />

      <LoopStrip current="plan" onNavigate={onNavigate} className="loop-compact" />

      <LessonSession conceptId={sessionConceptId} dismissedSessionId={dismissedSessionId} onClose={(sessionId) => { setDismissedSessionId(sessionId || null); setSessionConceptId(null) }} onStartConcept={(id) => setSessionConceptId(id)} onNavigate={onNavigate} onScheduleReview={scheduleReview} />

      {tab === 'today' && pathSteps.length ? (
        <section className="glass plan-path">
          <div className="plan-card-head">
            <span className="ui-mono plan-path-overline"><Route size={13} /> ADAPTIVE PATH · 下一步学什么</span>
            {pathSummary ? (
              <Tag tone={pathSummary.weak ? 'warn' : pathSummary.due ? 'accent' : 'mastered'}>
                掌握 {pathSummary.mastered}/{pathSummary.topics} · 待复习 {pathSummary.due}
              </Tag>
            ) : null}
          </div>
          <p className="plan-path-lead">依据你的到期卡、遗忘次数和笔记覆盖度自动排出，不需要你提问。</p>
          <div className="plan-path-steps">
            {pathSteps.map((step, i) => (
              <button
                key={step.id || i}
                type="button"
                className={`plan-path-step is-${step.kind || 'step'}`}
                onClick={() => {
                  if (step.action?.payload?.lessonSession && step.action?.payload?.conceptId) setSessionConceptId(step.action.payload.conceptId)
                  else if (step.action?.view) onNavigate?.(step.action.view, step.action.payload || null)
                }}
              >
                <span className="plan-path-index">{i + 1}</span>
                <span className="plan-path-body">
                  <span className="plan-path-title">{step.title}</span>
                  <span className="plan-path-why">{step.why}</span>
                </span>
                <span className="plan-path-cta">{step.action?.label || '继续'}<ArrowRight size={12} /></span>
              </button>
            ))}
          </div>
          {pathTopics.length ? (
            <div className="plan-path-topics">
              {pathTopics.map((t) => (
                <span key={t.name} className="plan-path-topic" title={`${t.total} 张卡 · 遗忘 ${t.lapses} 次`}>
                  <span className="plan-path-topic-name">{t.name}</span>
                  <span className="plan-path-meter"><i style={{ width: `${Math.round((t.mastery || 0) * 100)}%` }} /></span>
                </span>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'today' && renderToday()}
      {tab === 'week' && renderWeek()}
      {tab === 'assignments' && renderAssignments()}
      {tab === 'todos' && (
        <div className="glass plan-panel">
          <div className="plan-card-head">
            <span className="ui-mono">TODOS · 全部待办</span>
            <Tag tone="neutral">{openTodos.length} 未完成 / {doneTodos.length} 已完成</Tag>
          </div>
          <div className="plan-todo-add">
            <input className="ui-input" value={todoText} onChange={(e) => setTodoText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addTodo() }} placeholder="记一件小事，回车添加" />
            <Btn size="sm" variant="primary" onClick={addTodo} icon={<Plus size={12} />}>添加</Btn>
          </div>
          <div className="plan-todo-list">
            {todos.map((t) => (
              <div key={t.id} className={`plan-todo-row${t.done ? ' is-done' : ''}`}>
                <SpringCheck
                  checked={t.done}
                  onChange={() => toggleTodo(t.id)}
                  label={t.text}
                  boxSize={20}
                  boxRadius={7}
                  fontSize={13.5}
                  color="var(--ink-1)"
                  fillColor="var(--accent)"
                  checkColor="#fff"
                />
                {t.due ? <span className={`plan-todo-due${t.due <= todayKey() ? ' is-due' : ''}`}>{t.due.slice(5)}</span> : null}
                <IconBtn label="删除" onClick={() => removeTodo(t.id)}><Trash2 size={12} /></IconBtn>
              </div>
            ))}
            {!todos.length && <div className="ui-muted">还没有待办。</div>}
          </div>
        </div>
      )}
      {tab === 'textbook' && (
        <section className="glass plan-textbook">
          <div className="plan-card-head">
            <span className="ui-mono plan-path-overline"><BookOpen size={13} /> TEXTBOOK · 课本逐章精讲</span>
            <Btn size="sm" variant="primary" onClick={() => setBookOpen(true)} icon={<Upload size={12} />}>导入课本</Btn>
          </div>
          <p className="ui-muted">导入后先拆分章节；点「讲这一章」会把章节原文交给 AI，按你的偏好讲透并出一道提交后才揭示答案的检查题。</p>
          {booksBusy && !books.length ? (
            <div className="ui-row"><Spinner size={14} /> 读取课本中…</div>
          ) : books.length ? (
            <div className="plan-book-list">
              {books.map((book) => (
                <div key={book.id} className={`plan-book${openBook === book.id ? ' is-open' : ''}`}>
                  <button type="button" className="plan-book-head" onClick={() => setOpenBook((current) => current === book.id ? '' : book.id)} aria-expanded={openBook === book.id}>
                    <BookOpen size={15} />
                    <span className="plan-book-title">{book.title}</span>
                    <Tag tone="outline">{book.chapterCount} 章</Tag>
                    {openBook === book.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  {openBook === book.id && (
                    <div className="plan-book-chapters">
                      {book.chapters.map((chapter) => (
                        <div key={chapter.id} className="plan-book-chapter">
                          <div className="plan-book-chapter-text">
                            <b>{chapter.title}</b>
                            <small>{chapter.chars} 字{chapter.concepts?.length ? ` · ${chapter.concepts.slice(0, 3).join(' · ')}` : ''}</small>
                          </div>
                          <div className="ui-row" style={{ gap: 6 }}>
                            <Btn size="sm" variant="ghost" onClick={() => openReader(book, chapter)} disabled={readerBusy}>阅读</Btn>
                            <Btn size="sm" variant="ghost" onClick={() => teachChapter(book, chapter)} disabled={teachingChapter === chapter.id} icon={teachingChapter === chapter.id ? <Spinner size={11} /> : <Sparkles size={11} />}>
                              {teachingChapter === chapter.id ? '准备中…' : '讲这一章'}
                            </Btn>
                          </div>
                        </div>
                      ))}
                      <button type="button" className="plan-book-remove" onClick={() => removeBook(book)} disabled={booksBusy}><Trash2 size={11} /> 删除这本课本</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="plan-book-empty">
              <p>还没有课本。导入 PDF、Word、PPT 或粘贴讲义，系统会按标题拆章。</p>
              <Btn size="sm" variant="primary" onClick={() => setBookOpen(true)} icon={<Plus size={12} />}>导入第一本</Btn>
            </div>
          )}
        </section>
      )}
      {tab === 'video' && (
        <section className="glass plan-video">
          <div className="plan-card-head">
            <span className="ui-mono plan-path-overline"><Clapperboard size={13} /> IMMERSIVE WATCH · 沉浸观看</span>
            <label className="ui-btn ui-btn-ghost ui-btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={12} /> 选择本地视频
              <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={pickVideo} />
            </label>
          </div>
          {importedVideos.length ? (
            <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              <div className="ui-mono">已导入的视频伴学 · {importedVideos.length}</div>
              {importedVideos.map((video) => (
                <button
                  key={video.id}
                  type="button"
                  className={`plan-video-note${externalVideo?.id === video.id ? ' is-on' : ''}`}
                  onClick={() => setExternalVideo(externalVideo?.id === video.id ? null : video)}
                  style={{ textAlign: 'left' }}
                >
                  <span className="ui-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <Clapperboard size={13} />
                    <b>{video.title}</b>
                    <Tag tone={video.transcriptAvailable ? 'mastered' : 'warn'}>{video.transcriptAvailable ? '有字幕' : '无字幕'}</Tag>
                    {video.duration ? <span className="ui-mono">{video.duration}</span> : null}
                  </span>
                  <span className="ui-muted" style={{ fontSize: 12 }}>{video.summary?.slice(0, 120) || '点开查看章节与伴学问题'}</span>
                </button>
              ))}
            </div>
          ) : null}
          {externalVideo ? (
            <div style={{ display: 'grid', gap: 8, padding: 12, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--bg-1)', marginBottom: 12 }}>
              <div className="ui-row" style={{ flexWrap: 'wrap' }}>
                <b>{externalVideo.title}</b>
                {externalVideo.sourceUrl ? <a className="ui-btn ui-btn-ghost ui-btn-sm" href={externalVideo.sourceUrl} target="_blank" rel="noreferrer">打开原视频</a> : null}
                {externalVideo.sourceUrl ? <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('browser', { url: externalVideo.sourceUrl, title: externalVideo.title })} icon={<Compass size={12} />}>在内置浏览器打开</Btn> : null}
                <Btn size="sm" variant="ghost" onClick={askExternalPlan} icon={<Sparkles size={12} />}>就这份计划问 AI</Btn>
              </div>
              <div className="ui-muted" style={{ whiteSpace: 'pre-wrap', fontSize: 12.5 }}>{externalVideo.summary}</div>
              {externalVideo.chapters?.length ? (
                <div>
                  <div className="ui-mono">章节</div>
                  {externalVideo.chapters.map((chapter, index) => (
                    <div key={`ev_ch_${index}`} style={{ fontSize: 12.5 }}>{chapter.start ? `[${chapter.start}] ` : ''}{chapter.title}</div>
                  ))}
                </div>
              ) : null}
              {externalVideo.questions?.length ? (
                <div>
                  <div className="ui-mono">伴学问题</div>
                  {externalVideo.questions.map((question, index) => <div key={`ev_q_${index}`} style={{ fontSize: 12.5 }}>{index + 1}. {question}</div>)}
                </div>
              ) : null}
              {externalVideo.checkpoints?.length ? (
                <div>
                  <div className="ui-mono">检查点</div>
                  {externalVideo.checkpoints.map((checkpoint, index) => (
                    <div key={`ev_cp_${index}`} style={{ fontSize: 12.5 }}>{checkpoint.time ? `[${checkpoint.time}] ` : ''}{checkpoint.question || checkpoint.text}</div>
                  ))}
                </div>
              ) : null}
              <div className="ui-row" style={{ flexWrap: 'wrap' }}>
                <input className="ui-input ui-mono" style={{ width: 90 }} value={externalTime} onChange={(event) => setExternalTime(event.target.value)} placeholder="02:30" aria-label="视频时间戳" />
                <input className="ui-input" style={{ flex: 1, minWidth: 200 }} value={externalNote} onChange={(event) => setExternalNote(event.target.value)} placeholder="这个时间点讲了什么？写一句自己的话" />
                <Btn size="sm" variant="primary" onClick={saveExternalNote} icon={<StickyNote size={12} />}>记入笔记</Btn>
              </div>
              <div className="ui-muted" style={{ fontSize: 12 }}>{externalVideo.transcriptAvailable ? '时间戳来自导入时读取的字幕。' : '没有字幕：请手动填写时间戳；系统不会伪造时间轴。'}</div>
            </div>
          ) : null}
          <p className="ui-muted">视频只在本机播放；在关键位置写下自己的话，或就地问 AI，不会假装看过视频。</p>
          {videoUrl ? (
            <div className="plan-video-body">
              <video
                ref={videoRef}
                src={videoUrl}
                controls
                onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime)}
                className="plan-video-player"
              />
              <div className="ui-row" style={{ flexWrap: 'wrap' }}>
                <span className="ui-mono">{stamp(videoTime)}</span>
                <input className="ui-input" style={{ flex: 1, minWidth: 200 }} value={videoNote} onChange={(event) => setVideoNote(event.target.value)} placeholder="这一刻在讲什么？写一句自己的话" />
                <Btn size="sm" variant="primary" onClick={saveVideoNote} icon={<StickyNote size={12} />}>记入笔记</Btn>
                <Btn size="sm" variant="ghost" onClick={askVideoAi} icon={<Sparkles size={12} />}>问 AI</Btn>
              </div>
              {videoNotes.length ? (
                <div className="plan-video-notes">
                  {videoNotes.map((note) => (
                    <button key={note.id} type="button" onClick={() => seek(Number(note.at.split(':')[0]) * 60 + Number(note.at.split(':')[1]))}>
                      <span className="ui-mono">{note.at}</span>
                      <span>{note.text}</span>
                    </button>
                  ))}
                </div>
              ) : <div className="ui-muted">还没有时间戳笔记；暂停在关键处，写一句再继续。</div>}
            </div>
          ) : (
            <div className="plan-book-empty">
              <p>选择 mp4 / webm / mov 文件开始。适合网课、讲座与实验录像。</p>
              <label className="ui-btn ui-btn-primary ui-btn-sm" style={{ cursor: 'pointer' }}>
                <Plus size={12} /> 导入视频
                <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={pickVideo} />
              </label>
            </div>
          )}
        </section>
      )}
      {tab === 'mastery' && <MasteryPanel mastery={plan?.mastery} cards={cards.items} onSave={saveMastery} onStartSession={(id) => setSessionConceptId(id)} />}
      {tab === 'import' && renderImport()}

      <Modal open={courseOpen} onClose={() => setCourseOpen(false)} title="添加课程" subtitle="课程只用于今日节奏与课程表，不会上传到任何第三方。" footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setCourseOpen(false)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={addCourse}>保存</Btn>
        </>
      )}>
        <div className="ui-stack">
          <div className="ui-field"><span className="ui-field-label">课程名</span><input className="ui-input" value={courseDraft.name} onChange={(e) => setCourseDraft({ ...courseDraft, name: e.target.value })} placeholder="高等数学" autoFocus /></div>
          <div className="form-grid">
            <div className="ui-field"><span className="ui-field-label">星期</span><select className="ui-select" value={courseDraft.weekday} onChange={(e) => setCourseDraft({ ...courseDraft, weekday: Number(e.target.value) })}>{WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}</select></div>
            <div className="ui-field"><span className="ui-field-label">周次（可选）</span><input className="ui-input" value={courseDraft.weeks} onChange={(e) => setCourseDraft({ ...courseDraft, weeks: e.target.value })} placeholder="1-16 周" /></div>
            <div className="ui-field"><span className="ui-field-label">开始</span><input className="ui-input" type="time" value={courseDraft.start} onChange={(e) => setCourseDraft({ ...courseDraft, start: e.target.value })} /></div>
            <div className="ui-field"><span className="ui-field-label">结束</span><input className="ui-input" type="time" value={courseDraft.end} onChange={(e) => setCourseDraft({ ...courseDraft, end: e.target.value })} /></div>
            <div className="ui-field"><span className="ui-field-label">地点</span><input className="ui-input" value={courseDraft.location} onChange={(e) => setCourseDraft({ ...courseDraft, location: e.target.value })} placeholder="A101" /></div>
            <div className="ui-field"><span className="ui-field-label">教师（可选）</span><input className="ui-input" value={courseDraft.teacher} onChange={(e) => setCourseDraft({ ...courseDraft, teacher: e.target.value })} /></div>
          </div>
        </div>
      </Modal>

      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="添加作业" subtitle="截止日期用于提醒；没有截止日期也可以记录。" footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setAssignOpen(false)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={addAssignment}>保存</Btn>
        </>
      )}>
        <div className="ui-stack">
          <div className="ui-field"><span className="ui-field-label">标题</span><input className="ui-input" value={assignDraft.title} onChange={(e) => setAssignDraft({ ...assignDraft, title: e.target.value })} placeholder="第三章习题 1-12" autoFocus /></div>
          <div className="form-grid">
            <div className="ui-field"><span className="ui-field-label">课程</span><input className="ui-input" value={assignDraft.course} onChange={(e) => setAssignDraft({ ...assignDraft, course: e.target.value })} placeholder="高等数学" /></div>
            <div className="ui-field"><span className="ui-field-label">截止日期</span><input className="ui-input" type="date" value={assignDraft.due} onChange={(e) => setAssignDraft({ ...assignDraft, due: e.target.value })} /></div>
          </div>
          <div className="ui-field"><span className="ui-field-label">备注</span><textarea className="ui-textarea" rows={3} value={assignDraft.note} onChange={(e) => setAssignDraft({ ...assignDraft, note: e.target.value })} placeholder="提交方式、页数、需要注意的点" /></div>
        </div>
      </Modal>

      <Modal open={importOpen} onClose={() => { setImportOpen(false); setImportPreview(null); setImportStatuses([]) }} title="快速导入清单" subtitle="文件只在本机解析；链接只抓取公网页面标题与正文；AI 解析更适合杂乱文本。" width={680} footer={(
        importPreview ? (
          <>
            <Btn size="sm" variant="ghost" onClick={() => setImportPreview(null)}>返回修改文本</Btn>
            <Btn size="sm" variant="primary" onClick={confirmImport} disabled={importBusy || !importPreview.length} icon={importBusy ? <Spinner size={12} /> : <Upload size={12} />}>确认导入 {importPreview.length} 条</Btn>
          </>
        ) : (
          <>
            <Btn size="sm" variant="ghost" onClick={() => setImportOpen(false)}>取消</Btn>
            <Btn size="sm" variant="ghost" onClick={() => runImport(true)} disabled={importBusy || !canChat}>AI 解析</Btn>
            <Btn size="sm" variant="primary" onClick={() => runImport(false)} disabled={importBusy} icon={importBusy ? <Spinner size={12} /> : <Upload size={12} />}>识别条目</Btn>
          </>
        )
      )}>
        {importPreview ? (
          <div className="plan-import-preview">
            <p className="ui-muted">这些是识别结果，可以直接修改标题、课程、截止日、备注与来源链接，再确认写入。确认前不会写入任何数据。</p>
            {renderImportSkipped()}
            {renderImportStatuses()}
            {importPreview.filter((item) => item.videoPlan).map((item) => {
              const video = item.videoPlan
              return (
                <div key={`video_${item.key}`} style={{ display: 'grid', gap: 6, padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--bg-1)' }}>
                  <div className="ui-row" style={{ flexWrap: 'wrap' }}>
                    <Clapperboard size={14} />
                    <b>{video.title}</b>
                    <Tag tone={video.transcriptAvailable ? 'mastered' : 'warn'}>{video.transcriptAvailable ? '已读取字幕' : '无字幕 · 不含时间戳'}</Tag>
                    {video.duration ? <span className="ui-mono">{video.duration}</span> : null}
                  </div>
                  <div className="ui-muted" style={{ whiteSpace: 'pre-wrap' }}>{video.summary}</div>
                  {video.chapters?.length ? (
                    <div>
                      <div className="ui-mono">章节</div>
                      {video.chapters.map((chapter, index) => (
                        <div key={`${item.key}_ch_${index}`} style={{ fontSize: 12.5 }}>{chapter.start ? `[${chapter.start}] ` : ''}{chapter.title}</div>
                      ))}
                    </div>
                  ) : null}
                  {video.checkpoints?.length ? (
                    <div>
                      <div className="ui-mono">检查点</div>
                      {video.checkpoints.map((checkpoint, index) => (
                        <div key={`${item.key}_cp_${index}`} style={{ fontSize: 12.5 }}>{checkpoint.time ? `[${checkpoint.time}] ` : ''}{checkpoint.question}</div>
                      ))}
                    </div>
                  ) : null}
                  {video.questions?.length ? (
                    <div>
                      <div className="ui-mono">伴学问题</div>
                      {video.questions.map((question, index) => <div key={`${item.key}_q_${index}`} style={{ fontSize: 12.5 }}>{index + 1}. {question}</div>)}
                    </div>
                  ) : null}
                  <div className="ui-muted" style={{ fontSize: 12 }}>确认后会写入「视频伴学」笔记，并把观看任务加入计划。</div>
                </div>
              )
            })}
            {importPreview.map((item) => {
              const title = item.kind === 'course' ? (item.name || '') : item.kind === 'assignment' ? (item.title || '') : (item.text || '')
              const setTitle = (value) => updatePreview(item.key, item.kind === 'course' ? { name: value } : item.kind === 'assignment' ? { title: value } : { text: value })
              return (
                <div key={item.key} className="plan-import-row">
                  <div className="plan-import-row-head">
                    <Tag tone="outline">{item.kind === 'course' ? '课程' : item.kind === 'assignment' ? '作业' : '待办'}</Tag>
                    <input className="ui-input" value={title} onChange={(event) => setTitle(event.target.value)} aria-label="条目标题" />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Tag tone="outline" title={item.sourceName || item.sourceUrl || ''}>{item.sourceType === 'file' ? '文件' : item.sourceType === 'url' ? '链接' : '文本'}</Tag>
                      {item.partial ? <Tag tone="warn" title={item.error || item.hint || '无法读取正文，已按文件名或标题生成，请补充细节'}>部分识别</Tag> : null}
                    </div>
                    <IconBtn label="移除这一条" onClick={() => removePreview(item.key)}><X size={12} /></IconBtn>
                  </div>
                  <div className="plan-import-row-fields">
                    {item.kind === 'course' ? (
                      <>
                        <input className="ui-input" value={item.start || ''} onChange={(event) => updatePreview(item.key, { start: event.target.value })} placeholder="开始 08:00" aria-label="开始时间" />
                        <input className="ui-input" value={item.end || ''} onChange={(event) => updatePreview(item.key, { end: event.target.value })} placeholder="结束 09:40" aria-label="结束时间" />
                      </>
                    ) : (
                      <>
                        {item.kind === 'assignment' ? (
                          <input className="ui-input" value={item.course || ''} onChange={(event) => updatePreview(item.key, { course: event.target.value })} placeholder="课程" aria-label="课程" />
                        ) : null}
                        <input className="ui-input" value={item.due || ''} onChange={(event) => updatePreview(item.key, { due: event.target.value })} placeholder="截止 2026-11-30" aria-label="截止日期" />
                        {item.kind === 'assignment' ? (
                          <input className="ui-input" value={item.note || ''} onChange={(event) => updatePreview(item.key, { note: event.target.value })} placeholder="备注" aria-label="备注" maxLength={600} />
                        ) : null}
                        <input className="ui-input" value={item.sourceUrl || ''} onChange={(event) => updatePreview(item.key, { sourceUrl: event.target.value })} placeholder="来源链接（可选）" aria-label="来源链接" maxLength={600} />
                      </>
                    )}
                  </div>
                  {item.partial && (item.error || item.hint) ? (
                    <div className="ui-muted" style={{ paddingLeft: 62, fontSize: 12 }}>{item.error || item.hint}</div>
                  ) : null}
                </div>
              )
            })}
            {!importPreview.length ? <div className="ui-muted">所有条目都已移除，返回修改文本或取消。</div> : null}
          </div>
        ) : (
        <div className="ui-stack">
          <p className="ui-muted">支持任意文件：PDF / Word / PPT / EPUB / Excel / CSV / 图片 OCR / 字幕 / ZIP 目录 / 音视频元数据；未知格式先按 UTF-8 文本读取，仍读不出内容时保留为 partial 待办。B 站与 YouTube 链接由服务端代理读取标题、简介、分P、时长与公开字幕；没有字幕时明确降级为不含时间戳的伴学框架。单文件上限 12MB。</p>
          <div
            className="ui-stack"
            style={{ gap: 8, padding: 10, border: `1px dashed ${importDrag ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 12, background: 'var(--bg-1)' }}
            onDragOver={(event) => { event.preventDefault(); if (!importDrag) setImportDrag(true) }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setImportDrag(false) }}
            onDrop={dropImportFiles}
          >
            <div className="ui-row" style={{ flexWrap: 'wrap' }}>
              <label className="ui-btn ui-btn-ghost ui-btn-sm" style={{ cursor: 'pointer' }}>
                <Upload size={12} /> 选择或拖入文件（最多 {MAX_IMPORT_FILES} 个）
                <input type="file" multiple hidden onChange={importFile} disabled={importBusy} />
              </label>
              <span className="ui-muted">图片 OCR 最多 60 页；文件只在本机解析，无法识别的格式不会直接丢弃。</span>
            </div>
            {importFiles.length ? (
              <div className="ui-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {importFiles.map((file, index) => (
                  <span key={`${file.name}_${file.size}_${index}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', border: '1px solid var(--line)', borderRadius: 999, background: 'var(--bg-2)', fontSize: 12 }}>
                    <Upload size={10} /> {file.name}
                    <button
                      type="button"
                      onClick={() => removeImportFile(index)}
                      aria-label={`移除 ${file.name}`}
                      style={{ display: 'flex', padding: 0, border: 0, background: 'none', color: 'inherit', cursor: 'pointer' }}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <span className="ui-muted" style={{ fontSize: 12 }}>把文件拖到这里也可以；选好后点「识别条目」或「AI 解析」；未知扩展名会尝试按文本读取。</span>
            )}
          </div>
          {renderImportSkipped()}
          {renderImportStatuses()}
          <textarea className="ui-textarea" rows={8} value={importText} onChange={(e) => setImportText(e.target.value)} placeholder={'周一 08:00-09:40 高等数学 @A101\n作业：实验报告 截止 2026-11-28 课程：物理\n待办：整理错题本'} autoFocus />
          <div className="ui-field">
            <span className="ui-field-label">链接（可选，一行一个，单次最多 5 条；重复链接会自动跳过）</span>
            <textarea className="ui-textarea" rows={3} value={importUrls} onChange={(e) => setImportUrls(e.target.value)} placeholder={'https://www.bilibili.com/video/BV...\nhttps://www.youtube.com/watch?v=...\nhttps://example.com/course/syllabus'} />
          </div>
        </div>
        )}
      </Modal>

      <Modal open={Boolean(reader)} onClose={() => setReader(null)} title={reader ? `${reader.book.title} · ${reader.chapter.title}` : '阅读'} subtitle="纸页排版；读到卡点可以直接让 AI 讲或出题。" width={780} footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setReader(null)}>关闭</Btn>
          <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('chat', { prompt: `我在读《${reader?.book?.title}》的「${reader?.chapter?.title}」。请先判断我可能卡在哪，再按我偏好的方式讲透这一段，并出一道提交后才显示解析的题。\n\n${String(reader?.chapter?.body || '').slice(0, 4000)}` })} disabled={!reader}>让 AI 讲</Btn>
          <Btn size="sm" variant="primary" onClick={() => onNavigate?.('chat', { prompt: `请只针对《${reader?.book?.title}》「${reader?.chapter?.title}」出 3 道由浅入深的检查题，先不给答案；我提交后再逐题解析。\n\n${String(reader?.chapter?.body || '').slice(0, 3000)}` })} disabled={!reader} icon={<Sparkles size={12} />}>就这段出题</Btn>
        </>
      )}>
        {reader ? (
          <article className="plan-reader">
            <div className="plan-reader-meta ui-mono">{reader.chapter.chars} 字 · {reader.chapter.concepts?.join(' · ')}</div>
            <div className="plan-reader-body">{String(reader.chapter.body || '').split(/\n{2,}/).map((para, index) => <p key={index}>{para}</p>)}</div>
          </article>
        ) : null}
      </Modal>

      <Modal open={bookOpen} onClose={() => setBookOpen(false)} title="导入课本" subtitle="文件只在本机解析；章节与概念由本地规则拆分，讲解时才调用模型。" width={680} footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setBookOpen(false)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={submitBook} disabled={booksBusy || bookText.trim().length < 200} icon={booksBusy ? <Spinner size={12} /> : <BookOpen size={12} />}>{booksBusy ? '导入中…' : '拆分章节'}</Btn>
        </>
      )}>
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">课本名称</span>
            <input className="ui-input" value={bookTitle} onChange={(event) => setBookTitle(event.target.value)} placeholder="例如：高等数学（上册）" maxLength={160} />
          </div>
          <div className="ui-row">
            <label className="ui-btn ui-btn-ghost ui-btn-sm" style={{ cursor: 'pointer' }}>
              {bookFileBusy ? <Spinner size={12} /> : <Upload size={12} />} {bookFileBusy ? '解析中…' : '选择 PDF / Word / PPT / 图片'}
              <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf,.docx,.pptx" multiple hidden onChange={ingestBookFile} disabled={bookFileBusy} />
            </label>
            <span className="ui-muted">也可以直接粘贴带 # 标题的 Markdown。</span>
          </div>
          <textarea className="ui-textarea" rows={12} value={bookText} onChange={(event) => setBookText(event.target.value)} placeholder={'# 第一章 极限\n\n正文…\n\n## 1.1 数列\n\n正文…'} />
        </div>
      </Modal>

      <Modal open={checkinOpen} onClose={() => setCheckinOpen(false)} title="今天学得怎么样" subtitle="打卡只记录状态，不做连续天数考核。" footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setCheckinOpen(false)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={saveCheckin}>打卡</Btn>
        </>
      )}>
        <div className="ui-stack">
          <div className="plan-mood-row">
            {MOODS.map((m) => (
              <button key={m.key} type="button" className={`plan-mood${checkin.mood === m.key ? ' is-on' : ''}`} onClick={() => setCheckin({ ...checkin, mood: m.key })}>{m.label}</button>
            ))}
          </div>
          <div className="ui-field"><span className="ui-field-label">一句话（可选）</span><textarea className="ui-textarea" rows={3} value={checkin.note} onChange={(e) => setCheckin({ ...checkin, note: e.target.value })} placeholder="今天卡在哪里，或者有什么进展" /></div>
        </div>
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}