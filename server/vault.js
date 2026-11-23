'use strict'

const fs = require('fs')
const path = require('path')
const os = require('os')
const { DATA_DIR, ensureDir } = require('./store')
const { VAULT_FILES } = require('./seed')

const SKIP_DIRS = new Set(['.obsidian', '.trash', '.git', 'node_modules', '.DS_Store'])

function expandHome(p) {
  if (!p) return ''
  if (p === '~') return os.homedir()
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2))
  return p
}

function defaultVaultPath() {
  return path.join(DATA_DIR, 'vault')
}

function isInside(root, candidate) {
  const rel = path.relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function ensureSeed() {
  const root = defaultVaultPath()
  const existed = fs.existsSync(root)
  ensureDir(root)
  const hasNotes = walk(root, root, 0).some((f) => f.endsWith('.md'))
  if (hasNotes) return root
  // 目录已存在但没有笔记：可能是用户主动清空，不再复活种子笔记
  if (existed) return root
  for (const [rel, content] of Object.entries(VAULT_FILES)) {
    const full = path.join(root, rel)
    ensureDir(path.dirname(full))
    fs.writeFileSync(full, content, 'utf8')
  }
  return root
}

function resolveVaultPath(cfg) {
  const custom = expandHome(String(cfg?.vaultPath || '').trim())
  if (custom) {
    const stat = fs.statSync(custom, { throwIfNoEntry: false })
    if (stat && stat.isDirectory()) return custom
  }
  return ensureSeed()
}

function validCustomVault(p) {
  const full = expandHome(String(p || '').trim())
  if (!full) return null
  const stat = fs.statSync(full, { throwIfNoEntry: false })
  if (!stat || !stat.isDirectory()) return null
  return full
}

function walk(root, dir, depth) {
  if (depth > 8) return []
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const files = []
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.') continue
    if (SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(root, full, depth + 1))
    else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(full)
  }
  return files
}

