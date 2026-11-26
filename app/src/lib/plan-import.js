// 伴学计划导入协议：文件 / 粘贴文本 / 链接 → 可编辑候选 → 确认后写库。
// 文件只在浏览器本地解析；链接复用 /api/reader（服务端已有私网与重定向校验）。
import { parseDocumentFile } from './parse-file.js'

export const MAX_IMPORT_FILES = 8
export const MAX_IMPORT_LINKS = 5
export const MAX_IMPORT_CANDIDATES = 120
export const DEFAULT_LINK_TIMEOUT_MS = 15000
export const DEFAULT_LINK_BUDGET_MS = 30000

const SUPPORTED_TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'html', 'htm'])
const SUPPORTED_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp'])
const UNSUPPORTED_REASONS = {
  xls: '旧版 Excel（.xls）请另存为 CSV 或 PDF 后再导入',
  xlsx: 'XLSX 请导出为 CSV 或 PDF 后再导入',
  numbers: 'Numbers 请导出为 CSV 或 PDF 后再导入',
  doc: '旧版 Word（.doc）请另存为 DOCX 或 PDF 后再导入',
  ppt: '旧版 PowerPoint（.ppt）请另存为 PPTX 或 PDF 后再导入',
  key: 'Keynote 请导出为 PDF 或 PPTX 后再导入',
  pages: 'Pages 请导出为 PDF 或 DOCX 后再导入',
  rtf: 'RTF 请另存为 TXT、DOCX 或 PDF 后再导入',
  zip: '压缩包请先解压，再逐个导入其中的文件',
  rar: '压缩包请先解压，再逐个导入其中的文件',
  '7z': '压缩包请先解压，再逐个导入其中的文件',
}

const SUPPORT_LABEL = '支持 PDF/DOCX/PPTX/图片/TXT/MD/CSV/TSV/JSON/HTML'

function str(value, max = 200) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max)
}

function timeOf(value, fallback = '') {
  const m = String(value || '').match(/^(\d{1,2}):(\d{2})/)
  if (!m) return fallback
  const h = Math.min(23, Math.max(0, Number(m[1])))
  const min = Math.min(59, Math.max(0, Number(m[2])))
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

function dateOf(value) {
  const m = String(value || '').replace(/\//g, '-').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (!m) return ''
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
}

function weekdayOf(value) {
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(7, Math.max(1, n)) : 1
}

function fileExtension(name) {
  const base = String(name || '')
  const dot = base.lastIndexOf('.')
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : ''
}

// parseDocumentFile 对不认识的扩展名返回 null。这里在调用前给出可执行的下一步。
export function unsupportedFileReason(name, type = '') {
  const mime = String(type || '').toLowerCase()
  const ext = fileExtension(name)
  if (ext === 'pdf' || mime === 'application/pdf') return ''
  if (ext === 'docx' || mime.includes('wordprocessingml')) return ''
  if (ext === 'pptx' || mime.includes('presentationml')) return ''
  if (SUPPORTED_IMAGE_EXTS.has(ext) || ['image/png', 'image/jpeg', 'image/webp'].includes(mime)) return ''
  if (SUPPORTED_TEXT_EXTS.has(ext) || mime.startsWith('text/')) return ''
  if (!ext) return `无法判断文件类型；${SUPPORT_LABEL}`
  return UNSUPPORTED_REASONS[ext] || `.${ext} 暂不支持；${SUPPORT_LABEL}`
}

// 旧版严格格式继续保留：周几 08:00-09:40 课程 @地点 / 作业：… / 待办：…
export function parsePaste(text) {
  const items = []
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const course = line.match(/^(?:周([一二三四五六日天]))\s*(\d{1,2}:\d{2})\s*[-~—到]\s*(\d{1,2}:\d{2})\s+(.+?)(?:\s*[@＠]\s*(.+))?$/)
    if (course) {
      const wd = '一二三四五六日天'.indexOf(course[1]) + 1
      items.push({ kind: 'course', name: course[4].replace(/\s+@.*$/, '').trim(), weekday: wd > 0 ? wd : 1, start: course[2], end: course[3], location: (course[5] || '').trim() })
      continue
    }
    const assignment = line.match(/^(?:作业|任务)[:：]\s*(.+?)(?:\s*(?:截止|DDL|ddl)[:：]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}))?(?:\s*(?:课程)[:：]\s*(.+))?$/)
    if (assignment) {
      const due = (assignment[2] || '').replace(/\//g, '-')
      items.push({ kind: 'assignment', title: assignment[1].trim(), course: (assignment[3] || '').trim(), due: due ? due.split('-').map((p, i) => (i ? p.padStart(2, '0') : p)).join('-') : '' })
      continue
    }
    const todo = line.match(/^(?:待办|TODO|todo)[:：]\s*(.+)$/)
    if (todo) {
      items.push({ kind: 'todo', text: todo[1].trim() })
      continue
    }
    if (/^(?:周[一二三四五六日天])/.test(line)) {
      items.push({ kind: 'course', name: line.replace(/^周[一二三四五六日天]\s*/, ''), weekday: 1, start: '08:00', end: '09:40' })
    }
  }
  return items
}

