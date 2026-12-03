import React, { useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Bell, BookOpen, Brain, Camera, Check, Code2, Download, ExternalLink, FolderOpen, KeyRound,
  Package, Palette, Plus, QrCode, RefreshCw, SlidersHorizontal, Sparkles, Trash2, Upload, X,
} from 'lucide-react'
import { MEMORY_LAYERS, layerOf, memoryHealth } from '../../lib/memory-system.js'
import { LESSON_ARC_OPTIONS, RESPONSE_MODES, readLessonArc, readResponseMode, writeLessonArc, writeResponseMode } from '../../lib/response-mode.js'
import { useApp } from '../../lib/app-context.jsx'
import {
  apiUrl,
  listProfileModels, pickFolder, revealPath, testProfile,
} from '../../lib/api.js'
import Modal from '../../components/ui/Modal.jsx'
import ShakeField from '../../components/ui/ShakeField.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Switch, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import { EXPLAIN_STYLES, MODES, STYLES } from '../../lib/ai.js'
import SkillsSection from './SkillsSection.jsx'
import PluginsSection from './PluginsSection.jsx'
import MCPSection from './MCPSection.jsx'
import EvolutionCard from '../../components/EvolutionCard.jsx'
import Stepper from '../../components/Stepper.jsx'
import StatusMark from '../../components/StatusMark.jsx'
import Counter from '../../components/Counter.jsx'
import GooeyNav from '../../components/GooeyNav.jsx'
import TechText from '../../components/bits/text/TechText.jsx'
import LogoLoop from '../../components/bits/anim/LogoLoop.jsx'
import CookieBite from '../../components/motion/CookieBite.jsx'
import PullCord from '../../components/motion/PullCord.jsx'
import ProviderGlyph from './ProviderGlyph.jsx'
import {
  ACCENT_OPTIONS, STATUS_PRESETS, applyAccentTheme, fileToAvatarDataUrl, loadAccentTheme,
  loadProfileSettings, saveProfileField,
} from '../../components/personalization.js'
import {
  CHAT_STYLES, REASONING_EFFORTS, useChatStyle, useReasoningEffort,
  writeChatStyle, writeReasoningEffort,
} from '../../components/ai/chat-prefs.js'
import '../../styles/polish.css'

