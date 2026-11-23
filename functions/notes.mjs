const SKIP_PREFIXES = ['.']
const MAX_NOTE_CHARS = 400000

export function parseFrontmatter(content) {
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

export function extractTags(content, frontmatter) {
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

export function extractLinks(content) {
  const clean = content.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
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

function baseName(rel) {
  const parts = String(rel).split('/')
  return parts[parts.length - 1].replace(/\.md$/i, '')
}

function dirName(rel) {
  const idx = String(rel).lastIndexOf('/')
  return idx < 0 ? '' : String(rel).slice(0, idx)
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
    const name = normalizeKey(baseName(n.path))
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
  const base = normalizeKey(baseName(key))
  if (index.byName.has(base) && index.byName.get(base).length === 1) return index.byName.get(base)[0]
  return null
}

function sanitizeName(name, fallback = '未命名笔记') {
  let n = String(name || '').trim().replace(/[\\/:*?"<>|\0]/g, '-').replace(/\s+/g, ' ')
  n = n.replace(/^\.+/, '').slice(0, 80)
  return n || fallback
}

export function notesFromDoc(doc) {
  const data = doc && typeof doc === 'object' ? doc : {}
  const notes = Array.isArray(data.notes) ? data.notes : []
  return notes
    .filter((n) => n && typeof n.path === 'string' && typeof n.content === 'string')
    .filter((n) => !n.path.split('/').some((part) => SKIP_PREFIXES.some((p) => part.startsWith(p))))
}

export function listNotes(doc) {
  const raw = notesFromDoc(doc)
  const notes = raw.map((n) => {
    const content = n.content
    const fm = parseFrontmatter(content)
    const tooLarge = content.length > MAX_NOTE_CHARS
    return {
      path: n.path,
      name: baseName(n.path),
      title: baseName(n.path),
      folder: dirName(n.path),
      mtime: Number(n.mtime) || Date.now(),
      size: content.length,
      content: tooLarge ? null : content,
      body: tooLarge ? null : fm.body,
      tags: extractTags(fm.body, fm.data),
      links: extractLinks(fm.body),
      frontmatter: fm.data,
    }
  })
  notes.sort((a, b) => a.path.localeCompare(b.path, 'zh'))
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
  return {
    root: '云端笔记库',
    notes,
    stats: {
      notes: notes.length,
      links: notes.reduce((sum, n) => sum + n.links.length, 0),
      unresolved: notes.reduce((sum, n) => sum + n.links.filter((l) => !l.resolvedPath).length, 0),
      tags: [...new Set(notes.flatMap((n) => n.tags))].length,
    },
  }
}

function uniquePath(existing, folder, name) {
  const cleanFolder = String(folder || '').split('/').map((s) => sanitizeName(s)).filter(Boolean).join('/')
  const base = sanitizeName(name).replace(/\.md$/i, '')
  let candidate = `${cleanFolder ? `${cleanFolder}/` : ''}${base}.md`
  let n = 2
  const taken = new Set(existing.map((note) => note.path.toLowerCase()))
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${cleanFolder ? `${cleanFolder}/` : ''}${base} ${n}.md`
    n += 1
    if (n > 500) break
  }
  return candidate
}

function persist(doc, notes) {
  doc.notes = notes
  return doc
}

export function readNote(doc, rel) {
  const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '')
  const found = notesFromDoc(doc).find((n) => n.path === clean)
  if (!found) throw Object.assign(new Error('笔记不存在'), { statusCode: 404 })
  const fm = parseFrontmatter(found.content)
  return { path: found.path, content: found.content, title: baseName(found.path), tags: extractTags(fm.body, fm.data) }
}

export function writeNote(doc, { rel, content, oldPath, folder, title }) {
  const notes = [...notesFromDoc(doc)]
  let cleanRel = String(rel || '').replace(/^\/+/, '')
  const lookup = String(oldPath || rel || '').replace(/^\/+/, '')
  const old = lookup ? notes.find((n) => n.path === lookup) : null
  if (!cleanRel) {
    cleanRel = uniquePath(notes.filter((n) => n !== old), folder, title || '未命名笔记')
  }
  if (!/\.md$/i.test(cleanRel)) throw Object.assign(new Error('仅支持 Markdown（.md）'), { statusCode: 400 })
  const conflict = notes.find((n) => n.path.toLowerCase() === cleanRel.toLowerCase() && n !== old)
  if (conflict) throw Object.assign(new Error('目标位置已有同名笔记，请换一个标题'), { statusCode: 400 })
  const at = Date.now()
  if (old) {
    old.content = String(content ?? '')
    old.mtime = at
    const oldTitle = baseName(old.path)
    const newTitle = baseName(cleanRel)
    old.path = cleanRel
    let rewritten = 0
    if (oldTitle !== newTitle) {
      const re = new RegExp(`(\\[\\[\\s*)${oldTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s*(?:[#|\\]]))`, 'gi')
      for (const n of notes) {
        if (n === old) continue
        const next = n.content.replace(re, `$1${newTitle}`)
        if (next !== n.content) {
          n.content = next
          n.mtime = at
          rewritten += 1
        }
      }
    }
    persist(doc, notes)
    return { path: cleanRel, rewrittenLinks: rewritten }
  }
  notes.push({ path: cleanRel, content: String(content ?? ''), mtime: at })
  persist(doc, notes)
  return { path: cleanRel, rewrittenLinks: 0 }
}

export function createNote(doc, { title, folder, content }) {
  const notes = [...notesFromDoc(doc)]
  const rel = uniquePath(notes, folder, title || '未命名笔记')
  const name = baseName(rel)
  const d = new Date()
  const localDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const body = content ?? `---\ntitle: ${name}\ncreated: ${localDate}\ntags: []\n---\n\n# ${name}\n\n`
  notes.push({ path: rel, content: body, mtime: Date.now() })
  persist(doc, notes)
  return { path: rel, content: body }
}

export function deleteNote(doc, rel) {
  const clean = String(rel || '').replace(/^\/+/, '')
  const notes = notesFromDoc(doc)
  const found = notes.find((n) => n.path === clean)
  if (!found) return { path: clean, trashed: false }
  persist(doc, notes.filter((n) => n !== found))
  if (!Array.isArray(doc.trash)) doc.trash = []
  doc.trash.push({ ...found, deletedAt: new Date().toISOString() })
  doc.trash = doc.trash.slice(-100)
  return { path: clean, trashed: true }
}

export function importNotes(doc, files) {
  const notes = [...notesFromDoc(doc)]
  const imported = []
  for (const item of Array.isArray(files) ? files : []) {
    const rawName = String(item.path || item.name || '导入笔记.md').split('/').pop()
    const name = sanitizeName(rawName)
    const folder = String(item.folder || '导入')
    const rel = uniquePath(notes, folder, name)
    notes.push({ path: rel, content: String(item.content ?? ''), mtime: Date.now() })
    imported.push(rel)
  }
  persist(doc, notes)
  return imported
}