export function parseLinkLines(input) {
  const rawList = Array.isArray(input) ? input : String(input || '').split(/[\s,，;；]+/)
  const urls = []
  const invalid = []
  const seen = new Set()
  for (const raw of rawList) {
    const value = str(raw, 600)
    if (!value) continue
    if (!/^https?:\/\//i.test(value)) {
      invalid.push(value.slice(0, 200))
      continue
    }
    if (seen.has(value)) continue
    seen.add(value)
    urls.push(value)
  }
  return { urls, invalid }
}

async function defaultReadLink(url) {
  const { readUrlApi } = await import('./api.js')
  return readUrlApi(url)
}

function withTimeout(promise, ms, message) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms))
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function linkSource(url, source = {}, error = '') {
  const text = str(source.text, 12000)
  return {
    id: `url_${url}`,
    type: 'url',
    url,
    finalUrl: str(source.finalUrl, 600) || url,
    title: str(source.title, 200),
    description: str(source.description, 600),
    siteName: str(source.siteName, 120),
    text,
    partial: !text,
    ...(error ? { error: str(error, 200) } : {}),
  }
}

// 收集一次导入的全部来源。文件失败、格式不支持不中断其它来源，而是放进 skipped 说明原因。
export async function collectImportSources({ files = [], text = '', urls = [] } = {}, options = {}) {
  const parseFile = options.parseFile || parseDocumentFile
  const readLink = options.readLink || defaultReadLink
  const linkTimeoutMs = Number(options.linkTimeoutMs) || DEFAULT_LINK_TIMEOUT_MS
  const linkBudgetMs = Number(options.linkBudgetMs) || DEFAULT_LINK_BUDGET_MS
  const sources = []
  const skipped = []

  const fileList = Array.isArray(files) ? files.filter(Boolean) : []
  if (fileList.length > MAX_IMPORT_FILES) {
    skipped.push({ name: `${fileList.length} 个文件`, reason: `单次最多导入 ${MAX_IMPORT_FILES} 个文件，超出的已忽略` })
  }
  for (const file of fileList.slice(0, MAX_IMPORT_FILES)) {
    const name = str(file?.name, 200) || '未命名文件'
    const reason = unsupportedFileReason(name, file?.type)
    if (reason) {
      skipped.push({ name, reason })
      continue
    }
    try {
      const parsed = await parseFile(file, { ocr: true })
      const content = str(parsed?.text, 300000)
      if (!content) {
        skipped.push({ name, reason: '没有从文件中识别出文字；请确认文件包含可读文本' })
        continue
      }
      sources.push({
        id: `file_${sources.length}`,
        type: 'file',
        name,
        text: content,
        kind: parsed?.kind || 'text',
        pages: parsed?.pages,
        ocr: parsed?.ocr === true,
        truncated: parsed?.truncated === true,
      })
    } catch (error) {
      skipped.push({ name, reason: str(error?.message || '文件解析失败', 300) })
    }
  }

  const pasted = str(text, 300000)
  if (pasted) sources.push({ id: `text_${sources.length}`, type: 'text', name: '粘贴文本', text: pasted })

  const links = parseLinkLines(urls)
  for (const invalid of links.invalid.slice(0, MAX_IMPORT_LINKS)) {
    skipped.push({ name: invalid, reason: '不是有效的 HTTP(S) 链接' })
  }
  if (links.urls.length > MAX_IMPORT_LINKS) {
    skipped.push({ name: `${links.urls.length} 条链接`, reason: `单次最多读取 ${MAX_IMPORT_LINKS} 条链接，超出的已忽略` })
  }
  const startedAt = Date.now()
  for (const url of links.urls.slice(0, MAX_IMPORT_LINKS)) {
    const remaining = linkBudgetMs - (Date.now() - startedAt)
    if (remaining <= 0) {
      sources.push(linkSource(url, {}, '链接读取超出本次总时限'))
      continue
    }
    try {
      const data = await withTimeout(readLink(url), Math.min(linkTimeoutMs, remaining), '链接读取超时')
      sources.push(linkSource(url, data?.source || {}))
    } catch (error) {
      sources.push(linkSource(url, {}, str(error?.message || '链接读取失败', 200)))
    }
  }

  return { sources, skipped }
}

const AI_SYSTEM_PROMPT = [
  '你把用户的课表、作业文本或网页内容解析成结构化条目。只输出 JSON，不要解释。',
  '格式：{"items":[{"kind":"course","name":"","weekday":1,"start":"08:00","end":"09:40","teacher":"","location":"","weeks":""},{"kind":"assignment","title":"","course":"","due":"YYYY-MM-DD","note":"","sourceUrl":""},{"kind":"todo","text":"","due":"","sourceUrl":""}]}',
  'weekday 用 1-7 表示周一到周日；无法确定的字段留空字符串。',
  '禁止编造：只提取原文中明确出现的信息；看不清或没有依据的字段一律留空。',
  '只有来源本身是链接时才填 sourceUrl，且必须原样使用题目给出的链接；文本或文件来源留空。',
].join('\n')