function parseFrontmatter(content) {
  const meta = { data: {}, body: content }
  if (!content.startsWith('---')) return meta
  const end = content.indexOf('\n---', 3)
  if (end === -1) return meta
  const raw = content.slice(3, end).trim()
  const body = content.slice(end + 4).replace(/^\r?\n/, '')
  meta.body = body
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
    if (!m) continue
    let value = m[2].trim()
    if (/^\[.*\]$/.test(value)) {
      value = value.slice(1, -1).split(',').map((v) => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
    } else if (/^["'].*["']$/.test(value)) {
      value = value.slice(1, -1)
    }
    meta.data[m[1]] = value
  }
  return meta
}

function extractTags(content, frontmatter) {
  const tags = new Set()
  const fmTags = frontmatter?.tags
  if (Array.isArray(fmTags)) fmTags.forEach((t) => tags.add(String(t).replace(/^#/, '')))
  else if (typeof fmTags === 'string') fmTags.split(/[,\s]+/).forEach((t) => t && tags.add(t.replace(/^#/, '')))
  const body = content.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '')
  const re = /(^|[\s(（])#([\p{L}\p{N}_/-]{1,40})/gu
  let m
  while ((m = re.exec(body))) tags.add(m[2])
  return [...tags].filter((t) => t && !/^\d+$/.test(t))
}

function extractLinks(content) {
  const clean = content
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
  const links = []
  const re = /(!?)\[\[([^\]]+)\]\]/g
  let m
  while ((m = re.exec(clean))) {
    const raw = m[2].trim()
    const [targetPart, aliasPart] = raw.split('|')
    const target = targetPart.split('#')[0].trim()
    if (!target) continue
    links.push({ embed: m[1] === '!', target, alias: (aliasPart || '').trim() || null })
  }
  return links
}

function titleOf(rel) {
  // Obsidian 以文件名为笔记名；frontmatter.title 只是元数据，不覆盖文件名。
  return path.basename(rel, '.md')
}

function normalizeKey(s) {
  return String(s || '').trim().toLowerCase().replace(/\\/g, '/')
}

function buildIndex(notes) {
  const byPath = new Map()
  const byName = new Map()
  const byTitle = new Map()
  for (const n of notes) {
    byPath.set(normalizeKey(n.path), n)
    byPath.set(normalizeKey(n.path.replace(/\.md$/i, '')), n)
    const name = normalizeKey(path.basename(n.path, '.md'))
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name).push(n)
    const title = normalizeKey(n.title)
    if (!byTitle.has(title)) byTitle.set(title, [])
    byTitle.get(title).push(n)
  }
  return { byPath, byName, byTitle }
}

function resolveLink(index, target) {
  const key = normalizeKey(target).replace(/\.md$/i, '')
  if (!key) return null
  if (index.byPath.has(key)) return index.byPath.get(key)
  if (index.byName.has(key) && index.byName.get(key).length === 1) return index.byName.get(key)[0]
  if (index.byTitle.has(key) && index.byTitle.get(key).length === 1) return index.byTitle.get(key)[0]
  const base = normalizeKey(path.basename(key))
  if (index.byName.has(base) && index.byName.get(base).length === 1) return index.byName.get(base)[0]
  return null
}

function listNotes(cfg) {
  const root = resolveVaultPath(cfg)
  const files = walk(root, root, 0)
  const notes = []
  for (const full of files) {
    let content = ''
    let stat = null
    try {
      stat = fs.statSync(full)
      content = fs.readFileSync(full, 'utf8')
    } catch {
      continue
    }
    const rel = path.relative(root, full).split(path.sep).join('/')
    const fm = parseFrontmatter(content)
    const folder = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel)
    const tooLarge = content.length > 400000
    notes.push({
      path: rel,
      name: path.basename(rel, '.md'),
      title: titleOf(rel, fm),
      folder,
      mtime: stat.mtimeMs,
      size: stat.size,
      content: tooLarge ? null : content,
      body: tooLarge ? null : fm.body,
      tags: extractTags(fm.body, fm.data),
      links: extractLinks(fm.body),
      frontmatter: fm.data,
    })
  }
  notes.sort((a, b) => a.path.localeCompare(b.path, 'zh'))
  // 大库保护：响应体只携带约 4MB 正文，超出的笔记由前端按需 GET /api/vault/note 拉取
  let budget = 4_000_000
  for (const n of notes) {
    const len = (n.content ?? n.body ?? '').length
    if (len > budget) {
      n.content = null
      n.body = null
    } else {
      budget -= len
    }
  }
  const index = buildIndex(notes)
  for (const n of notes) {
    n.links = n.links.map((l) => {
      const hit = resolveLink(index, l.target)
      return { ...l, resolvedPath: hit ? hit.path : null }
    })
  }
  return { root, notes }
}

function writeFileAtomic(full, content) {
  const tmp = `${full}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, full)
}

function pathFor(root, rel) {
  const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!clean || clean.includes('\0')) throw new Error('无效路径')
  const full = path.resolve(root, clean)
  if (!isInside(root, full)) throw new Error('路径越界')
  // 防符号链接逃逸：检查目标（或最近已存在父目录）的真实路径仍在库内
  try {
    const realRoot = fs.realpathSync(root)
    let probe = full
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe)
      if (parent === probe) break
      probe = parent
    }
    const realProbe = fs.realpathSync(probe)
    if (!isInside(realRoot, realProbe)) throw new Error('路径越界（符号链接）')
  } catch (err) {
    if (/路径越界/.test(err.message)) throw err
    // realpath 失败时按拒绝处理，避免绕过校验
    throw new Error('无法验证路径安全性')
  }
  return { full, clean }
}

function sanitizeName(name, fallback = '未命名笔记') {
  let n = String(name || '').trim().replace(/[\\/:*?"<>|\0]/g, '-').replace(/\s+/g, ' ')
  n = n.replace(/^\.+/, '').slice(0, 80)
  if (!n) n = fallback
  return n
}

function uniquePath(root, folder, name) {
  const dir = path.join(root, folder || '')
  ensureDir(dir)
  let candidate = sanitizeName(name)
  if (!/\.md$/i.test(candidate)) candidate += '.md'
  let n = 2
  let rel = path.posix.join(folder || '', candidate)
  while (fs.existsSync(path.join(root, rel))) {
    rel = path.posix.join(folder || '', candidate.replace(/\.md$/i, ` ${n}.md`))
    n += 1
    if (n > 500) break
  }
  return rel
}

function uniqueTrashTarget(clean) {
  const trashDir = path.join(DATA_DIR, '.trash')
  ensureDir(trashDir)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const suffix = Math.random().toString(36).slice(2, 7)
  return path.join(trashDir, `${stamp}-${suffix}__${path.basename(clean)}`)
}

function trashFile(full, clean) {
  const target = uniqueTrashTarget(clean)
  try {
    fs.renameSync(full, target)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    fs.copyFileSync(full, target)
    fs.unlinkSync(full)
  }
  return target
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Obsidian 语义：重命名时同步改写其他笔记里的 [[旧标题]] / [[旧标题|别名]]
function rewriteLinks(root, oldTitle, newTitle) {
  if (!oldTitle || oldTitle === newTitle) return 0
  const files = walk(root, root, 0)
  const re = new RegExp(`(\\[\\[\\s*)${escapeRegExp(oldTitle)}(?=\\s*(?:[#|\\]]))`, 'gi')
  let changed = 0
  for (const full of files) {
    let text
    try { text = fs.readFileSync(full, 'utf8') } catch { continue }
    if (!re.test(text)) continue
    re.lastIndex = 0
    const next = text.replace(re, `$1${newTitle}`)
    if (next !== text) {
      writeFileAtomic(full, next)
      changed += 1
    }
    re.lastIndex = 0
  }
  return changed
}

function writeNote(cfg, { rel, content, oldPath, folder, title }) {
  const root = resolveVaultPath(cfg)
  let cleanRel = rel
  if (!cleanRel) {
    const cleanFolder = String(folder || '').split('/').map(sanitizeName).filter(Boolean).join('/')
    cleanRel = uniquePath(root, cleanFolder, title || '未命名笔记')
  }
  const { full, clean } = pathFor(root, cleanRel)
  if (!/\.md$/i.test(clean)) throw new Error('仅支持 Markdown（.md）')
  ensureDir(path.dirname(full))
  const old = oldPath ? pathFor(root, oldPath) : null
  if (old && old.full !== full && fs.existsSync(full)) {
    // 大小写不敏感卷上的「仅改大小写」应允许；其他已存在目标拒绝，避免覆盖
    const sameFile = fs.existsSync(old.full) && fs.realpathSync(full) === fs.realpathSync(old.full)
    if (!sameFile) throw new Error('目标位置已有同名笔记，请换一个标题')
  }
  writeFileAtomic(full, String(content ?? ''))
  let rewrittenLinks = 0
  if (old && old.full !== full && fs.existsSync(old.full)) {
    const oldTitle = path.basename(old.clean, '.md')
    const newTitle = path.basename(clean, '.md')
    rewrittenLinks = rewriteLinks(root, oldTitle, newTitle)
    trashFile(old.full, old.clean)
  }
  return { path: clean, rewrittenLinks }
}

function localDate() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function createNote(cfg, { title, folder, content }) {
  const root = resolveVaultPath(cfg)
  const cleanFolder = String(folder || '').split('/').map(sanitizeName).filter(Boolean).join('/')
  const rel = uniquePath(root, cleanFolder, title || '未命名笔记')
  const name = path.basename(rel, '.md')
  const body = content ?? `---\ntitle: ${name}\ncreated: ${localDate()}\ntags: []\n---\n\n# ${name}\n\n`
  const { full } = pathFor(root, rel)
  ensureDir(path.dirname(full))
  writeFileAtomic(full, body)
  return { path: rel, content: body }
}

function deleteNote(cfg, rel) {
  const root = resolveVaultPath(cfg)
  const { full, clean } = pathFor(root, rel)
  if (!fs.existsSync(full)) return { path: clean, trashed: false }
  const target = trashFile(full, clean)
  return { path: clean, trashed: true, trashPath: target }
}

function importNotes(cfg, files) {
  const root = resolveVaultPath(cfg)
  const imported = []
  for (const item of Array.isArray(files) ? files : []) {
    const name = sanitizeName(path.basename(String(item.path || item.name || '导入笔记.md')))
    const folder = String(item.folder || '导入').split('/').map(sanitizeName).filter(Boolean).join('/')
    const rel = uniquePath(root, folder, name)
    const { full } = pathFor(root, rel)
    ensureDir(path.dirname(full))
    writeFileAtomic(full, String(item.content ?? ''))
    imported.push(rel)
  }
  return imported
}

function readNote(cfg, rel) {
  const root = resolveVaultPath(cfg)
  const { full, clean } = pathFor(root, rel)
  const content = fs.readFileSync(full, 'utf8')
  const fm = parseFrontmatter(content)
  return { path: clean, content, title: titleOf(clean, fm), tags: extractTags(fm.body, fm.data) }
}

module.exports = {
  writeFileAtomic,
  expandHome,
  defaultVaultPath,
  resolveVaultPath,
  validCustomVault,
  listNotes,
  readNote,
  writeNote,
  createNote,
  deleteNote,
  importNotes,
  parseFrontmatter,
}