const PRESETS = [
  { key: 'openai', label: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'], desc: 'api.openai.com · GPT 官方端点' },
  { key: 'anthropic', label: 'Anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5', 'claude-opus-4-1'], desc: 'api.anthropic.com · Claude 官方端点' },
  { key: 'gemini', label: 'Google Gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash', models: ['gemini-2.5-flash', 'gemini-2.5-pro'], desc: 'generativelanguage.googleapis.com · Gemini 官方端点' },
  { key: 'deepseek', label: 'DeepSeek', type: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', models: ['deepseek-chat', 'deepseek-reasoner'], desc: 'api.deepseek.com · OpenAI 兼容协议' },
  { key: 'openrouter', label: 'OpenRouter', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', models: [], desc: 'openrouter.ai · 多模型聚合，OpenAI 兼容' },
  { key: 'ollama', label: 'Ollama（本地）', type: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', models: [], desc: '127.0.0.1:11434 · 本地模型，无需密钥' },
  { key: 'custom', label: '自定义端点', type: 'openai', baseUrl: '', model: '', models: [], desc: '任意 OpenAI 兼容 Base URL' },
]

const TYPE_LABEL = { openai: 'OpenAI 兼容', anthropic: 'Anthropic', gemini: 'Gemini', ollama: 'Ollama' }
const KIND_COLOR = { Fact: 'var(--sem-info)', Lesson: 'var(--accent)', Pattern: 'var(--accent-2)' }

function SettingsSectionPicker({ sections, value, onChange }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const filtered = sections.filter((section) => section.label.toLowerCase().includes(query.trim().toLowerCase()))
  const current = sections.find((section) => section.id === value) || sections[0]
  return (
    <div className="settings-picker">
      <button type="button" className="settings-picker-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((next) => !next)}>
        <span><SlidersHorizontal size={13} />{current?.label || '选择设置分区'}</span>
        <span className="ui-mono">{open ? 'ESC' : '⌘K'}</span>
      </button>
      {open && (
        <>
          <button type="button" className="settings-picker-scrim" aria-label="关闭分区选择" onClick={() => setOpen(false)} />
          <div className="settings-picker-panel" role="dialog" aria-label="选择设置分区">
            <input className="ui-input" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索设置…" />
            <div role="listbox" aria-label="设置分区列表">
              {filtered.map((section) => (
                <button key={section.id} type="button" role="option" aria-selected={section.id === current?.id} className={section.id === current?.id ? 'is-active' : ''} onClick={() => { onChange(section.id); setOpen(false); setQuery('') }}>
                  <span>{section.label}</span>
                  {section.id === current?.id ? <Check size={12} /> : null}
                </button>
              ))}
              {!filtered.length ? <div className="ui-muted">没有匹配的分区</div> : null}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
const LOCAL_ENDPOINT = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i

const EMPTY_DRAFT = { name: '', type: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '', model: '', presetKey: 'openai' }

// 已保存配置反查厂商：Base URL 精确匹配预设，否则回落到自定义端点
const presetKeyForProfile = (p) => {
  const preset = PRESETS.find((item) => item.key !== 'custom' && item.baseUrl && item.baseUrl === p.baseUrl)
  if (preset) return preset.key
  return p.type === 'ollama' ? 'ollama' : 'custom'
}

const SECTIONS = [
  { id: 'appearance', icon: Palette, label: '个人与外观' },
  { id: 'models', icon: KeyRound, label: '模型与 API' },
  { id: 'vault', icon: BookOpen, label: '笔记库' },
  { id: 'memory', icon: Brain, label: '记忆' },
  { id: 'skills', icon: Sparkles, label: '自定义技能' },
  { id: 'mcp', icon: Package, label: 'MCP Server' },
  { id: 'plugins', icon: Package, label: '插件与学习' },
  { id: 'developer', icon: Code2, label: '开发者 API' },
  { id: 'prefs', icon: SlidersHorizontal, label: '交互偏好' },
  { id: 'notice', icon: Bell, label: '通知' },
]

const profileReady = (p, cloud = false) => Boolean(p) && (p.hasKey || (!cloud && (p.type === 'ollama' || LOCAL_ENDPOINT.test(p.baseUrl || ''))))

const REVEAL_EASE = [0.22, 1, 0.36, 1]

/**
 * 区块卡片：外层网格单元保持静态（id / ref 不参与 transform，滚动定位不偏移），
 * 内层卡片进入视口时轻量上浮——只动 transform / opacity，不触发布局。
 */
function SettingsCard({ id, register, span = 12, index = 0, className = '', children }) {
  const reduceMotion = useReducedMotion()
  return (
    <section id={id} ref={register} className={`settings-cell settings-span-${span} ${className}`.trim()}>
      <motion.div
        className="glass settings-section settings-card"
        initial={reduceMotion ? false : { opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-24px 0px -6% 0px' }}
        transition={{ duration: 0.52, ease: REVEAL_EASE, delay: reduceMotion ? 0 : Math.min(index * 0.035, 0.14) }}
      >
        {children}
      </motion.div>
    </section>
  )
}

function SettingsHead({ overline, title, desc, right }) {
  return (
    <div className="settings-section-head settings-card-head">
      <div className="settings-head-copy">
        {overline ? <div className="ui-mono settings-overline">{overline}</div> : null}
        <h2 className="settings-section-title">{title}</h2>
        {desc ? <p className="settings-section-desc">{desc}</p> : null}
      </div>
      {right ? <div className="settings-head-side">{right}</div> : null}
    </div>
  )
}

export default function SettingsView({ payload, onConsumePayload, canAdmin = false }) {
  const {
    config, offline, memory, skills = [], status, saveConfig, refreshVault, refreshCards, refreshMemory,
    addMemory, updateMemory, deleteMemory, vault, cloud, social, saveDonate,
  } = useApp()
  const [activeSection, setActiveSection] = useState('appearance')
  // 回答模式：决定一次提问要不要生成完整课程、要不要并行取证
  const [responseMode, setResponseMode] = useState(() => readResponseMode())
  const [lessonArc, setLessonArc] = useState(() => readLessonArc())
  const navSections = SECTIONS
  const [editing, setEditing] = useState(null)
  const [deleteProfile, setDeleteProfile] = useState(null)
  const [models, setModels] = useState([])
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const [apiKeyError, setApiKeyError] = useState('')
  const [apiKeyShake, setApiKeyShake] = useState(0)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [saving, setSaving] = useState(false)
  const [vaultPath, setVaultPath] = useState(config?.vaultPath || '')
  const [memOpen, setMemOpen] = useState(false)
  const [memEdit, setMemEdit] = useState(null)
  const [memForm, setMemForm] = useState({ kind: 'Fact', text: '', source: '手动添加', quotable: true })
  const [prefs, setPrefs] = useState(config?.prefs || { defaultMode: 'guide', style: 'balanced', temperature: 0.7, maxTokens: 8192 })
  const chatStyle = useChatStyle()
  const reasoningEffort = useReasoningEffort()
  const [toggles, setToggles] = useState(() => {
    try { return { review: false, reuse: false, ...(JSON.parse(localStorage.getItem('coisle.notify') || '{}')) } } catch { return { review: false, reuse: false } }
  })

  useEffect(() => {
    try { localStorage.setItem('coisle.notify', JSON.stringify(toggles)) } catch { /* ignore */ }
  }, [toggles])
  const [toast, showToast] = useToast()
  const refs = useRef({})
  const scrollRef = useRef(null)
  const scrollLockRef = useRef(0)
  const avatarInputRef = useRef(null)
  const [accent, setAccent] = useState(loadAccentTheme)
  const [profile, setProfile] = useState(loadProfileSettings)
  const [clearOpen, setClearOpen] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [onboardOpen, setOnboardOpen] = useState(false)
  const [donateTitle, setDonateTitle] = useState('支持 COISLE')
  const [donateNote, setDonateNote] = useState('')
  const [donateQr, setDonateQr] = useState('')
  const [donateEnabled, setDonateEnabled] = useState(false)
  const [donateBusy, setDonateBusy] = useState(false)
  const qrInputRef = useRef(null)
  const reduceMotion = useReducedMotion()

  // 强调色主题：写入 localStorage + documentElement[data-theme-accent]
  useEffect(() => {
    applyAccentTheme(accent)
  }, [accent])

  // 首次运行引导：未完成时每个浏览器会话自动打开一次（由本视图挂载触发）
  useEffect(() => {
    let timer
    try {
      if (!localStorage.getItem('coisle.onboarded') && !sessionStorage.getItem('coisle.onboardShown')) {
        timer = setTimeout(() => {
          try { sessionStorage.setItem('coisle.onboardShown', '1') } catch { /* ignore */ }
          setOnboardOpen(true)
        }, 800)
      }
    } catch { /* ignore */ }
    return () => clearTimeout(timer)
  }, [])

  const openOnboarding = () => {
    try { sessionStorage.setItem('coisle.onboardShown', '1') } catch { /* ignore */ }
    setOnboardOpen(true)
  }

  useEffect(() => {
    if (config?.prefs) setPrefs(config.prefs)
    if (config?.vaultPath !== undefined) setVaultPath(config.vaultPath || '')
  }, [config?.prefs, config?.vaultPath])

  useEffect(() => {
    const d = social?.donate
    if (!d) return
    setDonateTitle(d.title || '支持 COISLE')
    setDonateNote(d.note || '')
    setDonateQr(d.qr || '')
    setDonateEnabled(Boolean(d.enabled))
  }, [social?.donate])

  useEffect(() => {
    if (!payload?.addProfile) return
    setEditing({ ...EMPTY_DRAFT, isNew: true })
    setModels(PRESETS[0].models)
    setTestResult(null)
    onConsumePayload?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  const profiles = config?.profiles || []
  const activeProfileId = config?.activeProfileId
  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0] || null
  const readyProfile = profileReady(activeProfile, cloud)
  const statusText = cloud && String(profile.status || '').includes('本地优先')
    ? '云端同步 · 正在构建自己的知识库'
    : (profile.status || (cloud ? '云端同步 · 随时可修正' : '本地优先 · 随时可修正'))

  // 厂商卡片：云端不提供本地 Ollama；键盘方向键在 radiogroup 内移动并选中
  const providerRefs = useRef({})
  const providerOptions = useMemo(
    () => PRESETS.filter((p) => !cloud || (p.key !== 'ollama' && !LOCAL_ENDPOINT.test(p.baseUrl))),
    [cloud],
  )
  const onProviderKeyDown = (event, index) => {
    const total = providerOptions.length
    if (!total) return
    let nextIndex = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % total
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + total) % total
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = total - 1
    if (nextIndex === null) return
    event.preventDefault()
    const next = providerOptions[nextIndex]
    applyPreset(next)
    providerRefs.current[next.key]?.focus()
  }
  const activePresetKey = editing && providerOptions.some((p) => p.key === editing.presetKey)
    ? editing.presetKey
    : null
  // 即使当前配置的厂商不在可选列表里（如云端遗留的 Ollama），也保留一个 Tab 落点
  const presetTabStop = activePresetKey || providerOptions[0]?.key

  const scrollTo = (id, behavior = reduceMotion ? 'auto' : 'smooth') => {
    setActiveSection(id)
    scrollLockRef.current = Date.now() + (behavior === 'smooth' ? 650 : 120)
    const container = scrollRef.current
    const el = refs.current[id]
    if (!container || !el) return
    const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 8
    container.scrollTo({ top, behavior })
  }

  useEffect(() => {
    if (!payload?.section) return
    scrollTo(String(payload.section), 'auto')
    onConsumePayload?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  // 滚动内容时反推当前分区，让左侧导航与阅读位置保持同步。
  useEffect(() => {
    const container = scrollRef.current
    if (!container) return undefined
    let timer = 0
    const syncFromScroll = () => {
      if (Date.now() < scrollLockRef.current) return
      const threshold = container.getBoundingClientRect().top + 148
      let current = navSections[0]?.id || 'appearance'
      for (const section of navSections) {
        const el = refs.current[section.id]
        if (el && el.getBoundingClientRect().top <= threshold) current = section.id
      }
      setActiveSection((prev) => (prev === current ? prev : current))
    }
    const onScroll = () => {
      if (timer) return
      timer = window.setTimeout(() => { timer = 0; syncFromScroll() }, 70)
    }
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      container.removeEventListener('scroll', onScroll)
      if (timer) window.clearTimeout(timer)
    }
  }, [navSections])

  const chooseAccent = (key) => {
    setAccent(key)
    applyAccentTheme(key)
    const label = ACCENT_OPTIONS.find((option) => option.key === key)?.label || key
    showToast(`强调色已切换 · ${label}`, 'success')
  }

  // 灵动状态：图标立即生效；若状态文案为空，用预设文案补位（可直接改）
  const chooseStatusIcon = (key) => {
    const preset = STATUS_PRESETS.find((p) => p.key === key) || STATUS_PRESETS[0]
    const nextStatus = String(profile.status || '').trim() || preset.text
    setProfile((prev) => ({ ...prev, statusIcon: preset.key, status: nextStatus }))
    saveProfileField('statusIcon', preset.key)
    if (!String(profile.status || '').trim()) saveProfileField('status', nextStatus)
    showToast(`状态 · ${preset.label} · ${preset.hint}`, 'success')
  }

  const savePersonalProfile = () => {
    const next = {
      name: (profile.name || '').trim().slice(0, 24) || '学习者',
      bio: (profile.bio || '').trim().slice(0, 160),
      status: (profile.status || '').trim().slice(0, 60),
      statusIcon: profile.statusIcon || 'focus',
    }
    for (const [key, value] of Object.entries(next)) saveProfileField(key, value)
    setProfile((prev) => ({ ...prev, ...next }))
    showToast('个人资料已更新', 'success')
  }

  const handleAvatarFile = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setAvatarBusy(true)
    try {
      const dataUrl = await fileToAvatarDataUrl(file)
      const persisted = saveProfileField('avatar', dataUrl)
      setProfile((prev) => ({ ...prev, avatar: dataUrl }))
      showToast(
        persisted ? '头像已更新' : '头像已更新，但浏览器存储空间不足；刷新后可能丢失',
        persisted ? 'success' : 'warn',
      )
    } catch (err) {
      showToast(err.message || '头像读取失败', 'warn')
    } finally {
      setAvatarBusy(false)
    }
  }

  const removeAvatar = () => {
    saveProfileField('avatar', '')
    setProfile((prev) => ({ ...prev, avatar: '' }))
    showToast('已移除头像', 'info')
  }

  const handleStepperNavigate = (target) => {
    setOnboardOpen(false)
    window.setTimeout(() => {
      if (target === 'settings') scrollTo('models')
      else if (target === 'vault') scrollTo('vault')
      else if (target === 'chat') showToast('引导已完成；点击左侧「对话」即可开始诊断', 'info')
    }, 140)
  }

  const openNewProfile = () => {
    setEditing({ ...EMPTY_DRAFT, isNew: true })
    setModels(PRESETS[0].models)
    setTestResult(null)
    setApiKeyError('')
  }

  const openEditProfile = (p) => {
    setEditing({
      id: p.id, name: p.name, type: p.type, baseUrl: p.baseUrl, apiKey: '', model: p.model,
      hasKey: p.hasKey, isNew: false, presetKey: presetKeyForProfile(p),
    })
    const preset = PRESETS.find((x) => x.baseUrl && x.baseUrl === p.baseUrl)
    setModels(preset?.models || [])
    setTestResult(null)
    setApiKeyError('')
  }

  const applyPreset = (preset) => {
    setEditing((d) => ({
      ...d, type: preset.type, baseUrl: preset.baseUrl, model: preset.model,
      name: d.name || preset.label, presetKey: preset.key,
    }))
    setModels(preset.models)
    setTestResult(null)
    setApiKeyError('')
  }

  const flagApiKeyError = (message) => {
    setApiKeyError(message)
    setApiKeyShake((count) => count + 1)
  }

  const saveProfile = async () => {
    if (!editing) return
    const draft = editing
    if (!draft.name.trim()) { setTestResult({ ok: false, message: '给这个配置起一个名字' }); return }
    if (!draft.model.trim()) { setTestResult({ ok: false, message: '填写模型名称' }); return }
    if (!draft.baseUrl.trim()) { setTestResult({ ok: false, message: '填写 Base URL' }); return }
    setSaving(true)
    try {
      let next = profiles.map((p) => ({ ...p }))
      let id = draft.id
      if (draft.isNew) {
        id = `p_${Date.now().toString(36)}`
        next.push({ id, name: draft.name, type: draft.type, baseUrl: draft.baseUrl, apiKey: draft.apiKey, model: draft.model })
      } else {
        next = next.map((p) => (p.id === id ? { ...p, name: draft.name, type: draft.type, baseUrl: draft.baseUrl, apiKey: draft.apiKey || p.apiKey, model: draft.model } : p))
      }
      await saveConfig({ profiles: next, activeProfileId: activeProfileId || id })
      setEditing(null)
      showToast('模型配置已保存', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    } finally {
      setSaving(false)
    }
  }

  const doTest = async () => {
    if (!editing) return
    const draft = editing
    const needsKey = draft.type !== 'ollama' && !LOCAL_ENDPOINT.test(draft.baseUrl || '')
    if (needsKey && !String(draft.apiKey || '').trim() && !draft.hasKey) {
      const message = '缺少 API Key：这个端点需要密钥才能测试连接'
      setTestResult({ ok: false, message })
      flagApiKeyError(message)
      return
    }
    setTesting(true)
    setTestResult(null)
    setApiKeyError('')
    try {
      const res = await testProfile({ profileId: draft.id, profile: draft })
      setTestResult({ ok: true, message: `连接成功 · ${res.latency}ms · 返回「${res.sample || 'OK'}」` })
    } catch (err) {
      const message = err.message || '连接测试失败'
      setTestResult({ ok: false, message })
      flagApiKeyError(`连接测试失败：${message}`)
    } finally {
      setTesting(false)
    }
  }

  const doFetchModels = async () => {
    if (!editing) return
    setFetchingModels(true)
    try {
      const res = await listProfileModels({ profileId: editing.id, profile: editing })
      setModels(res.models || [])
      if (!res.models?.length) showToast('这个端点没有返回模型列表，可手动填写', 'info')
      else showToast(`已获取 ${res.models.length} 个模型`, 'success')
    } catch (err) {
      showToast(err.message || '拉取失败', 'warn')
    } finally {
      setFetchingModels(false)
    }
  }

  const setActive = async (id) => {
    try {
      await saveConfig({ activeProfileId: id })
      showToast('已切换默认模型', 'success')
    } catch (err) {
      showToast(err.message || '切换失败', 'warn')
    }
  }

  const removeProfile = async () => {
    if (!deleteProfile) return
    try {
      const next = profiles.filter((p) => p.id !== deleteProfile.id)
      await saveConfig({ profiles: next, activeProfileId: activeProfileId === deleteProfile.id ? (next[0]?.id || null) : activeProfileId })
      setDeleteProfile(null)
      showToast('配置已删除', 'success')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    }
  }

  const chooseFolder = async () => {
    try {
      const res = await pickFolder()
      if (res.canceled) return
      setVaultPath(res.path)
      showToast('已选择文件夹，点击「应用」切换笔记库', 'info')
    } catch (err) {
      showToast(err.message || '无法打开目录选择器，请手动输入', 'warn')
    }
  }

  const applyVault = async () => {
    setSaving(true)
    try {
      await saveConfig({ vaultPath: vaultPath.trim() })
      await refreshVault()
      showToast('笔记库已切换', 'success')
    } catch (err) {
      showToast(err.message || '切换失败', 'warn')
    } finally {
      setSaving(false)
    }
  }

  const openMemory = (item = null) => {
    setMemEdit(item)
    setMemForm(item
      ? { kind: item.kind, text: item.text, source: item.source || '手动添加', quotable: item.quotable !== false }
      : { kind: 'Fact', text: '', source: '手动添加', quotable: true })
    setMemOpen(true)
  }

  const submitMemory = async () => {
    if (!memForm.text.trim()) return
    try {
      if (memEdit) {
        await updateMemory(memEdit.id, memForm)
        showToast('记忆已更新', 'success')
      } else {
        await addMemory({ ...memForm, confidence: 0.8 })
        showToast('记忆已保存', 'success')
      }
      setMemOpen(false)
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const toggleMemory = async (item, key) => {
    try {
      await updateMemory(item.id, { [key]: !item[key] })
    } catch (err) {
      showToast(err.message || '更新失败', 'warn')
    }
  }

  const savePrefs = async () => {
    try {
      await saveConfig({ prefs: { ...config.prefs, ...prefs, temperature: Number(prefs.temperature), maxTokens: Number(prefs.maxTokens) } })
      showToast('偏好已保存', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const pickQr = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setDonateBusy(true)
    try {
      const dataUrl = await fileToAvatarDataUrl(file)
      setDonateQr(dataUrl)
      setDonateEnabled(true)
      showToast('二维码已读取，记得保存', 'success')
    } catch (err) {
      showToast(err.message || '二维码读取失败', 'warn')
    } finally {
      setDonateBusy(false)
    }
  }

  const saveDonateSettings = async () => {
    setDonateBusy(true)
    try {
      await saveDonate({
        enabled: donateEnabled && Boolean(donateQr),
        title: donateTitle,
        note: donateNote,
        qr: donateQr,
      })
      showToast(donateEnabled && donateQr ? '打赏设置已保存' : '已关闭打赏入口', 'success')
    } catch (err) {
      showToast(err.message || '保存失败（可能不是站长账号）', 'warn')
    } finally {
      setDonateBusy(false)
    }
  }

  const exportCards = async () => {
    try {
      const res = await fetch(apiUrl('/api/cards/export'), { credentials: 'same-origin' })
      if (!res.ok) throw new Error('导出失败')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `coisle-cards-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      showToast(err.message || '导出失败', 'warn')
    }
  }

  const memoryByKind = useMemo(() => {
    const map = { Fact: [], Lesson: [], Pattern: [] }
    for (const m of memory) (map[m.kind] || map.Fact).push(m)
    return map
  }, [memory])

  const memoryArch = useMemo(() => {
    const health = memoryHealth(memory || [], { now: Date.now() })
    const rows = MEMORY_LAYERS.map((layer) => ({
      ...layer,
      count: layer.id === 'working' ? null : (health.byLayer[layer.id] || 0),
    }))
    const issues = []
    if (health.duplicates.length) issues.push(`${health.duplicates.length} 组重复`)
    if (health.stale.length) issues.push(`${health.stale.length} 条 90 天未用`)
    if (health.lowConfidence.length) issues.push(`${health.lowConfidence.length} 条低置信`)
    return { health, rows, issues }
  }, [memory])

  const metrics = [
    { label: 'VAULT', caption: '笔记库 · 篇', value: vault?.stats?.notes ?? 0, target: 'vault' },
    { label: 'MEMORY', caption: '记忆 · 条', value: memory?.length ?? 0, target: 'memory' },
    { label: 'SKILLS', caption: '自定义技能 · 个', value: skills?.length ?? 0, target: 'skills' },
    { label: 'ENDPOINTS', caption: '模型端点 · 个', value: profiles.length, target: 'models' },
  ]

  const registerRef = (id) => (el) => { refs.current[id] = el }

  // 「清除本地数据」只清浏览器侧 coisle.* 键；笔记 / 闪卡 / 对话在数据目录或云端，不受影响。
  const clearLocalData = () => {
    // 保留 onboarding 标记与 owner 作用域：清除偏好不应把用户重新丢回新手引导，
    // 也不应在下一次 /api/me 返回前把本机数据写到 guest 命名空间。
    const KEEP = new Set(['coisle.onboarded', 'coisle.onboardShown', 'coisle.owner'])
    try {
      const clear = (storage) => {
        const keys = []
        for (let index = 0; index < storage.length; index += 1) {
          const key = storage.key(index)
          if (key && key.startsWith('coisle.') && !KEEP.has(key)) keys.push(key)
        }
        keys.forEach((key) => storage.removeItem(key))
      }
      clear(localStorage)
      clear(sessionStorage)
      showToast('本地数据已清除', 'success')
    } catch {
      showToast('浏览器拒绝清除，请手动处理', 'warn')
    }
  }

  return (
    <div className="settings-view">
      <aside className="settings-nav">
        <div className="settings-nav-head">
          <div className="ui-mono settings-nav-kicker">{cloud ? 'SETTINGS · CLOUD SYNC' : 'SETTINGS · LOCAL FIRST'}</div>
          <h1 className="settings-nav-title">设置</h1>
          <p className="settings-nav-sub">{cloud ? '配置随 Qoder 账号云端同步' : '所有配置优先保存在本机'}</p>
        </div>
        <GooeyNav
          items={navSections}
          value={activeSection}
          onChange={scrollTo}
          orientation="vertical"
          label="设置分区"
          className="settings-nav-gooey"
        />
        {offline && <div className="settings-nav-offline">{cloud ? '云端暂未连接，设置只能暂存在浏览器。' : '本地服务未启动，设置无法保存到磁盘。'}</div>}
      </aside>

      <div className="settings-scroll" ref={scrollRef}>
        <div className="settings-inner">
          <div className="settings-compact-nav">
            <SettingsSectionPicker sections={navSections} value={activeSection} onChange={scrollTo} />
          </div>
          {/* Hero：身份 / 模型就绪 / 真实计数 */}
          <motion.div
            className="glass settings-hero"
            initial={reduceMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: REVEAL_EASE }}
          >
            <div className="settings-hero-profile">
              <span className="settings-hero-avatar">
                {profile.avatar
                  ? <img src={profile.avatar} alt="头像" />
                  : <span className="serif-display">{profile.name?.slice(0, 1) || '学'}</span>}
              </span>
              <div className="settings-hero-id">
                <div className="ui-mono settings-overline">{cloud ? 'QODER IDENTITY · 云端账号' : 'LOCAL IDENTITY · 本机身份'}</div>
                <h2 className="serif-display settings-hero-name">{profile.name || '学习者'}</h2>
                <div className="settings-hero-status">
                  <span className="settings-hero-status-dot" aria-hidden="true" />
                  {statusText}
                </div>
                <p className="settings-hero-bio">
                  {profile.bio || '还没有简介。写一句你希望 COISLE 记住的当前状态。'}
                </p>
                <div className="ui-row settings-hero-actions">
                  <Btn size="sm" variant="ghost" onClick={() => scrollTo('appearance')}>编辑资料</Btn>
                  <Btn size="sm" variant="ghost" onClick={openOnboarding} icon={<Sparkles size={12} />}>新手引导</Btn>
                </div>
              </div>
            </div>

            <div className="settings-hero-model">
              <div className="ui-mono settings-overline">MODEL READINESS · 模型就绪</div>
              <div className="serif-display settings-hero-model-name">
                {activeProfile ? activeProfile.model : '未配置模型'}
              </div>
              <div className="settings-hero-model-meta">
                {activeProfile
                  ? `${activeProfile.name} · ${TYPE_LABEL[activeProfile.type] || activeProfile.type}`
                  : '接入一个 OpenAI 兼容端点、Anthropic、Gemini 或本地 Ollama。'}
              </div>
              <div className={`settings-ready${readyProfile ? ' is-ready' : ''}`}>
                <span className="settings-ready-dot" aria-hidden="true" />
                {readyProfile
                  ? (cloud ? '可用 · 云端就绪' : '可用 · 本地就绪')
                  : profiles.length
                    ? '缺少 Key，暂不可调用'
                    : '尚未添加模型端点'}
              </div>
              <div className="settings-hero-model-foot">
                <span className="ui-mono">{profiles.length} 个端点 · {cloud ? (offline ? '云端未连接' : '云端已连接') : (offline ? '本地服务离线' : '本地服务已连接')}</span>
                <button type="button" className="settings-inline-link" onClick={() => scrollTo('models')}>管理模型</button>
              </div>
            </div>

            <div className="settings-hero-metrics">
              {metrics.map((m) => (
                <button key={m.label} type="button" className="settings-metric" onClick={() => scrollTo(m.target)}>
                  <span className="ui-mono settings-metric-label">{m.label}</span>
                  <span className="serif-display settings-metric-value">
                    <Counter value={m.value} duration={1.2} />
                  </span>
                  <span className="settings-metric-caption">{m.caption}</span>
                </button>
              ))}
            </div>
          </motion.div>

          <div className="settings-bento-grid">
            {/* 回答模式：预算与深度交回用户 */}
            <SettingsCard id="s-mode" register={registerRef('mode')} span={12} index={0} className="settings-card-mode">
              <SettingsHead
                overline="RESPONSE"
                title="回答模式"
                desc="决定一次提问花多久、做到多实。改了立刻生效，下一句就按新模式走。"
              />
              <div className="settings-mode-row" role="radiogroup" aria-label="回答模式">
                {RESPONSE_MODES.map((mode) => {
                  const active = responseMode === mode.id
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`settings-mode-option${active ? ' is-active' : ''}`}
                      onClick={() => { setResponseMode(writeResponseMode(mode.id).id) }}
                    >
                      <span className="settings-mode-name">{active ? <Check size={12} /> : null}{mode.label}</span>
                      <span className="settings-mode-hint">{mode.hint}</span>
                    </button>
                  )
                })}
              </div>
              <div className="settings-mode-row settings-mode-row-arc" role="radiogroup" aria-label="讲法偏好">
                {LESSON_ARC_OPTIONS.map((option) => {
                  const active = lessonArc === option.id
                  return (
                    <button
                      key={option.id || 'auto'}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`settings-mode-option${active ? ' is-active' : ''}`}
                      onClick={() => { setLessonArc(writeLessonArc(option.id)) }}
                    >
                      <span className="settings-mode-name">{active ? <Check size={12} /> : null}{option.label}</span>
                      <span className="settings-mode-hint">{option.hint}</span>
                    </button>
                  )
                })}
              </div>
              <p className="settings-mode-note">讲法只在「满血模式」下生效；点哪一个，下一节课就按哪条路线排块。</p>
            </SettingsCard>

            {/* 个人与外观 */}
            <SettingsCard id="s-appearance" register={registerRef('appearance')} span={5} index={0} className="settings-card-appearance">
              <SettingsHead
                overline="IDENTITY"
                title="个人与外观"
                desc={cloud
                  ? '称呼、头像与强调色保存在当前浏览器；登录身份、笔记与对话由 Qoder 账号提供。'
                  : '称呼、头像与强调色只保存在本机浏览器；不会进入服务端配置，也没有账号体系。'}
                right={<Tag tone="outline">{cloud ? 'Qoder' : 'Local'}</Tag>}
              />

              <div className="settings-avatar-row">
                <span className="settings-avatar-preview">
                  {profile.avatar
                    ? <img src={profile.avatar} alt="头像" />
                    : (profile.name.slice(0, 1) || '学')}
                </span>
                <div className="settings-avatar-copy">
                  <div className="settings-avatar-name">{profile.name}</div>
                  <div className="ui-row" style={{ gap: 6 }}>
                    <StatusMark icon={profile.statusIcon} size={14} />
                    <span className="ui-muted">{statusText || '还没有状态'}</span>
                  </div>
                </div>
                <div className="settings-avatar-actions">
                  <Btn
                    size="sm"
                    variant="ghost"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={avatarBusy}
                    icon={avatarBusy ? <Spinner size={12} /> : <Camera size={12} />}
                  >
                    {avatarBusy ? '读取中…' : '上传头像'}
                  </Btn>
                  {profile.avatar && <Btn size="sm" variant="ghost" onClick={removeAvatar} icon={<Trash2 size={12} />}>移除头像</Btn>}
                </div>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  onChange={handleAvatarFile}
                />
              </div>

              <div className="form-grid">
                <div className="ui-field">
                  <span className="ui-field-label">显示名称</span>
                  <input
                    className="ui-input"
                    value={profile.name}
                    maxLength={24}
                    onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                    placeholder="例如：小林"
                  />
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">状态</span>
                  <input
                    className="ui-input"
                    value={profile.status}
                    maxLength={60}
                    onChange={(e) => setProfile({ ...profile, status: e.target.value })}
                    placeholder="例如：正在整理秋招笔记"
                  />
                </div>
                <div className="ui-field span-2">
                  <span className="ui-field-label">简介</span>
                  <textarea
                    className="ui-textarea"
                    rows={2}
                    value={profile.bio}
                    maxLength={160}
                    onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
                    placeholder="一句你希望 COISLE 记住的当前状态"
                  />
                </div>
                <div className="ui-field span-2">
                  <span className="ui-field-label">灵动状态</span>
                  <div className="status-picker" role="radiogroup" aria-label="灵动状态图标">
                    {STATUS_PRESETS.map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        role="radio"
                        aria-checked={profile.statusIcon === p.key}
                        className={`status-chip${profile.statusIcon === p.key ? ' is-on' : ''}`}
                        onClick={() => chooseStatusIcon(p.key)}
                      >
                        <StatusMark icon={p.key} size={20} />
                        <span>
                          <b>{p.label}</b>
                          <small>{p.hint}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                  <span className="ui-field-hint">图标与状态会进入全局 AI 的上下文：它会按你的状态调整讲解节奏与详略。</span>
                </div>
              </div>

              <div className="ui-row settings-action-row">
                <Btn size="sm" variant="primary" onClick={savePersonalProfile}>保存资料</Btn>
                <Btn size="sm" variant="ghost" onClick={openOnboarding} icon={<Sparkles size={12} />}>重新打开新手引导</Btn>
              </div>
              <span className="ui-field-hint">与个人主页共用同一组 localStorage 键。</span>

              <div className="ui-field settings-accent-field">
                <span className="ui-field-label">强调色主题</span>
                <div className="ui-row settings-chip-row">
                  {ACCENT_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className={`quick-chip${accent === option.key ? ' is-on' : ''}`}
                      style={{
                        padding: '8px 13px', fontSize: 12,
                        ...(accent === option.key
                          ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)', fontWeight: 600 }
                          : null),
                      }}
                      onClick={() => chooseAccent(option.key)}
                      title={option.hint}
                    >
                      <span className="accent-swatch" style={{ background: option.swatch }} aria-hidden="true" />
                      {option.label}
                    </button>
                  ))}
                </div>
                <span className="ui-field-hint">
                  保存到 localStorage「coisle.theme.accent」，并写入 documentElement 的 data-theme-accent 属性（rose / iris / teal / ink）。
                </span>
              </div>

              <div className="ui-field" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px dashed var(--line)' }}>
                <span className="ui-field-label">灯绳彩蛋</span>
                <div className="ui-row" style={{ alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
                  <PullCord onFlip={(theme) => showToast(theme === 'dark' ? '已切换到深色' : '已切换到浅色', 'info')} />
                  <span className="ui-field-hint" style={{ margin: 0, maxWidth: 280 }}>
                    拉一下灯绳，整页明暗会从灯泡位置扩散切换。选择保存在本机；侧栏的明暗按钮仍是主入口。
                  </span>
                </div>
              </div>
            </SettingsCard>

            {/* 模型与 API */}
            <SettingsCard id="s-models" register={registerRef('models')} span={7} index={1}>
              <SettingsHead
                overline="MODELS"
                title="模型与 API"
                desc={cloud
                  ? 'BYO API。个人密钥随 Qoder 账号保存在站点服务端，接口返回时脱敏；只有你的账号能读写。'
                  : 'BYO API。密钥保存在本机 data/config.json（权限 600），不会发送给 COISLE 之外的第三方，也没有遥测。'}
                right={<Btn size="sm" variant="primary" onClick={openNewProfile} icon={<Plus size={12} />}>添加配置</Btn>}
              />

              {profiles.length ? (
                <div className="settings-profile-list">
                  {profiles.map((p) => (
                    <div key={p.id} className={`profile-row${p.id === activeProfileId ? ' is-active' : ''}`}>
                      <button type="button" className={`profile-radio${p.id === activeProfileId ? ' is-on' : ''}`} aria-label="设为默认" onClick={() => setActive(p.id)} />
                      <ProviderGlyph provider={presetKeyForProfile(p)} size={30} className="profile-provider-glyph" />
                      <div className="profile-info">
                        <div className="profile-name">
                          {p.name}
                          <Tag tone={profileReady(p, cloud) ? 'mastered' : 'warn'}>{profileReady(p, cloud) ? '可用' : '缺 Key'}</Tag>
                        </div>
                        <div className="profile-meta">{TYPE_LABEL[p.type] || p.type} · {p.model} · {p.baseUrl}</div>
                      </div>
                      <div className="profile-actions">
                        <IconBtn label="编辑" onClick={() => openEditProfile(p)}><SlidersHorizontal size={14} /></IconBtn>
                        <IconBtn label="删除" onClick={() => setDeleteProfile(p)}><Trash2 size={14} /></IconBtn>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<KeyRound size={20} />} title="还没有模型配置" desc="添加一个 OpenAI 兼容端点、Anthropic、Gemini 或本地 Ollama，即可开始真实对话。" actions={<Btn variant="primary" onClick={openNewProfile}>添加配置</Btn>} />
              )}

              <div className="ui-muted settings-footnote">
                提示：DeepSeek / OpenRouter / 大多数中转站都使用「OpenAI 兼容」；Ollama 默认端点 http://127.0.0.1:11434/v1。
              </div>
            </SettingsCard>

            {/* 笔记库 */}
            <SettingsCard id="s-vault" register={registerRef('vault')} span={7} index={2}>
              <SettingsHead
                overline="VAULT"
                title="Obsidian 笔记库"
                desc="直接读写标准 .md 文件，支持 [[双链]]、#标签 与 frontmatter；不会碰 .obsidian 配置。"
                right={<Tag tone="mastered">Real</Tag>}
              />
              {cloud ? (
                <>
                  <div className="ui-field">
                    <span className="ui-field-label">云端笔记库</span>
                    <span className="ui-field-hint">当前生效：{vault.root || config?.vaultRoot || '云端笔记库'} · {vault.stats.notes} 篇笔记</span>
                  </div>
                  <div className="ui-row settings-action-row">
                    <Btn size="sm" variant="primary" onClick={() => refreshVault().then(() => showToast('已同步云端笔记', 'success')).catch((e) => showToast(e.message, 'warn'))} icon={<RefreshCw size={12} />}>同步</Btn>
                    <Btn size="sm" variant="ghost" onClick={() => revealPath('').catch(() => {})} disabled style={{ display: 'none' }}>本地目录</Btn>
                  </div>
                  <div className="ui-muted settings-footnote">
                    笔记以 Markdown 保存在你的云端账号下；更换设备登录后自动出现。可在笔记页导入/导出 .md 文件。
                  </div>
                </>
              ) : (
                <>
                  <div className="ui-field">
                    <span className="ui-field-label">笔记库路径</span>
                    <div className="ui-row settings-path-row">
                      <input className="ui-input" value={vaultPath} onChange={(e) => setVaultPath(e.target.value)} placeholder={config?.defaultVault || '留空使用默认库'} />
                      <Btn size="sm" variant="ghost" onClick={chooseFolder} icon={<FolderOpen size={12} />}>选择</Btn>
                    </div>
                    <span className="ui-field-hint">当前生效：{vault.root || config?.vaultRoot || '默认库'} · {vault.stats.notes} 篇笔记</span>
                  </div>
                  <div className="ui-row settings-action-row">
                    <Btn size="sm" variant="primary" onClick={applyVault} disabled={saving}>{saving ? <Spinner size={12} /> : <Check size={12} />} 应用</Btn>
                    <Btn size="sm" variant="ghost" onClick={async () => { setVaultPath(''); await saveConfig({ vaultPath: '' }); await refreshVault(); showToast('已恢复默认库', 'success') }}>使用默认库</Btn>
                    <Btn size="sm" variant="ghost" onClick={() => refreshVault().then(() => showToast('已重新扫描', 'success')).catch((e) => showToast(e.message, 'warn'))} icon={<RefreshCw size={12} />}>重新扫描</Btn>
                    <Btn size="sm" variant="ghost" onClick={() => revealPath('').catch((e) => showToast(e.message, 'warn'))} icon={<ExternalLink size={12} />}>在 Finder 中打开</Btn>
                  </div>
                  <div className="ui-muted settings-footnote">
                    建议先备份你的 Obsidian 库。COISLE 只会在你编辑并保存时写入对应文件；删除操作会先移到 data/.trash。
                  </div>
                </>
              )}
            </SettingsCard>

            {/* 记忆 */}
            <SettingsCard id="s-memory" register={registerRef('memory')} span={5} index={3}>
              <SettingsHead
                overline="MEMORY"
                title="记忆保险箱"
                desc="记忆是可修正的假设，不是人格标签。只有打开「允许 AI 引用」的条目会进入对话上下文；记忆本身不跨账号共享，经验卡可在知识社区发布。"
                right={<Btn size="sm" variant="ghost" onClick={() => openMemory()} icon={<Plus size={12} />}>添加记忆</Btn>}
              />
              <div className="memory-arch" aria-label="记忆架构">
                {memoryArch.rows.map((layer) => (
                  <div key={layer.id} className={`memory-arch-card${layer.count ? ' is-on' : ''}`}>
                    <span className="memory-arch-en">{layer.en}</span>
                    <b>{layer.count == null ? '—' : layer.count}</b>
                    <span className="memory-arch-label">{layer.label}</span>
                    <em>{layer.desc}</em>
                  </div>
                ))}
              </div>
              <div className={`memory-arch-note${memoryArch.issues.length ? ' is-warn' : ''}`}>
                {memoryArch.issues.length
                  ? `体检：${memoryArch.issues.join(' · ')}。重复与陈旧条目会降低检索精度，可合并或归档。`
                  : `检索按相关性 × 置信度 × 新鲜度排序；没有相关记忆时返回空，不强行注入。工作记忆只存在于本轮对话。`}
              </div>
              {memory.length ? ['Fact', 'Lesson', 'Pattern'].map((kind) => (
                memoryByKind[kind]?.length ? (
                  <div key={kind} className="settings-memory-group">
                    <div className="ui-row settings-memory-group-head">
                      <span className="ui-mono" style={{ color: KIND_COLOR[kind] }}>{kind}</span>
                      <span className="ui-muted">{memoryByKind[kind].length} 条</span>
                    </div>
                    {memoryByKind[kind].map((m) => (
                      <div key={m.id} className="memory-row">
                        <div className="memory-text">{m.text}</div>
                        <div className="memory-tools">
                          <span className="memory-meta">
                            <span className={`memory-layer-tag is-${layerOf(m)}`}>{MEMORY_LAYERS.find((layer) => layer.id === layerOf(m))?.label || '语义记忆'}</span>
                            {m.source || '手动'} · 置信度 {Math.round((m.confidence || 0.8) * 100)}%
                          </span>
                          <span className="ui-spacer" />
                          <span className="ui-row settings-memory-toggle">
                            <Switch on={m.quotable !== false} onChange={() => toggleMemory(m, 'quotable')} label="允许 AI 引用" />
                            <span className="ui-muted">允许引用</span>
                          </span>
                          <span className="ui-row settings-memory-toggle">
                            <Switch on={Boolean(m.shared)} onChange={() => toggleMemory(m, 'shared')} label="共享偏好" />
                            <span className="ui-muted">共享偏好</span>
                          </span>
                          <IconBtn label="编辑" onClick={() => openMemory(m)}><SlidersHorizontal size={13} /></IconBtn>
                          <IconBtn label="删除" onClick={() => deleteMemory(m.id).then(() => showToast('已删除', 'success')).catch((e) => showToast(e.message, 'warn'))}><Trash2 size={13} /></IconBtn>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null
              )) : (
                <EmptyState icon={<Brain size={20} />} title="还没有记忆" desc="对话中的「记住」按钮，或这里的「添加记忆」，会让之后的回答更贴近你。所有条目都可以随时改或删。" actions={<Btn variant="ghost" onClick={() => openMemory()}>添加第一条</Btn>} />
              )}
            </SettingsCard>

            {/* 自进化审阅：只提出提示词/技能/记忆调整，用户确认后才写入 */}
            <SettingsCard id="s-evolution" register={registerRef('evolution')} span={7} index={4}>
              <EvolutionCard />
            </SettingsCard>

            {/* 自定义技能（SkillsSection 自带卡片与 id） */}
            <div ref={registerRef('skills')} className="settings-cell settings-span-12 settings-skills-cell">
              <motion.div
                className="settings-cell-inner"
                initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-24px 0px -6% 0px' }}
                transition={{ duration: 0.52, ease: REVEAL_EASE, delay: reduceMotion ? 0 : 0.1 }}
              >
                <SkillsSection />
              </motion.div>
            </div>

            {/* MCP Server 导入（MCPSection 自带卡片与 id s-mcp） */}
            <div ref={registerRef('mcp')} className="settings-cell settings-span-12 settings-skills-cell">
              <motion.div
                className="settings-cell-inner"
                initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-24px 0px -6% 0px' }}
                transition={{ duration: 0.52, ease: REVEAL_EASE, delay: reduceMotion ? 0 : 0.1 }}
              >
                <MCPSection cloud={cloud} />
              </motion.div>
            </div>

            {/* 插件与学习（PluginsSection 自带卡片与 id s-plugins） */}
            <div ref={registerRef('plugins')} className="settings-cell settings-span-12 settings-skills-cell">
              <motion.div
                className="settings-cell-inner"
                initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-24px 0px -6% 0px' }}
                transition={{ duration: 0.52, ease: REVEAL_EASE, delay: reduceMotion ? 0 : 0.1 }}
              >
                <PluginsSection showToast={showToast} />
              </motion.div>
            </div>

            {/* 开发者 API */}
            <div ref={registerRef('developer')} className="settings-cell settings-span-12 settings-skills-cell">
              <motion.div
                className="settings-cell-inner"
                initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-24px 0px -6% 0px' }}
                transition={{ duration: 0.52, ease: REVEAL_EASE, delay: reduceMotion ? 0 : 0.1 }}
              >
                <div className="ui-card" id="s-developer" style={{ padding: 18 }}>
                  <div className="ui-section-label" style={{ margin: 0 }}>DEVELOPER API</div>
                  <h2 className="serif-display" style={{ fontSize: 26, margin: '8px 0 6px' }}>开发者接入</h2>
                  <p className="ui-muted" style={{ margin: 0 }}>托管站点以 <code>{apiUrl('')}</code> 为基址，沿用 Qoder 登录会话（Cookie）鉴权；第三方模型密钥只在服务端，不会下发给客户端。</p>
                  <div className="ui-mono" style={{ marginTop: 10, lineHeight: 1.9, wordBreak: 'break-all' }}>
                    GET /api/health · GET /api/openapi · POST /api/ai/json · GET /api/assessment/due · POST /api/verify/adversarial · POST /api/teams/:id/chat/stream
                  </div>
                  <div className="ui-row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
                    <Btn size="sm" variant="ghost" icon={<Download size={12} />} onClick={async () => { try { await navigator.clipboard.writeText(apiUrl('')); showToast('已复制 API 基址', 'success') } catch { showToast('浏览器不允许复制', 'warn') } }}>复制 API 基址</Btn>
                    <Btn size="sm" variant="primary" icon={<ExternalLink size={12} />} onClick={() => window.open(apiUrl('/api/openapi'), '_blank', 'noopener')}>查看 OpenAPI JSON</Btn>
                  </div>
                  <div className="ui-muted" style={{ marginTop: 8, fontSize: 11 }}>说明：托管网页不提供本地 CLI 可执行入口；需要脚本接入时，请使用上述 HTTP 接口并保持同一登录来源。</div>
                </div>
              </motion.div>
            </div>

            {/* 交互偏好 */}
            <SettingsCard id="s-prefs" register={registerRef('prefs')} span={7} index={4}>
              <SettingsHead
                overline="PREFERENCES"
                title="交互偏好"
                desc="这些设置会进入每次对话的 system prompt；模式也可以在输入框里临时切换。"
              />
              <div className="form-grid">
                <div className="ui-field">
                  <span className="ui-field-label">默认模式</span>
                  <select className="ui-select" value={prefs.defaultMode} onChange={(e) => setPrefs({ ...prefs, defaultMode: e.target.value })}>
                    {MODES.map((m) => <option key={m.value} value={m.value}>{m.label} · {m.hint}</option>)}
                  </select>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">回复风格</span>
                  <select className="ui-select" value={prefs.style} onChange={(e) => setPrefs({ ...prefs, style: e.target.value })}>
                    {STYLES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">温度（temperature）· {prefs.temperature}</span>
                  <input type="range" min="0" max="1.5" step="0.05" value={prefs.temperature} onChange={(e) => setPrefs({ ...prefs, temperature: Number(e.target.value) })} style={{ accentColor: 'var(--accent)' }} />
                  <span className="ui-field-hint">越低越稳定，越高越发散。学习场景建议 0.5–0.8。</span>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">最大输出 token</span>
                  <input className="ui-input" type="number" min="128" max="32000" value={prefs.maxTokens} onChange={(e) => setPrefs({ ...prefs, maxTokens: Number(e.target.value) })} />
                  <p className="ui-muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                    长回答建议 4096–8192；模型在预算内被截断时会显示「已生成部分」。自备 API 不受站点公共额度限制。
                  </p>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">讲解习惯</span>
                  <select className="ui-select" value={prefs.explainStyle || 'auto'} onChange={(e) => setPrefs({ ...prefs, explainStyle: e.target.value })}>
                    {EXPLAIN_STYLES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                  <span className="ui-field-hint">AI 会优先按这个顺序组织讲解，再结合记忆与对话历史微调。</span>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">对话样式</span>
                  <select className="ui-select" value={chatStyle} onChange={(e) => writeChatStyle(e.target.value)}>
                    {CHAT_STYLES.map((item) => <option key={item.value} value={item.value}>{item.label} · {item.hint}</option>)}
                  </select>
                  <span className="ui-field-hint">只影响本机显示：主界面对话与全局 AI（⌘J）同时生效，存在浏览器 localStorage。</span>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">思考强度</span>
                  <select className="ui-select" value={reasoningEffort} onChange={(e) => writeReasoningEffort(e.target.value)}>
                    {REASONING_EFFORTS.map((item) => <option key={item.value} value={item.value}>{item.label} · {item.hint}</option>)}
                  </select>
                  <span className="ui-field-hint">随下一条消息发送 reasoningEffort；模型支持扩展参数时生效，不支持时由服务端忽略。</span>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">语音转写配置</span>
                  <select className="ui-select" value={prefs.sttProfileId || ''} onChange={(e) => setPrefs({ ...prefs, sttProfileId: e.target.value })}>
                    <option value="">自动 · 当前模型不可用时找 OpenAI 兼容配置</option>
                    {profiles.filter((p) => p.site || p.type === 'openai' || p.type === 'custom').map((p) => (
                      <option key={p.id} value={p.id}>{p.name} · {p.model}</option>
                    ))}
                  </select>
                  <span className="ui-field-hint">语音转写需要 OpenAI 兼容的 /audio/transcriptions；Anthropic / Gemini 不提供该端点。</span>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">语音转写模型</span>
                  <input className="ui-input" value={prefs.sttModel || 'whisper-1'} onChange={(e) => setPrefs({ ...prefs, sttModel: e.target.value })} placeholder="whisper-1" />
                  <span className="ui-field-hint">默认 whisper-1；你的中转站若提供其他转写模型可直接填写。</span>
                </div>
              </div>
              <div className="ui-row settings-action-row">
                <Btn size="sm" variant="primary" onClick={savePrefs}>保存偏好</Btn>
              </div>
            </SettingsCard>

            {/* 通知 */}
            <SettingsCard id="s-notice" register={registerRef('notice')} span={5} index={5}>
              <SettingsHead
                overline="NOTICES"
                title="通知"
                desc="顶栏铃铛会汇总今天截止的作业、未完成待办与到期闪卡。这里的开关只控制提醒偏好，不发送系统级通知。"
                right={<Tag tone="accent">In-app</Tag>}
              />
              <div className="ui-stack settings-switch-stack">
                <div className="settings-switch-row">
                  <Switch on={toggles.review} onChange={(v) => setToggles((t) => ({ ...t, review: v }))} label="复习提醒" />
                  <div>
                    <div className="settings-switch-title">复习提醒</div>
                    <div className="ui-muted">铃铛会显示今天到期与逾期闪卡；开关只改变汇总偏好。</div>
                  </div>
                </div>
                <div className="settings-switch-row">
                  <Switch on={toggles.reuse} onChange={(v) => setToggles((t) => ({ ...t, reuse: v }))} label="经验卡复用通知" />
                  <div>
                    <div className="settings-switch-title">任务提醒</div>
                    <div className="ui-muted">截止作业与待办会进入顶栏铃铛；经验卡提醒只在本机生效，跨账号分享请到知识社区发布。</div>
                  </div>
                </div>
              </div>
            </SettingsCard>

            {/* 系统管理 / 高级：#admin 私有入口 */}
            {canAdmin ? (
            <SettingsCard id="s-support" span={12} index={6}>
              <div className="settings-dev-sub">
                <div className="settings-dev-head">
                  <div>
                    <div className="ui-mono">DEVELOPER &amp; SUPPORT</div>
                    <div className="settings-dev-title">开发者与支持</div>
                  </div>
                  <Tag tone={donateEnabled && donateQr ? 'accent' : 'outline'}>{donateEnabled && donateQr ? '已开启' : '未开启'}</Tag>
                </div>
                <p className="ui-muted" style={{ margin: '6px 0 14px', maxWidth: 720 }}>
                  打赏完全自愿，不影响任何功能。二维码保存在站点级设置中，所有访客都能看到；只有站长账号可以修改。
                </p>
                <div className="settings-dev-grid">
                <div className="settings-dev-form">
                  <div className="ui-field">
                    <span className="ui-field-label">打赏标题</span>
                    <input className="ui-input" value={donateTitle} maxLength={80} onChange={(e) => setDonateTitle(e.target.value)} placeholder="支持 COISLE" />
                  </div>
                  <div className="ui-field">
                    <span className="ui-field-label">说明</span>
                    <input className="ui-input" value={donateNote} maxLength={300} onChange={(e) => setDonateNote(e.target.value)} placeholder="例如：请开发者喝杯咖啡" />
                  </div>
                  <div className="settings-switch-row">
                    <Switch on={donateEnabled} onChange={setDonateEnabled} label="开启打赏入口（需要先上传二维码）" />
                    <div>
                      <div className="settings-switch-title">开启打赏入口</div>
                      <div className="ui-muted">关闭后，个人主页仍保留「支持」按钮，但只显示说明文字。</div>
                    </div>
                  </div>
                  <div className="ui-row settings-action-row">
                    <Btn size="sm" variant="ghost" onClick={() => qrInputRef.current?.click()} disabled={donateBusy} icon={donateBusy ? <Spinner size={12} /> : <Upload size={12} />}>
                      {donateQr ? '更换二维码' : '上传二维码'}
                    </Btn>
                    {donateQr && <Btn size="sm" variant="ghost" onClick={() => { setDonateQr(''); setDonateEnabled(false) }} icon={<Trash2 size={12} />}>移除</Btn>}
                    <Btn size="sm" variant="primary" onClick={saveDonateSettings} disabled={donateBusy}>保存打赏设置</Btn>
                  </div>
                  <span className="ui-field-hint">支持 PNG / JPG / WebP / GIF；图片会在浏览器内压缩后再保存。</span>
                </div>
                <div className="settings-dev-preview">
                  {donateQr ? (
                    <>
                      <img src={donateQr} alt="打赏二维码预览" />
                      <span className="ui-mono">QR PREVIEW</span>
                    </>
                  ) : (
                    <div className="settings-dev-placeholder">
                      <QrCode size={26} />
                      <span>还没有二维码</span>
                    </div>
                  )}
                </div>
              </div>
              <div className="settings-dev-signature">
                <span className="ui-mono">JH &amp; XRY · Developer</span>
                <span>best wishes to you</span>
              </div>
              </div>
              <input
                ref={qrInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={pickQr}
              />
            </SettingsCard>
            ) : null}

            {/* 数据与关于 */}
            <SettingsCard id="s-data" register={registerRef('data')} span={12} index={8} className="settings-colophon">
              <SettingsHead
                overline="COLOPHON"
                title="数据与关于"
                desc={cloud ? '云端同步：笔记、闪卡、对话与记忆都保存在你的 Qoder 账号下。' : '本地优先：笔记、闪卡、对话与记忆都在你自己的磁盘上。'}
                right={<Tag tone="accent">v{config?.version || '4.0.0'}</Tag>}
              />
              <div className="settings-colophon-grid">
                <div className="ui-stack">
                  <div className="side-kv"><span>{cloud ? '存储' : '数据目录'}</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{cloud ? 'Qoder 云端文档库（按账号隔离）' : (config?.dataDir || '(离线)')}</span></div>
                  <div className="side-kv"><span>笔记库</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{vault.root || config?.vaultRoot}</span></div>
                  <div className="side-kv"><span>状态</span><span>{status === 'ready' ? (cloud ? '云端已连接' : '本地服务已连接') : status === 'offline' ? (cloud ? '云端未连接' : '降级模式（仅浏览器）') : status}</span></div>
                  <div className="ui-row settings-action-row">
                    <Btn size="sm" variant="ghost" onClick={exportCards} icon={<Download size={12} />}>导出闪卡 JSON</Btn>
                    {!cloud && <Btn size="sm" variant="ghost" onClick={() => revealPath('').catch((e) => showToast(e.message, 'warn'))} icon={<FolderOpen size={12} />}>打开笔记库目录</Btn>}
                    <Btn size="sm" variant="ghost" onClick={() => { refreshCards(); refreshMemory(); showToast('已刷新', 'success') }} icon={<RefreshCw size={12} />}>刷新</Btn>
                    <Btn size="sm" variant="ghost" onClick={() => setClearOpen(true)} icon={<Trash2 size={12} />}>清除本地数据</Btn>
                  </div>
                </div>
                <div className="ui-muted settings-colophon-note">
                  Real：多模型 API、流式对话、Obsidian 读写与图谱、闪卡 SM-2、回执、记忆、课程会话、伴学计划（课程 / 作业 / 待办 / 打卡 / 课本拆章）、专家团流式群聊与引用线程、思维导图 XMind/Mermaid、主动考核与三路由对抗核验、MCP 远程工具调用、知识社区（发布 / 导入 / 投票）、管理 TOTP 与逐用户用量看板。
                  Minimal：卡点诊断（模型生成假设与探针，不伪造 BKT 数值）、链接可达性核验（L1）、官方种子经验库。
                  Planned：跨账号记忆共享、系统级推送。
                </div>
              </div>
              <div className="settings-footer">
                <div className="settings-footer-marquee">
                  <LogoLoop
                    className="settings-footer-loop"
                    speed={30}
                    items={['COISLE', '共屿', 'Obsidian-native', 'SM-2', 'Local-first', 'BYO API', 'Auditable Growth', 'Expert Teams']}
                  />
                </div>
                <div className="settings-footer-line">
                  <TechText text="COISLE" autoStart delay={240} interval={64} className="settings-footer-tech" />
                  <span className="ui-mono">C · O · I · S · L · E · 共屿</span>
                  <span className="settings-footer-dev">JH &amp; XRY · Developer · best wishes to you</span>
                </div>
              </div>
            </SettingsCard>
          </div>
        </div>
      </div>

      {/* 模型配置编辑 */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing?.isNew ? '添加模型配置' : '编辑模型配置'}
        subtitle="配置只在保存后生效；测试连接会直接请求你填写的端点。"
        width={620}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setEditing(null)}>取消</Btn>
            <Btn variant="ghost" size="sm" onClick={doTest} disabled={testing} icon={testing ? <Spinner size={12} /> : null}>{testing ? '测试中…' : '测试连接'}</Btn>
            <Btn variant="primary" size="sm" onClick={saveProfile} disabled={saving}>{saving ? <Spinner size={12} /> : null} 保存</Btn>
          </>
        )}
      >
        {editing && (
          <div className="ui-stack">
            <div className="provider-grid" role="radiogroup" aria-label="厂商预设">
              {providerOptions.map((p, index) => {
                const selected = activePresetKey === p.key
                return (
                  <button
                    key={p.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={presetTabStop === p.key ? 0 : -1}
                    ref={(node) => { providerRefs.current[p.key] = node }}
                    className={`provider-card${selected ? ' is-on' : ''}`}
                    data-provider-key={p.key}
                    onClick={() => applyPreset(p)}
                    onKeyDown={(event) => onProviderKeyDown(event, index)}
                  >
                    <ProviderGlyph provider={p.key} />
                    <span className="provider-card-copy">
                      <span className="provider-card-name">{p.label}</span>
                      <span className="provider-card-desc">{p.desc}</span>
                    </span>
                    {selected ? <Check size={13} className="provider-card-check" aria-hidden="true" /> : null}
                  </button>
                )
              })}
            </div>
            <div className="form-grid">
              <div className="ui-field">
                <span className="ui-field-label">配置名称</span>
                <input className="ui-input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="例如：DeepSeek 主力" />
              </div>
              <div className="ui-field">
                <span className="ui-field-label">协议</span>
                <select className="ui-select" value={editing.type} onChange={(e) => setEditing({ ...editing, type: e.target.value })}>
                  <option value="openai">OpenAI 兼容（含 DeepSeek / OpenRouter）</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Google Gemini</option>
                  {!cloud && <option value="ollama">Ollama（本地）</option>}
                </select>
              </div>
              <div className="ui-field span-2">
                <span className="ui-field-label">Base URL</span>
                <input className="ui-input" value={editing.baseUrl} onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })} placeholder="https://api.deepseek.com/v1" />
              </div>
              <ShakeField
                className="span-2"
                label={<>API Key {editing.hasKey && <span className="ui-muted">（已保存；留空不修改）</span>}</>}
                hint={cloud ? '密钥随 Qoder 账号保存在站点服务端，接口返回时会脱敏。' : '密钥只写入本机 data/config.json，接口返回时会脱敏。'}
                error={apiKeyError}
                trigger={apiKeyShake}
              >
                {(a11y) => (
                  <input
                    className="ui-input"
                    type="password"
                    value={editing.apiKey}
                    onChange={(e) => {
                      setEditing({ ...editing, apiKey: e.target.value })
                      if (apiKeyError) setApiKeyError('')
                    }}
                    placeholder={editing.hasKey ? '••••••（已保存，留空保持不变）' : 'sk-...'}
                    autoComplete="off"
                    {...a11y}
                  />
                )}
              </ShakeField>
              <div className="ui-field span-2">
                <span className="ui-field-label">模型</span>
                <div className="ui-row">
                  <input className="ui-input" list="coisle-models" value={editing.model} onChange={(e) => setEditing({ ...editing, model: e.target.value })} placeholder="模型名称，例如 deepseek-chat" />
                  <Btn size="sm" variant="ghost" onClick={doFetchModels} disabled={fetchingModels} icon={fetchingModels ? <Spinner size={12} /> : <RefreshCw size={12} />}>{fetchingModels ? '拉取中…' : '拉取'}</Btn>
                </div>
                <datalist id="coisle-models">
                  {models.map((m) => <option key={m} value={m} />)}
                </datalist>
              </div>
            </div>
            {testResult && (
              <div className={`result-line ${testResult.ok ? 'ok' : 'err'}`} role={testResult.ok ? 'status' : 'alert'}>{testResult.ok ? <Check size={11} style={{ verticalAlign: '-1px' }} /> : <X size={11} style={{ verticalAlign: '-1px' }} />} {testResult.message}</div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteProfile)}
        onClose={() => setDeleteProfile(null)}
        title="删除这个模型配置？"
        subtitle={cloud ? '密钥会一并从你的云端配置中移除。' : '密钥会一并从本机配置中移除。'}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setDeleteProfile(null)}>取消</Btn>
            <Btn variant="danger" size="sm" onClick={removeProfile}><Trash2 size={12} /> 删除</Btn>
          </>
        )}
      >
        <div className="ui-muted">{deleteProfile?.name} · {deleteProfile?.model}</div>
      </Modal>

      {/* 记忆编辑 */}
      <Modal
        open={memOpen}
        onClose={() => setMemOpen(false)}
        title={memEdit ? '编辑记忆' : '添加记忆'}
        subtitle="写成一个可验证的观察，避免对能力或人格下结论。"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setMemOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={submitMemory} disabled={!memForm.text.trim()}>保存</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">类型</span>
            <select className="ui-select" value={memForm.kind} onChange={(e) => setMemForm({ ...memForm, kind: e.target.value })}>
              <option value="Fact">Fact · 事实与状态</option>
              <option value="Lesson">Lesson · 验证过的教训</option>
              <option value="Pattern">Pattern · 反复出现的模式</option>
            </select>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">内容</span>
            <textarea className="ui-textarea" rows={4} value={memForm.text} onChange={(e) => setMemForm({ ...memForm, text: e.target.value })} placeholder="例如：偏好先看具体例子，再看形式化定义" autoFocus />
          </div>
          <div className="ui-field">
            <span className="ui-field-label">来源</span>
            <input className="ui-input" value={memForm.source} onChange={(e) => setMemForm({ ...memForm, source: e.target.value })} />
          </div>
        </div>
      </Modal>

      <Stepper
        open={onboardOpen}
        onClose={() => setOnboardOpen(false)}
        onNavigate={handleStepperNavigate}
      />

      <CookieBite
        open={clearOpen}
        title="清除本地数据？"
        description="会清空此浏览器里的个性化设置、承诺签名、通知偏好与缓存标记。笔记、闪卡与对话保存在数据目录或云端，不受影响。"
        acceptLabel="接受并清除"
        declineLabel="再想想"
        receiptText="本地数据已清除"
        onAccept={clearLocalData}
        onDecline={() => setClearOpen(false)}
        onClose={() => setClearOpen(false)}
      />

      <SwipeToast toast={toast} />
    </div>
  )
}