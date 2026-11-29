import React, { useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { AlertTriangle, Check, Loader2, Sparkles, Wand2 } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn } from '../../components/ui/ui.jsx'
import { getJson } from '../../lib/api.js'
import { useApp } from '../../lib/app-context.jsx'
import { addCard, addInspiration, loadContent, saveContent } from './content.js'

const SYSTEM = [
  '你是记忆宫殿（method of loci）设计师。把材料变成能“走进去”的房间，而不是章节摘要。',
  '规则：',
  '1. 每个房间只放一个概念簇；房间名必须具体、能在脑中形成画面（例如“漏水的桶”而不是“第二章”）。',
  '2. 每个房间给一个可视化画面（画面里有什么、发生什么），再给 2–3 个可检验的要点。',
  '3. 卡片必须是主动回忆：正面是问题/场景，背面是答案；不要抄整段。',
  '4. 不编造材料里没有的事实；材料不足时明确写“需要补充”。',
  '只输出 JSON，不要代码块。结构：',
  '{"palace":{"title":"宫殿名","why":"为什么这样分房间"},"rooms":[{',
  '"title":"房间名","image":"脑中的画面（80字内）","summary":"一句话",',
  '"markdown":"# 房间名\\n\\n## 画面\\n...\\n\\n## 要点\\n...\\n\\n## 怎么用\\n...",',
  '"cards":[{"type":"excerpt|thought|mistake","quote":"正面问题","note":"背面答案","answer":"错题时给正确答案"}],',
  '"inspirations":[{"title":"灵感标题","body":"一个可以继续追的问题"}]}]}',
].join('\n')

const FALLBACK_ROOMS = [
  { suffix: '入口', image: '你站在门口，手里拿着一张只写了问题的小卡片', focus: '先弄清要解决什么' },
  { suffix: '工作台', image: '桌上摊着材料，旁边只有三样工具', focus: '把材料拆成可操作的步骤' },
  { suffix: '试错间', image: '墙上贴着做错的版本，红笔圈出关键一步', focus: '找到最容易错的那一步' },
  { suffix: '出口', image: '门外的路牌写着“换一个场景再试一次”', focus: '把方法迁移到新问题' },
]

function safeJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(raw) } catch { /* ignore */ }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)) } catch { /* ignore */ }
  }
  return null
}

function clean(value, max = 4000) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
}

function normalizePlan(raw, topic) {
  const palace = raw?.palace && typeof raw.palace === 'object' ? raw.palace : {}
  const rooms = (Array.isArray(raw?.rooms) ? raw.rooms : [])
    .filter((room) => room && (room.title || room.markdown))
    .slice(0, 6)
    .map((room, index) => ({
      title: clean(room.title, 60) || `${topic} · 房间 ${index + 1}`,
      image: clean(room.image, 200),
      summary: clean(room.summary, 300),
      markdown: clean(room.markdown, 8000) || `# ${clean(room.title, 60) || topic}\n\n## 画面\n${clean(room.image, 200)}\n\n## 要点\n${clean(room.summary, 300)}`,
      cards: (Array.isArray(room.cards) ? room.cards : []).filter((card) => card && (card.quote || card.note)).slice(0, 5).map((card) => ({
        type: ['excerpt', 'thought', 'mistake'].includes(card.type) ? card.type : 'thought',
        quote: clean(card.quote || card.note, 800),
        note: clean(card.note || card.quote, 1200),
        answer: clean(card.answer, 1200),
      })),
      inspirations: (Array.isArray(room.inspirations) ? room.inspirations : []).filter((item) => item && (item.title || item.body)).slice(0, 3).map((item) => ({
        title: clean(item.title, 100) || '未命名灵感',
        body: clean(item.body, 1600),
      })),
    }))
  return {
    title: clean(palace.title, 60) || topic,
    why: clean(palace.why, 300),
    rooms,
  }
}

