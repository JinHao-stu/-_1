import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  AlertCircle, Archive, ArchiveRestore, BookOpen, Bookmark, Brain, Check, Compass, Copy, FileDown, GraduationCap, Highlighter, History, Layers, Lightbulb, Link2, MessageSquare, MessageSquarePlus, MoonStar, MoreHorizontal, PanelLeft, PanelRight, Plus, Search, Settings, Share2, Sprout, Stethoscope, StickyNote, Target, Timer, Trash2, Users, X,
} from 'lucide-react'
import Composer from './Composer.jsx'
import ChatHome from './ChatHome.jsx'
import SideAI from './SideAI.jsx'
import ResearchPanel from './ResearchPanel.jsx'
import LabCard from '../../components/labs/LabCard.jsx'
import { parseLabSpec } from '../../components/labs/InteractiveLab.jsx'
import { getBuiltinLab, pickBuiltinLab, pickLabForText } from '../../components/labs/registry.js'
import PlanCard, { parsePlanBlock } from '../../components/chat/PlanCard.jsx'
import LiteratureCard from '../../components/chat/LiteratureCard.jsx'
import SedimentCard from '../../components/chat/SedimentCard.jsx'
import { focusTimer } from '../../lib/focus-timer.js'
import { exportDoc, exportMarkdown, exportPdf } from '../../lib/exporters.js'
import { uploadGeneratedDocument } from '../../lib/assets.js'
import { loadHistory } from '../../lib/browser.js'
import { collabIdFromLocation, collabLink, createCollabRoom, getCollabRoom, postCollabMessage } from '../../lib/collab.js'
import { eventQueue, logEvent } from '../../lib/event-log.js'
import { summarizeThread } from '../../../../functions/context-engine.mjs'
import { buildLearnerState, learnerStatePrompt } from '../../../../functions/learner-state.mjs'
import { flagOn } from '../../lib/runtime-flags.js'
import { chooseStance, decide, listen, proposeMoves, rankMoves, readLearnerState } from '../../lib/director.js'
import { parseUiDocument } from '../../lib/ui-protocol.js'
import { readBudgetTier } from '../../lib/budget.js'
import { readLessonArc, responseModePlan } from '../../lib/response-mode.js'
import UiDocument from '../../components/ui/UiDocument.jsx'
import { buildPersona, loadProfileSettings, personaPrompt } from '../../components/personalization.js'
import { studyMethodPrompt } from '../../lib/learning-methods.js'
import { streamChatWithReasoning } from '../../components/chat/chat-stream.js'
import Markdown from '../../lib/markdown.jsx'
import { useApp } from '../../lib/app-context.jsx'
import { useSession } from '../../lib/session-context.jsx'
import { STAGE_LABEL } from '../../lib/session-spine.js'
import {
  buildSystem, buildSystemBounded, parseCardsBlock, parseToolBlocks, searchNotes, searchExperiences, extractUrls,
  profileLabel, MODES, runJsonTask, detectToolIntents, detectDepthIntent, needsWebLookup, buildWebContextBlock,
  routeFromDecision,
  webQueryOf, wantsSkillDiscovery, parseSuggestionLines, shouldSuggestTeam, suggestionPrompt, REWRITE_TASKS,
} from '../../lib/ai.js'
import { checkEvidence, createAssessment, importNotesApi, verifyAdversarial, webSearchApi, discoverSkillsApi, createSeedApi, api, getJson } from '../../lib/api.js'
import SourcesCard from '../../components/agent/SourcesCard.jsx'
import SkillCandidateCard from '../../components/agent/SkillCandidateCard.jsx'
import KnowledgeChips from '../../components/agent/KnowledgeChips.jsx'
import FocusBar from '../../components/agent/FocusBar.jsx'
import '../../components/agent/agent.css'
import Reasoning from '../../components/ai/Reasoning.jsx'
import { buildTraceSteps } from '../../components/ai/trace-model.js'
import MessageActions from '../../components/ai/MessageActions.jsx'
import SelectionToolbar from '../../components/ai/SelectionToolbar.jsx'
import AnnotationsDialog from '../../components/ai/AnnotationsDialog.jsx'
import { addAnnotation, useAnnotations } from '../../components/ai/annotations.js'
import SuggestionCard from '../../components/ai/SuggestionCard.jsx'
import CommandPalette from '../../components/ai/CommandPalette.jsx'
import {
  CommandPalette as GlobalSearchPalette,
  SpringyInput, DateRange, ExpandCard, StorageMeter, StatCard, DynamicMenu,
  SpringDropdown, CheckboxList, WheelPicker, FocusMode, ParallaxTicket, MarkerQuote,
  UndoButton, LoadingSuccess, InvitePeople, PasswordStrength, NotificationStack, BoardingPass,
  ThinkingSphere, ToolApproval,
} from '../../components/motion-kit/index.js'
import { readReasoningEffort, useChatStyle, useReasoningEffort, writeChatStyle } from '../../components/ai/chat-prefs.js'
import { extractEvidenceClaims } from '../../lib/evidence-claims.js'
import { searchResearch, buildContextBlock } from '../../lib/research.js'
import { buildConversationContext, buildMentionTask, prepareMentionRoute } from '../../lib/mentions.js'
import { buildFailedAssistantMessage } from '../../lib/chat-output.js'
import { createMessageStore, createStreamBatcher, createThreadCoordinator } from '../../lib/chat-concurrency.js'
import { readScoped, removeScoped, writeScoped } from '../../lib/owner-scope.js'
import { RunCard } from '../teams/TeamsView.jsx'
import SandboxFrame from '../../components/labs/SandboxFrame.jsx'
import PlotBlock from '../../components/ui/blocks/PlotBlock.jsx'
import QuizCard from './cards/QuizCard.jsx'
import GradedProbeCard from '../../components/GradedProbeCard.jsx'
import { Btn, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import Modal from '../../components/ui/Modal.jsx'
import EvidenceDrawer from '../../components/ui/EvidenceDrawer.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import AnimatedList from '../../components/bits/comp/AnimatedList.jsx'
import RefineFrame from '../../components/bits/micro/RefineFrame.jsx'
import LessonSession from '../../components/LessonSession.jsx'
import DustDelete from '../../motion/DustDelete.jsx'
import { buildMasteryLessonContext } from '../../lib/mastery.js'
import { useToast } from '../shared.js'
import { buildShareUrl } from '../../lib/share-link.js'
import { dueLabel, isDue } from '../../lib/srs.js'
import '../../styles/chat-tools.css'

const STANCE_PROMPTS = {
  encourage: '用户提出了自己的想法。先用一句话肯定其中最有价值的部分（具体到哪一点），再展开；不要泛泛夸奖。',
  probe: '先问一个能改变下一步的关键问题（本轮最多一个），不要连续追问；问完就停。',
  pushback: '用户的想法里有绝对化或可疑前提。先指出一个反例或边界，再给建设性的替代；对事不对人。',
  uncertain: '证据不足时明确说不确定，并给出核验路径；不要为了顺从而编造。',
  support: '用户可能受挫、回避或连续答错。先用一句人话接住情绪，不评判；然后只给两个选择：做一个 2 分钟就能完成的最小动作，或者先休息一下。不要讲大道理，也不要继续堆内容。',
  acknowledge: '用户指出你错了。先接受并修正，不要辩解；修正后再继续。',
}
const STANCE_LABELS = { encourage: '鼓励', probe: '追问', pushback: '反驳', uncertain: '承认不确定', support: '陪伴', acknowledge: '接受纠正' }
const MOVE_LABELS = { explain: '讲解', ask: '提问', research: '检索', simulate: '实验', quiz: '测验', note: '记笔记', capture_seed: '记下想法', retrieve: '补先修', plan: '排计划', rest: '先休息 / 最小一步' }

const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

const ARCHIVE_KEY = 'coisle.chat.archived.v1'
const SIDE_COLLAPSE_KEY = 'coisle.chat.sideCollapsed.v1'
const DRAFT_PREFIX = 'coisle.chat.draft.v1.'

const readArchived = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(ARCHIVE_KEY) || '[]')
    return Array.isArray(raw) ? raw.filter((id) => typeof id === 'string') : []
  } catch { return [] }
}
const writeArchived = (ids) => {
  try { localStorage.setItem(ARCHIVE_KEY, JSON.stringify([...new Set(ids)].slice(0, 400))) } catch { /* ignore */ }
}
const readDraft = (key) => {
  try {
    const raw = JSON.parse(localStorage.getItem(`${DRAFT_PREFIX}${key}`) || 'null')
    if (!raw || typeof raw !== 'object') return null
    return {
      input: String(raw.input || '').slice(0, 20000),
      quotes: Array.isArray(raw.quotes) ? raw.quotes.slice(0, 12) : [],
    }
  } catch { return null }
}
const writeDraft = (key, patch) => {
  try { localStorage.setItem(`${DRAFT_PREFIX}${key}`, JSON.stringify(patch)) } catch { /* ignore */ }
}
const readSideCollapsed = () => {
  try { return localStorage.getItem(SIDE_COLLAPSE_KEY) === '1' } catch { return false }
}
const timeAgoShort = (iso) => {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(diff)) return ''
  const minutes = Math.round(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.round(hours / 24)
  return days < 30 ? `${days} 天前` : new Date(iso).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}
function conversationDigest(record, max = 10) {
  const messages = (record?.messages || []).filter((m) => (m.role === 'user' || m.role === 'assistant') && (m.content || m.display))
  return messages.slice(-max).map((m) => `${m.role === 'user' ? '用户' : '助手'}：${String(m.display || m.content || '').replace(/\s+/g, ' ').slice(0, 500)}`).join('\n')
}

function makeTitle(text, fallback = '新对话') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return fallback
  return clean.length > 26 ? `${clean.slice(0, 26)}…` : clean
}

function parseJsonLoose(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(raw) } catch { /* slice */ }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)) } catch { /* ignore */ }
  }
  return null
}

function sanitizeGameHtml(raw) {
  let html = String(raw || '').trim()
  html = html.replace(/^```(?:html)?/i, '').replace(/```$/i, '').trim()
  if (!html) return ''
  html = html.slice(0, 180000)
  html = html
    .replace(/<script\b[^>]*\bsrc\s*=[^>]*>\s*<\/script>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<(object|embed)\b[\s\S]*?<\/\1>/gi, '')
  // 桥接脚本由 SandboxFrame 的 buildHtmlDocument 统一注入，这里不再重复注入一份。
  // 片段也要能跑：补上 doctype 与视口，浏览器才不会按 quirks 模式渲染成错位页面。
  if (!/<html[\s>]/i.test(html)) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${html}</body></html>`
  }
  return /<!doctype html>/i.test(html) ? html : `<!DOCTYPE html>${html}`
}

// 云端单次生成受边缘网关 60 秒上限约束：一次要写完，所以压小输出规模；
// 失败再用更小的规模重试一次，而不是直接把「云端不可用」丢给用户。
async function generateStudioHtml({ system, question, profileId, temperature }) {
  const attempts = [
    { scale: '规模硬限制：整个文档 ≤120 行，单一玩法/一组参数，不写注释、不做多余装饰。', maxTokens: 2000 },
    { scale: '规模硬限制：压缩到 ≤70 行，只保留最核心的交互、反馈与重开。', maxTokens: 1200 },
  ]
  let lastError = null
  for (const attempt of attempts) {
    try {
      const data = await getJson({
        system: `${system}\n${attempt.scale}`,
        messages: [{ role: 'user', content: question }],
        profileId,
        temperature,
        maxTokens: attempt.maxTokens,
        task: 'json',
      })
      const parsed = parseJsonLoose(data?.text || data?.message || data)
      const html = sanitizeGameHtml(parsed?.html || extractHtmlBlock(data?.text || data?.message || ''))
      if (!html) throw new Error('模型没有返回可运行的 HTML')
      return { html, parsed }
    } catch (err) {
      lastError = err
    }
  }
  throw lastError || new Error('生成失败')
}

function extractHtmlBlock(raw) {
  const text = String(raw || '').replace(/^```(?:html)?/i, '').replace(/```$/i, '').trim()
  const start = text.search(/<!doctype html|<html[\s>]/i)
  if (start >= 0) {
    const end = text.toLowerCase().lastIndexOf('</html>')
    return end > start ? text.slice(start, end + '</html>'.length) : text.slice(start)
  }
  // 模型常只给片段（没有 <html> 包裹）：只要看得出是网页（有 style/script/canvas/div），
  // 就交给 sanitizeGameHtml 补成完整文档，而不是直接判定「没有可运行 HTML」。
  const looksLikeMarkup = /<(style|script|canvas|svg|main|section|button|div|body)[\s>]/i.test(text)
  return looksLikeMarkup ? text : ''
}

function titleFromHtml(html, fallback) {
  const match = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = match ? match[1].replace(/\s+/g, ' ').trim() : ''
  return (title || fallback).slice(0, 80)
}

function CustomGameCard({ game }) {
  if (!game?.html) return null
  return (
    <div className="chat-custom-game">
      <div className="chat-custom-game-head">
        <span className="ui-mono">GAME STUDIO · 现场生成</span>
        <b>{game.title || '现场编的小游戏'}</b>
        {game.instructions ? <p>{game.instructions}</p> : null}
      </div>
      <SandboxFrame html={game.html} title={game.title || '现场生成的小游戏'} minHeight={340} maxHeight={680} />
    </div>
  )
}

// 判分答案不能落进存档（客户端拿到就等于泄题），所以只剥「考核类」块与卡片的 correct；
// game 块的 correct 是纯前端玩法数据，剥掉后刷新页面 rush 闯关会永远判错。
const GRADED_TYPES = new Set(['quiz', 'diagnostic', 'post_check'])

function stripCorrect(value, graded = false) {
  if (Array.isArray(value)) return value.map((item) => stripCorrect(item, graded))
  if (!value || typeof value !== 'object') return value
  const isGraded = graded || (typeof value.type === 'string' && GRADED_TYPES.has(value.type))
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (isGraded && key === 'correct') continue
    out[key] = stripCorrect(item, isGraded)
  }
  return out
}

function CustomLabCard({ lab }) {
  if (!lab?.html) return null
  return (
    <div className="chat-custom-game chat-custom-lab">
      <div className="chat-custom-game-head">
        <span className="ui-mono">LAB STUDIO · 现场生成</span>
        <b>{lab.title || '现场生成的实验'}</b>
        {lab.instructions ? <p>{lab.instructions}</p> : null}
      </div>
      <SandboxFrame html={lab.html} title={lab.title || '现场生成的实验'} minHeight={360} maxHeight={720} />
    </div>
  )
}

function toSaved(messages) {
  return messages
    .filter((m) => m.role === 'user' || m.content || m.error || m.tools?.length || m.ui?.length || m.labs?.length || m.cards?.length || m.courseDoc)
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content || '',
      display: m.display,
      source: m.source,
      cards: stripCorrect(m.cards, true),
      meta: m.meta,
      error: m.error,
      stopped: m.stopped,
      diagnosis: m.diagnosis,
      labs: m.labs,
      ui: stripCorrect(m.ui),
      courseDoc: stripCorrect(m.courseDoc),
      reasoning: m.reasoning,
      trace: m.trace,
      plan: m.plan,
      planStarted: m.planStarted,
      tools: m.tools,
      teamRun: m.teamRun,
      collabPlan: m.collabPlan,
      collabRuns: m.collabRuns,
      customGame: m.customGame,
      customLab: m.customLab,
      sediment: m.sediment,
      evidence: m.evidence,
      suggestions: m.suggestions,
      connections: m.connections,
      seedSaved: m.seedSaved,
      linked: m.linked,
      skillCandidates: m.skillCandidates,
      conceptId: m.conceptId,
      conceptName: m.conceptName,
      createdAt: m.createdAt,
    }))
}

function plainLine(line) {
  return String(line || '').replace(/[*_`~]/g, '').replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1').trim()
}

/** 从回答的标题层级里还原一棵结构树；没有标题时退回顶层要点。 */
function structureTree(md) {
  const lines = String(md || '').split('\n')
  const root = { title: '', children: [] }
  let current = null
  let sub = null
  for (const line of lines) {
    const h = line.match(/^\s*(#{1,3})\s+(.+)$/)
    if (h) {
      const title = plainLine(h[2]).slice(0, 40)
      if (!title) continue
      const level = h[1].length
      if (!root.title) { root.title = title; continue }
      if (level <= 2 || sub === null) {
        current = { title, children: [] }
        root.children.push(current)
        sub = null
      } else {
        sub = { title, children: [] }
        if (current) current.children.push(sub)
        else root.children.push(sub)
      }
      if (root.children.length >= 12) break
      continue
    }
    const b = line.match(/^\s*[-*+]\s+(.+)$/)
    if (b && sub !== null && sub.children.length < 8) {
      const title = plainLine(b[1]).slice(0, 40)
      if (title) sub.children.push({ title })
      continue
    }
    if (b && current === null && root.children.length < 12) {
      const title = plainLine(b[1]).slice(0, 40)
      if (title) root.children.push({ title })
    }
  }
  if (!root.children.length) return null
  return { title: root.title || root.children[0].title || '结构图', children: root.children.slice(0, 12) }
}

/**
 * 生成式 UI 兜底：用户明确要导图时，用回答本身的结构补一个可交互的块（确定性转换，不编造内容）。
 * 用户要游戏时不再本地造一个内置小游戏（v7 S10）——只给一个「让 AI 现写一局」的入口。
 */
function attachVisualFallback(parsed, prompt) {
  const text = String(prompt || '')
  const wantsDiagram = /思维导图|导图|结构图|概念图|知识树/.test(text)
  const wantsGame = /小游戏|玩一局|游戏|互动|练一练/.test(text)
  if (!wantsDiagram && !wantsGame) return parsed
  const docs = Array.isArray(parsed.ui) ? parsed.ui : []
  const hasType = (type) => docs.some((doc) => (doc.blocks || []).some((block) => block.type === type))
  const first = docs[0]
  const pushBlock = (block) => {
    if (first && Array.isArray(first.blocks) && first.blocks.length < 6) { first.blocks.push(block); return }
    docs.push({ protocol: 'coisle.ui/v1', meta: { fallbackText: '根据这段回答自动生成的交互块' }, blocks: [block] })
  }
  if (wantsDiagram && !hasType('diagram')) {
    const tree = structureTree(parsed.text)
    if (tree) {
      pushBlock({
        type: 'diagram',
        layout: 'horizontal',
        title: tree.title,
        caption: '根据这段回答自动整理的结构图；点击节点可折叠',
        tree,
      })
    }
  }
  if (wantsGame && !hasType('game') && !hasType('code') && !hasType('sim')) {
    // v7 S10：这里以前会本地塞一个 matching 内置小游戏——那是把"模板讲课"从服务端搬到了前端。
    // 现在只留一个诚实的入口：一键让模型按本节课现写一个自包含的 code 块游戏。
    parsed.suggestions = [
      ...(Array.isArray(parsed.suggestions) ? parsed.suggestions : []),
      { action: 'start_game', reason: '你要的是能玩的东西，但这一回答里没有真的可玩件；现写一个才练得动。', label: '让 AI 现写一局小游戏' },
    ]
  }
  parsed.ui = docs
  return parsed
}

/** 查证戳合并：同 id 覆盖，最新在前，最多留 40 条（单块重生成要靠它比对旧原子）。 */
function mergeStamps(previous, incoming, max = 40) {
  const rows = Array.isArray(previous) ? previous : []
  const list = (Array.isArray(incoming) ? incoming : [incoming]).filter((item) => item && typeof item === "object" && item.id)
  const byId = new Map(rows.filter((item) => item && item.id).map((item) => [String(item.id), item]))
  for (const item of list) byId.set(String(item.id), item)
  return [...byId.values()].sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))).slice(0, max)
}
/**
 * 把并行取证的验收结果写成一段可引用的说明（给课程生成当语境，不是给用户看的正文）。
 * 刻意区分三种状态：已验收、未验收（带缺陷）、扇出受限排队——
 * 只有第一种能进结论，其余必须带着不确定性说出来，否则"委派了一圈"反而成了编造依据的幌子。
 */
function delegationBrief(delegation) {
  if (!delegation || !delegation.notes?.length) return ''
  const lines = delegation.notes.map((note) => {
    const state = note.ok ? '已验收' : `未验收（${(note.issues && note.issues.length ? note.issues.join('、') : '缺口未补')}）`;
    const gaps = note.gaps && note.gaps.length ? `\n  缺口：${note.gaps.join('；')}` : '';
    return `- ${state}：${note.title}\n  结论：${note.summary || '（worker 没给出可引用的结论）'}${gaps}`
  })
  const head = `【并行取证（档位 ${delegation.tier}，${delegation.accepted}/${delegation.tasks} 已验收）】`
  const tail = [
    '以上只有标「已验收」的可以作为讲解依据；未验收的要显式说明不确定，不能写进结论里冒充核实过。',
    delegation.fanoutReason ? `扇出受限：${delegation.fanoutReason}` : '',
    delegation.nextAction ? `下一步建议：${delegation.nextAction}` : '',
  ].filter(Boolean).join('\n')
  return `${head}\n${lines.join('\n')}\n${tail}`
}

function parseAssistantOutput(input) {
  // 生成路径：模型点名站内内置小游戏目录时不代做（块被丢弃并记缺口），
  // 已落库的旧消息不走这里，仍按原样渲染，旧课程不会突然玩不了。
  const ui = parseUiDocument(input, { generatedFirst: true })
  const labbed = parseLabSpec(ui.text)
  const planned = parsePlanBlock(labbed.text)
  const tooled = parseToolBlocks(planned.text)
  const cards = parseCardsBlock(tooled.text)
  const actioned = parseSuggestionLines(cards.text)
  // 协议优先级：coisle.ui/v1 > coisle-cards > coisle-lab；同一回复只渲染一种。
  const hasUi = ui.docs.length > 0
  const hasCards = cards.cards.length > 0
  return {
    text: actioned.text,
    cards: hasUi ? [] : cards.cards,
    labs: hasUi || hasCards ? [] : labbed.labs,
    plan: planned.plan,
    requests: tooled.requests,
    ui: ui.docs,
    suggestions: actioned.suggestions,
  }
}

function literatureQueryOf(text) {
  const raw = String(text || '').trim()
  let cleaned = raw
    .replace(/^(帮我|请|麻烦|能不能|可以|我想)?\s*(查|检索|搜索|搜|找)(一下|一些|下)?\s*/i, '')
    .replace(/^(几篇|一些|几项|几个|一批|篇)?\s*(关于|有关|针对)?\s*/i, '')
    .replace(/(的)?(最新|近期|经典|相关|有关)?(的)?(文献|论文|研究|资料|综述|进展)(有哪些|有什么|推荐|吗|呢|吧)?[？?。.!！]*$/i, '')
    .replace(/[。！？\n][\s\S]*$/, '')
    .trim()
  if (cleaned.length < 2) cleaned = raw
  return cleaned.slice(0, 140)
}

function FlashcardsPack({ list, notePath, onAdd }) {
  const [state, setState] = useState('idle')
  if (!Array.isArray(list) || !list.length) return null
  return (
    <div className="ui-card" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ui-between">
        <span className="ui-row" style={{ fontSize: 12.5, fontWeight: 600 }}>
          <Layers size={14} color="var(--accent)" /> 已生成 {list.length} 张闪卡
        </span>
        <Tag tone="accent">AI</Tag>
      </div>
      <div className="ui-stack" style={{ gap: 5 }}>
        {list.slice(0, 3).map((c, i) => (
          <div key={i} style={{ fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.55 }}>
            · {c.front}
          </div>
        ))}
        {list.length > 3 && <div className="ui-muted">还有 {list.length - 3} 张…</div>}
      </div>
      <div className="ui-row">
        <Btn
          size="sm"
          variant={state === 'added' ? 'subtle' : 'primary'}
          disabled={state === 'adding' || state === 'added'}
          onClick={async () => {
            setState('adding')
            try {
              await onAdd(list.map((c) => ({ ...c, notePath: notePath || '' })))
              setState('added')
            } catch {
              setState('idle')
            }
          }}
        >
          {state === 'adding' ? <Spinner size={13} /> : state === 'added' ? <Check size={13} /> : <Plus size={13} />}
          {state === 'added' ? '已加入复习' : state === 'adding' ? '加入中…' : '加入闪卡'}
        </Btn>
        <span className="ui-muted">之后可在「闪卡」里编辑与复习</span>
      </div>
    </div>
  )
}

function ChatQuizCard({ quiz, onPassed, onTeachMe, onOutcome }) {
  const [probe, setProbe] = useState(null)
  const [error, setError] = useState('')
  const signature = `${quiz?.question || ''}|${(quiz?.options || []).map((option) => option.text).join('~')}`

  useEffect(() => {
    let cancelled = false
    if (!quiz?.question || !Array.isArray(quiz.options) || quiz.options.length < 2) return undefined
    setProbe(null)
    setError('')
    createAssessment({ quiz, conceptId: quiz.conceptId || '' })
      .then((created) => { if (!cancelled && created?.probe) setProbe(created.probe) })
      .catch((err) => { if (!cancelled) setError(err.message || '答案暂时无法交给服务端保管') })
    return () => { cancelled = true }
  }, [signature])

  if (error) {
    return <QuizCard quiz={quiz} onPassed={onPassed} onTeachMe={onTeachMe} onOutcome={onOutcome} />
  }
  if (!probe) {
    return (
      <div className="ui-card ui-row" role="status" style={{ gap: 10, color: 'var(--ink-2)', fontSize: 12.5 }}>
        <Spinner size={13} /> 正在把本题的答案交给服务端保管…
      </div>
    )
  }
  return (
    <GradedProbeCard
      probe={probe}
      onTeachMe={onTeachMe}
      onResult={(result) => { if (result?.correct) onPassed?.() }}
    />
  )
}

function DiagnosisCard({ data, onTeachMe, onPassed, onOutcome }) {
  const h = data?.hypothesis || {}
  const conf = Math.max(0, Math.min(1, Number(h.confidence) || 0))
  const quiz = data?.quiz
  return (
    <div className="ui-card" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ui-between">
        <span className="ui-row" style={{ fontSize: 12.5, fontWeight: 600 }}>
          <Stethoscope size={14} color="var(--accent)" /> 卡点假设 · {h.code || 'K8'}
        </span>
        <Tag tone="outline">Minimal · 可修正假设</Tag>
      </div>
      <div className="ui-between" style={{ alignItems: 'baseline' }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{h.label || '暂不能判断'}</span>
        <span className="ui-mono">置信度 {Math.round(conf * 100)}%</span>
      </div>
      <div style={{ height: 5, borderRadius: 99, background: 'var(--line-strong)', overflow: 'hidden' }}>
        <div style={{ width: `${conf * 100}%`, height: '100%', background: 'var(--accent)' }} />
      </div>
      {h.reason && <div className="ui-muted">{h.reason}</div>}
      {quiz?.question && (
        <ChatQuizCard
          quiz={{
            ...quiz,
            conceptId: quiz.conceptId || data.conceptId,
            topic: quiz.topic || data.topic,
            options: (quiz.options || []).map((o) => ({ text: o.text, correct: Boolean(o.correct), feedback: o.feedback })),
            kTag: quiz.kTag || (h.code ? `${h.code} · ${h.label || ''}` : 'K8 · 证据不足'),
            explain: quiz.explain,
          }}
          onPassed={onPassed}
          onTeachMe={onTeachMe}
          onOutcome={onOutcome}
        />
      )}
      <div className="ui-mono">这是模型根据当前对话给出的假设，不是能力标签；探针答错或跳过只代表证据不足。</div>
    </div>
  )
}

export default function ChatView({ onNavigate, agent = null, pendingPrompt = null, onPromptConsumed = null }) {
  const {
    config, activeProfile, canChat, offline, status, statusError, needsLogin, login, cloud, saveConfig,
    notes, cards, conversations, memory, skills, experiences, plugins: pluginsRaw,
teams: teamsData, runTeam, plan, savePlan, recordMastery, runs, mcp,
    addCards, addMemory, addSkill, createNote, saveNote, addExperience, saveConversation, loadConversation,
    deleteConversation, logRunQuietly, updateRun, refreshConversations, refreshVault,
  } = useApp()
  const {
    ensure: ensureSession, advance: advanceSession,
    artifact: addSessionArtifact, evidence: addSessionEvidence, session: activeSession,
    spine: sessionSpine, activate: activateSession, next: sessionNext, finish: finishSession,
    patch: patchSession,
  } = useSession()
  const plugins = Array.isArray(pluginsRaw) ? pluginsRaw : []
  const sttProfileIdEffective = config?.prefs?.sttProfileId || (config?.profiles || []).find((profile) => profile.type === 'openai' && !profile.site)?.id || ''
  const reduceMotion = useReducedMotion()

  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [conversationTitle, setConversationTitle] = useState('')
  const [createdAt, setCreatedAt] = useState(null)
  // 草稿持久化：切页、刷新、崩溃回来还在。
  const [input, setInput] = useState(() => {
    try { return readScoped('coisle.draft') || '' } catch { return '' }
  })
  const [autoPrompt, setAutoPrompt] = useState(null)
  const [currentConcept, setCurrentConcept] = useState(null)
  // 掌握检查：把「伴学计划」里的自动学习会话接进对话，答完才算这一步过。
  const [lessonConcept, setLessonConcept] = useState(null)
  // S19 · 证据抽屉：记住从哪条消息的哪一块打开，戳才写得回那条消息。
  const [evidenceTarget, setEvidenceTarget] = useState(null)
  const [attachments, setAttachments] = useState([])
  // 生成中的追问先排队成气泡，等这一轮结束再决定发不发。
  const [queued, setQueued] = useState([])
  // 配图闸门：讲解没配图时挡住继续追问，必须先补图。
  const figureGateRef = useRef(false)
  const [mode, setMode] = useState('auto')
  const [planMode, setPlanMode] = useState(false)
  const [toolChips, setToolChips] = useState([])
  const [streaming, setStreaming] = useState(false)
  const [savedFlash, setSavedFlash] = useState(false)
  const [tutorNudge, setTutorNudge] = useState(null)
  const savedFlashTimerRef = useRef(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [loadingConv, setLoadingConv] = useState(false)
  const [showSetup, setShowSetup] = useState(false)
  const [researchOpen, setResearchOpen] = useState(false)
  const [researchQuery, setResearchQuery] = useState('')
  const [askFx, setAskFx] = useState(false)
  const [strict, setStrict] = useState(() => { try { return localStorage.getItem('coisle.strict') === '1' } catch { return false } })
  const [quotaNotice, setQuotaNotice] = useState('')
  const [evidence, setEvidence] = useState({})
  const [diagnosing, setDiagnosing] = useState(null)
  const [extracting, setExtracting] = useState(null)
  const [rememberFor, setRememberFor] = useState(null)
  const [rememberText, setRememberText] = useState('')
  const [rememberKind, setRememberKind] = useState('Lesson')
  const [escalating, setEscalating] = useState('')
  const [toast, showToast] = useToast()
  const chatStyle = useChatStyle()
  const reasoningEffort = useReasoningEffort()
  const annotations = useAnnotations()
  const [annotationsOpen, setAnnotationsOpen] = useState(false)
  const [previewId, setPreviewId] = useState(null)
  const [composerFocusSignal, setComposerFocusSignal] = useState(0)
  const [commandsOpen, setCommandsOpen] = useState(false)
  const [quotes, setQuotes] = useState([])
  const [collab, setCollab] = useState(null)
  const [shareRoom, setShareRoom] = useState(null)
  const [shareRoomBusy, setShareRoomBusy] = useState(false)
  const collabIdRef = useRef('')
  const collabSinceRef = useRef(0)
  const collabSyncedRef = useRef(new Set())
  const collabAuthorRef = useRef((() => { try { return loadProfileSettings()?.name || '协作者' } catch { return '协作者' } })())
  const [searchOpen, setSearchOpen] = useState(false)
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyRange, setHistoryRange] = useState(null)
  const [historyTab, setHistoryTab] = useState('all')
  const [historyFilterOpen, setHistoryFilterOpen] = useState(false)
  const [archivedIds, setArchivedIds] = useState(readArchived)
  const [undoNotice, setUndoNotice] = useState(null)
  const [sideOpen, setSideOpen] = useState(false)
  const [sideSeed, setSideSeed] = useState('')
  const [sideCollapsed, setSideCollapsed] = useState(readSideCollapsed)
  const [focusMode, setFocusMode] = useState(false)
  const [focusMinutes, setFocusMinutes] = useState(25)
  const [pendingTool, setPendingTool] = useState(null)
  const [focusMessageId, setFocusMessageId] = useState('')
  const [shareOpen, setShareOpen] = useState(false)
  const [shareEmails, setShareEmails] = useState([])
  const [sharePassword, setSharePassword] = useState('')
  const [shareCopied, setShareCopied] = useState('idle')
  const [todoDone, setTodoDone] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('coisle.chat.todoDone.v1') || '{}')
      return raw && typeof raw === 'object' ? raw : {}
    } catch { return {} }
  })

  const abortRef = useRef(null)
  const coursePendingRef = useRef(false)
  const threadsRef = useRef(null)
  if (!threadsRef.current) threadsRef.current = createThreadCoordinator()
  const messageStoreRef = useRef(null)
  if (!messageStoreRef.current) messageStoreRef.current = createMessageStore(setMessages, threadsRef.current)
  const messagesRef = messageStoreRef.current.ref
  const scrollRef = useRef(null)
  const restoredRef = useRef(false)
  const liveRef = useRef(null)
  const convMetaRef = useRef({ id: null, title: '', createdAt: null })
  const sedimentCheckedRef = useRef(false)
  const pendingPromptRef = useRef(null)
  const autoSendRef = useRef(null)
  /**
 * 这节课该用什么语气。本轮文本先判：学生刚说"我不懂"，就不能沿用上一轮导演算出的"他已经很熟了"。
 * 没有本轮信号时才用导演那份，它可能因为网络失败而缺席——那时宁可没有情绪，也不能用错的。
 */