function aiInput(source, text) {
  const parts = []
  if (source?.type === 'url') parts.push(`来源链接：${source.finalUrl || source.url || ''}`)
  if (source?.title) parts.push(`页面标题：${source.title}`)
  if (source?.name && source.type !== 'text') parts.push(`来源文件：${source.name}`)
  if (text) {
    parts.push(`内容：\n${text.slice(0, 6000)}`)
  } else {
    parts.push('内容：（只能读取到标题与链接，正文无法获取）')
    parts.push('请只根据标题生成一条最克制的待办或作业；没有把握的字段留空，不要编造。')
  }
  return parts.join('\n')
}

function normalizeAiItem(raw, defaultSourceUrl = '') {
  if (!raw || typeof raw !== 'object') return null
  const kind = String(raw.kind || '').toLowerCase()
  // 文件与粘贴文本没有来源链接；即使模型返回 URL 也不写入，避免编造。
  const sourceUrl = defaultSourceUrl ? (str(raw.sourceUrl || raw.source_url, 600) || defaultSourceUrl) : ''
  const withSource = sourceUrl ? { sourceUrl } : {}
  if (kind === 'course') {
    const name = str(raw.name || raw.title, 160)
    if (!name) return null
    return {
      kind: 'course',
      name,
      weekday: weekdayOf(raw.weekday),
      start: timeOf(raw.start, '08:00'),
      end: timeOf(raw.end, '09:40'),
      teacher: str(raw.teacher, 60),
      location: str(raw.location, 60),
      weeks: str(raw.weeks, 60),
      ...withSource,
    }
  }
  if (kind === 'assignment') {
    const title = str(raw.title || raw.name, 300)
    if (!title) return null
    return {
      kind: 'assignment',
      title,
      course: str(raw.course, 80),
      due: dateOf(raw.due),
      note: str(raw.note ?? raw.notes, 600),
      ...withSource,
    }
  }
  if (kind === 'todo') {
    const value = str(raw.text || raw.title, 300)
    if (!value) return null
    return { kind: 'todo', text: value, due: dateOf(raw.due), ...withSource }
  }
  return null
}

function hostLabel(url) {
  try {
    const parsed = new URL(url)
    const last = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean).pop() || ''
    let label = last
    try { label = decodeURIComponent(last) } catch { /* keep raw */ }
    return str(label.replace(/[-_]+/g, ' '), 120) || parsed.hostname
  } catch {
    return '链接资料'
  }
}

export function degradeLinkCandidate(link, options = {}) {
  const url = str(link?.finalUrl || link?.url, 600)
  const title = str(link?.title, 200) || hostLabel(url)
  return { kind: 'todo', text: title, sourceUrl: url, partial: options.partial !== false }
}

// 单个来源 → 候选条目。先用本地严格格式，再可选调用模型（模型不可用/失败时保留本地结果）。
export async function extractCandidates(source, { useAI = false, aiJson } = {}) {
  const text = String(source?.text || '').trim()
  const sourceUrl = source?.type === 'url' ? str(source.finalUrl || source.url, 600) : ''
  const withSource = sourceUrl ? { sourceUrl } : {}
  let items = parsePaste(text).map((item) => ({ ...item, ...withSource }))

  if (useAI && typeof aiJson === 'function' && (text || source?.title || sourceUrl)) {
    try {
      const data = await aiJson({
        system: AI_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: aiInput(source, text) }],
        temperature: 0.1,
        maxTokens: 2000,
      })
      const parsed = Array.isArray(data?.json?.items)
        ? data.json.items.map((item) => normalizeAiItem(item, sourceUrl)).filter(Boolean)
        : []
      if (parsed.length) items = parsed
    } catch {
      // 模型失败不影响导入；保留本地严格格式的结果。
    }
  }

  if (!items.length && source?.type === 'url') {
    items = [degradeLinkCandidate(source, { partial: !text })]
  }
  return items
}

function candidateTitle(item) {
  if (item.kind === 'course') return item.name
  if (item.kind === 'assignment') return item.title
  return item.text
}

// 按 kind + sourceUrl + title 去重，最多 120 条。
export function mergeCandidates(list) {
  const merged = []
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue
    const kind = String(item.kind || '').toLowerCase()
    if (!['course', 'assignment', 'todo'].includes(kind)) continue
    const title = str(candidateTitle({ ...item, kind }), 300)
    if (!title) continue
    const key = `${kind}\u0000${str(item.sourceUrl, 600).toLowerCase()}\u0000${title.toLowerCase().replace(/\s+/g, ' ')}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ ...item, kind })
    if (merged.length >= MAX_IMPORT_CANDIDATES) break
  }
  return merged
}