function fallbackPlan(topic, source) {
  const basis = clean(source, 1200) || topic
  return {
    title: topic,
    why: '模型不可用，按位置记忆法的四个固定位置先搭一个可编辑骨架：入口 → 工作台 → 试错间 → 出口。',
    rooms: FALLBACK_ROOMS.map((room, index) => ({
      title: `${topic} · ${room.suffix}`,
      image: room.image,
      summary: `${room.focus}：${basis.slice(0, 160)}`,
      markdown: `# ${topic} · ${room.suffix}\n\n## 画面\n${room.image}\n\n## 要点\n- ${room.focus}\n- 材料依据：${basis.slice(0, 300)}\n\n## 怎么用\n1. 先闭眼把画面走一遍。\n2. 遮住要点，用自己的话复述。\n3. 卡住的地方，回到上一间房补一张卡。`,
      cards: [{ type: 'thought', quote: `${topic}：第 ${index + 1} 间房要解决什么？`, note: room.focus, answer: '' }],
      inspirations: index === 0 ? [{ title: `关于「${topic}」还缺什么`, body: '把材料里没讲清、但你需要用到的前提列出来，下一轮补进宫殿。' }] : [],
    })),
  }
}

export default function PalaceForge({ open, onClose, onDone }) {
  const { notes = [], canChat, activeProfile, createNote, refreshVault } = useApp()
  const reduce = useReducedMotion()
  const [topic, setTopic] = useState('')
  const [sourcePath, setSourcePath] = useState('')
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('idle')
  const [roomCount, setRoomCount] = useState(0)
  const [created, setCreated] = useState([])
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const runRef = useRef(0)

  const noteOptions = useMemo(
    () => (Array.isArray(notes) ? notes.filter((item) => item?.path).slice(0, 80) : []),
    [notes],
  )

  const reset = () => {
    if (busy) return
    setPhase('idle')
    setCreated([])
    setError('')
    setNote('')
    setRoomCount(0)
  }

  const forge = async () => {
    const value = topic.trim() || (sourcePath ? (noteOptions.find((item) => item.path === sourcePath)?.title || '').trim() : '')
    if (!value) { setError('先写一个主题，或选一篇笔记。'); return }
    if (busy) return
    const token = runRef.current + 1
    runRef.current = token
    setBusy(true)
    setPhase('planning')
    setError('')
    setCreated([])
    const sourceNote = sourcePath ? (noteOptions.find((item) => item.path === sourcePath) || null) : null
    const sourceText = clean(sourceNote?.content || sourceNote?.body || '', 5000)
    setNote(sourceText ? `以《${sourceNote.title || sourceNote.name}》为材料` : `主题：${value}`)
    let plan = null
    if (canChat) {
      try {
        const data = await getJson({
          system: SYSTEM,
          messages: [{
            role: 'user',
            content: [
              `主题：${value}`,
              sourceText ? `材料节选：\n${sourceText}` : '没有现成材料；请只基于这个主题设计一个入门宫殿，并在材料不足处明确标注“需要补充”。',
              '房间数量 4–5 个。',
            ].join('\n\n'),
          }],
          profileId: activeProfile?.id,
          temperature: 0.5,
          maxTokens: 3200,
          task: 'json',
        })
        plan = safeJson(data?.text || data?.message || data)
      } catch {
        plan = null
      }
    }
    if (runRef.current !== token) return
    const normalized = plan ? normalizePlan(plan, value) : fallbackPlan(value, sourceText)
    if (!normalized.rooms.length) {
      setError('没有生成可用房间，请换一个主题或补充材料。')
      setPhase('error')
      setBusy(false)
      return
    }
    setRoomCount(normalized.rooms.length)
    setPhase('writing')
    let content = loadContent()
    const made = []
    try {
      for (const room of normalized.rooms) {
        if (runRef.current !== token) return
        const folder = `知栖宫殿/${normalized.title}`.replace(/[\\:*?"<>|]/g, '-').slice(0, 80)
        const result = await createNote({
          title: room.title,
          folder,
          content: room.markdown,
        })
        const path = String(result?.path || `${folder}/${room.title}.md`)
        const cellId = `note:${path}`
        for (const card of room.cards) {
          content = addCard(content, cellId, card).content
        }
        for (const inspiration of room.inspirations) {
          content = addInspiration(content, cellId, inspiration).content
        }
        made.push({ title: room.title, path, image: room.image, cards: room.cards.length })
        setCreated([...made])
      }
      saveContent(content)
      window.dispatchEvent(new Event('coisle:palace-refresh'))
      await refreshVault?.()
      if (runRef.current !== token) return
      setPhase('done')
      onDone?.(made)
    } catch (err) {
      if (runRef.current !== token) return
      setError(err?.message || '写入宫殿失败；已创建的房间仍会保留。')
      setPhase('error')
    } finally {
      if (runRef.current === token) setBusy(false)
    }
  }

  const stepIndex = phase === 'planning' ? 0 : phase === 'writing' ? 1 : phase === 'done' ? 2 : -1

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onClose?.() }}
      title="生成一座宫殿"
      subtitle="把主题或一篇笔记，变成可以走进去的房间、卡片和灵感。先写进「知栖宫殿」文件夹，你随时可以改。"
      width={700}
      footer={(
        <>
          {phase === 'done' ? (
            <Btn variant="ghost" size="sm" onClick={reset} icon={<Wand2 size={12} />}>再生成一座</Btn>
          ) : null}
          <Btn variant="ghost" size="sm" onClick={onClose} disabled={busy}>关闭</Btn>
          <Btn
            variant="primary"
            size="sm"
            onClick={forge}
            disabled={busy || (!topic.trim() && !sourcePath)}
            icon={busy ? <Loader2 size={12} className="ui-spin" /> : <Sparkles size={12} />}
          >
            {busy ? (phase === 'writing' ? `写房间 ${created.length}/${roomCount || '…'}` : '设计中…') : '开始生成'}
          </Btn>
        </>
      )}
    >
      <div className="palace-forge">
        <div className="palace-forge-field">
          <label htmlFor="palace-forge-topic">主题</label>
          <input
            id="palace-forge-topic"
            className="ui-input"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="例如：贝叶斯定理 / 中国 PM2.5 暴露 / 中级微观的规模报酬"
            disabled={busy}
          />
        </div>
        <div className="palace-forge-field">
          <label htmlFor="palace-forge-source">材料（可选）</label>
          <select
            id="palace-forge-source"
            className="ui-select"
            value={sourcePath}
            onChange={(event) => setSourcePath(event.target.value)}
            disabled={busy}
          >
            <option value="">不选，只按主题生成</option>
            {noteOptions.map((item) => (
              <option key={item.path} value={item.path}>{item.title || item.name || item.path}</option>
            ))}
          </select>
        </div>

        <ol className="palace-forge-steps" aria-live="polite">
          {['拆成房间', '写成笔记 + 卡片', '可以走进去'].map((label, index) => (
            <li key={label} className={index < stepIndex ? 'is-done' : index === stepIndex ? 'is-on' : ''}>
              <span>{index < stepIndex ? <Check size={10} /> : index + 1}</span>{label}
            </li>
          ))}
        </ol>

        {phase === 'writing' || phase === 'done' ? (
          <div className="palace-forge-rooms">
            {created.map((room) => (
              <motion.div
                key={room.path}
                className="palace-forge-room"
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              >
                <b>{room.title}</b>
                <span>{room.image || room.path}</span>
                <em>{room.cards} 张卡</em>
              </motion.div>
            ))}
            {phase === 'writing' && created.length < roomCount ? (
              <div className="palace-forge-room is-pending"><Loader2 size={12} className="ui-spin" /> 正在布置下一间…</div>
            ) : null}
          </div>
        ) : null}

        {phase === 'done' ? (
          <div className="palace-forge-done">
            <Check size={14} /> 已生成 {created.length} 间房，写进「知栖宫殿」文件夹。回到宫殿点任意格子开始。
          </div>
        ) : null}

        {error ? <div className="palace-forge-error"><AlertTriangle size={13} /> {error}</div> : null}
        {!canChat && phase === 'idle' ? (
          <p className="palace-forge-hint">当前没有可用模型：仍会按位置记忆法搭一个四房间骨架，之后再让 AI 补内容。</p>
        ) : null}
        <p className="palace-forge-hint">{note || '房间名会尽量具体到能在脑中形成画面；卡片只做主动回忆，不抄整段。'}</p>
      </div>
    </Modal>
  )
}