/**
 * 满血课的"分段执行"：一节课拆成 plan → outline → 分章 → assemble。
 * 平台单请求 ~60 秒硬顶，之前把整节课塞进一次请求，超时就 502。
 * 现在每一步都短；某一步失败只损失那一步（章节失败就少一节），不会整课失败。
 */
async function runStagedLesson({ api, concept, question, context, affect, arc, maxTokens, onPhase }) {
  const step = (phase, extra = {}) => api('/api/teach/step', {
    method: 'POST',
    body: { phase, concept, question, affect, arc, context, maxTokens, ...extra },
  })
  onPhase?.('推演中：先想清楚你卡在哪一步…')
  const planned = await step('plan').catch(() => ({ arc, plan: null }))
  const useArc = planned?.arc || arc || 'balanced'
  onPhase?.('列大纲…')
  const outlined = await step('outline', { arc: useArc, deliberation: planned?.plan || null })
  const outline = outlined?.outline
  if (!outline) throw new Error('大纲生成失败')
  const chapters = (Array.isArray(outline.chapters) ? outline.chapters : []).slice(0, 4)
  const blocks = []
  // 专家并行：由推演决定这次需要谁（视频/导图/SVG/实验/游戏/测验/考试/音乐/计时/科研）
  const specialistIds = (Array.isArray(planned?.plan?.specialists) ? planned.plan.specialists : []).filter(Boolean)
  if (specialistIds.length) {
    onPhase?.(`专家并行：${specialistIds.join(' / ')}`)
    const extra = await step('specialists', { ids: specialistIds, context }).catch(() => ({ blocks: [] }))
    blocks.push(...(Array.isArray(extra?.blocks) ? extra.blocks : []))
  }
  const size = 3
  for (let i = 0; i < chapters.length; i += size) {
    const batch = chapters.slice(i, i + size)
    onPhase?.(`写第 ${i + 1}–${Math.min(i + size, chapters.length)} 章…`)
    const got = await Promise.all(batch.map((chapter, k) => step('section', {
      arc: useArc,
      outline,
      chapter,
      index: i + k,
      total: chapters.length,
    }).catch(() => ({ blocks: [] }))))
    for (const item of got) blocks.push(...(Array.isArray(item?.blocks) ? item.blocks : []))
  }
  onPhase?.('组装课程…')
  const assembled = await step('assemble', { arc: useArc, outline, blocks, deliberation: planned?.plan || null })
  if (!assembled?.lesson) throw new Error('课程组装失败')
  return { ...assembled.lesson, meta: { ...(assembled.lesson.meta || {}), staged: true, arc: useArc } }
}

function lessonTone(affect, signals) {
  if (signals?.confusion) return { state: 'confused', evidence: ['turn-text'] }
  if (signals?.frustration) return { state: 'frustrated', evidence: ['turn-text'] }
  return affect && typeof affect.state === 'string' ? affect : null
}

