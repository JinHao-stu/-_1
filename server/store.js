'use strict'

const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const DATA_DIR = process.env.COISLE_DATA ? path.resolve(process.env.COISLE_DATA) : path.join(ROOT, 'data')

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function file(name) {
  return path.join(DATA_DIR, name)
}

function readJSON(name, fallback) {
  const target = file(name)
  if (!fs.existsSync(target)) return fallback
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'))
  } catch (err) {
    // 损坏文件先备份再降级，绝不在原文件上静默覆盖
    try {
      const backup = `${target}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`
      fs.copyFileSync(target, backup)
      console.warn(`[store] ${name} 解析失败，已备份到 ${backup}：${err.message}`)
    } catch { /* best effort */ }
    return fallback
  }
}

function readJSONStrict(name) {
  const target = file(name)
  if (!fs.existsSync(target)) return null
  const raw = fs.readFileSync(target, 'utf8')
  try {
    return JSON.parse(raw)
  } catch (err) {
    throw new Error(`${name} 已损坏，拒绝覆盖。请检查或从同目录 .corrupt-* 备份恢复：${err.message}`)
  }
}

function writeJSON(name, value, mode) {
  ensureDir(DATA_DIR)
  const target = file(name)
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  fs.renameSync(tmp, target)
  if (mode) {
    try { fs.chmodSync(target, mode) } catch { /* best effort */ }
  }
}

const DEFAULT_CONFIG = {
  version: 4,
  activeProfileId: null,
  profiles: [],
  vaultPath: '',
  prefs: {
    defaultMode: 'guide',
    style: 'balanced',
    explainStyle: 'auto',
    sttProfileId: '',
    sttModel: 'whisper-1',
    studyMethods: [],
    customMethods: [],
    methodStats: {},
    temperature: 0.7,
    maxTokens: 8192,
  },
}

function normalizeConfig(input) {
  const cfg = { ...DEFAULT_CONFIG, ...(input || {}) }
  cfg.prefs = { ...DEFAULT_CONFIG.prefs, ...(cfg.prefs || {}) }
  cfg.profiles = Array.isArray(cfg.profiles) ? cfg.profiles : []
  cfg.profiles = cfg.profiles.map((p, i) => ({
    id: p.id || `p_${Date.now().toString(36)}_${i}`,
    name: p.name || p.label || `配置 ${i + 1}`,
    type: ['openai', 'anthropic', 'gemini', 'ollama', 'custom'].includes(p.type) ? p.type : 'openai',
    baseUrl: String(p.baseUrl || '').trim(),
    apiKey: String(p.apiKey || ''),
    model: String(p.model || '').trim(),
    createdAt: p.createdAt || new Date().toISOString(),
  }))
  if (cfg.activeProfileId !== 'site-default' && !cfg.profiles.some((p) => p.id === cfg.activeProfileId)) {
    cfg.activeProfileId = cfg.profiles[0]?.id || null
  }
  cfg.prefs.temperature = clamp(Number(cfg.prefs.temperature), 0, 2, 0.7)
  cfg.prefs.maxTokens = Math.round(clamp(Number(cfg.prefs.maxTokens), 64, 32000, 8192))
  cfg.prefs.studyMethods = (Array.isArray(cfg.prefs.studyMethods) ? cfg.prefs.studyMethods : [])
    .map((id) => String(id || '').trim().slice(0, 60)).filter(Boolean).slice(0, 6)
  cfg.prefs.customMethods = (Array.isArray(cfg.prefs.customMethods) ? cfg.prefs.customMethods : [])
    .slice(0, 8).map((item, index) => {
      const raw = item && typeof item === 'object' ? item : {}
      return {
        id: String(raw.id || `custom_${index + 1}`).slice(0, 80),
        name: String(raw.name || '').trim().slice(0, 40),
        summary: String(raw.summary || '').trim().slice(0, 160),
        steps: (Array.isArray(raw.steps) ? raw.steps : []).map((step) => String(step || '').trim().slice(0, 160)).filter(Boolean).slice(0, 6),
        directive: String(raw.directive || '').trim().slice(0, 500),
        citation: String(raw.citation || '').trim().slice(0, 200),
        createdAt: String(raw.createdAt || '').slice(0, 40),
      }
    }).filter((item) => item.name && (item.directive || item.steps.length))
  return cfg
}

function clamp(n, min, max, dflt) {
  if (!Number.isFinite(n)) return dflt
  return Math.min(max, Math.max(min, n))
}

function maskKey(key) {
  if (!key) return ''
  if (key.length <= 8) return '••••••'
  return `••••••${key.slice(-4)}`
}

function publicConfig(cfg) {
  return {
    ...cfg,
    profiles: cfg.profiles.map((p) => ({
      ...p,
      apiKey: maskKey(p.apiKey),
      hasKey: Boolean(p.apiKey),
    })),
  }
}

function loadConfig() {
  return normalizeConfig(readJSON('config.json', DEFAULT_CONFIG))
}

function saveConfig(cfg) {
  const normalized = normalizeConfig(cfg)
  writeJSON('config.json', normalized, 0o600)
  return normalized
}

// 合并客户端提交的配置：脱敏占位符不会覆盖真实密钥
function mergeConfig(current, patch) {
  const next = { ...current, ...(patch || {}) }
  next.prefs = { ...current.prefs, ...(patch?.prefs || {}) }
  if (Array.isArray(patch?.profiles)) {
    const byId = new Map(current.profiles.map((p) => [p.id, p]))
    next.profiles = patch.profiles.map((p, i) => {
      const prev = byId.get(p.id)
      // 约定：缺省 / 含 • 的占位符表示保留；显式空字符串表示清除
      const keepKey = p.apiKey === undefined || (typeof p.apiKey === 'string' && p.apiKey.includes('•'))
      return {
        ...(prev || {}),
        ...p,
        id: p.id || prev?.id || `p_${Date.now().toString(36)}_${i}`,
        apiKey: keepKey ? (prev?.apiKey || '') : String(p.apiKey || ''),
      }
    })
    next.activeProfileId = patch.activeProfileId || (current.activeProfileId === 'site-default' ? 'site-default' : next.profiles[0]?.id || null)
  }
  return normalizeConfig(next)
}

function getProfile(cfg, profileId) {
  if (!cfg.profiles.length) return null
  return cfg.profiles.find((p) => p.id === profileId) || cfg.profiles.find((p) => p.id === cfg.activeProfileId) || cfg.profiles[0]
}

const mutateQueues = new Map()

// 与云端 DOC_KEYS 对应的本地文件名；新增文档型存储时两边保持同名语义。
const DOC_FILES = Object.freeze({
  coach: 'coach.json',
})

/**
 * 串行读-改-写，避免同一文件并发丢更新。mutator 必须是同步函数。
 */
function mutateJSON(name, fallback, mutator) {
  const previous = mutateQueues.get(name) || Promise.resolve()
  const task = previous.then(() => {
    const current = readJSON(name, fallback)
    const next = mutator(current)
    writeJSON(name, next)
    return next
  })
  mutateQueues.set(name, task.then(() => {}, () => {}))
  return task
}

module.exports = {
  ROOT,
  DATA_DIR,
  DOC_FILES,
  ensureDir,
  file,
  readJSON,
  readJSONStrict,
  writeJSON,
  mutateJSON,
  loadConfig,
  saveConfig,
  mergeConfig,
  publicConfig,
  getProfile,
  maskKey,
}