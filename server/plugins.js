'use strict'

// 本地插件包存储：提示包（prompt）与连接器清单（connector）。
// 设计边界：
// - 插件只是保存在本机的文本 / 清单，服务端从不执行其中任何内容。
// - connector 类型只登记 manifest 与权限声明，不发起连接、不运行代码。
// - 所有写入都经过字段白名单与长度上限校验，损坏文件绝不静默覆盖。

const { readJSONStrict, writeJSON } = require('./store')

const FILE = 'plugins.json'
const STORE_VERSION = 1
const MAX_PLUGINS = 200
const MAX_IMPORT_ITEMS = 500
const LIMITS = {
  name: 100,
  description: 500,
  author: 120,
  version: 40,
  instructions: 20000,
  permissions: 20,
  permission: 100,
}
const TYPES = new Set(['prompt', 'connector'])
const SOURCES = new Set(['local', 'import', 'github'])
const ID_RE = /^[A-Za-z0-9_-]{3,80}$/

function httpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function nowISO() {
  return new Date().toISOString()
}

function uid() {
  return `plugin_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function str(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .trim()
    .slice(0, max)
}

function cleanInstructions(value) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim()
}

function isoDate(value, fallback) {
  if (typeof value === 'string') {
    const time = Date.parse(value)
    if (Number.isFinite(time)) return new Date(time).toISOString()
  }
  return fallback
}

function sanitizePermissions(value) {
  const source = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,，\n]/)
      : []
  const seen = new Set()
  const out = []
  for (const raw of source) {
    const permission = str(raw, LIMITS.permission)
    if (!permission || seen.has(permission)) continue
    seen.add(permission)
    out.push(permission)
    if (out.length >= LIMITS.permissions) break
  }
  return out
}

function buildPlugin(raw, { source, freshId = false, lenient = false } = {}) {
  const now = nowISO()
  const rawName = String(raw?.name == null ? '' : raw.name)
  if (!lenient && rawName.trim().length > LIMITS.name) {
    throw httpError(`插件名称不能超过 ${LIMITS.name} 字`)
  }
  const rawInstructions = cleanInstructions(raw?.instructions)
  if (!lenient && rawInstructions.length > LIMITS.instructions) {
    throw httpError(`插件指令 / 清单不能超过 ${LIMITS.instructions} 字`)
  }
  const id = !freshId && ID_RE.test(String(raw?.id || '')) ? String(raw.id) : uid()
  const resolvedSource = SOURCES.has(source)
    ? source
    : (SOURCES.has(raw?.source) ? raw.source : 'local')
  return {
    id,
    name: str(rawName, LIMITS.name),
    description: str(raw?.description, LIMITS.description),
    author: str(raw?.author, LIMITS.author) || '本地用户',
    version: str(raw?.version, LIMITS.version) || '1.0.0',
    type: TYPES.has(raw?.type) ? raw.type : 'prompt',
    instructions: lenient ? rawInstructions.slice(0, LIMITS.instructions) : rawInstructions,
    permissions: sanitizePermissions(raw?.permissions),
    enabled: raw?.enabled !== false,
    source: resolvedSource,
    createdAt: isoDate(raw?.createdAt, now),
    updatedAt: isoDate(raw?.updatedAt, now),
  }
}

function validatePlugin(item) {
  if (!item.name) throw httpError('插件名称不能为空')
  if (!item.instructions) throw httpError('插件指令 / 清单不能为空')
  if (item.instructions.length > LIMITS.instructions) {
    throw httpError(`插件指令 / 清单不能超过 ${LIMITS.instructions} 字`)
  }
}

function load() {
  let data = null
  try {
    data = readJSONStrict(FILE)
  } catch (err) {
    err.statusCode = 500
    throw err
  }
  if (!data) {
    data = { version: STORE_VERSION, plugins: [] }
    writeJSON(FILE, data)
    return data
  }
  const rawList = Array.isArray(data.plugins) ? data.plugins : []
  return {
    version: STORE_VERSION,
    plugins: rawList
      .slice(0, MAX_PLUGINS)
      .filter((item) => item && typeof item === 'object')
      .map((item) => buildPlugin(item, { lenient: true })),
  }
}

function save(plugins) {
  writeJSON(FILE, {
    version: STORE_VERSION,
    plugins: plugins.slice(0, MAX_PLUGINS),
  })
}

function list() {
  return load().plugins
}

function create(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError('插件数据格式无效')
  }
  const plugins = list()
  if (plugins.length >= MAX_PLUGINS) {
    throw httpError(`最多保存 ${MAX_PLUGINS} 个插件，请先删除不再使用的条目`, 409)
  }
  const item = buildPlugin(input, {
    source: input.source === 'github' ? 'github' : 'local',
    freshId: true,
  })
  validatePlugin(item)
  save([item, ...plugins])
  return item
}

function update(id, patch) {
  const pluginId = String(id || '')
  if (!ID_RE.test(pluginId)) throw httpError('插件 ID 无效')
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError('更新内容格式无效')
  }
  const plugins = list()
  const index = plugins.findIndex((item) => item.id === pluginId)
  if (index === -1) throw httpError('插件不存在', 404)
  const next = { ...plugins[index] }

  if (patch.name !== undefined) {
    const name = str(patch.name, LIMITS.name + 1)
    if (!name) throw httpError('插件名称不能为空')
    if (name.length > LIMITS.name) throw httpError(`插件名称不能超过 ${LIMITS.name} 字`)
    next.name = name
  }
  if (patch.description !== undefined) {
    if (String(patch.description == null ? '' : patch.description).trim().length > LIMITS.description) {
      throw httpError(`插件说明不能超过 ${LIMITS.description} 字`)
    }
    next.description = str(patch.description, LIMITS.description)
  }
  if (patch.author !== undefined) {
    if (String(patch.author == null ? '' : patch.author).trim().length > LIMITS.author) {
      throw httpError(`作者信息不能超过 ${LIMITS.author} 字`)
    }
    next.author = str(patch.author, LIMITS.author) || '本地用户'
  }
  if (patch.version !== undefined) {
    if (String(patch.version == null ? '' : patch.version).trim().length > LIMITS.version) {
      throw httpError(`版本号不能超过 ${LIMITS.version} 字`)
    }
    next.version = str(patch.version, LIMITS.version) || '1.0.0'
  }
  if (patch.type !== undefined) {
    if (!TYPES.has(patch.type)) throw httpError('插件类型只能是 prompt 或 connector')
    next.type = patch.type
  }
  if (patch.instructions !== undefined) {
    const instructions = cleanInstructions(patch.instructions)
    if (!instructions) throw httpError('插件指令 / 清单不能为空')
    if (instructions.length > LIMITS.instructions) {
      throw httpError(`插件指令 / 清单不能超过 ${LIMITS.instructions} 字`)
    }
    next.instructions = instructions
  }
  if (patch.permissions !== undefined) {
    next.permissions = sanitizePermissions(patch.permissions)
  }
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled)

  next.id = plugins[index].id
  next.source = plugins[index].source
  next.createdAt = plugins[index].createdAt
  next.updatedAt = nowISO()
  plugins[index] = next
  save(plugins)
  return next
}

function remove(id) {
  const pluginId = String(id || '')
  if (!ID_RE.test(pluginId)) throw httpError('插件 ID 无效')
  const plugins = list()
  const next = plugins.filter((item) => item.id !== pluginId)
  if (next.length !== plugins.length) save(next)
  return { deleted: next.length !== plugins.length }
}

function extractImportList(input) {
  if (Array.isArray(input)) return input
  if (Array.isArray(input?.plugins)) return input.plugins
  if (input?.plugin && typeof input.plugin === 'object') return [input.plugin]
  if (input?.pack) {
    if (Array.isArray(input.pack)) return input.pack
    if (Array.isArray(input.pack.plugins)) return input.pack.plugins
    if (input.pack.plugin && typeof input.pack.plugin === 'object') return [input.pack.plugin]
  }
  if (input && typeof input === 'object' && input.name && input.instructions) return [input]
  return []
}

function importPack(input) {
  const incoming = extractImportList(input)
  if (!incoming.length) {
    throw httpError('没有找到可导入的插件。请提供 { "version": 1, "plugins": [ ... ] } 或插件数组。')
  }
  const plugins = list()
  const slots = Math.max(0, MAX_PLUGINS - plugins.length)
  if (slots === 0) {
    throw httpError(`插件数量已达上限 ${MAX_PLUGINS}，请先删除不再使用的条目`, 409)
  }
  const added = []
  const reasons = []
  let skipped = 0

  for (const raw of incoming.slice(0, MAX_IMPORT_ITEMS)) {
    if (added.length >= slots) { skipped += 1; continue }
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('条目不是对象')
      const item = buildPlugin(raw, { source: 'import', freshId: true })
      validatePlugin(item)
      added.push(item)
    } catch (err) {
      skipped += 1
      if (reasons.length < 5) reasons.push(err.message)
    }
  }

  if (!added.length) {
    throw httpError(`导入失败：${reasons[0] || '没有有效插件'}`, 400)
  }
  save([...added, ...plugins])
  return {
    imported: added.length,
    skipped,
    total: Math.min(incoming.length, MAX_IMPORT_ITEMS),
    plugins: added,
    reasons,
  }
}

module.exports = {
  FILE,
  LIMITS,
  MAX_PLUGINS,
  list,
  create,
  update,
  remove,
  importPack,
}