const sendRef = useRef(null)
  const sendingRef = useRef(null)
  // 本轮导演算出的情绪状态（困惑/挫败/无聊/焦虑），供课程生成改写语气
  const turnAffectRef = useRef(null)
  const loadingRequestRef = useRef(null)
  const handoffRef = useRef(null)
  const draftOwnerRef = useRef('__init__')

  const resolveConcept = (reference) => {
    const id = String(reference?.id || reference || '').trim().slice(0, 120)
    const name = String(reference?.name || '').trim().slice(0, 160)
    if (!id && !name) return null
    const match = (plan?.mastery?.concepts || []).find((concept) => concept.id === id || concept.name === id || concept.name === name)
    if (match) return { ...reference, ...match, id: match.id || id, name: match.name || name }
    return id ? { ...reference, id, name: name || id } : null
  }

  const dueCards = useMemo(() => cards.items.filter((c) => isDue(c)), [cards.items])
  const seedNotes = useMemo(() => notes
    .filter((note) => note && (
      note.seed === true
      || note.frontmatter?.seed === true
      || String(note.frontmatter?.type || '').toLowerCase() === 'seed'
      || (Array.isArray(note.tags) && note.tags.some((tag) => /^(seed|种子)$/i.test(String(tag))))
      || /(^|\/)(种子|seeds?)\//i.test(String(note.path || ''))
    ))
    .map((note) => ({ ...note, content: note.content || note.body || note.excerpt || '' })), [notes])
  const contextUsage = useMemo(() => {
    const map = {}
    for (const run of Array.isArray(runs) ? runs : []) {
      const at = run?.endedAt || run?.startedAt
      if (!at) continue
      for (const step of Array.isArray(run.steps) ? run.steps : []) {
        if (step?.type !== 'context') continue
        for (const path of Array.isArray(step.notes) ? step.notes : []) {
          if (path) map[path] = at
        }
      }
    }
    return map
  }, [runs])
  const mentionItems = useMemo(() => {
    const experts = (Array.isArray(teamsData?.teams) ? teamsData.teams : []).slice(0, 40).flatMap((team) => [
      { kind: 'team', id: team.id, name: team.name, label: team.name },
      ...(Array.isArray(team.members) ? team.members : []).slice(0, 5).map((member) => ({
        kind: 'member', id: member.id, teamId: team.id, teamName: team.name,
        name: member.name, role: member.role, label: `${team.name} · ${member.name}`,
      })),
    ])
    const chats = (Array.isArray(conversations) ? conversations : []).slice(0, 30).map((conversation) => ({
      kind: 'conversation', id: conversation.id, name: conversation.title, label: conversation.title || '未命名对话',
    }))
    return [...experts, ...chats]
  }, [teamsData?.teams, conversations])
  const recentNotes = useMemo(() => [...notes].sort((a, b) => (b.mtime || 0) - (a.mtime || 0)), [notes])
  const lastMeta = useMemo(() => [...messages].reverse().find((m) => m.meta)?.meta || null, [messages])
  const lastRetrieval = lastMeta?.retrieval || null
  const retrievalItems = Array.isArray(lastRetrieval?.items) ? lastRetrieval.items : []
  const retrievalCount = Number(lastRetrieval?.counts?.selected ?? retrievalItems.length) || 0
  const retrievalTokens = Number(lastRetrieval?.tokens ?? lastRetrieval?.totalTokens ?? 0) || 0
  const retrievalTitle = retrievalItems.slice(0, 5).map((item) => {
    const why = item.why || {}
    const terms = Array.isArray(why.matchedTerms) && why.matchedTerms.length ? ` · 命中 ${why.matchedTerms.slice(0, 3).join('、')}` : ''
    const graph = why.graphDistance ? ` · 图距 ${why.graphDistance}` : ''
    const recency = Number.isFinite(Number(why.recencyDays)) ? ` · ${why.recencyDays} 天前` : ''
    return `${item.title || item.id}（${item.type} · ${item.tokens || 0} tokens）${terms}${graph}${recency}`
  }).join('\n')
  // 协作房间：打开带 ?collab= 的链接就进入共享线程；每 2.5 秒拉增量。
  useEffect(() => {
    const id = collabIdFromLocation()
    if (!id) return undefined
    let alive = true
    getCollabRoom(id, 0)
      .then((room) => {
        if (!alive || !room) return
        collabIdRef.current = id
        collabSinceRef.current = room.messages.reduce((max, message) => Math.max(max, Number(message.at) || 0), 0)
        const loaded = room.messages.map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          author: message.author,
          createdAt: new Date(message.at || Date.now()).toISOString(),
          collab: true,
        }))
        loaded.forEach((message) => collabSyncedRef.current.add(message.id))
        setCollab({ id, title: room.title })
        setMessages(loaded)
        setConversationId(`collab:${id}`)
        setConversationTitle(room.title || '协作对话')
        setCreatedAt(new Date(room.createdAt || Date.now()).toISOString())
        showToast(`已进入协作房间「${room.title || '协作对话'}」`, 'success')
      })
      .catch((err) => showToast(err?.message || '协作房间加载失败', 'warn'))
    return () => { alive = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const id = collab?.id
    if (!id) return undefined
    const timer = setInterval(async () => {
      try {
        const room = await getCollabRoom(id, collabSinceRef.current)
        if (!room?.messages?.length) return
        const incoming = room.messages.filter((message) => !collabSyncedRef.current.has(message.id))
        if (!incoming.length) return
        incoming.forEach((message) => collabSyncedRef.current.add(message.id))
        collabSinceRef.current = Math.max(collabSinceRef.current, ...room.messages.map((message) => Number(message.at) || 0))
        setMessages((prev) => [...prev, ...incoming.map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          author: message.author,
          createdAt: new Date(message.at || Date.now()).toISOString(),
          collab: true,
        }))])
      } catch { /* 网络抖动时下一轮再试 */ }
    }, 2500)
    return () => clearInterval(timer)
  }, [collab?.id])

  useEffect(() => {
    const id = collabIdRef.current
    if (!id) return
    for (const message of messages) {
      if (!message || message.streaming || message.error) continue
      if (message.role !== 'user' && message.role !== 'assistant') continue
      if (!message.content || collabSyncedRef.current.has(message.id)) continue
      collabSyncedRef.current.add(message.id)
      postCollabMessage(id, {
        id: message.id,
        role: message.role,
        content: message.content,
        author: message.author || (message.role === 'user' ? collabAuthorRef.current : 'COISLE'),
      }).catch(() => collabSyncedRef.current.delete(message.id))
    }
  }, [messages])

  const leaveCollab = useCallback(() => {
    try {
      const url = new URL(window.location.href)
      url.searchParams.delete('collab')
      window.history.replaceState(null, '', url.toString())
    } catch { /* ignore */ }
    collabIdRef.current = ''
    collabSinceRef.current = 0
    collabSyncedRef.current = new Set()
    setCollab(null)
    resetThread()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const startShareRoom = async () => {
    if (shareRoomBusy) return
    setShareRoomBusy(true)
    try {
      const seeded = messages
        .filter((message) => (message.role === 'user' || message.role === 'assistant') && message.content && !message.streaming)
        .slice(-20)
        .map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          author: message.role === 'user' ? collabAuthorRef.current : 'COISLE',
          at: message.createdAt ? new Date(message.createdAt).getTime() : Date.now(),
        }))
      const room = await createCollabRoom({
        title: conversationTitle || '协作对话',
        author: collabAuthorRef.current,
        messages: seeded,
      })
      if (!room) throw new Error('服务没有返回房间')
      setShareRoom(room)
      try {
        await navigator.clipboard.writeText(collabLink(room.id))
        showToast('协作房间已创建 · 邀请链接已复制', 'success')
      } catch {
        showToast('协作房间已创建；浏览器不允许自动复制，请手动复制链接', 'info')
      }
    } catch (err) {
      showToast(err?.message || '创建协作房间失败', 'warn')
    } finally {
      setShareRoomBusy(false)
    }
  }

  const composerContext = useMemo(() => [
    { id: 'page', label: '页面', value: '对话' },
    { id: 'notes', label: '笔记', value: String(notes.length), title: '当前可检索的笔记数量' },
    { id: 'due', label: '待复习', value: String(dueCards.length), title: '今天到期的闪卡' },
    { id: 'memory', label: '记忆', value: String(memory.length), title: '允许引用的记忆条数' },
    ...(retrievalCount ? [{
      id: 'retrieval',
      label: '上下文',
      value: `${retrievalCount} 条 · ${retrievalTokens >= 1000 ? `${(retrievalTokens / 1000).toFixed(1)}k` : retrievalTokens} tokens`,
      title: retrievalTitle || '本轮由上下文引擎选中的片段',
    }] : []),
  ], [notes.length, dueCards.length, memory.length, retrievalCount, retrievalTokens, retrievalTitle])
  const lastAssistantId = useMemo(() => [...messages].reverse().find((m) => m.role === 'assistant')?.id || null, [messages])

  const archivedSet = useMemo(() => new Set(archivedIds), [archivedIds])
  const liveConversations = useMemo(
    () => (Array.isArray(conversations) ? conversations : []).filter((c) => !archivedSet.has(c.id)),
    [conversations, archivedSet],
  )
  const filteredConversations = useMemo(() => {
    const source = historyTab === 'archived'
      ? (Array.isArray(conversations) ? conversations : []).filter((c) => archivedSet.has(c.id))
      : liveConversations
    const q = historyQuery.trim().toLowerCase()
    const from = historyRange?.start ? new Date(`${historyRange.start}T00:00:00`).getTime() : null
    const to = historyRange?.end ? new Date(`${historyRange.end}T23:59:59`).getTime() : null
    return source.filter((conversation) => {
      if (q && !String(conversation.title || '').toLowerCase().includes(q)) return false
      const at = new Date(conversation.updatedAt || conversation.createdAt || 0).getTime()
      if (from && at < from) return false
      if (to && at > to) return false
      return true
    })
  }, [conversations, archivedSet, liveConversations, historyTab, historyQuery, historyRange])

  const modeOptions = useMemo(() => MODES.map((item) => ({
    value: item.value,
    label: item.label,
    color: item.value === mode ? 'var(--accent)' : 'var(--ink-3)',
  })), [mode])

  
  const lastAssistantMeta = useMemo(() => [...messages].reverse().find((message) => message.role === 'assistant' && message.meta)?.meta || null, [messages])
  const usedContextTokens = Number(lastAssistantMeta?.contextTokens) || 0
  const contextTokenBudget = Number(lastAssistantMeta?.contextBudget?.totalTokens) || 8000
  // 侧栏统计必须是“现在就生效”的：之前只读上一条回复的 meta，
  // 于是用户打字、加引用、加附件时数字一动不动，看起来像装饰。
  // 事件队列在本地存储里，每次渲染都去读等于打字时反复同步读盘；只在消息数变化时取一次。
  const pendingEvents = useMemo(() => eventQueue.pendingCount(), [messages.length])
  // 默认只渲染最近 30 条：更早的消息点一下就能展开，内容一条都不会丢
  const [showAll, setShowAll] = useState(false)
  const visibleMessages = useMemo(() => (showAll ? messages : messages.slice(-30)), [messages, showAll])
  const hiddenCount = Math.max(0, messages.length - visibleMessages.length)
  // 换对话时收起早先消息，避免带着上一条对话的展开状态
  useEffect(() => { setShowAll(false) }, [conversationId])

  const liveContext = useMemo(() => {
    const chars = (list, pick) => (list || []).reduce((sum, item) => sum + String(pick(item) || '').length, 0)
    const historyChars = chars(messages.slice(-8), (message) => message.content)
    const quoteChars = chars(quotes, (quote) => quote.text)
    const attachmentChars = chars(attachments, (file) => file.content)
    const toolChars = chars(toolChips, (chip) => chip.instructions || chip.description)
    const parts = [
      { id: 'history', name: '对话历史', tokens: Math.ceil(historyChars / 1.6), hint: '最近 8 条会随本轮发送' },
      { id: 'quotes', name: '引用段落', tokens: Math.ceil(quoteChars / 1.6), hint: `${quotes.length} 段` },
      { id: 'attachments', name: '附件正文', tokens: Math.ceil(attachmentChars / 1.6), hint: `${attachments.length} 个` },
      { id: 'tools', name: '技能与插件', tokens: Math.ceil(toolChars / 1.6), hint: `${toolChips.length} 项` },
      { id: 'input', name: '正在输入', tokens: Math.ceil(input.length / 1.6), hint: '实时' },
    ]
    return { parts, tokens: parts.reduce((sum, part) => sum + part.tokens, 0) }
  }, [messages, quotes, attachments, toolChips, input])

  const contextBudgetItems = useMemo(() => [
    { id: 'quotes', name: '引用段落', value: quotes.length, unit: '段', file: { name: quotes[0]?.source || '尚未引用', detail: '发送时作为【引用上下文】注入' }, hint: '来自划词或历史对话', actionLabel: '清空引用' },
    { id: 'attachments', name: '附件', value: attachments.length, unit: '个', file: { name: attachments[0]?.name || '尚未添加附件', detail: '会先解析正文再进入上下文' }, hint: 'PDF / DOCX / 图片 / 文本', actionLabel: '移除附件' },
    { id: 'tools', name: '本轮技能', value: toolChips.length, unit: '项', file: { name: toolChips[0]?.name || '未手动启用', detail: '通过 / 或 + 菜单加入' }, hint: '技能 / 插件 / MCP', actionLabel: '取消启用' },
  ], [quotes, attachments, toolChips])

  const todoItems = useMemo(() => (plan?.todos || []).filter((item) => !item.done).slice(0, 6).map((item, index) => ({
    id: String(item.id || item.title || index),
    label: String(item.title || item.text || '未命名待办'),
    done: Boolean(todoDone[item.id || item.title || index]),
    meta: item.due || '',
  })), [plan?.todos, todoDone])

  const focusNotifications = useMemo(() => messages.slice(-6).reverse().map((message) => ({
    id: message.id,
    title: `${message.role === 'user' ? '你' : '助手'}：${String(message.display || message.content || '').replace(/\s+/g, ' ').slice(0, 34)}`,
  })), [messages])

  const contextRows = useMemo(() => {
    const items = lastMeta?.retrieval?.items?.length
      ? lastMeta.retrieval.items
      : (lastMeta?.contextNotes || []).length
        ? lastMeta.contextNotes
        : liveContext.parts.filter((part) => part.tokens > 0).map((part) => ({ id: part.id, title: part.name, type: '本轮将发送', tokens: part.tokens, excerpt: part.hint }))
    return items.slice(0, 6).map((item, index) => ({
      id: item.id || item.path || `ctx-${index}`,
      title: item.title || item.path || '上下文片段',
      sub: item.type ? `${item.type} · ${item.tokens || 0} tokens` : (item.path || '笔记'),
      meta: item.why?.graphDistance ? `图距 ${item.why.graphDistance}` : '',
      body: item.excerpt || (Array.isArray(item.why?.matchedTerms) && item.why.matchedTerms.length ? `命中：${item.why.matchedTerms.slice(0, 5).join('、')}` : '本轮按相关度选中的片段'),
      tags: [item.type || '笔记', `${item.tokens || 0} tokens`],
      actionLabel: item.path ? '打开笔记' : '',
      path: item.path,
    }))
  }, [lastMeta, liveContext])

  useEffect(() => {
    setMode('auto')
  }, [])

  // 自动滚动（用户接近底部时才跟随，避免打断向上翻阅）
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 320
    if (near) el.scrollTop = el.scrollHeight
  }, [messages])

  // 打字停下来 400ms 再落盘，避免每敲一个字都写 localStorage。
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        if (input) writeScoped('coisle.draft', input)
        else removeScoped('coisle.draft')
      } catch { /* storage unavailable */ }
    }, 400)
    return () => clearTimeout(t)
  }, [input])

  const commitMessages = useCallback((next, token) => messageStoreRef.current.commit(next, token), [])
  const updateMessage = useCallback((id, update, token) => messageStoreRef.current.update(id, update, token), [])

  // 中断/切走时把已生成的部分与用户问题落盘，避免整轮丢失
  const flushLive = useCallback(() => {
    const live = liveRef.current
    liveRef.current = null
    if (!live || !threadsRef.current.isCurrent(live.token)) return
    const parsed = parseAssistantOutput(live.acc || '')
    const liveReasoning = live.reasoning || ''
    const assistantMsg = {
      id: live.assistantId,
      role: 'assistant',
      content: parsed.text,
      cards: parsed.cards,
      labs: parsed.labs,
      plan: parsed.plan,
      reasoning: liveReasoning,
      trace: live.trace,
      suggestions: parsed.suggestions,
      stopped: true,
      conceptId: live.concept?.id || '',
      conceptName: live.concept?.name || '',
      createdAt: new Date().toISOString(),
    }
    const finalMessages = updateMessage(live.assistantId, assistantMsg, live.token)
    if (!finalMessages.some((m) => m.id === live.assistantId)) return
    saveConversation({
      id: live.convId,
      title: live.title,
      createdAt: live.createdAt,
      messages: toSaved(finalMessages),
    }).catch(() => {})
  }, [saveConversation])

  const resetThread = useCallback(() => {
    abortRef.current?.abort()
    flushLive()
    const token = threadsRef.current.beginThread()
    loadingRequestRef.current = null
    sendingRef.current = null
    setLoadingConv(false)
    setStreaming(false)
    abortRef.current = null
    commitMessages([], token)
    setConversationId(null)
    setConversationTitle('')
    setCreatedAt(null)
    convMetaRef.current = { id: null, title: '', createdAt: null }
    setInput('')
    setQuotes([])
    setAttachments([])
    setEvidence({})
    setHistoryOpen(false)
    setShowSetup(false)
    setPlanMode(false)
    setToolChips([])
    setResearchQuery('')
    setCurrentConcept(null)
    sedimentCheckedRef.current = false
    pendingPromptRef.current = pendingPrompt?.id ?? pendingPromptRef.current
    try { removeScoped('coisle.lastConv') } catch { /* ignore */ }
  }, [flushLive, pendingPrompt, commitMessages])

  // 主对话分枝：从任意一条消息切开，复制到新对话；原对话完全保留。
  const branchFrom = useCallback((message) => {
    const index = messages.findIndex((item) => item.id === message?.id)
    if (index < 0) return
    abortRef.current?.abort()
    flushLive()
    const slice = messages.slice(0, index + 1)
    if (!slice.length) return
    const token = threadsRef.current.beginThread()
    const id = `conv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const title = `${conversationTitle || '对话'} · 分枝`
    const at = new Date().toISOString()
    commitMessages(slice, token)
    setConversationId(id)
    setConversationTitle(title)
    setCreatedAt(at)
    convMetaRef.current = { id, title, createdAt: at }
    saveConversation({ id, title, createdAt: at, messages: toSaved(slice) }).catch(() => {})
    refreshConversations?.()
    showToast('已从这条消息分枝；原对话保留', 'success')
  }, [messages, conversationTitle, commitMessages, saveConversation, refreshConversations, showToast])

  useEffect(() => {
    const onKey = (e) => {
      // ⌘K 交给全局命令面板（全站搜索 + 命令）；新建对话改为 ⌘⇧O。
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        resetThread()
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        setSearchOpen((value) => !value)
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
        if (!e.shiftKey) return
        e.preventDefault()
        setSideOpen((value) => !value)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [resetThread])

  // Shell 的侧栏「新对话」通过 setChatKey 强制重挂 ChatView，发送/流式进行中会闪退。
  // 这里在捕获阶段接管该按钮：直接 resetThread 并在当前已挂载的 ChatView 内导航，
  // 既不修改 Shell.jsx，也保留「从任何页面点 + 都回到新对话」的行为。
  useEffect(() => {
    const onCapture = (event) => {
      const button = event.target?.closest?.('button')
      if (!button || button.getAttribute('aria-label') !== '新对话') return
      if (button.closest('.chat-view')) return
      if (!button.closest('.side-rail, .mobile-dock, .side-rail-panel')) return
      event.preventDefault()
      event.stopPropagation()
      resetThread()
      setHistoryOpen(false)
      onNavigate?.('chat')
    }
    document.addEventListener('click', onCapture, true)
    return () => document.removeEventListener('click', onCapture, true)
  }, [resetThread, onNavigate])

  // 草稿持久化：按 conversationId（未落盘时用 new）保存输入与引用气泡。
  useEffect(() => {
    const key = conversationId || 'new'
    if (draftOwnerRef.current === key) return
    draftOwnerRef.current = key
    const draft = readDraft(key)
    if (draft) {
      setInput(draft.input || '')
      setQuotes(draft.quotes || [])
    }
  }, [conversationId])

  useEffect(() => {
    const timer = setTimeout(() => {
      writeDraft(conversationId || 'new', { input, quotes })
    }, 260)
    return () => clearTimeout(timer)
  }, [input, quotes, conversationId])

  useEffect(() => {
    try { localStorage.setItem(SIDE_COLLAPSE_KEY, sideCollapsed ? '1' : '0') } catch { /* ignore */ }
  }, [sideCollapsed])

  useEffect(() => {
    try { localStorage.setItem('coisle.chat.todoDone.v1', JSON.stringify(todoDone)) } catch { /* ignore */ }
  }, [todoDone])

  useEffect(() => {
    if (!focusMessageId) return undefined
    const timer = setTimeout(() => {
      const el = document.getElementById(`msg-${focusMessageId}`)
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setTimeout(() => setFocusMessageId(''), 1600)
    }, 60)
    return () => clearTimeout(timer)
  }, [focusMessageId])

  const persistSnapshot = useCallback(async () => {
    const meta = convMetaRef.current
    if (!meta?.id) return
    try {
      await saveConversation({
        id: meta.id,
        title: meta.title || '新对话',
        createdAt: meta.createdAt || new Date().toISOString(),
        messages: toSaved(messagesRef.current),
      })
    } catch { /* 保存失败不打断阅读 */ }
  }, [saveConversation])

  const runLiteratureTool = useCallback(async (messageId, query, existingId = null, token = threadsRef.current.capture()) => {
    const toolId = existingId || `lit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
    const baseTool = { id: toolId, type: 'literature', query: String(query || '').slice(0, 160), loading: !offline, results: [] }
    const apply = (patch) => updateMessage(messageId, (m) => {
      const tools = Array.isArray(m.tools) ? m.tools : []
      return { ...m, tools: tools.map((t) => (t.id === toolId ? { ...t, ...patch } : t)) }
    }, token)
    const upsert = (patch) => updateMessage(messageId, (m) => {
      const tools = Array.isArray(m.tools) ? m.tools : []
      return {
        ...m,
        tools: tools.some((t) => t.id === toolId)
          ? tools.map((t) => (t.id === toolId ? { ...t, ...patch } : t))
          : [...tools, { ...baseTool, ...patch }],
      }
    }, token)
    if (offline) {
      upsert({ loading: false, error: cloud ? '云端检索暂不可用，请稍后重试。' : '本地服务未启动，暂时无法检索文献。' })
      return
    }
    upsert({ loading: true, error: '', results: [] })
    try {
      const res = await searchResearch({ q: baseTool.query, limit: 8 })
      if (!threadsRef.current.isCurrent(token)) return
      const results = (Array.isArray(res?.results) ? res.results : []).slice(0, 8)
      apply({ loading: false, results, error: '' })
    } catch (err) {
      if (!threadsRef.current.isCurrent(token)) return
      apply({ loading: false, results: [], error: err?.message || '多库检索失败' })
    }
    persistSnapshot()
  }, [offline, updateMessage, persistSnapshot])

  const runTimerTool = useCallback((messageId, options = {}, token = threadsRef.current.capture()) => {
    const tool = {
      id: `timer_${Date.now().toString(36)}`,
      type: 'timer',
      minutes: Math.max(5, Math.min(90, Number(options.minutes) || 25)),
      task: String(options.task || '').slice(0, 120),
    }
    updateMessage(messageId, (m) => ({ ...m, tools: [...(m.tools || []), tool] }), token)
    focusTimer.start(tool.minutes)
    if (tool.task) focusTimer.setTask(tool.task)
    window.dispatchEvent(new CustomEvent('coisle:focus-open', { detail: tool }))
    persistSnapshot()
  }, [updateMessage, persistSnapshot])

  const runLabTool = useCallback((messageId, text, token = threadsRef.current.capture()) => {
    const value = String(text || '').toLowerCase()
    let id = 'clt'
    if (/(回归|相关|拟合|散点|regression)/.test(value)) id = 'regression'
    else if (/(贝叶斯|概率|先验|bayes)/.test(value)) id = 'bayes'
    else if (/(抛体|运动|速度|角度|projectile)/.test(value)) id = 'projectile'
    const spec = getBuiltinLab(id)
    if (!spec) return
    const tool = { id: `lab_${Date.now().toString(36)}`, type: 'lab', spec }
    updateMessage(messageId, (m) => ({ ...m, tools: [...(m.tools || []), tool] }), token)
    persistSnapshot()
  }, [updateMessage, persistSnapshot])

  const updateSedimentStatus = useCallback((messageId, status, token = threadsRef.current.capture()) => {
    if (!messageId) return
    updateMessage(messageId, (m) => m.sediment
      ? { ...m, sediment: { ...m.sediment, status } }
      : m, token)
    persistSnapshot()
  }, [updateMessage, persistSnapshot])

  // 对话达到 3 轮用户发言后，最多做一次严格 JSON 沉淀提取；失败或不值得就静默。
  const runSediment = useCallback(async (finalMessages, messageId, token) => {
    if (sedimentCheckedRef.current || !threadsRef.current.isCurrent(token)) return
    const userTurns = finalMessages.filter((m) => m.role === 'user').length
    if (userTurns < 3 || !canChat || offline || !activeProfile) return
    sedimentCheckedRef.current = true
    const transcript = finalMessages
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content)
      .slice(-8)
      .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${String(m.content).slice(0, 1800)}`)
      .join('\n\n')
    try {
      const proposal = await runJsonTask('distill', { transcript, memories: memory, skills })
      if (!threadsRef.current.isCurrent(token)) return
      const memoryPart = proposal?.memory && String(proposal.memory.text || '').trim()
        ? {
            kind: ['Fact', 'Lesson', 'Pattern'].includes(proposal.memory.kind) ? proposal.memory.kind : 'Lesson',
            text: String(proposal.memory.text).trim().slice(0, 400),
            reason: String(proposal.memory.reason || '').trim().slice(0, 240),
          }
        : null
      const skillPart = proposal?.skill && String(proposal.skill.instructions || '').trim()
        ? {
            name: String(proposal.skill.name || '对话沉淀技能').trim().slice(0, 40),
            description: String(proposal.skill.description || '').trim().slice(0, 200),
            instructions: String(proposal.skill.instructions).trim().slice(0, 4000),
          }
        : null
      if (!memoryPart && !skillPart) return
      updateMessage(messageId, (m) => ({ ...m, sediment: { memory: memoryPart, skill: skillPart, status: 'pending' } }), token)
      persistSnapshot()
    } catch (err) {
      // 沉淀是锦上添花，不打扰正文；但失败要留在事件日志里，便于排查。
      logEvent({ type: 'artifact.emitted', payload: { kind: 'sediment.failed', message: String(err?.message || err).slice(0, 240) } })
    }
  }, [canChat, offline, activeProfile, memory, skills, updateMessage, persistSnapshot])

  const runAssistant = useCallback(async (prior, { convId, title, question, searchQuery, planOverride, token, createdAt: runCreatedAt, concept, hasLecture = false, modeOverride = '', depth = null, webData = null, globalSource = false, replaceId = '' }) => {
    if (!activeProfile || !threadsRef.current.isCurrent(token)) return
    const effectiveMode = modeOverride || mode
    const learningConcept = concept || currentConcept
    const effectivePlan = planOverride == null ? planMode : Boolean(planOverride)
    const assistantId = uid()
    const startedMs = Date.now()
    const convCreatedAt = runCreatedAt || createdAt || new Date().toISOString()
    const contextNotes = searchNotes(notes, searchQuery || question, 4)
    const contextExperiences = searchExperiences(experiences || [], searchQuery || question, 3)
    const usedMemory = memory.filter((m) => m.quotable !== false).slice(0, 10)
    const enabledSkills = (skills || []).filter((s) => s.enabled !== false && s.instructions)
    const enabledPlugins = plugins.filter((p) => p && p.enabled !== false && p.name)
    const manualChips = toolChips.filter((c) => c && c.name)
    const directives = manualChips.map((chip) => (
      `本轮用户手动启用${chip.type === 'plugin' ? '插件' : '技能'}「${chip.name}」。请优先并完整遵循其说明：\n${String(chip.instructions || chip.description || '').slice(0, 4000)}`
    ))
    const directorSignals = listen(question)
    const learnerState = readLearnerState({ messages: prior, concept: learningConcept })
    const directorTwin = {
      mastery: Number(learningConcept?.mastery) || 0,
      dueCards: dueCards.length,
      confidence: Number(learningConcept?.mastery) || 0.5,
      motivation: learnerState.motivation,
      recentErrors: learnerState.recentErrors,
    }
    let directorStance = chooseStance(directorSignals, directorTwin)
    let directorMoves = proposeMoves(directorSignals, directorStance.stance, directorTwin, { budget: 10 })
    let directorDecision = decide(rankMoves(directorMoves, { stance: directorStance.stance, twin: directorTwin, budget: 10, signals: directorSignals }))
    // 服务端 Director 是同一份决策的权威版本；离线/旧服务时回退到本地纯函数。
    const localStanceSnapshot = directorStance.stance
    try {
      if (!flagOn('serverDirector', true)) throw new Error('server director disabled')
      const decision = await api('/api/director/decide', {
        method: 'POST',
        body: {
          signals: directorSignals,
          twin: directorTwin,
          concept: learningConcept ? { id: learningConcept.id, name: learningConcept.name, mastery: learningConcept.mastery, attempts: learningConcept.attempts } : null,
          messages: prior.slice(-8).map((message) => ({ role: message.role, content: String(message.content || '').slice(0, 1200) })),
        },
      })
      if (decision?.stance?.stance) {
        if (decision.stance.stance !== localStanceSnapshot) {
          logEvent({ type: 'stance.taken', payload: { shadow: true, local: localStanceSnapshot, server: decision.stance.stance, reason: decision.stance.reason } })
        }
        directorStance = decision.stance
        directorMoves = Array.isArray(decision.moves) ? decision.moves : directorMoves
        directorDecision = decision.decision || directorDecision
        // 情绪以前到这里就被丢掉了：正文生成从没读过它，所以"讲得没人味"是接线问题而不是措辞问题。
        // 导演在 runAssistant 里跑，课程请求在 send 里发，跨 useCallback 只能走 ref 传。
        if (decision.affect && typeof decision.affect === 'object') turnAffectRef.current = decision.affect
      }
    } catch { /* 本地导演继续工作 */ }
    // 服务端没回情绪状态时，用本地判出的困惑/挫败兜底：情绪不能因为一次网络失败就消失
    if (!turnAffectRef.current && directorSignals.confusion) turnAffectRef.current = { state: 'confused', confidence: 0.5, evidence: ['local-signals'] }
    if (!turnAffectRef.current && directorSignals.frustration) turnAffectRef.current = { state: 'frustrated', confidence: 0.5, evidence: ['local-signals'] }
    setTutorNudge(directorStance.stance === 'support' && (learnerState.motivation === 'low' || directorSignals.frustration)
      ? { reason: directorStance.reason, evidence: learnerState.evidence }
      : null)
    const directionPrompt = `## 本轮姿态（内部判断，不要把标签说给用户）\n${STANCE_PROMPTS[directorStance.stance] || ''}${directorDecision.move ? `\n本轮优先动作：${MOVE_LABELS[directorDecision.move] || directorDecision.move}。` : ''}`
    logEvent({ type: 'stance.taken', payload: { stance: directorStance.stance, reason: directorStance.reason } })
    if (directorDecision.move) logEvent({ type: 'move.selected', payload: { move: directorDecision.move, reason: directorDecision.reason } })

    const threadHistory = summarizeThread(prior, { maxTurns: 4, budget: 1200 })
    const bounded = buildSystemBounded({
      mode: effectiveMode,
      style: config?.prefs?.style || 'balanced',
      explainStyle: config?.prefs?.explainStyle || 'auto',
      hasLecture,
      memories: usedMemory,
      notes: contextNotes,
      notePool: notes,
      cards: cards.items,
      seeds: seedNotes,
      events: eventQueue.confirmed().slice(-20),
      usage: contextUsage,
      retrievalBudget: { totalTokens: 4000, maxItemTokens: 500, maxItems: 8 },
      threadSummary: threadHistory.summary,
      skills,
      plugins,
      directives,
      experiences: contextExperiences,
      agent,
      strict,
      plan: effectivePlan,
      query: searchQuery || question,
      profileName: activeProfile.model || activeProfile.name,
      concept: learningConcept,
      depth,
    })
    const contextManifest = bounded.manifest
    const retrievalManifest = contextManifest?.context || null
    const projectedState = buildLearnerState({ plan })
    const system = [bounded.system, personaPrompt(buildPersona(loadProfileSettings())), studyMethodPrompt(config?.prefs), directionPrompt, learnerStatePrompt(projectedState)].filter(Boolean).join('\n\n')
    const apiMessages = threadHistory.keptMessages
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content)

    const engineCounts = retrievalManifest?.counts || null
    const contextDetail = engineCounts
      ? `${engineCounts.selected || 0} 条上下文（笔记 ${engineCounts.note || 0} · 种子 ${engineCounts.seed || 0} · 卡片 ${engineCounts.card || 0} · 记忆 ${engineCounts.memory || 0}） · 约 ${retrievalManifest.tokens || contextManifest.totalTokens || 0} tokens`
      : `${contextNotes.length} 篇笔记${contextExperiences.length ? ` · ${contextExperiences.length} 张经验卡` : ''} · ${usedMemory.length} 条记忆 · 约 ${contextManifest.totalTokens || contextManifest.tokens || 0} tokens`
    const toolNames = [...enabledSkills.map((s) => `技能 ${s.name}`), ...enabledPlugins.map((p) => `插件 ${p.name}`), ...manualChips.map((c) => `本轮 ${c.name}`)]
    const traceSteps = [
      { id: 'direction', label: '本轮姿态', detail: `${STANCE_LABELS[directorStance.stance] || directorStance.stance}${directorDecision.move ? ` · ${MOVE_LABELS[directorDecision.move] || directorDecision.move}` : ''}`, status: 'done' },
      { id: 'context', label: '检索本地上下文', detail: contextDetail, status: 'done' },
      { id: 'tools', label: '组装技能与插件', detail: toolNames.length ? toolNames.slice(0, 6).join('、') : '未注入技能或插件', status: 'done' },
      { id: 'model', label: `调用 ${activeProfile.model || activeProfile.name}`, detail: '等待首个 token', status: 'running' },
    ]
    const placeholder = {
      id: assistantId,
      role: 'assistant',
      content: '',
      reasoning: '',
      trace: traceSteps,
      createdAt: new Date().toISOString(),
      streaming: true,
      conceptId: learningConcept?.id || '',
      conceptName: learningConcept?.name || '',
      meta: { model: activeProfile.model, profile: activeProfile.name, traceSteps },
    }
    liveRef.current = { prior, acc: '', reasoning: '', trace: traceSteps, convId, title, assistantId, createdAt: convCreatedAt, token, concept: learningConcept }
    commitMessages((current) => [...(replaceId ? current.filter((message) => message.id !== replaceId) : current), placeholder], token)
    setStreaming(true)
    const controller = new AbortController()
    abortRef.current = controller
    let acc = ''
    let reasoningAcc = ''
    let status = 'succeeded'
    let contentBatch = null
    let reasoningBatch = null

    try {
      // 增量先入缓冲区，约 10 帧/秒刷新，避免长回答把主线程卡死。
      contentBatch = createStreamBatcher(() => {
        if (!threadsRef.current.isCurrent(token)) return
        updateMessage(assistantId, (m) => (m.content === acc ? m : { ...m, content: acc }), token)
      })
      reasoningBatch = createStreamBatcher(() => {
        if (!threadsRef.current.isCurrent(token)) return
        updateMessage(assistantId, (m) => ({
          ...m,
          reasoning: reasoningAcc,
          trace: (m.trace || []).map((s) => (s.id === 'model' ? { ...s, detail: `已返回 ${reasoningAcc.length} 字推理` } : s)),
        }), token)
      })
      const streamHandlers = {
        onDelta: (delta) => {
          if (!threadsRef.current.isCurrent(token)) return
          acc += delta
          if (liveRef.current?.token === token) liveRef.current.acc = acc
          contentBatch.push()
        },
        onReasoning: (delta) => {
          if (!threadsRef.current.isCurrent(token)) return
          reasoningAcc += delta
          if (liveRef.current?.token === token) liveRef.current.reasoning = reasoningAcc
          reasoningBatch.push()
        },
        onRetry: (info) => {
          if (!threadsRef.current.isCurrent(token)) return
          updateMessage(assistantId, (m) => ({
            ...m,
            trace: (m.trace || []).map((s) => (s.id === 'model' ? { ...s, detail: `模型空响应，正在重试一次（${info?.reason || 'retry'}）` } : s)),
          }), token)
        },
        onReset: () => {
          if (!threadsRef.current.isCurrent(token)) return
          acc = ''
          reasoningAcc = ''
          if (liveRef.current?.token === token) {
            liveRef.current.acc = ''
            liveRef.current.reasoning = ''
          }
          updateMessage(assistantId, (m) => ({
            ...m,
            content: '',
            reasoning: '',
            trace: (m.trace || []).map((s) => (s.id === 'model' ? { ...s, detail: '正在重试一次…' } : s)),
          }), token)
        },
        signal: controller.signal,
      }
      let res
      try {
        res = await streamChatWithReasoning({
          messages: apiMessages,
          system,
          contextManifest,
          profileId: activeProfile.id,
          temperature: config?.prefs?.temperature,
          maxTokens: Math.max(4096, Number(config?.prefs?.maxTokens) || 2048),
          reasoningEffort: readReasoningEffort(),
        }, streamHandlers)
      } catch (streamError) {
        // 部分上游会把长系统提示或工具说明误判为风险内容；在还没有输出时用精简上下文重试一次。
        const moderation = /安全|敏感|拦截|风险|risk|sensitive|filter|moderation/i.test(streamError?.message || '')
        if (acc || !moderation) throw streamError
        showToast('上游触发了安全策略，正在用精简上下文重试一次', 'info')
        res = await streamChatWithReasoning({
          messages: apiMessages.slice(-1),
          system: '你是 COISLE 学习助手。只回答用户当前问题，用中文 Markdown，简洁、可验证；材料不足时明确说明。',
          profileId: activeProfile.id,
          temperature: 0.4,
          maxTokens: Math.min(1200, Number(config?.prefs?.maxTokens) || 2048),
        }, streamHandlers)
      }
      if (!threadsRef.current.isCurrent(token)) return
      contentBatch.flush()
      reasoningBatch.flush()
      const aborted = Boolean(res?.aborted) || controller.signal.aborted
      if (aborted) status = 'stopped'
      if (res?.truncated) {
        status = 'partial'
        showToast('上游连接中断，已保留已生成的部分内容', 'warn')
        traceSteps.push({ id: 'stream', status: 'warn', label: '连接中断', detail: '未收到完成事件，已保留部分内容' })
      }
      const parsed = attachVisualFallback(parseAssistantOutput(acc), question)
      if (learningConcept) {
        parsed.cards = parsed.cards.map((card) => card?.type === 'quiz' ? {
          ...card,
          conceptId: card.conceptId || learningConcept.id,
          topic: card.topic || learningConcept.name,
        } : card)
      }
      const links = extractUrls(parsed.text)
      const relatedNotes = searchNotes(notes, searchQuery || question, 8)
        .filter((note) => !contextNotes.some((item) => item.path === note.path))
        .slice(0, 2)
        .map((note) => ({ path: note.path, title: note.title, excerpt: note.excerpt, reason: '与本次问题关键词相近，可建立双链继续追' }))
      const suggestions = [...(parsed.suggestions || [])]
      if (!suggestions.length && shouldSuggestTeam(searchQuery || question) && Array.isArray(teamsData?.teams) && teamsData.teams.length) {
        suggestions.push({
          action: 'escalate_team',
          reason: '这个问题包含多个可并行子问题，适合交给专家团做多视角核验；产出会回到这段对话。',
          label: '交给专家团多视角检查',
        })
      }
      const elapsed = Date.now() - startedMs
      const finalTrace = traceSteps.map((step) => (step.id === 'model'
        ? { ...step, detail: `${parsed.text.length} 字 · ${Math.round(elapsed / 100) / 10}s`, status: aborted ? 'warn' : 'done' }
        : step))
      const meta = {
        model: activeProfile.model,
        profile: activeProfile.name,
        agent: agent?.name || '通用助手',
        contextNotes: contextNotes.map((n) => ({ path: n.path, title: n.title })),
        retrieval: retrievalManifest,
        contextTokens: Number(retrievalManifest?.tokens ?? contextManifest?.totalTokens ?? 0) || 0,
        threadHistory: threadHistory.manifest,
        experiencesUsed: contextExperiences.map((c) => ({ id: c.id, title: c.title, reason: c.reason })),
        memoryUsed: usedMemory.length,
        skillsInjected: enabledSkills.map((s) => s.name),
        pluginsInjected: enabledPlugins.map((p) => p.name),
        manualTools: manualChips.map((c) => ({ type: c.type, name: c.name })),
        planMode: effectivePlan,
        links,
        webSources: webData?.results || [],
        depth,
        reasoningEffort: readReasoningEffort(),
        source: globalSource ? 'global' : '',
        ms: elapsed,
      }
      const finalMsg = {
        id: assistantId,
        role: 'assistant',
        content: parsed.text,
        streaming: false,
        cards: parsed.cards,
        labs: parsed.labs,
        ui: parsed.ui,
        plan: parsed.plan,
        reasoning: reasoningAcc,
        trace: finalTrace,
        meta,
        stopped: aborted,
        suggestions,
        connections: relatedNotes,
        conceptId: learningConcept?.id || '',
        conceptName: learningConcept?.name || '',
        createdAt: new Date().toISOString(),
      }
      const finalMessages = updateMessage(assistantId, finalMsg, token)
      if (!finalMessages.some((m) => m.id === assistantId)) return
      try {
        await saveConversation({
          id: convId,
          title,
          createdAt: convCreatedAt,
          messages: toSaved(finalMessages),
        })
        if (!threadsRef.current.isCurrent(token)) return
        refreshConversations()
      } catch {
        showToast('回答已生成，但保存失败；刷新前请先复制或重试', 'warn')
      }
      if (!threadsRef.current.isCurrent(token)) return
      if (liveRef.current?.token === token) liveRef.current = null
      try { window.dispatchEvent(new CustomEvent('coisle:chat-complete', { detail: { messageId: assistantId } })) } catch { /* ignore */ }
      logRunQuietly({
        id: `run_${assistantId}`,
        title,
        question: searchQuery || question,
        answerPreview: parsed.text.slice(0, 200),
        mode,
        agent: agent?.name || '通用助手',
        model: activeProfile.model,
        profile: activeProfile.name,
        provider: activeProfile.type,
        startedAt: new Date(startedMs).toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs,
        status,
        steps: [
          { type: 'context', notes: contextNotes.map((n) => n.path), memory: usedMemory.length, experiences: contextExperiences.map((c) => c.id) },
          { type: 'provider', provider: activeProfile.type, model: activeProfile.model },
          { type: 'stream', chars: parsed.text.length },
          ...(reasoningAcc ? [{ type: 'reasoning', chars: reasoningAcc.length }] : []),
          ...(parsed.plan ? [{ type: 'plan', steps: parsed.plan.steps?.length || 0 }] : []),
          ...(parsed.cards.length ? [{ type: 'cards', count: parsed.cards.length }] : []),
        ],
        cards: parsed.cards.length,
        links: links.length,
        evidence: { checked: 0, total: links.length },
      })
      // 模型显式请求的工具：在最终消息上内嵌打开，不打断正文
      // 若用户消息已经由意图检测打开了同类工具，则不重复
      const priorTools = prior.flatMap((m) => (Array.isArray(m.tools) ? m.tools : []))
      const hasLiterature = priorTools.some((t) => t.type === 'literature')
      const hasTimer = priorTools.some((t) => t.type === 'timer')
      for (const request of parsed.requests || []) {
        if (request.type === 'literature' && request.query && !hasLiterature) runLiteratureTool(assistantId, request.query, null, token)
        else if (request.type === 'timer' && !hasTimer) runTimerTool(assistantId, request, token)
      }
      runSediment(finalMessages, assistantId, token)
      if (aborted) showToast('已停止生成 · 已保留当前内容', 'info')
    } catch (err) {
      if (!threadsRef.current.isCurrent(token)) return
      const aborted = err?.name === 'AbortError' || controller.signal.aborted
      if (aborted) {
        const parsed = parseAssistantOutput(acc)
        const stoppedMsg = {
          id: assistantId,
          role: 'assistant',
          content: parsed.text,
          streaming: false,
          labs: parsed.labs,
          plan: parsed.plan,
          reasoning: reasoningAcc,
          trace: traceSteps.map((s) => (s.id === 'model' ? { ...s, status: 'warn', detail: '已停止生成' } : s)),
          suggestions: parsed.suggestions,
          stopped: true,
          createdAt: new Date().toISOString(),
        }
        const finalMessages = updateMessage(assistantId, stoppedMsg, token)
        if (!finalMessages.some((m) => m.id === assistantId)) return
        try {
          await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(finalMessages) })
        } catch { /* ignore */ }
        if (!threadsRef.current.isCurrent(token)) return
        if (liveRef.current?.token === token) liveRef.current = null
        showToast('已停止生成', 'info')
        return
      }
      const message = err?.message || '模型调用失败'
      if (err?.code === 'quota_exceeded' || err?.code === 'site_api_disabled') {
        const reset = err?.resetAt
          ? new Date(err.resetAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
          : ''
        const notice = err.code === 'site_api_disabled'
          ? '站点公共 API 已被管理员暂停。可在「设置 → 模型与 API」使用自己的 Key。'
          : `站点公共 API 额度已用完${reset ? `，${reset} 重置` : ''}。可在「设置 → 模型与 API」使用自己的 Key。`
        setQuotaNotice(notice)
        showToast(notice, 'warn')
      }
      const failedMsg = buildFailedAssistantMessage({
        id: assistantId,
        parsed: parseAssistantOutput(acc),
        reasoning: reasoningAcc,
        trace: traceSteps.map((s) => (s.id === 'model' ? { ...s, status: 'warn', detail: message } : s)),
        error: message,
        createdAt: new Date().toISOString(),
      })
      const finalMessages = updateMessage(assistantId, failedMsg, token)
      if (!finalMessages.some((m) => m.id === assistantId)) return
      try {
        await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(finalMessages) }).catch(() => {})
        if (!threadsRef.current.isCurrent(token)) return
        refreshConversations()
      } catch { /* ignore */ }
      if (!threadsRef.current.isCurrent(token)) return
      if (liveRef.current?.token === token) liveRef.current = null
      logRunQuietly({
        id: `run_${assistantId}`,
        title,
        question: searchQuery || question,
        mode,
        model: activeProfile.model,
        profile: activeProfile.name,
        startedAt: new Date(startedMs).toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs,
        status: 'failed',
        steps: [{ type: 'error', message }],
        cards: 0,
        links: 0,
      })
    } finally {
      contentBatch?.stop()
      reasoningBatch?.stop()
      if (threadsRef.current.isCurrent(token)) {
        setStreaming(false)
        abortRef.current = null
        if (liveRef.current?.token === token) liveRef.current = null
        if (status === 'succeeded') {
          setSavedFlash(true)
          clearTimeout(savedFlashTimerRef.current)
          savedFlashTimerRef.current = setTimeout(() => setSavedFlash(false), 2600)
        }
      }
    }
  }, [activeProfile, config, mode, notes, seedNotes, contextUsage, cards.items, memory, skills, plugins, toolChips, planMode, experiences, agent, strict, createdAt, currentConcept, saveConversation, logRunQuietly, refreshConversations, showToast, commitMessages, updateMessage, runLiteratureTool, runTimerTool, runSediment, teamsData])

  const applyAutoTools = useCallback((text, userMsgId, token) => {
    let intents = detectToolIntents(text)
    // 已经携带文献上下文块（或由「AI 伴读」自动发起）时不再重复检索
    if (/【文献检索上下文】|请做我的文献伴读/.test(String(text || ''))) {
      intents = intents.filter((type) => type !== 'literature')
    }
    if (!intents.length || !userMsgId) return
    if (intents.includes('literature')) runLiteratureTool(userMsgId, literatureQueryOf(text), null, token)
    if (intents.includes('lab')) runLabTool(userMsgId, text, token)
    if (intents.includes('timer')) runTimerTool(userMsgId, { minutes: 25, task: String(text).slice(0, 80) }, token)
  }, [runLiteratureTool, runLabTool, runTimerTool])

  const runCollab = useCallback(async ({ prior, convId, title, createdAt: convCreatedAt, rawText, token, learningConcept }) => {
    const roster = (teamsData?.teams || [])
      .filter((team) => team?.id && Array.isArray(team.members) && team.members.length)
      .map((team) => ({
        id: team.id,
        name: team.name,
        goal: String(team.goal || '').slice(0, 120),
        members: team.members.filter((member) => member?.name).map((member) => ({ name: member.name, role: String(member.role || '').slice(0, 60) })),
      }))
    if (!roster.length || !canChat) return false
    const placeholderId = uid()
    commitMessages((current) => [...current, {
      id: placeholderId,
      role: 'assistant',
      content: '大总管正在拆单：先判断需要哪些专家，再并行推进…',
      streaming: true,
      createdAt: new Date().toISOString(),
      meta: { model: 'SuperAgent', profile: '多专家协作', collab: true, source: '' },
      conceptId: learningConcept?.id || '',
      conceptName: learningConcept?.name || '',
    }], token)
    setStreaming(true)
    const rosterText = roster.map((team) => [
      `- ${team.name}（teamId=${team.id}）目标：${team.goal || '未填写'}`,
      ...team.members.map((member) => `  · ${member.name}（${member.role || '成员'}）`),
    ].join('\n')).join('\n')
    let plan = null
    try {
      const data = await getJson({
        system: [
          '你是 COISLE 的全局大总管。用户只对你说一句话，你要判断是否需要多专家并行。',
          '只输出 JSON，不要代码块：{"reply":"一句话说明","reason":"为什么这样分工","tasks":[{"teamId":"","members":["成员名"],"task":"子任务+交付物+验收标准"}]}',
          '简单问题返回空 tasks；最多 3 个任务，每个任务 1–3 位成员；只能用名册里真实存在的 teamId 和成员名。',
          '用户已经明确选择多专家/分工模式时，至少派 1 个最合适的任务，不要返回空。',
        ].join('\n'),
        messages: [{ role: 'user', content: `全局名册：\n${rosterText}\n\n用户任务：${rawText}` }],
        profileId: activeProfile?.id,
        temperature: 0.2,
        maxTokens: 1200,
        task: 'json',
      })
      plan = parseJsonLoose(data?.text || data?.message || data)
    } catch {
      plan = null
    }
    const tasks = (Array.isArray(plan?.tasks) ? plan.tasks : []).slice(0, 3).map((item) => {
      const team = roster.find((entry) => entry.id === String(item?.teamId || ''))
      if (!team) return null
      const requested = Array.isArray(item?.members) ? item.members.map((name) => String(name).trim()) : []
      const members = team.members.filter((member) => requested.includes(member.name)).slice(0, 3)
      const task = String(item?.task || '').trim().slice(0, 900)
      if (!task) return null
      return { teamId: team.id, teamName: team.name, members: members.length ? members : team.members.slice(0, 1), task }
    }).filter(Boolean)
    if (!tasks.length) {
      const fallbackTeam = roster[0]
      if (!fallbackTeam) {
        commitMessages((current) => current.filter((message) => message.id !== placeholderId), token)
        setStreaming(false)
        return false
      }
      tasks.push({
        teamId: fallbackTeam.id,
        teamName: fallbackTeam.name,
        members: fallbackTeam.members.slice(0, 1),
        task: rawText,
      })
    }
    updateMessage(placeholderId, {
      content: `已拆成 ${tasks.length} 件，正在并行推进：\n${tasks.map((task, index) => `${index + 1}. ${task.teamName} · ${task.members.map((member) => member.name).join('、')}：${task.task.slice(0, 80)}`).join('\n')}`,
    }, token)
    const results = await Promise.all(tasks.map(async (task) => {
      try {
        const run = await runTeam({ teamId: task.teamId, task: `${task.members.map((member) => `@${member.name}`).join(' ')} ${task.task}` })
        return { ...task, run: run || null, ok: Boolean(run && run.status !== 'error'), error: run?.status === 'error' ? (run.agentOutputs?.find((output) => output?.error)?.error || '团队执行失败') : '' }
      } catch (err) {
        return { ...task, run: null, ok: false, error: String(err?.message || err).slice(0, 240) }
      }
    }))
    if (!threadsRef.current.isCurrent(token)) return true
    updateMessage(placeholderId, { content: '各专家已返回，大总管正在合并、保留分歧与证据…' }, token)
    let synthesis = ''
    try {
      const data = await getJson({
        system: [
          '你是 COISLE 的全局大总管，只做合并与验收。',
          '先给结论，再给分工；保留分歧、失败与证据缺口；不得引入结果之外的新事实、数字或链接。',
          '最后必须给出 5 行回执，每行以 `- ` 开头：任务 / 派单 / 产出 / 证据与来源 / 下一步。中文 Markdown，900 字以内。',
        ].join('\n'),
        messages: [{
          role: 'user',
          content: [
            `用户任务：${rawText}`,
            `派单理由：${plan?.reason || '未说明'}`,
            '',
            ...results.map((item) => [
              `### ${item.teamName} · ${item.members.map((member) => member.name).join('、')}`,
              item.ok ? String(item.run?.synthesis || item.run?.text || '（团队没有返回文本）').slice(0, 5000) : `执行失败：${item.error}`,
            ].join('\n')),
          ].join('\n'),
        }],
        profileId: activeProfile?.id,
        temperature: 0.25,
        maxTokens: 1600,
      })
      synthesis = String(data?.text || '').trim()
    } catch {
      synthesis = ''
    }
    const finalMsg = {
      id: placeholderId,
      role: 'assistant',
      content: synthesis || `已完成 ${results.filter((item) => item.ok).length}/${results.length} 个派单。`,
      streaming: false,
      collabPlan: { reply: String(plan?.reply || ''), reason: String(plan?.reason || ''), tasks },
      collabRuns: results.map((item) => item.run).filter(Boolean),
      meta: { model: 'SuperAgent', profile: '多专家协作', collab: true },
      conceptId: learningConcept?.id || '',
      conceptName: learningConcept?.name || '',
      createdAt: new Date().toISOString(),
    }
    const finalMessages = commitMessages((current) => current.map((message) => (message.id === placeholderId ? finalMsg : message)), token)
    await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(finalMessages) }).catch(() => undefined)
    refreshConversations()
    results.forEach((item) => {
      if (!item.run) return
      addSessionArtifact({
        kind: 'team',
        id: item.run.id || `collab:${item.teamId}:${placeholderId}`,
        title: `${item.teamName} · ${item.task.slice(0, 40)}`,
        view: 'teams',
        payload: { teamId: item.teamId, runId: item.run.id },
      })
    })
    advanceSession('consolidate', {
      nextAction: { label: '查看协作回执', view: 'teams', payload: { teamId: tasks[0].teamId } },
    })
    setStreaming(false)
    showToast(`多专家已完成 · ${results.filter((item) => item.ok).length}/${results.length} 个结果`, 'success')
    return true
  }, [teamsData, canChat, activeProfile?.id, commitMessages, updateMessage, runTeam, saveConversation, refreshConversations, addSessionArtifact, advanceSession, showToast])

  const [studioAsk, setStudioAsk] = useState(null)
  const [exportFor, setExportFor] = useState(null)
  const [linkRead, setLinkRead] = useState(null)

  // 分档生成：标准/精做走服务端任务，每步一个请求，进度实时写回这条气泡。
  const runStudioJob = useCallback(async ({ kind, topic, tier, placeholderId, token }) => {
    // 代理/VPN 掐断长请求时浏览器只会抛 network error；任务状态在服务端，重试同一步是安全的。
    const withRetry = async (label, action) => {
      let lastError = null
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try { return await action() } catch (error) {
          lastError = error
          if (!threadsRef.current.isCurrent(token)) throw error
          await new Promise((resolve) => setTimeout(resolve, 900 * (attempt + 1)))
        }
      }
      throw lastError || new Error(`${label}失败`)
    }
    const created = await withRetry('创建任务', () => api('/api/game/jobs', {
      method: 'POST',
      body: { topic, kind, tier, concept: currentConcept ? { id: currentConcept.id, name: currentConcept.name } : null },
    }))
    let job = created?.job
    if (!job?.id) throw new Error('任务没有创建成功')
    const stepLabels = { spec: '玩法设计', palette: '配色与特效', code: '写代码', check: '自检可玩性', polish: '按自检修复' }
    for (let round = 0; round < 8 && job.status !== 'done' && job.status !== 'failed'; round += 1) {
      if (!threadsRef.current.isCurrent(token)) return job
      // 单步失败不再让整单报废：已经写出 HTML 就直接交付。
      let advanced = null
      try {
        advanced = await withRetry('生成步骤', () => api(`/api/game/jobs/${job.id}/advance`, { method: 'POST' }))
      } catch (error) {
        const fresh = await api(`/api/game/jobs/${encodeURIComponent(job.id)}`).catch(() => null)
        if (fresh?.job?.html) return { ...fresh.job, notes: `${fresh.job.notes || ''}\n网络中断，交付已完成部分。` }
        throw error
      }
      job = advanced?.job || job
      const doneSteps = (job.stepsDone || []).map((step) => stepLabels[step] || step).join(' → ')
      commitMessages((current) => current.map((message) => (message.id === placeholderId ? {
        ...message,
        content: `正在分步生成（${job.progress || 0}%）：${doneSteps || '准备中'}\n\n这一步做完会自动继续；选「精做」会多花一两分钟，但成品更完整。`,
      } : message)), token)
    }
    return job
  }, [api, commitMessages, currentConcept])

  const generateGame = useCallback(async (topicArg = '', tierArg = 'fast') => {
    if (!canChat || !activeProfile) { showToast('先接入一个模型，再现场编游戏', 'warn'); return }
    const lastAssistant = [...messagesRef.current].reverse().find((message) => message.role === 'assistant' && message.content)
    const topic = String(topicArg || input || currentConcept?.name || conversationTitle || lastAssistant?.content || '一个能练手的学习游戏').slice(0, 600)
    const meta = convMetaRef.current || {}
    const convId = meta.id || `conv_${Date.now().toString(36)}`
    const convTitle = meta.title || `现场编游戏 · ${topic.slice(0, 24)}`
    const convCreatedAt = meta.createdAt || new Date().toISOString()
    if (!meta.id) {
      convMetaRef.current = { id: convId, title: convTitle, createdAt: convCreatedAt }
      setConversationId(convId)
      setConversationTitle(convTitle)
      setCreatedAt(convCreatedAt)
    }
    ensureSession({ conversationId: convId, title: convTitle, goal: topic, mode: 'learn' })
    const token = threadsRef.current.beginRun()
    sendingRef.current = token
    setStreaming(true)
    setInput('')
    const userMsg = {
      id: uid(),
      role: 'user',
      content: `现场编一个能练「${topic}」的小游戏：要能玩、有目标、有分数或关卡，不要静态示意图。`,
      display: `现场编游戏 · ${topic.slice(0, 40)}`,
      createdAt: new Date().toISOString(),
    }
    const placeholderId = uid()
    const prior = [...messagesRef.current, userMsg]
    commitMessages([...prior, {
      id: placeholderId,
      role: 'assistant',
      content: '正在写一个可玩的小游戏：先定玩法，再写单文件 HTML，最后放进沙箱…',
      streaming: true,
      meta: { model: 'Game Studio', profile: '现场生成', gameStudio: true },
      createdAt: new Date().toISOString(),
    }], token)
    try {
      let html = ''
      let parsed = null
      if (tierArg === 'fast') {
        const shot = await generateStudioHtml({
          system: [
            '你是 COISLE 的游戏设计师。直接输出一个完整可运行的单文件 HTML 文档：从 <!DOCTYPE html> 开始，到 </html> 结束。不要 JSON，不要 Markdown 代码块，不要解释。',
            '要求：自包含，内联 CSS/JS，不用外部图片/字体/CDN/网络请求；用 canvas 或 DOM 实现 60fps 交互；键盘与触摸都能玩；有明确目标、分数、关卡或倒计时；有开始/重开；画面要像 4399 / 星露谷那样有反馈（粒子、动画、音效可选 WebAudio）；适配 320–1200px 宽；body 不要滚动；<title> 写游戏名。',
            '玩法必须直接练用户给的概念：把概念变成操作、决策或关卡，不要只换皮。',
          ].join('\n'),
          question: `概念/任务：${topic}\n请设计并实现一个小游戏。`,
          profileId: activeProfile.id,
          temperature: 0.5,
        })
        html = shot.html
        parsed = shot.parsed
      } else {
        const job = await runStudioJob({ kind: 'game', topic, tier: tierArg, placeholderId, token })
        if (job.status === 'failed') throw new Error(job.error || '分步生成失败')
        if (!threadsRef.current.isCurrent(token)) return
        html = sanitizeGameHtml(job.html)
        parsed = null
        if (!html) throw new Error('任务完成了但没有产出 HTML')
      }
      const game = {
        title: titleFromHtml(html, '现场编的小游戏'),
        instructions: String(parsed?.instructions || '先看目标，再动手；卡住时先预测下一步会发生什么。').slice(0, 240),
        html,
      }
      const finalMsg = {
        id: placeholderId,
        role: 'assistant',
        content: `给你编了一个「${game.title}」：${game.instructions || '直接开始玩，先看目标再动手。'}`,
        streaming: false,
        customGame: game,
        meta: { model: 'Game Studio', profile: '现场生成', gameStudio: true },
        createdAt: new Date().toISOString(),
      }
      const finalMessages = commitMessages((current) => current.map((message) => (message.id === placeholderId ? finalMsg : message)), token)
      await saveConversation({ id: convId, title: convTitle, createdAt: convCreatedAt, messages: toSaved(finalMessages) }).catch(() => undefined)
      refreshConversations()
      advanceSession('interact', {
        nextAction: { label: '玩一局，再回来讲', view: 'chat', prompt: `我刚玩完「${game.title}」。请根据游戏目标问我 1 个问题，判断我是否真的理解了「${topic.slice(0, 60)}」。` },
      })
      showToast('小游戏已生成 · 在沙箱里直接玩', 'success')
    } catch (err) {
      const message = String(err?.message || '现场编游戏失败').slice(0, 240)
      const finalMessages = commitMessages((current) => current.map((item) => (item.id === placeholderId ? {
        id: placeholderId, role: 'assistant', content: '', streaming: false, error: message, createdAt: new Date().toISOString(),
      } : item)), token)
      await saveConversation({ id: convId, title: convTitle, createdAt: convCreatedAt, messages: toSaved(finalMessages) }).catch(() => undefined)
      showToast(message, 'warn')
    } finally {
      if (sendingRef.current === token) sendingRef.current = null
      setStreaming(false)
    }
  }, [canChat, activeProfile, input, currentConcept, conversationTitle, showToast, commitMessages, refreshConversations, advanceSession, ensureSession])

  const generateExperiment = useCallback(async (topicArg = '', tierArg = 'fast') => {
    if (!canChat || !activeProfile) { showToast('先接入一个模型，再现场生成实验', 'warn'); return }
    const lastAssistant = [...messagesRef.current].reverse().find((message) => message.role === 'assistant' && message.content)
    const topic = String(topicArg || input || currentConcept?.name || conversationTitle || lastAssistant?.content || '一个可操作的实验').slice(0, 600)
    const token = threadsRef.current.beginRun()
    sendingRef.current = token
    setStreaming(true)
    setInput('')
    const userMsg = {
      id: uid(),
      role: 'user',
      content: `现场生成一个可操作的「${topic}」实验：有参数、有实时结果、有预测和检查。`,
      display: `现场实验 · ${topic.slice(0, 40)}`,
      createdAt: new Date().toISOString(),
    }
    const placeholderId = uid()
    const prior = [...messagesRef.current, userMsg]
    commitMessages([...prior, {
      id: placeholderId,
      role: 'assistant',
      content: '正在生成一个可操作实验：参数 → 运行 → 观察 → 检查…',
      streaming: true,
      meta: { model: 'Lab Studio', profile: '现场生成', labStudio: true },
      createdAt: new Date().toISOString(),
    }], token)
    try {
      let html = ''
      let parsed = null
      if (tierArg === 'fast') {
        const shot = await generateStudioHtml({
          system: [
            '你是 COISLE 的实验设计师。直接输出一个完整可运行的单文件 HTML 文档：从 <!DOCTYPE html> 开始，到 </html> 结束。不要 JSON，不要 Markdown 代码块，不要解释。',
            '要求：自包含，内联 CSS/JS，不用外部资源/网络；至少有一个可拖/可输入的参数，参数变化后图表、数值或可视结果实时更新；包含预测提示、结果读数、重置按钮和一道检查问题；适配 320–1200px；body 不滚动；<title> 写实验名。',
            '实验必须直接演示用户给的概念，不要只放静态文字。',
          ].join('\n'),
          question: `概念/任务：${topic}\n请设计并实现这个实验。`,
          profileId: activeProfile.id,
          temperature: 0.4,
        })
        html = shot.html
        parsed = shot.parsed
      } else {
        const job = await runStudioJob({ kind: 'lab', topic, tier: tierArg, placeholderId, token })
        if (job.status === 'failed') throw new Error(job.error || '分步生成失败')
        if (!threadsRef.current.isCurrent(token)) return
        html = sanitizeGameHtml(job.html)
        parsed = null
        if (!html) throw new Error('任务完成了但没有产出 HTML')
      }
      const lab = {
        title: titleFromHtml(html, '现场生成的实验'),
        instructions: String(parsed?.instructions || '先预测，再拖参数验证。').slice(0, 240),
        html,
      }
      const finalMsg = {
        id: placeholderId,
        role: 'assistant',
        content: `给你生成了一个「${lab.title}」实验：${lab.instructions || '先预测，再拖参数验证。'}`,
        streaming: false,
        customLab: lab,
        meta: { model: 'Lab Studio', profile: '现场生成', labStudio: true },
        createdAt: new Date().toISOString(),
      }
      const finalMessages = commitMessages((current) => current.map((message) => (message.id === placeholderId ? finalMsg : message)), token)
      await saveConversation({ id: convMetaRef.current.id || conversationId, title: convMetaRef.current.title || '现场实验', createdAt: convMetaRef.current.createdAt, messages: toSaved(finalMessages) }).catch(() => undefined)
      refreshConversations()
      advanceSession('interact', {
        nextAction: { label: '做一次预测，再回来讲', view: 'chat', prompt: `我刚做完「${lab.title}」实验。请问我一个能区分“看懂了”和“真的会”的问题。` },
      })
      showToast('实验已生成 · 在沙箱里直接操作', 'success')
    } catch (err) {
      const message = String(err?.message || '现场生成实验失败').slice(0, 240)
      const finalMessages = commitMessages((current) => current.map((item) => (item.id === placeholderId ? {
        id: placeholderId, role: 'assistant', content: '', streaming: false, error: message, createdAt: new Date().toISOString(),
      } : item)), token)
      await saveConversation({ id: convMetaRef.current.id || conversationId, title: convMetaRef.current.title || '现场实验', createdAt: convMetaRef.current.createdAt, messages: toSaved(finalMessages) }).catch(() => undefined)
      showToast(message, 'warn')
    } finally {
      if (sendingRef.current === token) sendingRef.current = null
      setStreaming(false)
    }
  }, [canChat, activeProfile, input, currentConcept, conversationTitle, conversationId, showToast, commitMessages, refreshConversations, advanceSession])

  const openExperimentStudio = useCallback(() => {
    const topic = String(input || '').trim() || currentConcept?.name || conversationTitle || ''
    if (!topic) { showToast('先输入一个想实验的概念，再点「现场实验」', 'info'); return }
    setStudioAsk({ kind: 'lab', topic })
  }, [input, currentConcept, conversationTitle, showToast])

  const openGameStudio = useCallback(() => {
    const topic = String(input || '').trim() || currentConcept?.name || conversationTitle || ''
    if (!topic) { showToast('先输入一个想练的概念，再点「现场编游戏」', 'info'); return }
    // 先让用户选「快」还是「值」：愿意等就分步生成更好的成品。
    setStudioAsk({ kind: 'game', topic })
  }, [input, currentConcept, conversationTitle, showToast])

  // 路由决策优先给服务端 director（它看得到学情、预算与最近错误）；
  // 只有它不可用时才退回关键词正则，避免“所有功能都靠措辞触发”。
  const decideRoute = useCallback(async ({ text, prior, concept }) => {
    const signals = listen(text)
    const learner = readLearnerState({ messages: prior, concept })
    const twin = {
      mastery: Number(concept?.mastery) || 0,
      confidence: Number(concept?.mastery) || 0.5,
      motivation: learner.motivation,
      recentErrors: learner.recentErrors,
    }
    const local = () => {
      const stance = chooseStance(signals, twin)
      const ranked = rankMoves(proposeMoves(signals, stance.stance, twin, { budget: 10 }), { stance: stance.stance, twin, budget: 10, signals })
      return { stance, decision: decide(ranked) }
    }
    let snapshot = local()
    try {
      const remote = await api('/api/director/decide', {
        method: 'POST',
        body: { signals, twin, concept: concept ? { id: concept.id, name: concept.name, mastery: concept.mastery, attempts: concept.attempts } : null, messages: prior.slice(-8).map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 1200) })) },
      })
      if (remote?.stance?.stance) snapshot = { stance: remote.stance, decision: remote.decision || snapshot.decision, moves: remote.moves }
    } catch { /* 本地导演兜底，绝不因为决策失败而堵死发送 */ }
    return Object.assign(routeFromDecision(snapshot.decision), {
      stance: snapshot.stance?.stance || '',
      reason: snapshot.stance?.reason || '',
      signals,
      learner,
    })
  }, [])

  const send = useCallback(async (textArg, filesArg, opts = {}) => {
    const rawText = String(textArg ?? input).trim()
    // 新一轮开始：上一轮的情绪不能带进来（否则会拿"你已经很熟了"去讲学生刚说不懂的东西）
    turnAffectRef.current = null
    const files = filesArg ?? attachments
    // 生成中还想追问：不打断当前回答，先排成气泡挂在输入框上方。
    if (streaming || sendingRef.current) {
      if (rawText) {
        setQueued((q) => [...q, { id: `q_${Date.now().toString(36)}_${q.length}`, text: rawText }])
        setInput('')
      }
      return
    }
    if (!rawText && !files.length) return
    // 提示而不是硬闸门：没有图可以补，但不能因此把整条链路堵死。
    if (figureGateRef.current) {
      showToast('这段还没配图：可以点「补一张图」，也可以直接继续追问', 'info')
    }
    if (coursePendingRef.current) {
      showToast('完整课程正在生成，请稍候；生成完会自动出现在对话里。', 'info')
      return
    }
    if (!canChat) {
      setShowSetup(true)
      showToast('先在设置里接入一个模型 API', 'warn')
      return
    }
    const token = threadsRef.current.beginRun()
    sendingRef.current = token
    loadingRequestRef.current = null
    setLoadingConv(false)
    // 全局 AI 跳转过来时携带的上下文（sessionStorage 侧信道，兼容只传 {prompt} 的 Shell）。
    const handoff = handoffRef.current
    const handoffBlock = handoff
      ? [
          handoff.contextSummary ? `【来自全局 AI 的上下文】\n${String(handoff.contextSummary).slice(0, 2600)}` : '',
          Array.isArray(handoff.recent) && handoff.recent.length
            ? `【最近两轮对话】\n${handoff.recent.map((item) => `${item.role === 'user' ? '用户' : '助手'}：${String(item.text || '').slice(0, 700)}`).join('\n\n')}`
            : '',
        ].filter(Boolean).join('\n\n')
      : ''
    const fromGlobal = Boolean(handoff)
    const attachmentBlock = files.length
      ? files.map((file) => `> 附件：${file.name}\n\n\`\`\`\n${file.content}\n\`\`\``).join('\n\n')
      : ''
    const quoteBlock = quotes.length
      ? `【引用上下文】\n${quotes.map((quote, index) => `[${index + 1}] ${quote.role === 'user' ? '我' : '助手'}（${quote.source || '对话'}）：\n${String(quote.text || '').slice(0, 2400)}`).join('\n\n')}\n【引用结束】`
      : ''
    const composed = [rawText, quoteBlock, attachmentBlock].filter(Boolean).join('\n\n')
    const activeMode = typeof mode === 'undefined' ? 'auto' : mode
    /*
     * 深度以前是"猜"出来的，而且传的还是错的词表：detectDepthIntent 回 'teach'/'solve'，
     * lessonDepth 只认 'brief'/'full'，所以它对整节课/一屏的影响一直是 0。
     * 现在：用户显式选了讲授类模式 → 直接要完整课程；没选 → 交给服务端按文本判。
     */
    const QUICK_ASK = /简单点|简短|短一点|一句话|只要结论|别展开|快速过一下/
    const TEACHING_MODES = new Set(['teach', 'guide', 'solve', 'visualize'])
    // 回答模式由用户决定：聊天模式永不进课程链路；满血模式强制完整课程；
    // 全能模式沿用原有判意。预算档位与它同步写，不会出现"选了聊天仍在扇出"。
    const modePlan = responseModePlan()
    const depthIntent = modePlan.lesson === 'off'
      ? 'brief'
      : modePlan.lesson === 'full'
        ? (QUICK_ASK.test(rawText) ? 'brief' : 'full')
        : QUICK_ASK.test(rawText)
          ? 'brief'
          : TEACHING_MODES.has(activeMode) ? 'full' : null
    const modeOverride = depthIntent ? (depthIntent === 'research' ? 'guide' : depthIntent) : ''
    // 自动推断只影响本轮 prompt（modeOverride），不写回用户选择的全局模式。
    let route
    try {
      route = await prepareMentionRoute(rawText, mentionItems, {
        conversations, loadConversation, maxRecords: 3, maxMessages: 30, contextChars: 6000,
      })
    } catch (err) {
      if (!threadsRef.current.isCurrent(token)) return
      if (sendingRef.current === token) sendingRef.current = null
      showToast(`引用准备失败：${err?.message || '请稍后重试'}`, 'warn')
      return
    }
    if (!threadsRef.current.isCurrent(token)) return
    const learningConcept = resolveConcept(opts.concept || currentConcept)
    if (learningConcept) setCurrentConcept(learningConcept)
    const userMsg = {
      id: uid(),
      role: 'user',
      content: composed,
      display: rawText || files.map((f) => f.name).join('、'),
      source: fromGlobal ? 'global' : '',
      quotes: quotes.length ? quotes.map((quote) => ({ id: quote.id, text: quote.text, source: quote.source, role: quote.role })) : undefined,
      conceptId: learningConcept?.id || '',
      conceptName: learningConcept?.name || '',
      createdAt: new Date().toISOString(),
    }
    const prior = [...messagesRef.current, userMsg]
    const meta = convMetaRef.current
    const convId = meta.id || `conv_${Date.now().toString(36)}`
    const title = meta.title || makeTitle(rawText || files[0]?.name)
    const convCreatedAt = meta.createdAt || userMsg.createdAt
    convMetaRef.current = { id: convId, title, createdAt: convCreatedAt }
    const session = ensureSession({
      conversationId: convId,
      title,
      goal: rawText || files[0]?.name || '',
      mode: depthIntent === 'research' ? 'research' : 'learn',
      conceptId: learningConcept?.id || '',
      conceptName: learningConcept?.name || '',
    })
    if (!meta.id) {
      setConversationId(convId)
      setConversationTitle(title)
      setCreatedAt(convCreatedAt)
      try { writeScoped('coisle.lastConv', convId) } catch { /* ignore */ }
    }
    if (!messagesRef.current.length) {
      setAskFx(true)
      setTimeout(() => setAskFx(false), 900)
    }
    commitMessages(prior, token)
    const teachingIntent = depthIntent === 'teach' || depthIntent === 'solve'
      || /讲讲|讲一下|讲透|系统讲|从头讲|仔细讲|教我|我不懂|没听懂|看不懂|怎么理解|什么是|为什么|怎么|如何|原理|定理|推导|证明|解释一下|带我学|关系|区别/.test(rawText)
    if (session && teachingIntent) {
      advanceSession(session.stage === 'intake' ? 'diagnose' : 'teach', {
        conceptId: learningConcept?.id || session.conceptId || '',
        conceptName: learningConcept?.name || session.conceptName || '',
        goal: rawText.slice(0, 1200),
      })
    }
    handoffRef.current = null
    setInput('')
    setQuotes([])
    setAttachments([])
    setShowSetup(false)
    setQuotaNotice('')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el) el.scrollTop = el.scrollHeight
    }))
    try {
      if (!route.ok) {
        const message = `引用未能执行：${route.issues.join(' ')}`
        const errorMsg = {
          id: uid(), role: 'assistant', error: message,
          conceptId: learningConcept?.id || '', conceptName: learningConcept?.name || '', createdAt: new Date().toISOString(),
        }
        const withError = commitMessages((current) => [...current, errorMsg], token)
        await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(withError) }).catch(() => {})
        if (!threadsRef.current.isCurrent(token)) return
        refreshConversations()
        showToast(message, 'warn')
        return
      }
      route.warnings.forEach((warning) => showToast(warning, 'warn'))
      if (files.length) {
        const stamp = new Date().toISOString().slice(0, 10)
        importNotesApi(files.map((f) => {
          const title = String(f.name || '导入资料').replace(/\.[^.]+$/, '')
          return {
            name: `${title}.md`,
            folder: '资料/导入',
            content: `---\ntitle: ${title}\nsource: ${f.name}\nimported: ${stamp}\ntags: [资料, 导入]\n---\n\n# ${title}\n\n> 由上传文件解析得到，保留原文供检索、讲解与出题引用。\n\n${f.content}\n`,
          }
        })).then(() => refreshVault?.()).catch(() => {})
      }
      saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(prior) }).catch(() => {})
      refreshConversations()
      applyAutoTools(rawText, userMsg.id, token)
      if (toolChips.length) setToolChips([])

      const isOffline = typeof offline !== 'undefined' && offline

      // 多专家协作：显式选“多专家”，或用户明确要求分工/并行时，由大总管拆单后并行执行。
      const wantsCollab = activeMode === 'collab'
        || /多专家|多.?agent|几个专家|分工|并行|一起协作|superagent|大总管派单/i.test(rawText)
      // 导演判定：teach/probe/research/lab/plan 等动作优先决定走哪条链路。
      const turnRoute = await decideRoute({ text: rawText, prior, concept: learningConcept })
      if (turnRoute.move) logEvent({ type: 'move.routed', payload: { move: turnRoute.move, stance: turnRoute.stance, teach: Boolean(turnRoute.teach) } })
      if (wantsCollab && !files.length && !isOffline && activeProfile && route.kind === 'model') {
        const handled = await runCollab({ prior, convId, title, createdAt: convCreatedAt, rawText, token, learningConcept })
        if (handled) return
      }

      // 完整课程接口：教学类问题优先走 /api/teach/lesson；不存在 / 失败 / 离线时静默回退到普通对话流。
      // 不再要求用户说「讲讲/教我」这类关键词：只要问题被判定为教学或解题意图，
      // 就优先进入完整课程，让图/实验/例题/小测主动出现。
      let wantsFullLesson = !files.length
        && !planMode
        && route.kind === 'model'
        && !route.parsed.mentions.length
        && rawText.length >= 6
        /*
         * 门槛不能只在"导演没有动作"时才兜底。实测：问"为什么样本量越大，样本均值的分布越接近正态？"
         * 导演给出 move=research（score 0.96）、stance=probe、teach=false，于是这道题绕开了
         * 取证与组装链路，用户拿到的仍是单轮直答——而 research 恰恰是并行取证最该出场的地方。
         * 所以：teach 直接进；导演选了"需要外部证据支撑的解释型动作"（research/explain/probe）时，
         * 只要问题本身是解释形状，也进同一条链路。其它动作（计划、协作、点名、事实速答）仍尊重导演。
         */
        && (turnRoute.teach
          || ((!turnRoute.move || ['research', 'explain', 'probe'].includes(turnRoute.move))
            && (depthIntent === 'teach'
              || depthIntent === 'solve'
              || /讲讲|讲一下|讲透|系统讲|从头讲|仔细讲|教我|我不懂|没听懂|看不懂|怎么理解|什么是|为什么|怎么|如何|原理|定理|推导|证明|解释一下|带我学|关系|区别/.test(rawText))))
      if (modePlan.lesson === 'off') wantsFullLesson = false
      if (wantsFullLesson && !isOffline && activeProfile) {
        // 课程生成最长约 100 秒：先落一条可见进度，期间不允许再发新消息，
        // 避免用户以为卡住而重复发送。失败时这条占位会被移除并回退普通聊天。
        coursePendingRef.current = true
        const coursePendingId = uid()
        commitMessages((current) => [...current, {
          id: coursePendingId,
          role: 'assistant',
          content: '正在准备讲解：小问题给一屏短讲（结论 → 例子 → 常错点 → 30 秒检查题），明确要系统学才展开成完整课程…\n\n如果要完整课程，说「系统讲一遍」即可；模型不可用时会用内置内容兜底。',
          streaming: true,
          meta: { profile: activeProfile.name, model: activeProfile.model, agent: agent?.name || '通用助手', coursePending: true },
          conceptId: learningConcept?.id || '',
          conceptName: learningConcept?.name || '',
          createdAt: new Date().toISOString(),
        }], token)
        const dropPending = () => commitMessages((current) => current.filter((m) => m.id !== coursePendingId), token)
        /*
         * 主聊天也走委派链路（S19 延伸）。以前"委派 → 并行 worker → 组装"只活在独立的专家团入口里，
         * 日常问问题拿到的仍是单轮直答——这正是"讲授方式奇怪"的根因，不是提示词能调出来的。
         * 三条硬约束：
         *  - 规划或派单任何一步失败/降级，都当作"没有委派"继续讲：链路不能反过来把回答堵死；
         *  - 档位 fast 不扇出（那是用户明确要的"直接答"），档位与专家团共用同一个设置；
         *  - 只有验收通过的结论才进课程语境，未验收的带着缺口说明一起交给模型，不冒充已核实。
         */
        const budgetTier = readBudgetTier()
        let delegation = null
        if (!isOffline && activeProfile && budgetTier !== 'fast') {
          try {
            const planned = await api('/api/supervisor/plan', {
              method: 'POST',
              body: { goal: `讲清楚这个学习问题：${rawText.slice(0, 500)}`, budget: budgetTier },
            })
            const tasks = Array.isArray(planned?.tasks) ? planned.tasks : []
            if (!planned?.degraded && tasks.length >= 2) {
              const dispatched = await api('/api/supervisor/dispatch', {
                method: 'POST',
                body: {
                  tasks: tasks.map((task) => ({
                    ...task,
                    members: (task.members || []).map((m) => (typeof m === 'string' ? m : m?.name) || '').filter(Boolean),
                  })),
                  budget: budgetTier,
                },
              })
              const rows = Array.isArray(dispatched?.results) ? dispatched.results : []
              if (rows.length) {
                delegation = {
                  tier: String(dispatched?.budget?.tier || budgetTier).slice(0, 12),
                  tasks: rows.length,
                  accepted: rows.filter((row) => row?.complete === true).length,
                  deferred: Number(dispatched?.deferred) || 0,
                  fanoutReason: String(dispatched?.fanoutReason || '').slice(0, 160),
                  nextAction: String(dispatched?.nextAction || '').slice(0, 200),
                  notes: rows.map((row) => ({
                    title: String(row?.taskTitle || row?.taskId || '').slice(0, 80),
                    ok: row?.complete === true,
                    summary: String(row?.summary || '').slice(0, 900),
                    gaps: (Array.isArray(row?.gaps) ? row.gaps : []).map((g) => String(g).slice(0, 120)).slice(0, 3),
                    issues: (Array.isArray(row?.issues) ? row.issues : []).map((g) => String(g).slice(0, 80)).slice(0, 3),
                  })),
                }
                commitMessages((current) => current.map((m) => (m.id === coursePendingId
                  ? {
                    ...m,
                    content: [
                      `正在并行取证（档位 ${delegation.tier}）：拆成 ${delegation.tasks} 个子任务，已验收 ${delegation.accepted} 个${delegation.deferred ? `，${delegation.deferred} 个因扇出上限排队` : ''}…`,
                      ...delegation.notes.map((note) => `${note.ok ? '· 已验收' : '· 未验收'}：${note.title}`),
                    ].join('\n'),
                  }
                  : m)), token)
              }
            }
          } catch {
            delegation = null
          }
        }
        try {
          const lessonAffect = lessonTone(turnAffectRef.current, listen(rawText))
          const lessonBody = {
              concept: learningConcept?.name || '',
              question: rawText,
              // 情绪直达正文生成：以前它算完就被丢弃，讲法因此不可能随学生状态变化。
              // 本轮文本先判一次，防止读到上一轮遗留的情绪。
              affect: lessonAffect,
              // 学生在设置里点名的讲法；空串=交给服务端按学情自动选
              arc: readLessonArc(),
              context: [
                route.context,
                handoffBlock,
                delegationBrief(delegation),
                learningConcept
                  ? `学习者状态（来自真实作答，不要当人格标签）：${learningConcept.name} 掌握度 ${Math.round((Number(learningConcept.mastery) || 0) * 100)}%，累计作答 ${Number(learningConcept.attempts) || 0} 次。`
                  : '',
              ].filter(Boolean).join('\n\n').slice(0, 4000),
              profileId: activeProfile.id,
              reasoningEffort: readReasoningEffort(),
              // 输出上限按模式走：聊天够用、满血给到最大；服务端会再夹在安全区间内
              maxTokens: modePlan.maxTokens,
          }
          const stagedPhase = (label) => { try { commitMessages((cur) => cur.map((m) => (m.id === coursePendingId ? { ...m, content: label } : m)), token) } catch { /* 进度只是提示 */ } }
          const lesson = modePlan.lesson === 'full'
            ? await runStagedLesson({ api, ...lessonBody, onPhase: stagedPhase })
            : await api('/api/teach/lesson', { method: 'POST', body: lessonBody })
          if (lesson?.text && threadsRef.current.isCurrent(token)) {
            // /api/teach/lesson 返回单个 coisle.ui/v1 文档（长课程可能超过 6 块），
            // 直接交给 <UiDocument doc={ui} />，不做 parseUiDocument / 截断。
            const courseDoc = lesson.ui && !Array.isArray(lesson.ui)
              ? lesson.ui
              : (Array.isArray(lesson.ui) ? lesson.ui[0] : null)
            const lessonMsg = {
              id: coursePendingId,
              role: 'assistant',
              content: String(lesson.text),
              ui: [],
              courseDoc,
              meta: {
                model: activeProfile.model,
                profile: activeProfile.name,
                agent: agent?.name || '通用助手',
                fullCourse: true,
                courseMeta: lesson.meta || null,
                source: fromGlobal ? 'global' : '',
                reasoningEffort: readReasoningEffort(),
              },
              conceptId: lesson.meta?.conceptId || learningConcept?.id || '',
              conceptName: lesson.meta?.conceptName || lesson.meta?.concept || learningConcept?.name || '',
              createdAt: new Date().toISOString(),
            }
            const finalMessages = commitMessages((current) => current.map((m) => (m.id === coursePendingId ? lessonMsg : m)), token)
            await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(finalMessages) }).catch(() => {})
            if (!threadsRef.current.isCurrent(token)) return
            refreshConversations()
            const conceptName = String(lesson.meta?.conceptName || lesson.meta?.concept || learningConcept?.name || title || '').slice(0, 160)
            advanceSession('teach', {
              conceptId: lesson.meta?.conceptId || learningConcept?.id || '',
              conceptName,
              ...(conceptName ? { title: conceptName.slice(0, 80) } : {}),
              messageId: lessonMsg.id,
              nextAction: {
                label: '做课程小测',
                view: 'chat',
                prompt: `针对「${conceptName || '这节课'}」出 2 道检查题：一题考关键步骤，一题考容易混淆的地方；先不要给答案。`,
              },
            })
            logRunQuietly({
              id: `run_lesson_${lessonMsg.id}`,
              title: conceptName || title,
              question: rawText,
              answerPreview: String(lesson.text || '').slice(0, 200),
              mode: 'teach',
              agent: '课程设计师',
              model: activeProfile.model,
              profile: activeProfile.name,
              provider: activeProfile.type,
              startedAt: new Date().toISOString(),
              endedAt: new Date().toISOString(),
              durationMs: 0,
              status: 'succeeded',
              steps: [{ type: 'lesson', concept: conceptName, blocks: Array.isArray(courseDoc?.blocks) ? courseDoc.blocks.length : 0 }],
              cards: 0,
              links: 0,
            })
            showToast('完整课程已生成 · 包含讲解与交互块', 'success')
            return
          }
          if (threadsRef.current.isCurrent(token)) dropPending()
        } catch {
          // 接口尚不存在、离线或不支持：移除进度占位，继续走原有聊天流。
          if (threadsRef.current.isCurrent(token)) dropPending()
        } finally {
          coursePendingRef.current = false
        }
      }

      // 「帮我找工具 / 加个 skill」：先走真实 GitHub 检索，候选由用户决定是否安装。
      const canDiscoverSkills = typeof wantsSkillDiscovery === 'function' && typeof discoverSkillsApi === 'function'
      if (canDiscoverSkills && wantsSkillDiscovery(rawText) && !isOffline && !files.length) {
        try {
          const data = await discoverSkillsApi({ query: webQueryOf(rawText) })
          if (!threadsRef.current.isCurrent(token)) return
          const cardMsg = {
            id: uid(),
            role: 'assistant',
            content: data?.candidates?.length
              ? '我从 GitHub 找到了这些公开候选。安装只会写入你的技能说明，不会执行仓库里的脚本；安装与否由你决定。'
              : (data?.note || '没有找到匹配的公开仓库，可以换一个更具体的关键词。'),
            skillCandidates: data,
            meta: { profile: 'GitHub 技能发现', model: '公开仓库检索', agent: '技能侦察' },
            conceptId: learningConcept?.id || '',
            conceptName: learningConcept?.name || '',
            createdAt: new Date().toISOString(),
          }
          const nextMessages = commitMessages((current) => [...current, cardMsg], token)
          await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(nextMessages) }).catch(() => {})
          if (!threadsRef.current.isCurrent(token)) return
          refreshConversations()
          if (data?.candidates?.length) showToast(`找到 ${data.candidates.length} 个候选技能`, 'success')
          return
        } catch (err) {
          showToast(`GitHub 技能发现失败：${err?.message || '请稍后重试'}`, 'warn')
          // 继续走普通回答，不把孩子和洗澡水一起倒掉
        }
      }

      // 外部事实先联网：把真实检索结果注入本轮问题，并在消息上留下来源卡片。
      let webData = null
      let webBlock = ''
      const canWebLookup = typeof needsWebLookup === 'function' && typeof webSearchApi === 'function' && typeof buildWebContextBlock === 'function'
      if (canWebLookup && needsWebLookup(rawText)) {
        if (isOffline) {
          webBlock = '【联网检索】当前处于离线 / 本地服务未连接，无法联网核实外部事实。请明确告诉用户「没查到」，不要凭记忆编造外部事实。'
        } else try {
          const data = await webSearchApi({ query: webQueryOf(rawText), limit: 5 })
          if (!threadsRef.current.isCurrent(token)) return
          if (data?.ok && data.results?.length) {
            webData = data
            webBlock = buildWebContextBlock(data)
            if (typeof updateMessage === 'function') {
              updateMessage(userMsg.id, (m) => ({
                ...m,
                tools: [
                  ...(m.tools || []).filter((tool) => tool.type !== 'web'),
                  { id: `web_${Date.now().toString(36)}`, type: 'web', query: data.query, engine: data.engine, at: data.at, results: data.results },
                ],
              }), token)
            }
          } else {
            webBlock = `【联网检索】没有查到可用结果：${data?.error || '搜索服务没有返回结果'}。请明确告诉用户「没查到」，不要编造外部事实；可以给出建议的检索词。`
            showToast('联网检索没有查到结果', 'warn')
          }
        } catch (err) {
          webBlock = `【联网检索】本次检索失败：${String(err?.message || '网络或代理问题').slice(0, 120)}。请明确告诉用户当前无法联网核实。`
          showToast(`联网检索失败：${err?.message || '请稍后重试'}`, 'warn')
        }
      }

      const { parsed } = route
      const context = route.context
      const baseTask = buildMentionTask({ ...route, context: '' }, 3000)
      if (route.teamId) {
        const target = { teamId: route.teamId }
        if (route.memberId) target.memberId = route.memberId
        const taskBase = (baseTask || '请结合团队目标给出下一步可执行建议。').slice(0, 1000)
        const remaining = 3000 - taskBase.length - 2
        const contextBudget = attachmentBlock ? Math.floor(remaining * 0.55) : remaining
        const teamContext = buildConversationContext(route.records, {
          maxChars: Math.max(200, contextBudget), maxRecords: 3, maxMessages: 12, maxMessageChars: 800,
        })
        const teamFiles = attachmentBlock.slice(0, Math.max(0, remaining - teamContext.length - 2))
        const task = [taskBase, webBlock, teamContext, handoffBlock, teamFiles].filter(Boolean).join('\n\n').slice(0, 3000)
        try {
          const run = await runTeam({ ...target, task })
          if (!threadsRef.current.isCurrent(token)) return
          if (!run) throw new Error('专家团没有返回执行结果')
          if (run.status === 'error') throw new Error(run.agentOutputs?.find((output) => output?.error)?.error || '专家团执行失败')
          const runMsg = {
            id: uid(), role: 'assistant', content: run.synthesis || '专家团已完成协作。', teamRun: run,
            meta: { model: '专家团', profile: run.teamName || '专家协作', teamRun: true, source: fromGlobal ? 'global' : '' },
            conceptId: learningConcept?.id || '', conceptName: learningConcept?.name || '', createdAt: new Date().toISOString(),
          }
          const finalMessages = commitMessages((current) => [...current, runMsg], token)
          await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(finalMessages) }).catch(() => {})
          if (!threadsRef.current.isCurrent(token)) return
          refreshConversations()
        } catch (err) {
          if (!threadsRef.current.isCurrent(token)) return
          const message = `专家团调用失败：${err?.message || '请稍后重试'}`
          const errorMsg = {
            id: uid(), role: 'assistant', error: message,
            conceptId: learningConcept?.id || '', conceptName: learningConcept?.name || '', createdAt: new Date().toISOString(),
          }
          const withError = commitMessages((current) => [...current, errorMsg], token)
          await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(withError) }).catch(() => {})
          if (!threadsRef.current.isCurrent(token)) return
          showToast(`${message}；已改用普通助手`, 'warn')
          const fallback = context
            ? [baseTask || '请结合引用对话继续。', context, handoffBlock, attachmentBlock, webBlock].filter(Boolean).join('\n\n')
            : baseTask ? [baseTask, handoffBlock, attachmentBlock, webBlock].filter(Boolean).join('\n\n') : composed
          await runAssistant(withError, { convId, title, createdAt: convCreatedAt, question: fallback, searchQuery: baseTask || rawText || files[0]?.name || '', planOverride: opts.planMode, concept: learningConcept, token, hasLecture: files.length > 0, modeOverride, depth: depthIntent, webData, globalSource: fromGlobal })
          if (!threadsRef.current.isCurrent(token)) return
        }
        return
      }
      const question = [
        baseTask || rawText || composed,
        context,
        handoffBlock,
        attachmentBlock,
        webBlock,
      ].filter(Boolean).join('\n\n') || composed
      await runAssistant(prior, {
        convId, title, createdAt: convCreatedAt, question, searchQuery: baseTask || rawText || files[0]?.name || '', planOverride: opts.planMode, concept: learningConcept, token, hasLecture: files.length > 0, modeOverride, depth: depthIntent, webData, globalSource: fromGlobal,
      })
      if (!threadsRef.current.isCurrent(token)) return
    } catch (err) {
      if (!threadsRef.current.isCurrent(token)) return
      const message = err?.message || '请求失败，请稍后重试'
      const errorMsg = {
        id: uid(), role: 'assistant', error: message,
        conceptId: learningConcept?.id || '', conceptName: learningConcept?.name || '', createdAt: new Date().toISOString(),
      }
      const withError = commitMessages((current) => (current[current.length - 1]?.error ? current : [...current, errorMsg]), token)
      await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(withError) }).catch(() => {})
      refreshConversations()
      showToast(message, 'warn')
    } finally {
      if (sendingRef.current === token) sendingRef.current = null
    }
  }, [input, attachments, quotes, streaming, canChat, toolChips, mentionItems, currentConcept, plan?.mastery, runTeam, runCollab, loadConversation, runAssistant, applyAutoTools, showToast, saveConversation, refreshConversations, refreshVault, commitMessages, updateMessage, prepareMentionRoute, mode, offline, conversationId, conversationTitle])

  sendRef.current = send

  // 看证据 / 只重生成一块：都在当前这条对话里办完，不新开一轮问答。
  const openEvidenceFor = useCallback((block, doc, msgId) => setEvidenceTarget({ block, doc, msgId }), [])
  const closeEvidence = useCallback(() => setEvidenceTarget(null), [])
  const attachStamp = useCallback((stamp) => {
    const msgId = evidenceTarget?.msgId
    if (!msgId || !stamp?.id) return
    updateMessage(msgId, (m) => ({ ...m, meta: { ...(m.meta || {}), stamps: mergeStamps(m.meta?.stamps, stamp) } }))
    persistSnapshot()
  }, [evidenceTarget, updateMessage, persistSnapshot])
  const regenerateBlock = useCallback((block) => {
    const label = String(block?.title || block?.caption || block?.type || "这一块").slice(0, 40)
    const why = block?.regenNote ? `上一版的问题是：${String(block.regenNote).slice(0, 160)}。` : ''
    const keep = block?.evidence ? '沿用原来的来源引用，不要换引用；' : '这一块需要给出可核对的来源；'
    setEvidenceTarget(null)
    sendRef.current?.(`只重写「${label}」这一块：块 id="${String(block?.id || "").slice(0, 60)}"、type="${String(block?.type || "").slice(0, 24)}" 都保持不变，其它块原样保留、不要重复输出。${keep}${why}上一版若新增了数字或结论，这一版要么带上来源，要么明确标成待验证。`)
  }, [])
  // 当前回答结束后，自动发出排队的第一条追问；失败时保留在队列里由用户处理。
  useEffect(() => {
    if (streaming || sendingRef.current || coursePendingRef.current || !queued.length || !canChat) return undefined
    const timer = window.setTimeout(() => {
      const [next] = queued
      if (!next) return
      setQueued((current) => current.filter((item) => item.id !== next.id))
      sendRef.current?.(next.text)
    }, 420)
    return () => window.clearTimeout(timer)
  }, [streaming, queued, canChat])

  const stop = () => {
    // 先收尾已生成的内容，再断开：否则点停止会把这一轮直接丢掉。
    const live = liveRef.current
    if (live?.acc) {
      const patch = { content: live.acc, reasoning: live.reasoning || '', streaming: false, stopped: true }
      try { updateMessage(live.assistantId, patch, live.token) } catch { /* token may already be stale */ }
      const next = messagesRef.current.map((message) => (message.id === live.assistantId ? { ...message, ...patch } : message))
      if (live.convId) {
        saveConversation({ id: live.convId, title: live.title, createdAt: live.createdAt, messages: toSaved(next) })
          .then(() => refreshConversations())
          .catch(() => undefined)
      }
    }
    abortRef.current?.abort()
    // 有些上游在断开后仍会延迟返回；立刻让这一轮失效，避免“点了停止还在生成”。
    try { threadsRef.current.beginRun() } catch { /* ignore */ }
    liveRef.current = null
    sendingRef.current = null
    setStreaming(false)
    showToast('已停止生成 · 已保留当前内容', 'info')
  }

  const switchProfile = async (id) => {
    if (!id || id === config?.activeProfileId) return
    try {
      await saveConfig({ activeProfileId: id })
      const profile = (config?.profiles || []).find((item) => item.id === id)
      showToast(`已切换到 ${profile?.model || '模型'}`, 'success')
    } catch (err) {
      showToast(err?.message || '切换模型失败', 'warn')
    }
  }

  // 计划卡：开始执行会作为一条新的用户消息发出，但本轮不再要求重新规划。
  const startPlan = (msg, plan) => {
    if (!plan || streaming || sendingRef.current) return
    const steps = (plan.steps || []).map((step, index) => `${index + 1}. ${step.title}${step.detail ? `：${step.detail}` : ''}${step.success ? `（完成标准：${step.success}）` : ''}`).join('\n')
    const text = [
      '开始执行上面的计划。请从第 1 步开始，一次只推进当前步骤；每完成一步给出可核验的结果，遇到需要我决定的地方就停下。',
      plan.goal ? `目标：${plan.goal}` : '',
      steps ? `步骤：\n${steps}` : '',
      plan.firstAction ? `先做这一步：${plan.firstAction}` : '',
      '不要重新规划，也不要假装已经完成没有实际执行的内容。',
    ].filter(Boolean).join('\n\n')
    if (msg?.id) {
      const next = messagesRef.current.map((m) => (m.id === msg.id ? { ...m, planStarted: true } : m))
      commitMessages(next)
      persistSnapshot()
    }
    setPlanMode(false)
    send(text, null, { planMode: false })
  }

  const adjustPlan = (plan) => {
    if (!plan) return
    const steps = (plan.steps || []).map((step, index) => `${index + 1}. ${step.title}`).join('\n')
    setPlanMode(true)
    setInput((prev) => (prev ? `${prev}\n\n` : '') + `请调整这个计划，保留可核验的完成标准：\n目标：${plan.goal || ''}\n${steps}`)
    showToast('计划已放入输入框 · 修改后发送即可', 'info')
  }

  const openResearch = () => {
    setResearchQuery(input)
    setResearchOpen(true)
  }

  const expandLiterature = (query) => {
    setResearchQuery(query || '')
    setResearchOpen(true)
  }

  const saveResearchToVault = useCallback(async (results, query) => {
    const lines = (results || []).map((r, i) => `## [R${i + 1}] ${r.title}\n\n- 年份：${r.year || '—'}\n- 作者：${(r.authors || []).slice(0, 6).join(', ') || '—'}\n- 来源：${r.venue || '—'}\n- DOI：${r.doi || '—'}\n- URL：${r.url || '—'}\n- 来源库：${(r.sources || []).join(' / ') || '—'}\n\n${r.abstract || '（无摘要）'}`)
    const title = `文献调研 · ${String(query || '').slice(0, 24)}`
    await createNote({ title, folder: '文献', content: `---\ntitle: ${title}\ntags: [文献调研]\ncreated: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${title}\n\n> 来自多库检索；摘要级信息，未做全文核验。\n\n${lines.join('\n\n')}\n` })
    showToast(`已保存 ${results.length} 条文献到「文献」笔记`, 'success')
  }, [createNote, showToast])

  const attachResearchToContext = useCallback((results, query) => {
    const block = buildContextBlock({ query, results })
    if (!block) throw new Error('没有可加入的文献')
    setInput((prev) => (prev ? `${prev}\n\n${block}` : block))
    showToast('已加入输入框 · 发送后会作为本轮上下文', 'success')
  }, [showToast])

  const regenerate = (target) => {
    if (streaming || sendingRef.current || !messagesRef.current.length) return
    const current = messagesRef.current
    const lastAssistant = target && current.some((m) => m.id === target.id)
      ? target
      : [...current].reverse().find((m) => m.role === 'assistant')
    if (!lastAssistant) return
    const idx = current.findIndex((m) => m.id === lastAssistant.id)
    const prior = current.slice(0, idx)
    const question = [...prior].reverse().find((m) => m.role === 'user')?.content || ''
    const learningConcept = resolveConcept(lastAssistant.conceptId
      ? { id: lastAssistant.conceptId, name: lastAssistant.conceptName }
      : currentConcept)
    if (learningConcept) setCurrentConcept(learningConcept)
    const token = threadsRef.current.beginRun()
    loadingRequestRef.current = null
    setLoadingConv(false)
    const meta = convMetaRef.current
    runAssistant(prior, {
      convId: meta.id || `conv_${Date.now().toString(36)}`,
      title: meta.title || '新对话',
      createdAt: meta.createdAt || undefined,
      question,
      searchQuery: question,
      concept: learningConcept,
      replaceId: lastAssistant.id,
      token,
    })
  }

  const commands = useMemo(() => ([
    {
      id: 'new',
      label: '新对话',
      hint: '清空当前对话，开始一段新的（⌘⇧K）',
      icon: Plus,
      run: resetThread,
    },
    {
      id: 'timer',
      label: '专注计时',
      hint: '开始一段 25 分钟专注',
      icon: Timer,
      run: () => window.dispatchEvent(new CustomEvent('coisle:focus-open')),
    },
    {
      id: 'quiz',
      label: '考考我',
      hint: '针对当前回答出一道最小验证题',
      icon: Lightbulb,
      run: () => send('请针对上面这段回答出一道最小验证题：只考一个关键步骤或一个容易混淆的点，先不要给答案。'),
    },
    {
      id: 'mindmap',
      label: '思维导图',
      hint: '附加导图指令：把本轮内容整理成导图（不离开对话）',
      icon: Brain,
      run: () => attachContext('mindmap'),
    },
    {
      id: 'site',
      label: '最近网页',
      hint: '把内置浏览器最近访问的网页加入本轮引用',
      icon: Compass,
      run: () => attachContext('site'),
    },
    {
      id: 'notes',
      label: '笔记索引',
      hint: '把最近笔记加入本轮可检索范围',
      icon: BookOpen,
      run: () => attachContext('notes'),
    },
    {
      id: 'cards',
      label: '闪卡',
      hint: '把当前闪卡加入本轮上下文，便于出题与检查',
      icon: Layers,
      run: () => attachContext('cards'),
    },
    {
      id: 'plan',
      label: '今日计划',
      hint: '把今日目标与待办附加到本轮',
      icon: Target,
      run: () => attachContext('plan'),
    },
    {
      id: 'dream',
      label: '梦境',
      hint: '打开梦境视图',
      icon: MoonStar,
      run: () => onNavigate?.('dream'),
    },
    {
      id: 'settings',
      label: '设置',
      hint: '打开设置与模型配置',
      icon: Settings,
      run: () => onNavigate?.('settings'),
    },
    {
      id: 'style',
      label: chatStyle === 'flat' ? '切换为气泡样式' : '切换为平铺样式',
      hint: '只影响本机显示，主对话与全局 AI 同时生效',
      icon: MessageSquare,
      run: () => {
        const next = chatStyle === 'flat' ? 'bubble' : 'flat'
        writeChatStyle(next)
        showToast(`已切换为${next === 'flat' ? '平铺' : '气泡'}样式`, 'success')
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ]), [chatStyle, resetThread, send, onNavigate, showToast, attachContext])

  // 输入框 `/` 面板：命令 + 技能 + 插件 + MCP 占位。技能/插件不会静默启用，
  // 选中后先进入 ToolApproval 确认，再作为本轮 chip。
  const slashItems = useMemo(() => {
    const commandItems = commands.map((command) => ({
      id: `cmd:${command.id}`,
      kind: 'command',
      name: command.label,
      label: `/${command.id}`,
      hint: command.hint,
      icon: command.icon,
      run: command.run,
      aliases: [command.id, command.label],
    }))
    const skillItems = (skills || []).filter((skill) => skill && skill.enabled !== false && skill.name).map((skill) => ({
      id: `skill:${skill.name}`,
      kind: 'skill',
      name: skill.name,
      label: `/${skill.name}`,
      hint: skill.description ? `技能 · ${skill.description}` : '技能 · 本轮注入说明',
      instructions: skill.instructions,
      description: skill.description,
      aliases: [skill.name],
    }))
    const pluginItems = plugins.filter((plugin) => plugin && plugin.enabled !== false && plugin.name).map((plugin) => ({
      id: `plugin:${plugin.name}`,
      kind: 'plugin',
      name: plugin.name,
      label: `/${plugin.name}`,
      hint: plugin.description ? `插件 · ${plugin.description}` : '插件 · 本轮注入说明',
      instructions: plugin.instructions,
      description: plugin.description,
      aliases: [plugin.name],
    }))
    const mcpItems = (Array.isArray(mcp?.servers) ? mcp.servers : []).filter((server) => server && server.enabled !== false && server.name).map((server) => ({
      id: `mcp:${server.name}`,
      kind: 'mcp',
      name: server.name,
      label: `/${server.name}`,
      hint: server.description ? `MCP · ${server.description}` : 'MCP 工具 · 本轮允许调用',
      description: server.description,
      aliases: [server.name, 'mcp'],
    }))
    return [
      { id: 'cmd:search', kind: 'command', name: '全局搜索', label: '/搜索', hint: '搜索对话、笔记、闪卡与指令', icon: Search, run: () => setSearchOpen(true), aliases: ['search', 'find', '全局'] },
      { id: 'cmd:history', kind: 'command', name: '历史对话', label: '/历史', hint: '打开历史，可归档 / 新分支 / 接力', icon: History, run: () => setHistoryOpen(true), aliases: ['history', '历史'] },
      { id: 'cmd:side', kind: 'command', name: '侧栏 AI', label: '/侧栏', hint: '打开独立 AI 对话抽屉', icon: PanelRight, run: () => setSideOpen(true), aliases: ['side', 'ai'] },
      { id: 'cmd:focus', kind: 'command', name: '专注模式', label: '/专注', hint: '收起上下文摘要，只保留当前线程', icon: MoonStar, run: () => toggleFocus(), aliases: ['focus', '专注'] },
      { id: 'cmd:archive', kind: 'command', name: '归档当前对话', label: '/归档', hint: '归入历史抽屉的「已归档」', icon: Archive, run: () => { if (conversationId) archiveConversation(conversationId) }, aliases: ['archive', '归档'] },
      ...commandItems,
      ...skillItems,
      ...pluginItems,
      ...mcpItems,
    ]
  }, [commands, skills, plugins, mcp, conversationId, archivedIds])

  const globalSearchItems = useMemo(() => {
    const q = ''
    const messageItems = [...messages].reverse()
      .filter((message) => (message.role === 'user' || message.role === 'assistant') && (message.content || message.display))
      .slice(0, 80)
      .map((message) => ({
        id: `msg:${message.id}`,
        group: '当前对话',
        kind: '消息',
        icon: MessageSquare,
        label: String(message.display || message.content || '').replace(/\s+/g, ' ').slice(0, 72),
        hint: `${message.role === 'user' ? '我' : '助手'} · ${timeAgoShort(message.createdAt)}`,
        run: () => setFocusMessageId(message.id),
      }))
    const conversationItems = (Array.isArray(conversations) ? conversations : [])
      .filter((conversation) => !archivedSet.has(conversation.id))
      .slice(0, 40)
      .map((conversation) => ({
        id: `conv:${conversation.id}`,
        group: '历史对话',
        kind: '对话',
        icon: History,
        label: conversation.title || '未命名对话',
        hint: `${conversation.messageCount || 0} 条 · ${timeAgoShort(conversation.updatedAt)}`,
        run: () => openConversation(conversation.id),
      }))
    const noteItems = [...notes].slice(0, 80).map((note) => ({
      id: `note:${note.path || note.title}`,
      group: '笔记',
      kind: '笔记',
      icon: StickyNote,
      label: note.title || note.name || note.path,
      hint: note.path || '打开笔记',
      run: () => onNavigate?.('vault', { path: note.path }),
    }))
    const cardItems = (cards?.items || []).slice(0, 80).map((card, index) => ({
      id: `card:${card.id || index}`,
      group: '闪卡',
      kind: '闪卡',
      icon: Layers,
      label: card.front || card.topic || '一张闪卡',
      hint: card.topic || (card.due ? `到期 ${card.due}` : '打开复习'),
      run: () => onNavigate?.('cards', { review: true }),
    }))
    const commandItems = commands.map((command) => ({
      id: `cmd:${command.id}`,
      group: '指令',
      kind: '指令',
      icon: command.icon,
      label: command.label,
      hint: command.hint,
      run: command.run,
    }))
    const results = [...messageItems, ...conversationItems, ...noteItems, ...cardItems, ...commandItems]
    return q ? results.filter((item) => `${item.label} ${item.hint}`.toLowerCase().includes(q)) : results
  }, [messages, conversations, archivedSet, notes, cards?.items, commands, onNavigate])

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && (event.key === '/' || event.key === '?')) {
        event.preventDefault()
        setCommandsOpen((value) => !value)
      }
    }
    const onOpen = () => setCommandsOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('coisle:commands', onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('coisle:commands', onOpen)
    }
  }, [])

  const openConversation = async (id) => {
    if (id === convMetaRef.current.id && !loadingRequestRef.current) { setHistoryOpen(false); return }
    abortRef.current?.abort()
    flushLive()
    const token = threadsRef.current.beginThread()
    loadingRequestRef.current = null
    sendingRef.current = null
    setStreaming(false)
    abortRef.current = null
    setLoadingConv(false)
    if (id === convMetaRef.current.id) { setHistoryOpen(false); return }
    loadingRequestRef.current = token
    setLoadingConv(true)
    try {
      const rec = await loadConversation(id)
      if (!threadsRef.current.isCurrent(token) || loadingRequestRef.current !== token) return
      if (!rec) {
        showToast('找不到这段对话', 'warn')
        return
      }
      const list = (rec.messages || []).map((m) => ({ ...m, id: m.id || uid() }))
      if (rec.truncated) showToast('这段对话较长：仅加载了最近 200 条，更早内容未载入', 'info')
      commitMessages(list, token)
      setConversationId(rec.id)
      setConversationTitle(rec.title || '对话')
      setCreatedAt(rec.createdAt)
      convMetaRef.current = { id: rec.id, title: rec.title || '对话', createdAt: rec.createdAt }
      const matchedSession = sessionSpine.sessions.find((item) => item.conversationId === rec.id)
      if (matchedSession) activateSession(matchedSession.id)
      else ensureSession({ conversationId: rec.id, title: rec.title || '对话', goal: '' })
      sedimentCheckedRef.current = list.some((m) => m.sediment)
      const learned = [...list].reverse().find((message) => message.conceptId)
      setCurrentConcept(resolveConcept(learned ? { id: learned.conceptId, name: learned.conceptName } : null))
      if (learned?.conceptId || learned?.conceptName) {
        patchSession({
          conceptId: learned.conceptId || '',
          conceptName: learned.conceptName || '',
          ...(learned.conceptName ? { title: learned.conceptName.slice(0, 80) } : {}),
        })
      }
      setPlanMode(false)
      setToolChips([])
      setResearchQuery('')
      try { writeScoped('coisle.lastConv', rec.id) } catch { /* ignore */ }
      setHistoryOpen(false)
      setShowSetup(false)
      requestAnimationFrame(() => {
        const el = scrollRef.current
        if (el) el.scrollTop = el.scrollHeight
      })
    } catch (err) {
      if (threadsRef.current.isCurrent(token) && loadingRequestRef.current === token) {
        showToast(err.message || '加载对话失败', 'warn')
      }
    } finally {
      if (threadsRef.current.isCurrent(token) && loadingRequestRef.current === token) {
        loadingRequestRef.current = null
        setLoadingConv(false)
      }
    }
  }

  // 命令面板 / 通知等处点了某段对话时，在这里真正打开它。
  const openConversationRef = useRef(null)
  openConversationRef.current = openConversation
  useEffect(() => {
    const onOpen = (e) => {
      const id = e?.detail?.id
      if (id) openConversationRef.current?.(id)
    }
    window.addEventListener('coisle:open-conversation', onOpen)
    return () => window.removeEventListener('coisle:open-conversation', onOpen)
  }, [])

  // 离开视图再回来 / 刷新页面时，恢复最近一次对话（点「新对话」会先移除记录）
  useEffect(() => {
    // 从开屏带着问题进来：开一段新对话，不恢复上一次会话。
    if (pendingPrompt?.id) return
    if (restoredRef.current || conversationId || !conversations.length) return
    restoredRef.current = true
    let id = null
    try { id = readScoped('coisle.lastConv') } catch { /* ignore */ }
    if (!id || !conversations.some((c) => c.id === id)) return
    openConversation(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, conversationId])

  // 开屏输入：等历史恢复稳定后填入输入框；有模型时自动发送一次。
  useEffect(() => {
    if (!pendingPrompt?.id || pendingPromptRef.current === pendingPrompt.id) return undefined
    if (status === 'loading' || loadingConv) return undefined
    const timer = setTimeout(() => {
      if (pendingPromptRef.current === pendingPrompt.id || loadingConv || status === 'loading') return
      pendingPromptRef.current = pendingPrompt.id
      const text = String(pendingPrompt.text || '').trim()
      if (!text) { onPromptConsumed?.(); return }
      if (pendingPrompt.draftOnly) {
        setInput(text)
        onPromptConsumed?.()
        showToast('分享内容已放入输入框；确认无误后再发送，避免他人内容自动触发模型', 'info')
        return
      }
      // 全局 AI 的上下文交接：Shell 只透传 prompt，这里用 sessionStorage 读取同一条请求的摘要。
      try {
        const raw = sessionStorage.getItem('coisle.globalHandoff')
        if (raw) {
          const handoff = JSON.parse(raw)
          const fresh = Date.now() - Number(handoff?.at || 0) < 5 * 60 * 1000
          if (fresh && String(handoff?.prompt || '').trim() === text) {
            handoffRef.current = handoff
            sessionStorage.removeItem('coisle.globalHandoff')
          }
        }
      } catch { /* ignore */ }
      setInput(text)
      const learningConcept = resolveConcept(pendingPrompt.conceptId
        ? { id: pendingPrompt.conceptId, name: pendingPrompt.conceptName }
        : pendingPrompt.conceptName)
      setCurrentConcept(learningConcept)
      onPromptConsumed?.()
      if (canChat) setAutoPrompt({ text, concept: learningConcept })
      else showToast('还没有接入模型：问题已放进输入框，配置后可以继续发送。', 'warn')
    }, 420)
    return () => clearTimeout(timer)
  }, [pendingPrompt, status, loadingConv, conversations.length, canChat, plan?.mastery, onPromptConsumed, showToast])

  useEffect(() => {
    if (!autoPrompt || loadingConv || streaming || !canChat) return undefined
    const { text, concept } = autoPrompt
    const timer = setTimeout(() => {
      setAutoPrompt(null)
      sendRef.current?.(text, null, { concept })
    }, 90)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrompt, loadingConv, streaming, canChat, messages.length])

  const removeConversation = async (id, e) => {
    e?.stopPropagation?.()
    if (id === convMetaRef.current.id) resetThread()
    await deleteConversation(id)
    showToast('对话已删除', 'info')
  }

  const addToolChip = (chip) => {
    if (!chip?.name) return
    setToolChips((list) => (list.some((item) => item.type === chip.type && item.id === chip.id) ? list : [...list, chip]))
  }
  const pickSlashTool = (item) => {
    if (!item?.name) return
    setPendingTool({
      id: item.id,
      type: item.kind === 'mcp' ? 'mcp' : item.kind,
      name: item.name,
      description: item.hint || item.description || '',
      instructions: item.instructions || '',
    })
  }
  const approvePendingTool = () => {
    if (!pendingTool) return
    addToolChip(pendingTool)
    showToast(`已允许本轮注入「${pendingTool.name}」`, 'success')
    setPendingTool(null)
  }
  const denyPendingTool = () => {
    if (!pendingTool) return
    showToast(`未启用「${pendingTool.name}」`, 'info')
    setPendingTool(null)
  }

  const toggleFocus = () => {
    setFocusMode((value) => {
      const next = !value
      if (next) setSideCollapsed(true)
      return next
    })
  }

  const archiveConversation = (id, e) => {
    e?.stopPropagation?.()
    const next = [...new Set([...archivedIds, id])]
    setArchivedIds(next)
    writeArchived(next)
    setUndoNotice({ id, label: '对话已归档' })
    showToast('已归档 · 可在「已归档」查看或撤销', 'success')
  }

  const unarchiveConversation = (id, e) => {
    e?.stopPropagation?.()
    const next = archivedIds.filter((item) => item !== id)
    setArchivedIds(next)
    writeArchived(next)
    setUndoNotice(null)
    showToast('已取消归档', 'success')
  }

  const onUndoNotice = (action) => {
    if (action === 'undo' && undoNotice?.id) {
      const next = archivedIds.filter((item) => item !== undoNotice.id)
      setArchivedIds(next)
      writeArchived(next)
      showToast('已撤销归档', 'success')
    }
    setUndoNotice(null)
  }

  const openConversationBranch = async (id) => {
    try {
      const rec = await loadConversation(id)
      if (!rec) { showToast('找不到这段对话', 'warn'); return }
      const list = (rec.messages || []).map((message) => ({ ...message, id: message.id || uid() }))
      resetThread()
      const token = threadsRef.current.beginThread()
      commitMessages(list, token)
      const newId = `conv_${Date.now().toString(36)}`
      const title = `${rec.title || '对话'} · 新分支`
      const now = new Date().toISOString()
      setConversationId(newId)
      setConversationTitle(title)
      setCreatedAt(now)
      convMetaRef.current = { id: newId, title, createdAt: now }
      try { localStorage.setItem('coisle.lastConv', newId) } catch { /* ignore */ }
      await saveConversation({ id: newId, title, createdAt: now, messages: toSaved(list) }).catch(() => {})
      refreshConversations()
      setHistoryOpen(false)
      showToast('已在新对话中打开这个分支', 'success')
    } catch (err) {
      showToast(err?.message || '打开分支失败', 'warn')
    }
  }

  const relayConversation = async (id) => {
    try {
      const rec = await loadConversation(id)
      if (!rec) { showToast('找不到这段对话', 'warn'); return }
      const team = Array.isArray(teamsData?.teams) ? teamsData.teams[0] : null
      const digest = conversationDigest(rec, 10)
      const prompt = [
        team ? `@专家/${team.id}` : '',
        '请接力下面这段对话：先用 3 条复述我的目标与当前卡点，再指出证据不足处，最后给出下一步可执行动作。不要重复已经说过的内容。',
        `\n【被接力的对话：${rec.title || '未命名'}】\n${digest}`,
      ].filter(Boolean).join('\n')
      resetThread()
      setHistoryOpen(false)
      setTimeout(() => sendRef.current?.(prompt), 120)
      showToast(team ? `已交给「${team.name}」接力` : '还没有专家团，已转为普通助手接力', team ? 'success' : 'info')
    } catch (err) {
      showToast(err?.message || '接力失败', 'warn')
    }
  }

  const quoteConversation = async (id) => {
    try {
      const rec = await loadConversation(id)
      if (!rec) return
      pushQuote({ text: conversationDigest(rec, 8), source: `历史对话 · ${rec.title || '未命名'}`, role: 'conversation' })
      setHistoryOpen(false)
    } catch (err) {
      showToast(err?.message || '读取对话失败', 'warn')
    }
  }

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text)
      showToast('已复制', 'success')
    } catch { showToast('浏览器不允许访问剪贴板', 'warn') }
  }

  const pushQuote = (payload) => {
    const text = String(payload?.text || '').trim()
    if (!text) return
    setQuotes((prev) => {
      if (prev.some((item) => item.text === text && item.source === (payload.source || '') )) {
        showToast('这条内容已经在引用区里', 'info')
        return prev
      }
      return [...prev, {
        id: uid(),
        text: text.slice(0, 4000),
        source: String(payload.source || conversationTitle || '对话').slice(0, 160),
        role: payload.role || 'assistant',
        messageId: payload.messageId || '',
        variant: payload.variant || 'underline',
        createdAt: new Date().toISOString(),
      }].slice(-12)
    })
    setComposerFocusSignal((value) => value + 1)
    showToast('已加入引用上下文，发送时会带上', 'success')
  }

  // 「+」和「/」里的功能默认附加到本轮上下文，而不是把用户踢到另一个页面。
  // 附加失败时要明确说明缺什么，不静默吞掉。
  function attachContext(kind) {
    const clip = (value, max = 1600) => String(value || '').trim().slice(0, max)
    if (kind === 'goal' || kind === 'plan') {
      const todos = Array.isArray(plan?.todos) ? plan.todos : []
      const lines = [
        plan?.goal ? `今日目标：${clip(plan.goal, 300)}` : '',
        ...todos.slice(0, 20).map((item, index) => {
          const title = clip(item?.title || item?.text, 200)
          if (!title) return ''
          return `${index + 1}. [${item?.done ? 'x' : ' '}] ${title}${item?.due ? ` · 截止 ${String(item.due).slice(0, 10)}` : ''}`
        }),
      ].filter(Boolean)
      if (!lines.length) { showToast('今天还没有目标或待办，去计划页先排一条', 'info'); return }
      pushQuote({ text: lines.join('\n'), source: '伴学计划 · 今日目标', role: 'context' })
      return
    }
    if (kind === 'notes') {
      const list = (Array.isArray(notes) ? notes : []).filter((note) => note?.title || note?.path).slice(0, 20)
      if (!list.length) { showToast('笔记库还是空的，导入或新建一篇再来', 'info'); return }
      const lines = list.map((note) => `- ${clip(note.title || note.path, 160)}${note.folder ? `（${clip(note.folder, 40)}）` : ''}`)
      pushQuote({ text: `以下笔记已在本轮可检索范围内，引用时请给出笔记标题：\n${lines.join('\n')}`, source: '工作区 · 笔记索引', role: 'context' })
      return
    }
    if (kind === 'cards') {
      const due = (cards?.items || []).filter((card) => card?.front).slice(0, 20)
      if (!due.length) { showToast('还没有闪卡，学完一章后会自动沉淀', 'info'); return }
      const lines = due.map((card, index) => `${index + 1}. ${clip(card.front, 200)}`)
      pushQuote({ text: `以下是已有的闪卡问题，出题或讲解时请与它们保持一致：\n${lines.join('\n')}`, source: '闪卡 · 当前卡片', role: 'context' })
      return
    }
    if (kind === 'receipt') {
      const list = (Array.isArray(runs) ? runs : []).slice(0, 8)
      const lines = list.map((run, index) => {
        const title = clip(run?.title || run?.kind || run?.id, 120)
        const status = run?.status || run?.state || '已记录'
        return `${index + 1}. ${title} · ${status}${run?.at || run?.createdAt ? ` · ${String(run.at || run.createdAt).slice(0, 10)}` : ''}`
      })
      if (!lines.length) { showToast('还没有学习回执；发一次提问就会开始记录', 'info'); return }
      pushQuote({ text: `最近的学习回执：\n${lines.join('\n')}`, source: '学习回执 · 最近运行', role: 'context' })
      return
    }
    if (kind === 'site') {
      const list = loadHistory().slice(0, 8)
      if (!list.length) { showToast('内置浏览器还没有访问记录；先去打开一个网页', 'info'); return }
      const lines = list.map((item, index) => `${index + 1}. ${clip(item.title, 120)} — ${item.url}`)
      pushQuote({ text: `最近浏览的网页：\n${lines.join('\n')}\n需要时请用 URL 引用，不要编造页面内容。`, source: '内置浏览器 · 最近访问', role: 'context' })
      return
    }
    if (kind === 'slides') {
      setInput((prev) => [String(prev || '').trim(), '请把本轮内容整理成可直接演示的幻灯片大纲：每页给出标题、3-5 个要点和讲稿要点，最后给一页总结。'].filter(Boolean).join('\n\n'))
      setComposerFocusSignal((value) => value + 1)
      showToast('已附加 PPT 大纲指令 · 发送即可生成', 'success')
      return
    }
    if (kind === 'mindmap') {
      setInput((prev) => [String(prev || '').trim(), '请把本轮内容整理成思维导图初稿：用多级列表给出中心主题、一级分支和叶子节点，节点不超过 6 个字。'].filter(Boolean).join('\n\n'))
      setComposerFocusSignal((value) => value + 1)
      showToast('已附加导图指令 · 发送后直接画在本轮里', 'success')
      return
    }
    showToast('这个功能还没有接入本轮上下文', 'warn')
  }

  const updateQuote = (id, patch) => {
    setQuotes((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch, text: String(patch.text ?? item.text).slice(0, 4000) } : item)))
  }
  const removeQuote = (id) => setQuotes((prev) => prev.filter((item) => item.id !== id))

  const quoteSelection = (text) => {
    pushQuote({ text, source: conversationTitle || '对话选区', role: 'assistant' })
  }

  const askSelection = (text) => {
    if (streaming || sendingRef.current) {
      showToast('正在生成上一条回答，稍后再追问', 'info')
      return
    }
    pushQuote({ text, source: conversationTitle || '对话选区', role: 'assistant' })
    send('请围绕我引用的这段内容继续：先解释它的含义与关键假设，再给我一个能验证理解的问题。')
  }

  const annotateSelection = (text) => {
    const item = addAnnotation({ text, source: conversationTitle || '对话' })
    if (item) showToast('已保存到本机批注 · 可在顶栏查看或删除', 'success')
  }

  const checkLinks = async (msg) => {
    const urls = msg.meta?.links || []
    if (!urls.length) { showToast('这条回复里没有可核验的链接', 'info'); return }
    const claims = extractEvidenceClaims(msg.content, urls)
    setEvidence((e) => ({ ...e, [msg.id]: { loading: true, results: e[msg.id]?.results || [] } }))
    try {
      const res = await checkEvidence(urls, claims)
      const adversarial = []
      for (const claim of claims) {
        const sources = res.results
          .filter((result) => result.ok)
          .flatMap((result) => (result.claimResults || [])
            .filter((item) => item.claimId === claim.id && item.evidence)
            .map((item) => ({ url: result.finalUrl || result.url, title: claim.url, snippet: item.evidence, level: result.level })))
        if (!sources.length) continue
        try {
          const verified = await verifyAdversarial(claim.text, sources)
          adversarial.push({ claim: claim.text, ...verified })
        } catch { /* 单条对抗核验失败不影响其它链接结果 */ }
      }
      setEvidence((e) => ({ ...e, [msg.id]: { loading: false, results: res.results, adversarial } }))
      // 核验结果必须写回消息本身：只存 React state 的话，刷新后链接又变回“没核过”。
      const verdict = {
        checkedAt: new Date().toISOString(),
        results: res.results.slice(0, 12).map((item) => ({
          url: String(item.url || '').slice(0, 300),
          finalUrl: String(item.finalUrl || '').slice(0, 300),
          ok: Boolean(item.ok),
          level: item.level || 'L1',
          status: Number(item.status) || 0,
          reason: String(item.error || item.reason || '').slice(0, 160),
        })),
        adversarial: adversarial.slice(0, 6),
      }
      updateMessage(msg.id, (current) => ({ ...current, evidence: verdict }))
      // 立刻落盘，否则刷新后核验结论又没了。
      const meta = convMetaRef.current
      if (meta?.id) {
        await saveConversation({ id: meta.id, title: meta.title, createdAt: meta.createdAt, messages: toSaved(messagesRef.current) }).catch(() => {})
        refreshConversations()
      }
      updateRun(`run_${msg.id}`, {
        evidence: {
          checked: res.results.length, total: urls.length, claims: claims.length,
          levels: res.results.map((item) => item.level), checkedAt: new Date().toISOString(),
        },
      })
      const ok = res.results.filter((r) => r.ok).length
      const l2 = res.results.filter((r) => r.level === 'L2').length
      if (!claims.length) showToast(`链接核验（L1）：${ok}/${res.results.length} 可达`, ok === res.results.length ? 'success' : 'warn')
      else showToast(l2 ? `结论核验：${l2}/${res.results.length} 个网页找到 L2 文本支持；${ok}/${res.results.length} 可达` : `关键结论未获公开网页文本充分支持；${ok}/${res.results.length} 链接可达`, l2 ? 'success' : 'warn')
    } catch (err) {
      setEvidence((e) => ({ ...e, [msg.id]: { loading: false, results: [], error: err.message } }))
      showToast(err.message || '核验失败', 'warn')
    }
  }

  // 链接不能只是“跳出去”：多数站点拒绝被嵌、还要登录，用户点进去就是空白。
  // 这里走服务端读取（/api/reader），把正文读进站内，再让用户决定引用还是原站打开。
  const readLink = async (url) => {
    setLinkRead({ url, loading: true, title: '', text: '', error: '' })
    try {
      const data = await api('/api/reader', { method: 'POST', body: { url } })
      const body = String(data?.source?.text || data?.text || '')
      setLinkRead({
        url,
        loading: false,
        title: data?.source?.title || data?.title || '',
        text: body,
        chars: body.length,
        media: data?.media || null,
        error: body ? '' : '这个页面没有可读正文（可能需要登录或纯脚本渲染）。',
      })
    } catch (error) {
      setLinkRead({ url, loading: false, title: '', text: '', error: String(error?.message || '读取失败').slice(0, 200) })
    }
  }

  // 回答里的好内容要能变成真正的交付物：Markdown / Word / PDF，并把 Word 落到云端原文存储。
  const exportMessage = async (msg, format) => {
    if (!msg?.content) { showToast('这条回复没有可导出的正文', 'warn'); return }
    const question = [...messagesRef.current].slice(0, messagesRef.current.findIndex((item) => item.id === msg.id) + 1)
      .reverse().find((item) => item.role === 'user')?.display || '对话回答'
    const title = `${question.slice(0, 40)}`
    const markdown = msg.courseDoc?.blocks?.length
      ? msg.content
      : [msg.content, (msg.meta?.links || []).length ? `\n## 来源\n\n${msg.meta.links.map((url) => `- ${url}`).join('\n')}` : ''].join('\n')
    try {
      if (format === 'md') exportMarkdown({ title, markdown })
      else if (format === 'pdf') exportPdf({ title, markdown })
      else {
        const bytes = await exportDoc({ title, markdown })
        const asset = await uploadGeneratedDocument({ name: `${title.replace(/[\\/:*?"<>|]/g, '-') || 'coisle'}.docx`, bytes })
        addSessionArtifact({ kind: 'doc', id: asset.id, title: `${title}（Word）`, view: 'vault', payload: { asset_id: asset.id } })
        showToast('已导出 Word 并存入云端原文，可在笔记库点开元文件预览', 'success')
        refreshVault?.()
      }
      setExportFor(null)
    } catch (error) {
      showToast(`导出失败：${String(error?.message || error).slice(0, 120)}`, 'warn')
    }
  }

  const saveAsNote = async (msg) => {
    const idx = messages.findIndex((m) => m.id === msg.id)
    const question = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.display || '对话摘录'
    const title = makeTitle(question, '对话摘录')
    try {
      await createNote({
        title,
        folder: '对话沉淀',
        content: `---\ntitle: ${title}\ntags: [对话沉淀]\ncreated: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${title}\n\n## 我的问题\n\n${question}\n\n## 回答\n\n${msg.content}\n\n## 待验证\n\n- \n`,
      })
      showToast('已存为笔记 · 对话沉淀/' + title, 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  // 把回答里的新想法存为种子：只在用户点击后写入，带来源对话 id 与概念。
  const saveAsSeed = async (msg) => {
    if (!msg || msg.seedSaved) return
    const idx = messages.findIndex((m) => m.id === msg.id)
    const question = [...messages.slice(0, Math.max(0, idx))].reverse().find((m) => m.role === 'user')?.display
      || conversationTitle
      || '当前对话'
    const firstLine = String(msg.content || '').split(/\n+/)
      .map((line) => line.replace(/^#{1,6}\s*/, '').replace(/^[-*+]\s*/, '').trim())
      .find(Boolean) || ''
    const seedText = (msg.sediment?.memory?.text || `关于「${question}」：${firstLine}`).slice(0, 2000)
    try {
      await createSeedApi({
        text: seedText,
        source: `对话 · ${conversationTitle || '未命名'}（${convMetaRef.current.id || conversationId || ''}）`,
        concepts: [msg.conceptName || currentConcept?.name].filter(Boolean),
      })
      updateMessage(msg.id, (m) => ({ ...m, seedSaved: true }))
      persistSnapshot()
      showToast('已存为种子 · 可在「经验」里转成笔记或项目', 'success')
    } catch (err) {
      showToast(err?.message || '种子保存失败', 'warn')
    }
  }

  // 知识连接：看这条线只导航；建立双链是用户点过之后的显式写入。
  const openConnection = (item) => {
    onNavigate?.('vault', { path: item.path })
  }

  const linkConnection = async (msg, item) => {
    if (!item?.path || (msg.linked || []).includes(item.path)) return
    const conceptTitle = msg.conceptName || currentConcept?.name || conversationTitle || '对话概念'
    const title = `${conceptTitle} × ${item.title}`.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 60)
    try {
      await createNote({
        title,
        folder: '概念连接',
        content: `---\ntitle: ${title}\ntags: [概念连接, 对话沉淀]\ncreated: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${title}\n\n- [[${item.title}]]\n- 来自对话：${conversationTitle || '未命名'}（${convMetaRef.current.id || conversationId || ''}）\n\n## 连接点\n\n${item.excerpt || item.reason || '与当前问题关键词相近'}\n\n## 待验证\n\n- \n`,
      })
      const target = notes.find((note) => note.path === item.path)
      const targetContent = target?.content ?? target?.body
      if (targetContent && !String(targetContent).includes(`[[${title}]]`)) {
        await saveNote({ path: item.path, content: `${String(targetContent).trimEnd()}\n\n## 连接\n\n- [[${title}]]\n` })
      }
      updateMessage(msg.id, (m) => ({ ...m, linked: [...(m.linked || []), item.path] }))
      persistSnapshot()
      refreshVault?.()
      showToast(targetContent ? '已建立双向链接' : '已新建连接笔记（原笔记缺少正文，未改动）', 'success')
    } catch (err) {
      showToast(err?.message || '建立双链失败', 'warn')
    }
  }

  const rewriteAnswer = (task) => {
    if (streaming || sendingRef.current) return
    send(task.prompt)
  }

  const dismissSuggestion = (msg) => {
    updateMessage(msg.id, (m) => ({ ...m, suggestions: [] }))
    persistSnapshot()
  }

  const runTeamEscalation = async (msg, suggestion) => {
    if (escalating) return
    const team = Array.isArray(teamsData?.teams) ? teamsData.teams[0] : null
    if (!team) {
      showToast('还没有专家团。可以先在「专家团」里创建一个，再加入多视角检查。', 'warn')
      return
    }
    const idx = messages.findIndex((m) => m.id === msg.id)
    const question = [...messages.slice(0, Math.max(0, idx))].reverse().find((m) => m.role === 'user')?.content || conversationTitle || ''
    const transcript = messages.slice(Math.max(0, idx - 5), idx + 1)
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content)
      .slice(-4)
      .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${String(m.content).slice(0, 900)}`)
      .join('\n\n')
    const task = [
      `用户的问题：${String(question).slice(0, 1200)}`,
      `上下文摘要：\n${transcript}`,
      suggestion?.reason ? `升级原因：${suggestion.reason}` : '',
      '请从不同视角并行检查：分别指出支持证据、矛盾证据、证据不足之处，并给出下一步可执行建议。不要编造文献或数据。',
    ].filter(Boolean).join('\n\n').slice(0, 3000)
    setEscalating(msg.id)
    try {
      const run = await runTeam({ teamId: team.id, task })
      if (!run) throw new Error('专家团没有返回执行结果')
      if (run.status === 'error') throw new Error(run.agentOutputs?.find((output) => output?.error)?.error || '专家团执行失败')
      const runMsg = {
        id: uid(),
        role: 'assistant',
        content: run.synthesis || '专家团已完成协作。',
        teamRun: run,
        meta: { model: '专家团', profile: run.teamName || '专家协作', teamRun: true },
        conceptId: msg.conceptId || '',
        conceptName: msg.conceptName || '',
        createdAt: new Date().toISOString(),
      }
      updateMessage(msg.id, (m) => ({ ...m, suggestions: [] }))
      const finalMessages = commitMessages((current) => [...current, runMsg])
      await saveConversation({
        id: convMetaRef.current.id || `conv_${Date.now().toString(36)}`,
        title: convMetaRef.current.title || makeTitle(question),
        createdAt: convMetaRef.current.createdAt || new Date().toISOString(),
        messages: toSaved(finalMessages),
      }).catch(() => {})
      refreshConversations()
      showToast(`已交给「${run.teamName || team.name}」并回到当前对话`, 'success')
    } catch (err) {
      showToast(`专家团执行失败：${err?.message || '请稍后重试'}`, 'warn')
    } finally {
      setEscalating('')
    }
  }

  const startSuggestion = async (msg, suggestion) => {
    if (!suggestion?.action) return
    if (suggestion.action === 'escalate_team') {
      await runTeamEscalation(msg, suggestion)
      return
    }
    const prompt = suggestionPrompt(suggestion.action)
    if (!prompt) return
    updateMessage(msg.id, (m) => ({ ...m, suggestions: [] }))
    persistSnapshot()
    send(prompt)
  }

  // 真实调用模型生成「卡点假设 + 最小探针」；不伪造 BKT 数值
  const runDiagnosis = async (msg) => {
    if (!canChat) { showToast('先接入模型 API 才能做卡点诊断', 'warn'); return }
    if (diagnosing) return
    const token = threadsRef.current.capture()
    const current = messagesRef.current
    const meta = convMetaRef.current
    const idx = current.findIndex((m) => m.id === msg.id)
    if (idx < 0) return
    const question = [...current.slice(0, idx)].reverse().find((m) => m.role === 'user')?.display || meta.title || '当前问题'
    setDiagnosing(msg.id)
    try {
      const json = await runJsonTask('diagnose', { question, answer: msg.content, context: meta.title || '' })
      if (!threadsRef.current.isCurrent(token)) return
      if (!json?.hypothesis) throw new Error('模型没有返回可用的诊断假设，请重试或换一个模型')
      logEvent({
        type: 'diagnosis.hypothesized',
        payload: {
          code: json.hypothesis.code || '',
          confidence: Number(json.hypothesis.confidence) || 0,
          conceptId: json.quiz?.conceptId || msg.conceptId || currentConcept?.id || '',
          messageId: msg.id,
        },
      })
      const finalMessages = updateMessage(msg.id, {
        diagnosis: {
          ...json,
          conceptId: json.quiz?.conceptId || msg.conceptId || currentConcept?.id || '',
          topic: json.quiz?.topic || msg.conceptName || currentConcept?.name || '',
        },
      }, token)
      if (!finalMessages.some((m) => m.id === msg.id)) return
      try {
        await saveConversation({
          id: meta.id || `conv_${Date.now().toString(36)}`,
          title: meta.title || makeTitle(question),
          createdAt: meta.createdAt || new Date().toISOString(),
          messages: toSaved(finalMessages),
        })
      } catch { /* ignore */ }
      if (!threadsRef.current.isCurrent(token)) return
      logRunQuietly({
        id: `run_diag_${uid()}`,
        title: `卡点诊断 · ${meta.title || '对话'}`,
        question,
        mode: 'diagnose',
        model: activeProfile?.model,
        profile: activeProfile?.name,
        provider: activeProfile?.type,
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        status: 'succeeded',
        steps: [{ type: 'diagnosis', code: json.hypothesis.code, label: json.hypothesis.label, confidence: json.hypothesis.confidence }],
        cards: json.quiz ? 1 : 0,
        links: 0,
        evidence: { checked: 0, total: 0 },
      })
      showToast('已生成卡点假设与最小探针 · 可修正', 'success')
    } catch (err) {
      if (threadsRef.current.isCurrent(token)) showToast(err.message || '诊断失败', 'warn')
    } finally {
      if (threadsRef.current.isCurrent(token)) setDiagnosing(null)
    }
  }

  // 把一段对话沉淀成候选经验卡；用户可在 Commons 中审核、脱敏、导出
  const extractExperience = async (msg) => {
    if (!canChat) { showToast('先接入模型 API 才能提炼经验卡', 'warn'); return }
    if (extracting) return
    const idx = messages.findIndex((m) => m.id === msg.id)
    const question = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.display || ''
    setExtracting(msg.id)
    try {
      const json = await runJsonTask('experience', {
        conversation: `问题：${question}\n\n回答：${msg.content}`,
        title: conversationTitle || '对话沉淀',
      })
      if (!json?.title || !json?.solution || json.solution === '未提及') throw new Error('模型没有提炼出可用的解法，换一段更完整的回答再试')
      await addExperience({
        ...json,
        source: '对话沉淀',
        status: 'candidate',
        author: '本地用户',
      })
      showToast('已生成候选经验卡 · 在「经验 Commons」审核、脱敏与导出', 'success')
    } catch (err) {
      showToast(err.message || '提炼失败', 'warn')
    } finally {
      setExtracting(null)
    }
  }

  const openRemember = (msg) => {
    setRememberFor(msg)
    setRememberText(String(msg.content || '').slice(0, 240))
    setRememberKind('Lesson')
  }

  const submitRemember = async () => {
    const text = rememberText.trim()
    if (!text) return
    try {
      await addMemory({
        kind: rememberKind,
        text,
        source: `对话 · ${conversationTitle || '未命名'}`,
        evidence: '来自本次对话，用户手动确认',
        confidence: 0.8,
        quotable: true,
      })
      setRememberFor(null)
      showToast('已记住 · 之后可在设置中修改或删除', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const recordQuizOutcome = async (conceptId, correct, requestId, meta = {}) => {
    if (!conceptId) return null
    addSessionEvidence({ kind: 'quiz', correct, conceptId })
    // requestId 的前缀就是来源凭证：实验、课程题、诊断探针各归各的账本列。
    const prefix = String(requestId || '').split(':')[0]
    const surface = meta.surface || ({ lab: 'sim', course: 'quiz', ui: 'quiz', assessment: 'probe' }[prefix] || 'quiz')
    if (correct === true) {
      advanceSession('consolidate', {
        nextAction: { label: '去闪卡复习', view: 'cards', payload: {} },
      })
    } else if (correct === false) {
      advanceSession('adapt', {
        nextAction: {
          label: '换一种讲法',
          view: 'chat',
          prompt: `我这次答错了。请换一种表征（图、实验或更小的例子）重讲「${activeSession?.conceptName || '这个点'}」，然后只出一道更小的检查题。`,
        },
      })
    }
    return recordMastery(conceptId, correct, requestId, {
      surface,
      itemKind: meta.itemKind || 'immediate',
      hintUsed: meta.hintUsed === true,
      itemIssuedAt: meta.itemIssuedAt || '',
    })
  }

  const openLab = () => {
    // R23：不再固定 clt。把当前输入 / 概念 / 最近一条回答一起交给 pickLabForText，
    // 与 functions/lesson.mjs 的 pickLessonExperiment 保持同一套选择口径。
    const lastAssistant = [...messagesRef.current].reverse().find((message) => message.role === 'assistant' && message.content)
    const topic = [
      input,
      currentConcept?.name,
      conversationTitle,
      lastAssistant ? String(lastAssistant.content).slice(0, 600) : '',
    ].filter(Boolean).join('\n')
    const labId = pickLabForText(topic)
    const spec = getBuiltinLab(labId) || getBuiltinLab('clt')
    const question = spec?.questions?.[0]
    const msg = {
      id: uid(),
      role: 'assistant',
      content: question?.prompt
        ? `先做一个预测：${question.prompt}\n\n然后拖动参数，看看结果如何变化；最后揭晓答案。`
        : (spec?.subtitle || '先做一个预测，再拖动参数验证。'),
      labs: spec ? [spec] : [],
      meta: { agent: '实验设计师', profile: '内置交互实验', model: 'COISLE Lab', labId },
      createdAt: new Date().toISOString(),
    }
    const token = threadsRef.current.capture()
    const next = commitMessages((current) => [...current, msg], token)
    const meta = convMetaRef.current
    if (meta.id) {
      saveConversation({ id: meta.id, title: meta.title || '交互实验', createdAt: meta.createdAt || new Date().toISOString(), messages: toSaved(next) }).catch(() => {})
    }
    if (spec?.title) showToast(`已按当前主题选择实验：${spec.title}`, 'success')
  }

  // 命令面板 / 实验库可以直接指定一个实验打开。
  const openLabSpec = (spec) => {
    if (!spec) return
    const firstQuestion = spec?.questions?.[0]?.prompt
    const msg = {
      id: uid(),
      role: 'assistant',
      content: firstQuestion
        ? `先做一个预测，再看实验：${firstQuestion}`
        : `${spec?.title || '交互实验'}：先在心里预测一个结果，再动手调参数验证。`,
      labs: [spec],
      meta: { agent: '实验设计师', profile: '内置交互实验', model: 'COISLE Lab', labId: spec?.id || '' },
      createdAt: new Date().toISOString(),
    }
    const token = threadsRef.current.capture()
    const next = commitMessages((current) => [...current, msg], token)
    const meta = convMetaRef.current
    if (meta.id) {
      saveConversation({ id: meta.id, title: meta.title || '交互实验', createdAt: meta.createdAt || new Date().toISOString(), messages: toSaved(next) }).catch(() => {})
    }
    if (spec?.title) showToast(`已打开实验：${spec.title}`, 'success')
  }

  // 让「命令面板 / 实验入口」能直接打开某一个内置实验
  useEffect(() => {
    const onOpenLab = (e) => {
      const spec = getBuiltinLab(e?.detail?.id)
      if (spec) openLabSpec(spec)
    }
    window.addEventListener('coisle:open-lab', onOpenLab)
    return () => window.removeEventListener('coisle:open-lab', onOpenLab)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const recordLabReveal = (msg, payload) => {
    if (typeof payload?.correct !== 'boolean' || !msg.conceptId) return
    recordQuizOutcome(msg.conceptId, payload.correct, `lab:${msg.id}:${payload.questionId}`)
  }

  const lastAssistantMsg = useMemo(
    () => [...messages].reverse().find((m) => m.role === 'assistant' && !m.streaming && m.content),
    [messages],
  )
  // 什么算"讲解"：带知识点标记，或者写成结构化长文（有小标题）。
  const teachingShaped = Boolean(lastAssistantMsg) && (
    Boolean(lastAssistantMsg.conceptId)
    || /^#{2,4}\s/m.test(String(lastAssistantMsg.content || ''))
  )
  const hasCourseVisual = Boolean(lastAssistantMsg?.courseDoc?.blocks?.some((block) => (
  ['figure', 'svg', 'icon', 'diagram', 'plot', 'plot3d', 'image', 'sim', 'game', 'video'].includes(block?.type)
)))
  const needsFigure = Boolean(
    lastAssistantMsg
    && teachingShaped
    && String(lastAssistantMsg.content).length > 600
    && !(lastAssistantMsg.labs?.length)
    && !hasCourseVisual
    && !(lastAssistantMsg.cards || []).some((c) => c?.type === 'chart')
    && !streaming,
  )
  // send 在渲染函数外面，用 ref 把闸门状态带过去。
  figureGateRef.current = needsFigure

  // 学完必须留作业：把背诵和短测写进伴学计划的待办，带日期。
  const scheduleHomework = async (name) => {
    const safeName = String(name || '当前概念').slice(0, 40)
    const todos = Array.isArray(plan?.todos) ? plan.todos : []
    const stamp = Date.now().toString(36)
    const mk = (dayOffset, text) => {
      const d = new Date(Date.now() + dayOffset * 86400000)
      return {
        id: `todo_hw_${stamp}_${dayOffset}`,
        text,
        done: false,
        due: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        createdAt: new Date().toISOString(),
      }
    }
    const created = [
      mk(1, `背诵「${safeName}」：合上材料复述一遍，再对照检查`),
      mk(3, `短测「${safeName}」：不看材料做 5 道题，错的归类`),
    ]
    try {
      await savePlan({ ...(plan || {}), todos: [...created, ...todos] })
      showToast(`已布置作业：背诵 +${1} 天、短测 +${3} 天`, 'success')
    } catch (err) {
      showToast(err?.message || '作业没能写进计划', 'warn')
    }
  }

  // 补一张图：按话题挑一个内置可交互实验直接挂到这条回答上。
  // 不依赖模型再调一次——"不配图"是必须满足的硬要求，不能等模型想起来。
  const attachFigure = (msg) => {
    const spec = pickBuiltinLab(`${msg.content} ${msg.conceptName || ''}`, null)
    if (!spec) { showToast('没有匹配到可用的实验', 'warn'); return }
    const token = threadsRef.current.capture()
    updateMessage(msg.id, (m) => ({ ...m, labs: [...(m.labs || []), spec] }), token)
    const meta = convMetaRef.current
    if (meta.id) {
      saveConversation({
        id: meta.id,
        title: meta.title || '交互实验',
        createdAt: meta.createdAt || new Date().toISOString(),
        messages: toSaved(messagesRef.current.map((m) => (m.id === msg.id ? { ...m, labs: [...(m.labs || []), spec] } : m))),
      }).catch(() => {})
    }
    showToast(`已补上「${spec.title || '交互图'}」`, 'success')
  }

  const renderInlineLabs = (msg) => {
    if (!msg.labs?.length) return null
    return (
      <div className="ui-stack" style={{ marginTop: 10, gap: 12 }}>
        {msg.labs.map((lab, i) => (
          <LabCard
            key={`${lab.id}-${i}`}
            spec={lab}
            onAskFollowUp={(prompt) => send(prompt)}
            onEvent={(name, payload) => {
              if (name === 'quiz-reveal') {
                recordLabReveal(msg, payload)
                showToast(payload?.correct ? '预测命中 · 答案已揭晓' : '答案已揭晓 · 这正是值得回看的地方', payload?.correct ? 'success' : 'info')
              }
            }}
          />
        ))}
      </div>
    )
  }

  const renderInlineCards = (msg) => {
    if (!msg.cards?.length) return null
    return (
      <div className="ui-stack" style={{ marginTop: 10, gap: 10 }}>
        {msg.cards.map((card, i) => {
          if (card?.type === 'quiz') {
            return (
              <ChatQuizCard
                key={i}
                quiz={{
                  ...card,
                  conceptId: card.conceptId || msg.conceptId,
                  topic: card.topic || msg.conceptName,
                }}
                onPassed={() => showToast('探针通过 · 学习结果已处理', 'success')}
                onTeachMe={() => { setMode('teach'); showToast('已切换到「讲给我」', 'success') }}
                onOutcome={(correct, requestId) => recordQuizOutcome(card.conceptId || msg.conceptId, correct, requestId)}
              />
            )
          }
          if (card?.type === 'chart' && card.spec) {
            return <div key={i} className="chat-chart-card"><PlotBlock block={card.spec} /></div>
          }
          if (card?.type === 'flashcards') {
            return (
              <FlashcardsPack
                key={i}
                list={card.flashcards || []}
                notePath={msg.meta?.contextNotes?.[0]?.path}
                onAdd={async (list) => {
                  const res = await addCards(list, 'ai')
                  showToast(`已加入 ${res.added?.length ?? list.length} 张闪卡`, 'success')
                }}
              />
            )
          }
          return null
        })}
      </div>
    )
  }

  const renderToolCards = (msg) => {
    if (!msg.tools?.length) return null
    return (
      <div className="msg-tools">
        {msg.tools.map((tool, index) => {
          if (tool?.type === 'literature') {
            return (
              <LiteratureCard
                key={tool.id || `lit-${index}`}
                tool={tool}
                onExpand={expandLiterature}
                onSave={saveResearchToVault}
                onAttach={attachResearchToContext}
                onRetry={(query) => runLiteratureTool(msg.id, query, tool.id)}
              />
            )
          }
          if (tool?.type === 'timer') {
            return (
              <div key={tool.id || `timer-${index}`} className="timer-inline-note">
                已开始 {tool.minutes} 分钟专注{tool.task ? ` · ${tool.task}` : ''} · 在顶部灵动岛查看
              </div>
            )
          }
          if (tool?.type === 'web') {
            return (
              <SourcesCard
                key={tool.id || `web-${index}`}
                data={{ engine: tool.engine, at: tool.at, query: tool.query, results: tool.results || [] }}
              />
            )
          }
          if (tool?.type === 'lab' && tool.spec) {
            return (
              <LabCard
                key={tool.id || `lab-${index}`}
                spec={tool.spec}
                onAskFollowUp={(prompt) => send(prompt)}
                onEvent={(name, payload) => {
                  if (name === 'quiz-reveal') {
                    recordLabReveal(msg, payload)
                    showToast(payload?.correct ? '预测命中 · 答案已揭晓' : '答案已揭晓 · 这正是值得回看的地方', payload?.correct ? 'success' : 'info')
                  }
                }}
              />
            )
          }
          return null
        })}
      </div>
    )
  }

  const renderMessage = (msg) => {
    if (msg.role === 'user') {
      const hasTools = Array.isArray(msg.tools) && msg.tools.length > 0
      return (
        <motion.div
          key={msg.id}
          id={`msg-${msg.id}`}
          className={`msg-user${hasTools ? ' has-tools' : ''}${focusMessageId === msg.id ? ' is-focus' : ''}`}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          {Array.isArray(msg.quotes) && msg.quotes.length ? (
            <div className="msg-user-quotes">
              {msg.quotes.slice(0, 3).map((quote) => (
                <MarkerQuote key={quote.id || quote.text} text={quote.text} source={quote.source} editable={false} variant="underline" />
              ))}
            </div>
          ) : null}
          <div className="msg-user-bubble">{msg.display || msg.content}</div>
          {msg.source === 'global' ? <span className="ai-msg-source">来自全局 AI</span> : null}
          {hasTools && renderToolCards(msg)}
          <div className="ai-msg-actions is-user">
            <MessageActions
              role="user"
              onCopy={() => copyText(msg.display || msg.content || '')}
              onBranch={() => branchFrom(msg)}
            />
          </div>
        </motion.div>
      )
    }
    const ev = evidence[msg.id] || msg.evidence || null
    const traceSteps = buildTraceSteps(msg, { evidence: ev })
    const courseBlocks = Array.isArray(msg.courseDoc?.blocks) ? msg.courseDoc.blocks : []
    // 小狗题留在它所属的章节里：以前这里把所有 quiz 剥出来堆到课程最后，
    // 讲完三段才一次性做题，节奏被自己拆掉了——"费劲、不生动"有一部分就是这个。
    const courseDocForRender = msg.courseDoc
    return (
      <motion.div
        key={msg.id}
        id={`msg-${msg.id}`}
        className={`msg-ai${focusMessageId === msg.id ? ' is-focus' : ''}`}
        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="msg-ai-head">
          <span className="msg-ai-dot" />
          <span className="msg-ai-name">{msg.meta?.profile || activeProfile?.name || 'COISLE'} · {msg.meta?.model || activeProfile?.model || '未配置'}</span>
          {msg.meta?.fullCourse ? <Tag tone="accent">完整课程 · 公式 / 实验 / 例题 / 导图 / 小测</Tag> : null}
          {msg.meta?.source === 'global' || msg.source === 'global' ? <Tag tone="outline">来自全局 AI</Tag> : null}
          {msg.stopped && <Tag tone="outline">已停止</Tag>}
        </div>

        <Reasoning
          steps={traceSteps}
          reasoning={msg.reasoning}
          streaming={Boolean(msg.streaming)}
          model={msg.meta?.model || ''}
          durationMs={!msg.streaming && msg.meta?.ms ? msg.meta.ms : 0}
        />

        {msg.error ? (
          <div className="msg-error">
            <div className="ui-row" style={{ marginBottom: 6, fontWeight: 600 }}><AlertCircle size={14} /> 调用失败</div>
            <div>{msg.error}</div>
            <div className="ai-msg-foot">
              <MessageActions
                role="assistant"
                onCopy={() => copyText(msg.error || '')}
                onRetry={() => regenerate(msg)}
              />
              <Btn size="sm" variant="text" onClick={() => onNavigate?.('settings')}>检查模型配置</Btn>
            </div>
          </div>
        ) : (
          <>
            {msg.collabPlan?.tasks?.length ? (
              <div className="chat-team-run">
                <div className="chat-collab-plan">
                  <span className="ui-mono">SUPERAGENT · 本轮派单</span>
                  {msg.collabPlan.tasks.map((task, index) => (
                    <div key={`${task.teamId}_${index}`} className="chat-collab-task">
                      <b>{task.teamName} · {task.members.map((member) => member.name).join('、')}</b>
                      <p>{task.task}</p>
                    </div>
                  ))}
                </div>
                {(msg.collabRuns || []).map((run, index) => <RunCard key={run?.id || index} run={run} onNavigate={onNavigate} />)}
              </div>
            ) : null}
            {msg.customGame ? <CustomGameCard game={msg.customGame} /> : null}
            {msg.customLab ? <CustomLabCard lab={msg.customLab} /> : null}
            {msg.teamRun ? (
              <div className="chat-team-run"><RunCard run={msg.teamRun} onNavigate={onNavigate} /></div>
            ) : null}
            {!msg.teamRun && (
              msg.courseDoc ? (
                <details className="ai-course-text">
                  <summary>文字版全文 · 可复制</summary>
                  <pre className="ai-md-source">{msg.content}</pre>
                </details>
              ) : (
                <div className={msg.streaming ? 'msg-cursor' : undefined}>
                  {previewId === msg.id ? (
                    <pre className="ai-md-source">{msg.content}</pre>
                  ) : (
                    <Markdown
                      text={msg.content}
                      onWikilink={(target) => {
                        const note = notes.find((n) => n.title === target || n.path === `${target}.md` || n.name === target)
                        if (note) onNavigate?.('vault', { path: note.path })
                        else {
                          onNavigate?.('vault', { create: target })
                          showToast(`笔记里还没有「${target}」，已为你打开创建入口`, 'info')
                        }
                      }}
                    />
                  )}
                </div>
              )
            )}
            {renderToolCards(msg)}
            {msg.plan && (
              <PlanCard
                plan={msg.plan}
                started={Boolean(msg.planStarted)}
                disabled={streaming}
                onStart={(plan) => startPlan(msg, plan)}
                onAdjust={adjustPlan}
              />
            )}
            {renderInlineLabs(msg)}
            {msg.courseDoc ? (
              <>
                <UiDocument
                  doc={courseDocForRender}
                  docKey={msg.id}
                  onOpenEvidence={(block) => openEvidenceFor(block, courseDocForRender, msg.id)}
                  onRegenerateBlock={regenerateBlock}
                  onSaveCards={async (items) => {
                    const list = (Array.isArray(items) ? items : []).map((item) => ({ front: item.q, back: item.a, tags: ['课程', learningConcept?.name].filter(Boolean) })).filter((item) => item.front && item.back)
                    if (!list.length) return
                    await addCards(list, 'course')
                    addSessionArtifact({ kind: 'card', id: `course:${msg.id}:cards`, title: `${list.length} 张课程闪卡`, view: 'cards' })
                    showToast(`已存入 ${list.length} 张闪卡`, 'success')
                  }}
                  onSaveNote={async (items) => {
                    const title = `复习笔记：${learningConcept?.name || conversationTitle || '课程'}`
                    const body = `# ${title}\n\n${(Array.isArray(items) ? items : []).map((item) => `- **${item.k}**：${item.v}`).join('\n')}\n`
                    const created = await createNote?.({ title, folder: '收件箱', content: body })
                    addSessionArtifact({ kind: 'note', id: created?.path || title, title, view: 'vault', payload: created?.path ? { path: created.path } : null })
                    showToast('已存为复习笔记 · 收件箱', 'success')
                  }}
                  onQuiz={(payload) => {
                    logEvent({
                      type: 'artifact.emitted',
                      payload: {
                        kind: 'course:quiz.answered',
                        messageId: msg.id,
                        itemIndex: payload?.itemIndex ?? null,
                        correct: payload?.correct ?? null,
                      },
                    })
                    if (payload?.correct === true || payload?.correct === false) {
                      recordQuizOutcome(msg.conceptId || learningConcept?.id, payload.correct, `course:${msg.id}:${payload.itemIndex}`)
                    }
                    showToast(
                      payload?.correct === true ? '答对了，看下方解释' : payload?.correct === false ? '答错了，下方有反馈' : '答案已记录',
                      payload?.correct === false ? 'warn' : 'info',
                    )
                  }}
                  onEvent={(kind, payload) => {
                    if (kind === 'plan-tasks' && payload?.action === 'import') {
                      addSessionArtifact({ kind: 'plan', id: `plan:${msg.id}`, title: `${payload.count || 0} 项已加入计划`, view: 'plan' })
                    }
                    // 沙箱里的交互要么能让 AI 重写代码，要么能把用户的问题带回来；不能只报错。
                    if ((kind === 'code-regenerate' || kind === 'code-prompt') && payload?.prompt) send(payload.prompt)
                    logEvent({ type: 'artifact.emitted', payload: { kind: `course:${kind}`, ...(payload?.engine ? { engine: payload.engine } : {}) } })
                  }}
                />
              </>
            ) : msg.ui?.length ? (
              <>
                {msg.ui.map((doc, uiIndex) => (
              <UiDocument
                key={`${msg.id}_ui_${uiIndex}`}
                doc={doc}
                docKey={`${msg.id}_${uiIndex}`}
                onOpenEvidence={(block) => openEvidenceFor(block, doc, msg.id)}
                onRegenerateBlock={regenerateBlock}
                onSaveCards={async (items) => {
                  const list = (Array.isArray(items) ? items : []).map((item) => ({ front: item.q, back: item.a, tags: ['课程', learningConcept?.name].filter(Boolean) })).filter((item) => item.front && item.back)
                  if (!list.length) return
                  await addCards(list, 'course')
                  addSessionArtifact({ kind: 'card', id: `ui:${msg.id}:cards`, title: `${list.length} 张课程闪卡`, view: 'cards' })
                  showToast(`已存入 ${list.length} 张闪卡`, 'success')
                }}
                onSaveNote={async (items) => {
                  const title = `复习笔记：${learningConcept?.name || conversationTitle || '课程'}`
                  const body = `# ${title}\n\n${(Array.isArray(items) ? items : []).map((item) => `- **${item.k}**：${item.v}`).join('\n')}\n`
                  const created = await createNote?.({ title, folder: '收件箱', content: body })
                  addSessionArtifact({ kind: 'note', id: created?.path || title, title, view: 'vault', payload: created?.path ? { path: created.path } : null })
                  showToast('已存为复习笔记 · 收件箱', 'success')
                }}
                onQuiz={(payload) => {
                  if (payload?.correct === true || payload?.correct === false) {
                    recordQuizOutcome(msg.conceptId || learningConcept?.id, payload.correct, `ui:${msg.id}:${payload.itemIndex}`)
                  }
                  showToast(
                    payload?.correct === true ? '答对了，看下方解释' : payload?.correct === false ? '答错了，下方有反馈' : '答案已记录',
                    payload?.correct === false ? 'warn' : 'info',
                  )
                }}
                onEvent={(kind, payload) => {
                  if (kind === 'plan-tasks' && payload?.action === 'import') {
                    addSessionArtifact({ kind: 'plan', id: `plan:${msg.id}`, title: `${payload.count || 0} 项已加入计划`, view: 'plan' })
                  }
                  if ((kind === 'code-regenerate' || kind === 'code-prompt') && payload?.prompt) send(payload.prompt)
                  logEvent({ type: 'artifact.emitted', payload: { kind: `ui:${kind}`, ...(payload?.engine ? { engine: payload.engine } : {}) } })
                }}
              />
                ))}
                {msg.ui.length > 1 ? <p className="ui-muted">本轮共 {msg.ui.length} 份界面，已全部展开。</p> : null}
              </>
            ) : null}
            {renderInlineCards(msg)}
            {msg.skillCandidates ? (
              <SkillCandidateCard
                data={msg.skillCandidates}
                onInstall={async (install) => {
                  try {
                    await addSkill(install)
                    persistSnapshot()
                    showToast(`已安装技能「${install?.name || '未命名'}」`, 'success')
                  } catch (err) {
                    showToast(err?.message || '技能安装失败', 'warn')
                    throw err
                  }
                }}
                onDismiss={() => { updateMessage(msg.id, (m) => ({ ...m, skillCandidates: null })); persistSnapshot() }}
              />
            ) : null}
            {msg.suggestions?.length > 0 && !msg.streaming ? (
              <SuggestionCard
                suggestion={msg.suggestions[0]}
                busy={escalating === msg.id}
                onStart={(suggestion) => startSuggestion(msg, suggestion)}
                onLater={() => dismissSuggestion(msg)}
              />
            ) : null}
            {msg.connections?.length > 0 && msg.content && !msg.streaming ? (
              <KnowledgeChips
                connections={msg.connections}
                linked={msg.linked || []}
                onOpen={openConnection}
                onLink={(item) => linkConnection(msg, item)}
              />
            ) : null}
            {msg.diagnosis && (
              <DiagnosisCard
                data={msg.diagnosis}
                onTeachMe={() => { setMode('teach'); showToast('已切换到「讲给我」', 'success') }}
                onPassed={() => showToast('探针通过 · 这个假设得到了支持', 'success')}
                onOutcome={(correct, requestId) => recordQuizOutcome(msg.diagnosis.conceptId, correct, requestId)}
              />
            )}

            {ev?.results?.length > 0 && (
              <div className="ui-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {ev.results.map((r) => {
                  const supported = (r.claimResults || []).filter((claim) => claim.status === 'sufficient').length
                  const host = (() => { try { return new URL(r.url).hostname } catch { return r.url } })()
                  return (
                    <Tag key={r.url} tone={r.level === 'L2' ? 'mastered' : r.ok ? 'info' : 'warn'} title={r.claimResults?.map((claim) => claim.evidence || claim.reason).filter(Boolean).join('\n') || undefined}>
                      <Link2 size={10} /> {r.level === 'L2' ? `L2 文本支持 ${supported}/${r.claimResults.length}` : r.ok ? 'L1 可达' : '不可达'} · {host}
                    </Tag>
                  )
                })}
              </div>
            )}
            {ev?.adversarial?.length > 0 && (
              <div className="ui-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {ev.adversarial.map((item, index) => (
                  <Tag
                    key={`adv-${index}`}
                    tone={item.verdict === 'supported' ? 'mastered' : item.verdict === 'conflicted' ? 'warn' : 'outline'}
                    title={item.rounds?.map((round) => `第 ${round.round} 轮 · ${round.name}：${round.detail}`).join('\n')}
                  >
                    对抗核验 · {item.verdict === 'supported' ? '通过' : item.verdict === 'conflicted' ? '来源冲突' : '证据不足'}
                  </Tag>
                ))}
              </div>
            )}
            {ev?.error && <div className="ui-muted" style={{ color: 'var(--sem-warn)' }}>{ev.error}</div>}

            {msg.meta?.links?.length > 0 && (
              <div className="msg-actions" style={{ opacity: 1, marginTop: 6 }}>
                {msg.meta.links.slice(0, 4).map((url) => {
                  let host = url
                  try { host = new URL(url).hostname.replace(/^www\./i, '') } catch { /* keep raw */ }
                  return (
                    <React.Fragment key={url}>
                      <button
                        type="button"
                        className="msg-action"
                        style={{ border: '1px solid var(--line)', borderRadius: 999, background: 'var(--bg-1)' }}
                        onClick={() => readLink(url)}
                        title={`先在站内读取正文：${url}`}
                      >
                        <BookOpen size={11} /> {host} 读正文
                      </button>
                      <button
                        type="button"
                        className="msg-action"
                        onClick={() => onNavigate?.('browser', { url })}
                        title={`在内置浏览器打开：${url}`}
                      >
                        <Compass size={11} /> 原站打开
                      </button>
                    </React.Fragment>
                  )
                })}
                {msg.meta.links.length > 4 ? <span className="ui-mono" style={{ opacity: 0.6, fontSize: 10 }}>+{msg.meta.links.length - 4}</span> : null}
              </div>
            )}

            {msg.content && !msg.streaming && (
              <div className="ai-msg-foot">
                <MessageActions
                  role="assistant"
                  onCopy={() => copyText(msg.content)}
                  preview={previewId === msg.id}
                  onTogglePreview={() => setPreviewId((current) => (current === msg.id ? null : msg.id))}
                  onRetry={() => regenerate(msg)}
                  onBranch={() => branchFrom(msg)}
                  busy={streaming}
                />
                <details className="ai-msg-more">
                  <summary>更多</summary>
                  <div className="ai-msg-more-body">
                    <button type="button" className="msg-action" onClick={() => openRemember(msg)}><Bookmark size={12} /> 记住</button>
                    <button type="button" className="msg-action" onClick={() => saveAsNote(msg)}><StickyNote size={12} /> 存为笔记</button>
                    <button type="button" className="msg-action" onClick={() => setExportFor(msg)}><FileDown size={12} /> 导出文档</button>
                    {msg.id === lastAssistantId && (
                      <button type="button" className="msg-action" onClick={() => extractExperience(msg)} disabled={extracting === msg.id}>
                        {extracting === msg.id ? <Spinner size={11} /> : <Sprout size={12} />} 沉淀经验
                      </button>
                    )}
                    {msg.conceptId && msg.content && msg.content.length > 240 && (
                      <button
                        type="button"
                        className="msg-action"
                        onClick={() => {
                          try {
                            buildMasteryLessonContext(plan?.mastery, msg.conceptId, {
                              notes,
                              cards: cards.items,
                              courses: plan?.courses || [],
                            })
                            setLessonConcept({ id: msg.conceptId, name: msg.conceptName || '' })
                          } catch (err) {
                            showToast(`${err?.message || '这个概念还不在伴学计划里'}；可在「伴学计划」里加入后重试`, 'warn')
                          }
                        }}
                        title="按这一段内容出题、评分、排复习；不答完不算学会"
                      >
                        <GraduationCap size={12} /> 掌握检查
                      </button>
                    )}
                    {msg.id === lastAssistantId && msg.content && (
                      <button type="button" className="msg-action" onClick={() => runDiagnosis(msg)} disabled={diagnosing === msg.id}>
                        {diagnosing === msg.id ? <Spinner size={11} /> : <Stethoscope size={12} />} 诊断卡点
                      </button>
                    )}
                    {msg.meta?.links?.length > 0 && (
                      <button type="button" className="msg-action" onClick={() => checkLinks(msg)} title={extractEvidenceClaims(msg.content, msg.meta.links).length ? '从回答中提取关键结论，并到公开网页中核对文本证据' : '检查这些链接是否可达'}>
                        {ev?.loading ? <Spinner size={11} /> : <Link2 size={12} />} 核验 {msg.meta.links.length} 个链接
                      </button>
                    )}
                    {msg.meta?.contextNotes?.length > 0 && (
                      <span className="ui-mono" style={{ marginLeft: 4 }}>引用了 {msg.meta.contextNotes.length} 篇笔记</span>
                    )}
                    {REWRITE_TASKS.map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        className="msg-action"
                        onClick={() => rewriteAnswer(task)}
                        disabled={streaming}
                        title={`让模型${task.label}地重写这条回答（保留事实与来源）`}
                      >
                        {task.label}
                      </button>
                    ))}
                    <button type="button" className="msg-action" onClick={() => saveAsSeed(msg)} disabled={msg.seedSaved}>
                      {msg.seedSaved ? <Check size={12} /> : <Sprout size={12} />} {msg.seedSaved ? '已存种子' : '存为种子'}
                    </button>
                  </div>
                </details>
              </div>
            )}
            {diagnosing === msg.id && !msg.diagnosis && (
              <RefineFrame
                label="卡点诊断"
                duration={2.8}
                style={{ aspectRatio: 'auto', height: 128, marginTop: 6 }}
              />
            )}
            {msg.sediment && !msg.streaming && (
              <SedimentCard
                sediment={msg.sediment}
                onSaveMemory={(memory) => addMemory({
                  kind: memory.kind || 'Lesson',
                  text: memory.text,
                  source: `对话 · ${conversationTitle || '未命名'}`,
                  evidence: memory.reason || '由模型提议，用户点击确认',
                  confidence: 0.7,
                  quotable: true,
                })}
                onSaveSkill={(skill) => addSkill({
                  name: skill.name,
                  description: skill.description || '',
                  instructions: skill.instructions,
                  enabled: true,
                  source: '对话沉淀',
                })}
                onIgnore={(status) => updateSedimentStatus(msg.id, status)}
              />
            )}
          </>
        )}
      </motion.div>
    )
  }

  const showHome = !messages.length
  const modeLabel = MODES.find((m) => m.value === mode)?.label || mode

  return (
    <div className={`chat-view${sideCollapsed ? ' is-side-collapsed' : ''}${focusMode ? ' is-focus-mode' : ''}`}>
      <div className="chat-main" style={{ position: 'relative' }}>
        <div className="chat-topbar">
          <IconBtn label="对话历史" onClick={() => setHistoryOpen((v) => !v)} className={historyOpen ? 'is-active' : ''}>
            <PanelLeft size={16} />
          </IconBtn>
          <span className="chat-title">{showHome ? '新对话' : (conversationTitle || '对话')}</span>
          <span className="ui-spacer" />
          {loadingConv && <Spinner size={14} />}
          <IconBtn label="全局搜索（⌘K）" onClick={() => setSearchOpen(true)}><Search size={16} /></IconBtn>
          <IconBtn label="右侧 AI 对话（⌘⇧I）" onClick={() => setSideOpen((value) => !value)} className={sideOpen ? 'is-active' : ''}>
            <PanelRight size={16} />
          </IconBtn>
          <DynamicMenu
            className="chat-topbar-more"
            label="更多"
            width={72}
            openWidth={208}
            height={34}
            rowHeight={36}
            items={[
              { id: 'share', label: '分享这段对话', hint: '链接', icon: Share2, run: () => setShareOpen(true) },
              { id: 'focus', label: focusMode ? '退出专注' : '专注模式', hint: focusMode ? '关' : '开', icon: MoonStar, run: toggleFocus },
              { id: 'archive', label: '归档当前对话', hint: '撤销', icon: Archive, run: () => { if (conversationId) archiveConversation(conversationId) } },
              { id: 'quotes', label: '清空引用', hint: `${quotes.length}`, icon: X, run: () => setQuotes([]) },
              { id: 'side', label: '侧栏 AI', hint: '独立', icon: MoreHorizontal, run: () => setSideOpen(true) },
            ]}
          />
          <IconBtn label={`本机批注${annotations.length ? `（${annotations.length}）` : ''}`} onClick={() => setAnnotationsOpen(true)}>
            <Highlighter size={16} />
            {annotations.length ? <span className="ai-count-badge">{annotations.length > 99 ? '99+' : annotations.length}</span> : null}
          </IconBtn>
          <IconBtn label="新对话（⌘⇧K）" onClick={resetThread}><Plus size={16} /></IconBtn>
          <IconBtn label={sideCollapsed ? '展开侧栏' : '收起侧栏'} onClick={() => setSideCollapsed((value) => !value)} className={sideCollapsed ? '' : 'is-active'}>
            <PanelRight size={15} />
          </IconBtn>
        </div>

        <FocusBar />

        {collab ? (
          <div className="chat-collab-bar" role="status">
            <span className="chat-collab-dot" aria-hidden="true" />
            <b>协作房间</b>
            <span className="chat-collab-title">{collab.title || '协作对话'}</span>
            <span className="ui-muted">每 2.5 秒同步一次 · 拿到链接的人都能一起看和发</span>
            <span className="ui-spacer" />
            <button
              type="button"
              className="ui-btn ui-btn-subtle ui-btn-sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(collabLink(collab.id))
                  showToast('协作链接已复制', 'success')
                } catch { showToast('浏览器不允许访问剪贴板', 'warn') }
              }}
            >
              <Link2 size={11} /> 复制邀请链接
            </button>
            <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={leaveCollab}>退出协作</button>
          </div>
        ) : null}

        {tutorNudge ? (
          <div className="chat-tutor-nudge" role="status">
            <span className="chat-tutor-nudge-label">老师</span>
            <p>先不用硬撑。只做 2 分钟，或者现在停一下都行；停了不扣分。</p>
            <div className="chat-tutor-nudge-actions">
              <button type="button" onClick={() => { focusTimer.start(2); setTutorNudge(null) }}>做 2 分钟</button>
              <button type="button" onClick={() => setTutorNudge(null)}>先歇会</button>
            </div>
          </div>
        ) : null}

        {showHome ? (
        <div className="chat-scroll">
            <ChatHome
              input={input}
              onInputChange={setInput}
              onSend={(text, files) => send(text, files)}
              onAttachContext={attachContext}
              mentionItems={mentionItems}
              streaming={streaming}
              attachments={attachments}
              onAttachmentsChange={setAttachments}
              canChat={canChat}
              profileLabel={activeProfile?.model || profileLabel(activeProfile)}
              profiles={config?.profiles || []}
              activeProfileId={config?.activeProfileId}
              onSelectProfile={switchProfile}
              onManageModels={() => onNavigate?.('settings')}
              onCreateProfile={() => onNavigate?.('settings', { addProfile: true })}
              sttProfileId={sttProfileIdEffective}
              sttModel={config?.prefs?.sttModel || 'whisper-1'}
              sttPreferServer={Boolean(config?.prefs?.sttProfileId)}
              onOpenSettings={() => onNavigate?.('settings')}
              onResearch={openResearch}
              onOpenLab={openLab}
              onOpenExperiment={openExperimentStudio}
              onOpenGame={openGameStudio}
              onTimer={() => window.dispatchEvent(new CustomEvent('coisle:focus-open'))}
              planMode={planMode}
              onTogglePlan={() => setPlanMode((v) => !v)}
              mcp={mcp}
              toolChips={toolChips}
              onAddToolChip={(chip) => setToolChips((list) => (list.some((c) => c.type === chip.type && c.id === chip.id) ? list : [...list, chip]))}
              onRemoveToolChip={(chip) => setToolChips((list) => list.filter((c) => !(c.type === chip.type && c.id === chip.id)))}
              skills={skills}
              plugins={plugins}
              strict={strict}
              onToggleStrict={() => { setStrict((v) => { const n = !v; try { localStorage.setItem('coisle.strict', n ? '1' : '0') } catch { /* ignore */ } return n }) }}
              onNavigate={onNavigate}
              onOpenConversation={openConversation}
              dueCards={dueCards}
              notes={recentNotes}
              conversations={conversations}
              offline={offline}
              needsLogin={needsLogin}
              onLogin={login}
              cloud={cloud}
              statusError={statusError}
              quotes={quotes}
              onUpdateQuote={updateQuote}
              onRemoveQuote={removeQuote}
              onPickTool={pickSlashTool}
              slashItems={slashItems}
            />
          </div>
        ) : (
          <>
            <div className="chat-scroll" ref={scrollRef}>
              <div className={`chat-thread is-${chatStyle}`}>
                {hiddenCount > 0 ? (
                  <button type="button" className="msg-action" style={{ margin: '4px auto', display: 'block' }} onClick={() => setShowAll(true)}>
                    显示更早的 {hiddenCount} 条
                  </button>
                ) : null}
                {visibleMessages.map(renderMessage)}
              </div>
              <SelectionToolbar
                containerRef={scrollRef}
                onQuote={quoteSelection}
                onAsk={askSelection}
                onAnnotate={annotateSelection}
                onBranch={(text) => { setSideSeed(`关于这段：${String(text || '').slice(0, 500)}\n\n`); setSideOpen(true) }}
                disabled={showHome}
              />
            </div>
            <div style={{ flex: 'none', width: '100%', maxWidth: 840, margin: '0 auto', paddingTop: 8 }}>
              {!canChat && (
                <div className="setup-banner" style={{ marginBottom: 8 }}>
                  <span style={{ flex: 1 }}>还没有接入模型。配置 API 后即可继续这段对话。</span>
                  <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('settings')}>去设置</Btn>
                </div>
              )}
              {needsFigure && lastAssistantMsg ? (
                <div className="figure-gate" role="status">
                  <span className="figure-gate-text">
                    <Lightbulb size={12} /> 这一步还没配图。光看文字，很容易以为自己懂了。
                  </span>
                  <div className="figure-gate-actions">
                    <button type="button" className="figure-gate-btn is-primary" onClick={() => attachFigure(lastAssistantMsg)}>补一张图</button>
                    <span className="figure-gate-hint">补图后更直观；也可以直接继续追问</span>
                  </div>
                </div>
              ) : null}
              {activeSession && !activeSession.endedAt && sessionNext ? (
                <div className="chat-session-chip" role="status">
                  <span className="chat-session-stage">{STAGE_LABEL[activeSession.stage] || '进行中'}</span>
                  <span className="chat-session-title">{activeSession.conceptName || activeSession.title}</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (sessionNext.prompt) send(sessionNext.prompt)
                      else onNavigate?.(sessionNext.view, sessionNext.payload || {})
                    }}
                  >
                    下一步：{sessionNext.label} →
                  </button>
                  <button type="button" className="chat-session-end" onClick={() => finishSession()} aria-label="结束这一轮">结束</button>
                </div>
              ) : null}
              <Composer
                value={input}
                onChange={setInput}
                onSend={(text, files) => send(text, files)}
                onAttachContext={attachContext}
                queued={queued}
                onRemoveQueued={(id) => setQueued((q) => q.filter((x) => x.id !== id))}
                onSendQueued={(id) => {
                  const item = queued.find((q) => q.id === id)
                  if (!item || streaming) return
                  setQueued((q) => q.filter((x) => x.id !== id))
                  send(item.text, null, {})
                }}
                mentionItems={mentionItems}
                onStop={stop}
                streaming={streaming}
                attachments={attachments}
                onAttachmentsChange={setAttachments}
                toolChips={toolChips}
                onAddToolChip={(chip) => setToolChips((list) => (list.some((c) => c.type === chip.type && c.id === chip.id) ? list : [...list, chip]))}
                onRemoveToolChip={(chip) => setToolChips((list) => list.filter((c) => !(c.type === chip.type && c.id === chip.id)))}
                quotes={quotes}
                onUpdateQuote={updateQuote}
                onRemoveQuote={removeQuote}
                onPickTool={pickSlashTool}
                slashItems={slashItems}
                planMode={planMode}
                onTogglePlan={() => setPlanMode((v) => !v)}
                skills={skills}
                plugins={plugins}
                mcp={mcp}
                onResearch={openResearch}
                onLab={openLab}
                onTimer={() => window.dispatchEvent(new CustomEvent('coisle:focus-open'))}
                placeholder="继续追问，或换一种解释…"
                profileLabel={activeProfile?.model || '未配置模型'}
                profiles={config?.profiles || []}
                activeProfileId={config?.activeProfileId}
                onSelectProfile={switchProfile}
                onManageModels={() => onNavigate?.('settings')}
                onCreateProfile={() => onNavigate?.('settings', { addProfile: true })}
                sttProfileId={sttProfileIdEffective}
                sttModel={config?.prefs?.sttModel || 'whisper-1'}
                sttPreferServer={Boolean(config?.prefs?.sttProfileId)}
                offline={offline}
                onNavigate={onNavigate}
                contextItems={composerContext}
                reasoningEffort={reasoningEffort}
                focusSignal={composerFocusSignal}
                hint={quotaNotice || 'Enter 发送 · Shift + Enter 换行 · ⌘K 搜索 · ⌘⇧K 新对话'}
                hintTone={quotaNotice ? 'warn' : undefined}
                strict={strict}
                onToggleStrict={() => { setStrict((v) => { const n = !v; try { localStorage.setItem('coisle.strict', n ? '1' : '0') } catch { /* ignore */ } return n }) }}
              />
            </div>
          </>
        )}

        <AnimatePresence>
          {historyOpen && (
            <motion.div
              className="chat-drawer"
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="chat-drawer-head">
                <span className="ui-row" style={{ fontSize: 12.5, fontWeight: 600 }}><History size={14} /> 对话历史</span>
                <div className="ui-row" style={{ gap: 4 }}>
                  <IconBtn label="新对话" onClick={resetThread}><Plus size={15} /></IconBtn>
                  <IconBtn label="关闭" onClick={() => setHistoryOpen(false)}><X size={15} /></IconBtn>
                </div>
              </div>
              <div className="chat-drawer-tools">
                <SpringyInput
                  value={historyQuery}
                  onChange={setHistoryQuery}
                  placeholder="搜索对话标题…"
                  ariaLabel="搜索对话历史"
                />
                <div className="chat-drawer-tabs">
                  <button type="button" className={historyTab === 'all' ? 'is-on' : ''} onClick={() => setHistoryTab('all')}>全部 {liveConversations.length}</button>
                  <button type="button" className={historyTab === 'archived' ? 'is-on' : ''} onClick={() => setHistoryTab('archived')}>已归档 {archivedIds.length}</button>
                  <span className="ui-spacer" />
                  <button type="button" className={historyFilterOpen ? 'is-on' : ''} onClick={() => setHistoryFilterOpen((value) => !value)} title="按日期筛选">
                    <Timer size={11} /> 日期
                  </button>
                </div>
                {historyFilterOpen ? (
                  <div style={{ marginTop: 8 }}>
                    <DateRange value={historyRange} onChange={setHistoryRange} monthsBefore={8} monthsAfter={1} />
                  </div>
                ) : null}
              </div>
              {filteredConversations.length ? (
                <AnimatedList
                  className="chat-drawer-list"
                  style={{ flex: 1, overflowY: 'auto', padding: '4px 8px 12px', gap: 2 }}
                  items={filteredConversations.map((c) => ({
                    id: c.id,
                    content: (
                      <div
                        role="button"
                        tabIndex={0}
                        className={`hist-item${c.id === conversationId ? ' is-on' : ''}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => openConversation(c.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openConversation(c.id) } }}
                      >
                        <span className="hist-item-title">{c.title || '未命名对话'}</span>
                        <span className="hist-item-row">
                          <span className="hist-item-meta">{c.messageCount || 0} 条 · {timeAgoShort(c.updatedAt)}</span>
                          <span className="ui-spacer" />
                          <span className="hist-actions" onClick={(event) => event.stopPropagation()}>
                            <button type="button" title="在新对话打开这个分支" aria-label="在新对话打开" onClick={() => openConversationBranch(c.id)}><MessageSquarePlus size={11} /></button>
                            <button type="button" title="交给专家团接力" aria-label="专家团接力" onClick={() => relayConversation(c.id)}><Users size={11} /></button>
                            <button type="button" title="把这段对话加入引用" aria-label="加入引用上下文" onClick={() => quoteConversation(c.id)}><MessageSquare size={11} /></button>
                            <button
                              type="button"
                              title={archivedSet.has(c.id) ? '取消归档' : '归档'}
                              aria-label={archivedSet.has(c.id) ? '取消归档' : '归档'}
                              onClick={() => (archivedSet.has(c.id) ? unarchiveConversation(c.id) : archiveConversation(c.id))}
                            >
                              {archivedSet.has(c.id) ? <ArchiveRestore size={11} /> : <Archive size={11} />}
                            </button>
                            <button type="button" title="删除对话" aria-label="删除对话" onClick={() => removeConversation(c.id)}><Trash2 size={11} /></button>
                          </span>
                        </span>
                      </div>
                    ),
                  }))}
                />
              ) : (
                <div className="chat-drawer-list">
                  <div className="ui-muted" style={{ padding: '18px 10px' }}>
                    {historyTab === 'archived'
                      ? '还没有归档的对话。点历史条目上的归档按钮即可收进这里。'
                      : historyQuery || historyRange
                        ? '没有符合搜索/日期条件的对话。'
                        : '还没有历史对话。发出第一条消息后会自动保存。'}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {!showHome && !sideCollapsed && (
          <aside className="chat-side glass">
            <section className="side-section">
              <div className="chat-side-head">
                <div className="ui-section-label" style={{ marginBottom: 0 }}>当前对话</div>
                <div className="chat-side-head-actions">
                  <button type="button" className="ui-icon-btn" title="打开独立 AI 对话" aria-label="打开独立 AI 对话" onClick={() => setSideOpen(true)}>
                    <PanelRight size={13} />
                  </button>
                  <button type="button" className="ui-icon-btn" title="收起侧栏" aria-label="收起侧栏" onClick={() => setSideCollapsed(true)}>
                    <PanelLeft size={13} />
                  </button>
                </div>
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.5 }}>{conversationTitle || '未命名'}</div>
              <SpringDropdown
                label="对话模式"
                options={modeOptions}
                value={mode}
                onChange={(next) => setMode(next)}
              />
              <div className="side-kv"><span>模型</span><span>{activeProfile?.model || '未配置'}</span></div>
              <div className="side-kv"><span>消息</span><span>{messages.length} 条</span></div>
            </section>

            <section className="side-section">
              <StatCard
                title="本轮对话"
                value={`${messages.length} 条`}
                delta={lastMeta?.retrieval?.tokens || lastMeta?.contextTokens ? `+${lastMeta.retrieval?.tokens || lastMeta?.contextTokens}` : ''}
                ranges={[
                  { label: '本轮', points: messages.slice(-12).map((msg) => Math.min(1, String(msg.content || '').length / 900) || 0.08) },
                  { label: '上下文', points: (lastMeta?.retrieval?.items || []).slice(-12).map((item) => Math.min(1, (item.tokens || 0) / 800)) },
                ]}
              />
            </section>

            <section className="side-section">
              <div className="ui-section-label">本轮上下文（实时）</div>
              {liveContext.parts.map((part) => (
                <div key={part.id} className="side-kv"><span>{part.name}</span><span>{part.tokens} tokens <em className="ui-mono" style={{ opacity: 0.55, fontSize: 10 }}>{part.hint}</em></span></div>
              ))}
              <div className="side-kv"><span>合计将发送</span><span>{liveContext.tokens} / {contextTokenBudget} tokens</span></div>
              <div className="side-kv"><span>上次实际</span><span>{usedContextTokens || 0} tokens</span></div>
              <div className="side-kv"><span>消息</span><span>{messages.length} 条</span></div>
              <div className="side-kv"><span>待确认事件</span><span>{pendingEvents} 条</span></div>
            </section>
            <section className="side-section">
              <div className="ui-section-label">本轮上下文项</div>
              <StorageMeter
                items={contextBudgetItems}
                cap={12}
                totalLabel="项"
                onRelease={(item) => {
                  if (item.id === 'quotes') setQuotes([])
                  else if (item.id === 'attachments') setAttachments([])
                  else setToolChips([])
                  showToast('已清理本轮上下文项', 'success')
                }}
              />
            </section>

            <section className="side-section">
              <div className="ui-section-label">本轮检索</div>
              {contextRows.length ? (
                <ExpandCard
                  items={contextRows}
                  onAction={(item) => { if (item.path) onNavigate?.('vault', { path: item.path }) }}
                />
              ) : (
                <div className="ui-muted">本轮没有命中相关笔记。你可以在输入框里贴材料，或先写一篇笔记。</div>
              )}
              {lastMeta?.experiencesUsed?.length ? (
                <div className="ui-stack" style={{ gap: 6 }}>
                  {lastMeta.experiencesUsed.map((c) => (
                    <div key={c.id} className="context-note">
                      <b>经验卡 · {c.title}</b><br /><span className="ui-mono">{c.reason || '触发信号相近'}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>

            {todoItems.length ? (
              <section className="side-section">
                <CheckboxList
                  title="伴学待办"
                  items={todoItems}
                  onChange={(id, done) => setTodoDone((prev) => ({ ...prev, [id]: done }))}
                />
              </section>
            ) : null}

            <section className="side-section">
              <FocusMode
                enabled={focusMode}
                onChange={(next) => { setFocusMode(next); if (next) setSideCollapsed(true) }}
                items={focusNotifications}
              />
            </section>

            <section className="side-section">
              <div className="ui-section-label">专注计时</div>
              <WheelPicker value={focusMinutes} onChange={setFocusMinutes} />
              <button
                type="button"
                className="ui-btn ui-btn-subtle ui-btn-sm"
                style={{ width: '100%' }}
                onClick={() => window.dispatchEvent(new CustomEvent('coisle:focus-open', { detail: { minutes: focusMinutes } }))}
              >
                <Timer size={12} /> 开始 {focusMinutes} 分钟专注
              </button>
            </section>

            <section className="side-section">
              <ParallaxTicket
                title={conversationTitle || '一段学习对话'}
                subtitle="COISLE · Learning Pass"
                code={conversationId ? `C-${conversationId.slice(-8).toUpperCase()}` : 'C-NEW'}
                seat={{ row: modeLabel, gate: cloud ? '云端' : '本机' }}
                qrValue={`coisle://receipt/${conversationId || 'new'}`}
              />
            </section>

            <section className="side-section" style={{ marginTop: 'auto' }}>
              <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" style={{ width: '100%' }} onClick={() => onNavigate?.('receipt')}>
                <MessageSquare size={12} /> 本次对话已写入学习回执
              </button>
            </section>
          </aside>
        )}
        {!showHome && sideCollapsed && (
          <button type="button" className="chat-side-reopen" onClick={() => setSideCollapsed(false)} aria-label="展开对话侧栏" title="展开对话侧栏">
            <PanelLeft size={15} />
          </button>
        )}

        <SideAI
          open={sideOpen}
          onClose={() => setSideOpen(false)}
          activeProfile={activeProfile}
          canChat={canChat}
          offline={offline}
          notes={notes}
          cards={cards?.items || []}
          seedText={sideSeed}
          onSeedConsumed={() => setSideSeed('')}
          onInsertQuote={(quote) => { pushQuote(quote); setSideOpen(false) }}
        />

        <ToolApproval
          tool={pendingTool}
          onApprove={approvePendingTool}
          onDeny={denyPendingTool}
        />

        <UndoButton
          visible={Boolean(undoNotice)}
          label={undoNotice?.label || '已归档'}
          onUndo={onUndoNotice}
        />

        <GlobalSearchPalette
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          items={globalSearchItems}
          placeholder="搜索当前对话、历史、笔记、闪卡与指令…"
          footer="⌘K 打开 / 关闭 · ↑↓ 选择 · Enter 打开"
          emptyLabel="没有匹配的对话、笔记或闪卡"
        />

        <Modal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          title="分享这段对话"
          subtitle="实时协作房间：拿到链接的人可以一起看、一起发，2.5 秒内同步。站内链接会把摘要编码在链接本身，转发后无法撤回；校验码只做提示，不是访问控制。"
          width={560}
          footer={(
            <>
              <Btn variant="ghost" size="sm" onClick={() => setShareOpen(false)}>关闭</Btn>
              <Btn
                variant="ghost"
                size="sm"
                onClick={async () => {
                  const digest = conversationDigest({ title: conversationTitle, messages: toSaved(messages) }, 12)
                  try {
                    const url = buildShareUrl({
                      title: conversationTitle || '未命名对话',
                      digest,
                      password: sharePassword,
                    })
                    await navigator.clipboard.writeText(url)
                    showToast('站内链接已复制 · 链接含全文，口令不是访问控制，转发后无法撤回', 'success')
                  } catch (err) {
                    showToast(err?.message || '浏览器不允许访问剪贴板', 'warn')
                  }
                }}
              >
                站内链接
              </Btn>
              <Btn
                variant="ghost"
                size="sm"
                onClick={() => {
                  const digest = conversationDigest({ title: conversationTitle, messages: toSaved(messages) }, 12)
                  const subject = `COISLE 对话 · ${conversationTitle || '未命名'}`
                  const body = `【COISLE 对话分享】${conversationTitle || '未命名'}\n\n${digest}\n\n${sharePassword ? `校验码（不是密码）：${sharePassword}\n` : ''}${shareEmails.length ? `邀请：${shareEmails.join('、')}\n` : ''}\n（打开 COISLE 后可导入这段摘要继续协作）`
                  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
                }}
              >
                邮件草稿
              </Btn>
              <LoadingSuccess
                state={shareCopied}
                idleLabel="复制分享摘要"
                loadingLabel="生成中"
                doneLabel="已复制"
                onAction={async () => {
                  setShareCopied('loading')
                  const digest = conversationDigest({ title: conversationTitle, messages: toSaved(messages) }, 12)
                  const text = `【COISLE 对话分享】${conversationTitle || '未命名'}\n${digest}\n\n${sharePassword ? `校验码（不是密码）：${sharePassword}\n` : ''}${shareEmails.length ? `邀请：${shareEmails.join('、')}` : ''}`
                  try {
                    await navigator.clipboard.writeText(text)
                    setTimeout(() => setShareCopied('done'), 280)
                    setTimeout(() => setShareCopied('idle'), 2200)
                  } catch {
                    setShareCopied('idle')
                    showToast('浏览器不允许访问剪贴板', 'warn')
                  }
                }}
              />
            </>
          )}
        >
          <div className="ui-stack" style={{ gap: 14 }}>
            <div className="context-note">
              <b>{conversationTitle || '未命名对话'}</b><br />
              <span className="ui-mono">{messages.length} 条消息 · {modeLabel} · {timeAgoShort(createdAt)}</span>
            </div>
            <div className="share-room-block">
              <div className="share-room-head">
                <b>实时协作房间</b>
                <span className="ui-muted">一起看、一起发；不是只读快照</span>
              </div>
              <Btn size="sm" variant="primary" onClick={startShareRoom} disabled={shareRoomBusy} icon={shareRoomBusy ? <Spinner size={12} /> : <Users size={12} />}>
                {shareRoomBusy ? '正在创建…' : shareRoom ? '重新创建房间' : '创建协作房间'}
              </Btn>
              {shareRoom ? (
                <div className="share-room-link">
                  <input readOnly value={collabLink(shareRoom.id)} onFocus={(event) => event.target.select()} aria-label="协作房间链接" />
                  <Btn size="sm" variant="ghost" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(collabLink(shareRoom.id))
                      showToast('协作链接已复制', 'success')
                    } catch { showToast('请手动复制链接', 'warn') }
                  }}>复制</Btn>
                </div>
              ) : null}
              <p className="ui-muted share-room-hint">房间只凭链接进入；链接就是凭证，请只发给信任的人。</p>
            </div>
            <InvitePeople value={shareEmails} onChange={setShareEmails} title="邮件邀请协作者" />
            <PasswordStrength value={sharePassword} onChange={setSharePassword} />
            <div className="ui-muted">分享只包含最近 12 条消息的纯文本摘要；不会上传附件与笔记正文。</div>
          </div>
        </Modal>

      <Modal
        open={Boolean(linkRead)}
        onClose={() => setLinkRead(null)}
        title={linkRead?.title || '站内读取正文'}
        subtitle={linkRead?.url ? `${linkRead.url.slice(0, 90)}${linkRead.chars ? ` · 读到 ${linkRead.chars} 字` : ''}` : ''}
        width={760}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setLinkRead(null)}>关闭</Btn>
            {linkRead?.text ? <Btn variant="ghost" size="sm" onClick={() => { pushQuote({ text: `${linkRead.title || linkRead.url}\n\n${linkRead.text.slice(0, 1800)}`, source: linkRead.title || '网页正文', role: 'assistant' }); setLinkRead(null); showToast('正文已引用到输入框', 'success') }}>引用这段正文</Btn> : null}
            {linkRead?.url ? <Btn variant="primary" size="sm" onClick={() => { onNavigate?.('browser', { url: linkRead.url }); setLinkRead(null) }}>在内置浏览器打开</Btn> : null}
          </>
        )}
      >
        {!linkRead?.loading && linkRead?.error ? <div className="ui-muted">{linkRead.error}</div> : null}
        {linkRead?.loading ? <div className="ui-row"><span className="ui-spin" /> 正在服务端读取正文…</div> : null}
        {linkRead?.text ? (
          <div style={{ maxHeight: '46vh', overflowY: 'auto', whiteSpace: 'pre-wrap', lineHeight: 1.7, fontSize: 13.5 }}>{linkRead.text.slice(0, 20000)}</div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(exportFor)}
        onClose={() => setExportFor(null)}
        title="导出这条回答"
        subtitle="Word 会同时存入云端原文存储，之后可以在笔记里打开、批注和引用；Markdown 与 PDF 走本机下载。"
      >
        <div className="ui-stack">
          <Btn variant="primary" size="sm" onClick={() => exportMessage(exportFor, 'docx')}>Word（.docx · 落云端）</Btn>
          <Btn variant="ghost" size="sm" onClick={() => exportMessage(exportFor, 'md')}>Markdown（.md）</Btn>
          <Btn variant="ghost" size="sm" onClick={() => exportMessage(exportFor, 'pdf')}>PDF（浏览器打印）</Btn>
        </div>
      </Modal>

      <Modal
        open={Boolean(studioAsk)}
        onClose={() => setStudioAsk(null)}
        title={studioAsk?.kind === 'lab' ? '现场实验：要做多细？' : '现场编游戏：要做多细？'}
        subtitle="愿意多等一会儿，就分步生成：先定玩法，再写代码，最后自检可玩性并按问题修复。"
      >
        <div className="ui-stack">
          <div className="ui-muted">{studioAsk ? `主题：${String(studioAsk.topic).slice(0, 80)}` : ''}</div>
          {[
            { tier: 'fast', label: '快速', eta: '约 25 秒', desc: '一次写完，能玩但较薄。' },
            { tier: 'standard', label: '标准', eta: '约 1–2 分钟', desc: '玩法设计 → 写代码 → 自检可玩性。' },
            { tier: 'rich', label: '精做', eta: '约 3–5 分钟', desc: '再加配色与特效设计、按自检修复一轮，成品更完整。' },
          ].map((option) => (
            <Btn
              key={option.tier}
              variant={option.tier === 'standard' ? 'primary' : 'ghost'}
              size="sm"
              onClick={() => {
                const ask = studioAsk
                setStudioAsk(null)
                if (!ask) return
                if (ask.kind === 'lab') generateExperiment(ask.topic, option.tier)
                else generateGame(ask.topic, option.tier)
              }}
            >
              {option.label} · {option.eta}
              <span className="ui-muted" style={{ marginLeft: 8 }}>{option.desc}</span>
            </Btn>
          ))}
        </div>
      </Modal>

      <Modal
        open={Boolean(rememberFor)}
        onClose={() => setRememberFor(null)}
        title="记住这条"
        subtitle={cloud ? '记忆保存在你的云端账号下，且允许你随时修改或删除。' : '记忆默认只在本机，且允许你随时修改或删除。'}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setRememberFor(null)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={submitRemember} disabled={!rememberText.trim()}>保存记忆</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">类型</span>
            <select className="ui-select" value={rememberKind} onChange={(e) => setRememberKind(e.target.value)}>
              <option value="Fact">Fact · 事实与状态</option>
              <option value="Lesson">Lesson · 验证过的教训</option>
              <option value="Pattern">Pattern · 反复出现的模式</option>
            </select>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">记忆内容</span>
            <textarea className="ui-textarea" rows={5} value={rememberText} onChange={(e) => setRememberText(e.target.value)} />
            <span className="ui-field-hint">建议写成可验证的一句话，而不是对人格的判断。例如「p 值口径曾混淆，已用探针纠正」。</span>
          </div>
        </div>
      </Modal>

      {showSetup && !canChat && (
        <Modal open onClose={() => setShowSetup(false)} title="先接入一个模型" subtitle={cloud ? '密钥只保存在站点服务端，接口返回时脱敏，不会下发到浏览器。' : '密钥只保存在本机的 config.json，不会上传到 COISLE 服务器。'} width={520}>
          <div className="ui-stack">
            <p className="ui-muted" style={{ fontSize: 13 }}>
              支持 OpenAI 兼容接口、Anthropic、Gemini、DeepSeek、OpenRouter、Ollama 与自定义端点。
              在「设置 → 模型与 API」里选择一个预设，填入 Key 与模型名，点击「测试连接」。
            </p>
            <div className="ui-row">
              <Btn variant="primary" onClick={() => { setShowSetup(false); onNavigate?.('settings') }}>去设置</Btn>
  
            </div>
          </div>
        </Modal>
      )}

      {askFx && <div className="ask-morph" aria-hidden="true" />}

      <ResearchPanel
        open={researchOpen}
        onClose={() => { setResearchOpen(false); setResearchQuery('') }}
        initialQuery={researchQuery || input}
        profileId={activeProfile?.id}
        allowSummarize={canChat}
        closeOnAttach
        onAttach={(block) => setInput((prev) => (prev ? `${prev}\n\n${block}` : block))}
        onSaveToVault={saveResearchToVault}
        onCompanionRead={(block, meta) => {
          setResearchOpen(false)
          setResearchQuery('')
          send(`请做我的文献伴读。先建立一张证据表（主张 / 方法 / 数据 / 局限 / 证据等级），再指出这些文献之间的分歧与缺口，最后给我 3 个最值得读的点。不要编造全文结论。\n\n${block}`)
        }}
      />

      <CommandPalette open={commandsOpen} onClose={() => setCommandsOpen(false)} commands={commands} />
      <AnnotationsDialog
          open={annotationsOpen}
          onClose={() => setAnnotationsOpen(false)}
          onQuote={(item) => pushQuote({ text: item.text, source: item.source || '本机批注', role: 'annotation' })}
          onAskSide={(item) => { setSideSeed(`这条批注：${String(item.text || '').slice(0, 500)}\n\n${item.note ? `我的意见：${item.note}\n\n` : ''}`); setSideOpen(true) }}
          onSaveNote={async (item) => {
            try {
              await createNote?.({ title: `批注：${String(item.text || '').slice(0, 30)}`, folder: '收件箱', content: `# 批注\n\n> ${item.text || ''}\n\n${item.note || ''}\n` })
              showToast('批注已存为笔记 · 收件箱', 'success')
            } catch (err) { showToast(err?.message || '保存失败', 'warn') }
          }}
        />

      {lessonConcept ? (
        <LessonSession
          overlay
          conceptId={lessonConcept.id}
          onClose={() => {
            scheduleHomework(lessonConcept.name || '当前概念')
            setLessonConcept(null)
          }}
          onNavigate={onNavigate}
        />
      ) : null}

      <EvidenceDrawer
        open={Boolean(evidenceTarget)}
        block={evidenceTarget?.block}
        doc={evidenceTarget?.doc}
        conversationId={conversationId || ''}
        onClose={closeEvidence}
        onStamped={attachStamp}
      />
      <SwipeToast toast={toast} />
    </div>
  )
}