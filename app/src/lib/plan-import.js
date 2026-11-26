// 伴学计划导入协议：文件 / 粘贴文本 / 链接 → 可编辑候选 → 确认后写库。
// 文件只在浏览器本地解析；链接复用 /api/reader（服务端已有私网与重定向校验）。
import { parseDocumentFile } from './parse-file.js'

export const MAX_IMPORT_FILES = 8
export const MAX_IMPORT_LINKS = 5
export const MAX_IMPORT_CANDIDATES = 120
export const DEFAULT_LINK_TIMEOUT_MS = 15000
export const DEFAULT_LINK_BUDGET_MS = 30000

const SUPPORTED_TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'html', 'htm', 'srt', 'vtt'])
const SUPPORTED_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'])
const MEDIA_EXTS = new Set([
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma',
  'mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'flv',
])
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'gz', 'gzip', 'bz2', 'xz', 'tar', 'tgz'])
const UNSUPPORTED_REASONS = {
  xls: '旧版 Excel（.xls）无法在浏览器直接解析；已保留文件引用，可另存为 XLSX/CSV/PDF 后重新导入',
  xlsx: 'XLSX 会在浏览器本地解析；若表格损坏或加密，可导出为 CSV/PDF 后重新导入',
  numbers: 'Numbers 无法在浏览器直接解析；已保留文件引用，可让 AI 依据文件名推断，或导出为 CSV/PDF 后重新导入',
  doc: '旧版 Word（.doc）无法在浏览器直接解析；已保留文件引用，可让 AI 依据文件名推断，或另存为 DOCX/PDF 后重新导入',
  ppt: '旧版 PowerPoint（.ppt）无法在浏览器直接解析；已保留文件引用，可让 AI 依据文件名推断，或另存为 PPTX/PDF 后重新导入',
  key: 'Keynote 无法在浏览器直接解析；已保留文件引用，可让 AI 依据文件名推断，或导出为 PDF/PPTX 后重新导入',
  pages: 'Pages 无法在浏览器直接解析；已保留文件引用，可让 AI 依据文件名推断，或导出为 PDF/DOCX 后重新导入',
  rtf: 'RTF 无法在浏览器直接解析；已保留文件引用，可让 AI 依据文件名推断，或另存为 TXT/DOCX/PDF 后重新导入',
  zip: '压缩包会先列出内容；请解压后逐个导入其中的文件',
  rar: '压缩包无法直接解析；已保留文件引用，请解压后逐个导入其中的文件',
  '7z': '压缩包无法直接解析；已保留文件引用，请解压后逐个导入其中的文件',
  epub: 'EPUB 会在浏览器本地解析；若解析失败，可导出为 PDF/TXT 后重新导入',
  mp3: '本地音频无法直接转写；可导入字幕/转写文本，或配置语音转写后使用',
  wav: '本地音频无法直接转写；可导入字幕/转写文本，或配置语音转写后使用',
  m4a: '本地音频无法直接转写；可导入字幕/转写文本，或配置语音转写后使用',
  mp4: '本地视频无法直接转写；可导入字幕/转写文本（.srt/.vtt）后生成时间轴',
  mov: '本地视频无法直接转写；可导入字幕/转写文本（.srt/.vtt）后生成时间轴',
  webm: '本地视频无法直接转写；可导入字幕/转写文本（.srt/.vtt）后生成时间轴',
}

const SUPPORT_LABEL = '支持 PDF/DOCX/PPTX/EPUB/XLSX/CSV/图片/TXT/MD/SRT/VTT/ZIP/音视频'

function fileHint(name, type = '') {
  const ext = fileExtension(name)
  if (ext === 'xlsx') return UNSUPPORTED_REASONS.xlsx
  if (['pdf', 'docx', 'pptx', 'epub'].includes(ext) || SUPPORTED_TEXT_EXTS.has(ext) || SUPPORTED_IMAGE_EXTS.has(ext)) {
    return '没有从文件中识别出可读文字；请确认文件不是空白、加密或只有图片'
  }
  if (MEDIA_EXTS.has(ext)) return '已读取媒体元数据，但未转写；可粘贴字幕/转写文本或仅生成待办'
  if (ARCHIVE_EXTS.has(ext)) return UNSUPPORTED_REASONS[ext] || '压缩包只列出内容，请解压后逐个导入'
  if (!ext && !String(type || '').trim()) return '无法判断文件类型；已保留文件引用，可让 AI 依据文件名推断'
  if (UNSUPPORTED_REASONS[ext]) return UNSUPPORTED_REASONS[ext]
  return ext
    ? `.${ext} 未直接支持；已尝试按文本读取，仍读不出内容时保留文件引用交给 AI 推断`
    : `无法判断文件类型；已尝试按文本读取，仍读不出内容时保留文件引用交给 AI 推断`
}

function urlKey(url) {
  const value = String(url || '').trim()
  if (!value) return ''
  const youtube = value.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{6,20})/i)
  if (youtube) return `youtube:${youtube[1].toLowerCase()}`
  const bilibili = value.match(/\/video\/(BV[0-9A-Za-z]+)/) || value.match(/[?&]bvid=(BV[0-9A-Za-z]+)/i)
  if (bilibili) return `bilibili:${bilibili[1].toLowerCase()}`
  try {
    const parsed = new URL(value)
    parsed.hash = ''
    return parsed.toString().replace(/\/+$/, '').toLowerCase()
  } catch {
    return value.replace(/\/+$/, '').toLowerCase()
  }
}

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

// parseDocumentFile 对不认识的扩展名会先尝试文本读取，失败时返回 null。
// 这个函数只提供可执行提示；collectImportSources 不再据此跳过文件。
export function unsupportedFileReason(name, type = '') {
  const mime = String(type || '').toLowerCase()
  const ext = fileExtension(name)
  if (ext === 'pdf' || mime === 'application/pdf') return ''
  if (ext === 'docx' || mime.includes('wordprocessingml')) return ''
  if (ext === 'pptx' || mime.includes('presentationml')) return ''
  if (ext === 'epub' || mime === 'application/epub+zip') return ''
  if (ext === 'xlsx' || mime.includes('spreadsheetml')) return UNSUPPORTED_REASONS.xlsx
  if (ext === 'zip' || ARCHIVE_EXTS.has(ext)) return UNSUPPORTED_REASONS[ext] || UNSUPPORTED_REASONS.zip
  if (MEDIA_EXTS.has(ext) || mime.startsWith('audio/') || mime.startsWith('video/')) return UNSUPPORTED_REASONS[ext] || '本地音视频无法直接转写；可导入字幕/转写文本'
  if (SUPPORTED_TEXT_EXTS.has(ext) || mime.startsWith('text/')) return ''
  if (SUPPORTED_IMAGE_EXTS.has(ext) || ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'].includes(mime)) return ''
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
    const key = urlKey(value)
    if (seen.has(key)) continue
    seen.add(key)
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
  const text = str(source.text, 200000)
  const media = source.media && typeof source.media === 'object' ? source.media : null
  const degraded = media ? media.transcriptAvailable !== true : !text
  return {
    id: `url_${url}`,
    type: 'url',
    sourceType: 'url',
    url,
    finalUrl: str(source.finalUrl, 600) || url,
    title: str(source.title, 200),
    description: str(source.description, 1200),
    siteName: str(source.siteName, 120),
    text,
    media,
    partial: !text && !media,
    status: error ? 'failed' : degraded ? 'degraded' : 'success',
    statusReason: error || (degraded ? (media?.transcriptNotice || '只能读取到标题/简介，未能获取正文或字幕') : ''),
    ...(error ? { error: str(error, 200) } : {}),
  }
}

function fileSource(file, parsed, { content = '', error = '' } = {}) {
  const name = str(file?.name, 200) || '未命名文件'
  const kind = parsed?.kind || (content ? 'text' : 'unknown')
  const degradedKind = ['zip', 'audio', 'video'].includes(kind)
  return {
    id: `file_${name}`,
    type: 'file',
    sourceType: 'file',
    name,
    mime: str(file?.type, 120),
    text: content,
    kind,
    pages: parsed?.pages,
    ocr: parsed?.ocr === true,
    truncated: parsed?.truncated === true,
    textFallback: parsed?.textFallback === true,
    media: parsed?.media && typeof parsed.media === 'object' ? parsed.media : null,
    archiveEntries: Array.isArray(parsed?.archiveEntries) ? parsed.archiveEntries.slice(0, 200) : undefined,
    partial: !content || degradedKind,
    status: error ? 'failed' : !content ? 'degraded' : degradedKind ? 'degraded' : 'success',
    statusReason: error || (!content ? fileHint(name, file?.type) : degradedKind
      ? (parsed?.warnings?.[0] || (kind === 'zip' ? '压缩包只列出内容，请解压后逐个导入' : '本地音视频未转写，需要字幕或转写文本'))
      : ''),
    hint: fileHint(name, file?.type),
    ...(error ? { error: str(error, 300) } : {}),
  }
}

// 收集一次导入的全部来源。不支持或无法解析的文件不再直接跳过：会保留为
// partial 文件来源，由 extractCandidates 生成一条可编辑的待办候选。真正
// 丢弃（数量超限、链接无效/重复）都会写入 skipped 并说明原因。
export async function collectImportSources({ files = [], text = '', urls = [], existingUrls = [] } = {}, options = {}) {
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
    try {
      const parsed = await parseFile(file, { ocr: true })
      const content = str(parsed?.text, 300000)
      sources.push(fileSource(file, parsed, { content }))
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      // 解析失败也保留文件名与可执行提示，用户仍可把它作为一条待办导入。
      sources.push(fileSource(file, null, { error: str(error?.message || '文件解析失败', 300) }))
    }
  }

  const pasted = str(text, 300000)
  if (pasted) sources.push({ id: `text_${sources.length}`, type: 'text', sourceType: 'text', name: '粘贴文本', text: pasted })

  const links = parseLinkLines(urls)
  for (const invalid of links.invalid.slice(0, MAX_IMPORT_LINKS)) {
    skipped.push({ name: invalid, reason: '不是有效的 HTTP(S) 链接' })
  }
  if (links.urls.length > MAX_IMPORT_LINKS) {
    skipped.push({ name: `${links.urls.length} 条链接`, reason: `单次最多读取 ${MAX_IMPORT_LINKS} 条链接，超出的已忽略` })
  }
  const seenUrls = new Set(
    (Array.isArray(existingUrls) && existingUrls.length ? existingUrls : options.existingUrls || [])
      .map(urlKey)
      .filter(Boolean),
  )
  const startedAt = Date.now()
  for (const url of links.urls.slice(0, MAX_IMPORT_LINKS)) {
    const key = urlKey(url)
    if (key && seenUrls.has(key)) {
      skipped.push({ name: url, reason: '该链接已导入过，已跳过重复项' })
      continue
    }
    if (key) seenUrls.add(key)
    const remaining = linkBudgetMs - (Date.now() - startedAt)
    if (remaining <= 0) {
      sources.push(linkSource(url, {}, '链接读取超出本次总时限'))
      continue
    }
    try {
      const data = await withTimeout(readLink(url), Math.min(linkTimeoutMs, remaining), '链接读取超时')
      sources.push(linkSource(url, { ...(data?.source || {}), media: data?.media || null }))
    } catch (error) {
      sources.push(linkSource(url, {}, str(error?.message || '链接读取失败', 200)))
    }
  }

  return { sources, skipped }
}

const AI_SYSTEM_PROMPT = [
  '你把用户的课表、作业文本、网页内容或文件名解析成结构化条目。只输出 JSON，不要解释。',
  '格式：{"items":[{"kind":"course","name":"","weekday":1,"start":"08:00","end":"09:40","teacher":"","location":"","weeks":""},{"kind":"assignment","title":"","course":"","due":"YYYY-MM-DD","note":"","sourceUrl":""},{"kind":"todo","text":"","due":"","sourceUrl":""}]}',
  'weekday 用 1-7 表示周一到周日；无法确定的字段留空字符串。',
  '禁止编造：只提取原文中明确出现的信息；看不清或没有依据的字段一律留空。',
  '文件名、MIME、网页标题只是线索：可以据此推断条目主题，但日期、课程、教师、地点没有正文依据时必须留空。',
  '若只能读取到文件名/标题/链接而没有正文，输出一条最克制的 todo，在 text 中保留文件名或标题；不要编造日期与课程。',
  '只有来源本身是链接时才填 sourceUrl，且必须原样使用题目给出的链接；文本或文件来源留空。',
].join('\n')

function aiInput(source, text) {
  const parts = []
  if (source?.type === 'url') parts.push(`来源链接：${source.finalUrl || source.url || ''}`)
  if (source?.title) parts.push(`页面标题：${source.title}`)
  if (source?.name && source.type !== 'text') {
    parts.push(`来源文件：${source.name}${source.mime ? `（${source.mime}）` : ''}`)
  }
  if (source?.hint && !text) parts.push(`解析提示：${source.hint}`)
  if (source?.error) parts.push(`解析错误：${source.error}`)
  if (text) {
    parts.push(`内容：\n${text.slice(0, 6000)}`)
  } else if (source?.type === 'file') {
    parts.push('内容：（无法读取文件正文，只能根据文件名与类型推断）')
    parts.push('请只生成一条最克制的待办，text 中保留文件名；没有正文依据就不要填写日期、课程、教师或地点。')
  } else {
    parts.push('内容：（只能读取到标题与链接，正文无法获取）')
    parts.push('请只根据标题生成一条最克制的待办或作业；没有把握的字段留空，不要编造。')
  }
  return parts.join('\n')
}

function normalizeAiItem(raw, defaults = {}) {
  if (!raw || typeof raw !== 'object') return null
  const kind = String(raw.kind || '').toLowerCase()
  // 没有正文依据时只接受一条最克制的待办；课程/作业的日期与时间无法核实，
  // 不允许由模型补全，避免把文件名或标题编造成课表。
  if (defaults.partial && kind !== 'todo') return null
  // 文件与粘贴文本没有来源链接；即使模型返回 URL 也不写入，避免编造。
  const sourceUrl = defaults.sourceUrl ? (str(raw.sourceUrl || raw.source_url, 600) || defaults.sourceUrl) : ''
  const withSource = {
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(defaults.sourceName ? { sourceName: defaults.sourceName } : {}),
    ...(defaults.partial ? { partial: true } : {}),
  }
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
    return {
      kind: 'todo',
      text: value,
      ...(defaults.partial ? {} : { due: dateOf(raw.due) }),
      ...withSource,
    }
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
  return { kind: 'todo', text: title, sourceUrl: url, sourceType: 'url', partial: options.partial !== false }
}

// 二进制或无法读取的文件不丢弃：生成一条带文件名的待办，保留来源引用。
export function degradeFileCandidate(file) {
  const name = str(file?.name, 200) || '未命名文件'
  return {
    kind: 'todo',
    text: `查看「${name}」并补充作业/待办`,
    sourceName: name,
    sourceType: 'file',
    partial: true,
    ...(file?.hint ? { hint: str(file.hint, 300) } : {}),
    ...(file?.error ? { error: str(file.error, 300) } : {}),
  }
}

function degradeTextCandidate(source) {
  const firstLine = String(source?.text || '').split('\n').map((line) => line.trim()).find(Boolean)
  return { kind: 'todo', text: str(firstLine || '整理导入的文本', 300), sourceType: 'text' }
}

// ---------------------------------------------------------------------------
// 视频伴学：字幕 → 摘要 / 章节 / 检查点 / 问题 / 计划任务。
// 时间戳只在有真实字幕时出现；没有字幕时明确降级为基于标题与简介的框架。
// ---------------------------------------------------------------------------

export function secondsToTime(value, forceHours = false) {
  const total = Math.max(0, Math.floor(Number(value) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h || forceHours ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

function timeToSeconds(value) {
  const match = String(value || '').trim().match(/^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})$/)
  if (!match) return null
  const hours = match[1] ? Number(match[1]) : 0
  return hours * 3600 + Number(match[2]) * 60 + Number(match[3])
}

function transcriptLines(source) {
  const media = source?.media || {}
  const direct = Array.isArray(media.transcriptLines) ? media.transcriptLines : []
  if (direct.length) {
    return direct.map((line) => ({
      start: Math.max(0, Math.floor(Number(line?.start) || 0)),
      text: str(line?.text, 500),
    })).filter((line) => line.text).slice(0, 4000)
  }
  const lines = []
  for (const raw of String(source?.text || '').split('\n')) {
    const match = raw.trim().match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.+)$/)
    if (!match) continue
    const start = timeToSeconds(match[1])
    const text = str(match[2], 500)
    if (start != null && text) lines.push({ start, text })
    if (lines.length >= 4000) break
  }
  return lines
}

function videoKind(source) {
  const media = source?.media
  if (!media || !media.platform) return null
  return media
}

function localVideoChapters(lines, media) {
  if (!lines.length) return []
  const count = Math.min(8, Math.max(3, Math.ceil(lines.length / 18)))
  const size = Math.ceil(lines.length / count)
  const chapters = []
  for (let index = 0; index < lines.length; index += size) {
    const segment = lines.slice(index, index + size)
    if (!segment.length) continue
    const title = str(segment[0].text.replace(/[。！？!?].*$/, ''), 50) || `片段 ${chapters.length + 1}`
    chapters.push({ title, start: secondsToTime(segment[0].start) })
    if (chapters.length >= count) break
  }
  return chapters
}

function localVideoQuestions(title, media) {
  const name = str(title || media?.title || '这个视频', 80)
  return [
    `《${name}》要解决的核心问题是什么？先用一句话说出来，再补充依据。`,
    '视频里最关键的一个结论或方法是什么？请用自己的话复述，不要照抄标题。',
    '哪个例子、步骤或前提最容易被忽略？为什么它重要？',
    '如果只能把一件事用到自己的学习里，你会选哪一件？下一步怎么做？',
  ]
}

export function localVideoPlan(source, lines = transcriptLines(source)) {
  const media = source?.media || {}
  const title = str(media.title || source?.title || '视频资料', 200)
  const description = str(media.description || source?.description, 1200)
  const questions = localVideoQuestions(title, media)
  const chapters = localVideoChapters(lines, media)
  const checkpoints = chapters.length
    ? chapters.slice(0, 6).map((chapter) => ({
      ...(chapter.start ? { time: chapter.start } : {}),
      question: `在${chapter.start ? ` ${chapter.start} ` : ''}「${chapter.title}」这一段，讲师的关键结论是什么？用自己的话复述，并举一个例子。`,
    }))
    : questions.slice(0, 4).map((question) => ({ question }))
  const summary = description
    ? `${description}${lines.length ? `\n\n已读取 ${lines.length} 条字幕，可生成带时间戳的章节与检查点。` : '\n\n未读取到字幕，以下框架不包含时间戳。'}`
    : (lines.length
      ? `已读取 ${lines.length} 条字幕。视频围绕「${title}」展开；先看章节定位，再用检查点确认自己真的理解。`
      : `只获取到标题与作者，没有可读字幕。以下是基于标题的伴学框架，不包含任何时间戳；可以粘贴字幕或转写文本后再生成时间轴笔记。`)
  return {
    title,
    platform: media.platform || '',
    videoId: str(media.videoId, 80),
    sourceUrl: str(source?.finalUrl || source?.url, 600),
    duration: media.durationSeconds ? secondsToTime(media.durationSeconds, media.durationSeconds >= 3600) : '',
    transcriptAvailable: lines.length > 0,
    transcriptNotice: media.transcriptNotice || (lines.length ? '' : '未读取到字幕；时间轴和章节时间戳暂不生成'),
    summary,
    chapters,
    checkpoints,
    questions,
  }
}

const VIDEO_SYSTEM_PROMPT = [
  '你把视频的标题、简介和字幕整理成伴学计划。只输出 JSON，不要解释。',
  '格式：{"summary":"","chapters":[{"title":"","start":"mm:ss"}],"checkpoints":[{"time":"mm:ss","question":""}],"questions":[""]}',
  '禁止编造：只能使用给定的标题、简介与字幕；不要补充视频里没有出现的日期、课程、教师、地点或事实。',
  '没有字幕时，chapters 与 checkpoints 不得出现 start/time 字段；摘要必须说明只能依据标题与简介。',
  '有字幕时，章节与检查点的时间必须来自字幕时间戳；questions 给 3–5 个能检验理解的问题。',
].join('\n')

function normalizeCheckedTime(value, media, hasTranscript, lineStarts) {
  if (!hasTranscript) return ''
  const seconds = timeToSeconds(value)
  if (seconds == null) return ''
  const duration = Number(media?.durationSeconds) || 0
  if (duration && seconds > duration + 5) return ''
  // 只接受能落到真实字幕行附近的时间戳，避免模型补出看似合理但不存在的时间点。
  if (lineStarts?.length && !lineStarts.some((start) => Math.abs(start - seconds) <= 2)) return ''
  return secondsToTime(seconds)
}

function normalizeVideoPlan(raw, source, lines) {
  const media = source?.media || {}
  const hasTranscript = lines.length > 0
  const lineStarts = lines.map((line) => line.start)
  const fallback = localVideoPlan(source, lines)
  const value = raw && typeof raw === 'object' ? raw : {}
  const summary = str(value.summary || value.abstract, 1600) || fallback.summary
  const chapters = (Array.isArray(value.chapters) ? value.chapters : [])
    .map((chapter) => ({
      title: str(chapter?.title || chapter?.name, 120),
      start: normalizeCheckedTime(chapter?.start ?? chapter?.time, media, hasTranscript, lineStarts),
    }))
    .filter((chapter) => chapter.title)
    .slice(0, 12)
  const checkpoints = (Array.isArray(value.checkpoints) ? value.checkpoints : [])
    .map((checkpoint) => ({
      time: normalizeCheckedTime(checkpoint?.time ?? checkpoint?.start, media, hasTranscript, lineStarts),
      question: str(checkpoint?.question || checkpoint?.text, 400),
    }))
    .filter((checkpoint) => checkpoint.question)
    .slice(0, 10)
  const questions = (Array.isArray(value.questions) ? value.questions : [])
    .map((question) => str(question, 400))
    .filter(Boolean)
    .slice(0, 5)
  return {
    ...fallback,
    summary,
    chapters: chapters.length ? chapters : fallback.chapters,
    checkpoints: checkpoints.length ? checkpoints : fallback.checkpoints,
    questions: questions.length >= 3 ? questions : fallback.questions.slice(0, 4),
  }
}

function videoAiInput(source, lines) {
  const media = source?.media || {}
  const parts = [
    `平台：${media.platform || '网页'}`,
    `标题：${str(media.title || source?.title, 200) || '未知'}`,
    media.author ? `作者：${str(media.author, 120)}` : '',
    media.durationSeconds ? `时长：${secondsToTime(media.durationSeconds, media.durationSeconds >= 3600)}` : '',
    media.description ? `简介：\n${str(media.description, 2000)}` : '',
    media.pages?.length > 1 ? `分P：${media.pages.slice(0, 10).map((page) => `${page.page}. ${page.title}`).join('；')}` : '',
  ].filter(Boolean)
  if (lines.length) {
    parts.push(`字幕（带真实时间戳，最多 12000 字）：\n${lines.slice(0, 4000).map((line) => `[${secondsToTime(line.start)}] ${line.text}`).join('\n').slice(0, 12000)}`)
  } else {
    parts.push('字幕：（没有获取到字幕；不要生成任何时间戳）')
  }
  return parts.join('\n')
}

export async function buildVideoStudyPlan(source, { useAI = false, aiJson } = {}) {
  const media = videoKind(source)
  if (!media) return null
  const lines = transcriptLines(source)
  let plan = localVideoPlan(source, lines)
  if (useAI && typeof aiJson === 'function') {
    try {
      const data = await aiJson({
        system: VIDEO_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: videoAiInput(source, lines) }],
        temperature: 0.2,
        maxTokens: 1800,
      })
      plan = normalizeVideoPlan(data?.json, source, lines)
    } catch {
      // 模型失败时保留本地规则生成的框架，不静默丢掉视频。
    }
  }
  const title = str(plan.title || media.title, 160) || '视频资料'
  const sourceUrl = str(plan.sourceUrl || media.canonicalUrl, 600)
  const tasks = [
    {
      kind: 'todo',
      text: `观看《${title}》并完成伴学检查点`,
      sourceUrl,
      note: plan.transcriptAvailable ? '已读取字幕，可按章节时间戳定位。' : '未读取到字幕，先看简介框架或粘贴字幕。',
    },
    plan.transcriptAvailable
      ? { kind: 'todo', text: `复述《${title}》的关键章节并回答 ${plan.questions.length} 个伴学问题`, sourceUrl }
      : { kind: 'todo', text: `为《${title}》粘贴字幕或转写文本，再生成时间轴笔记`, sourceUrl },
  ].map((item) => ({ ...item, sourceType: 'url', sourceName: title }))
  return { plan, tasks }
}

export function buildVideoNoteMarkdown(plan, importedAt = new Date()) {
  const date = importedAt instanceof Date ? importedAt : new Date(importedAt)
  const imported = (Number.isFinite(date.getTime()) ? date : new Date()).toISOString().slice(0, 10)
  const source = str(plan?.sourceUrl, 600)
  const title = (str(plan?.title, 160) || '视频伴学').replace(/[\r\n]+/g, ' ')
  const chapterLines = (plan?.chapters || []).map((chapter) => `- ${chapter.start ? `[${chapter.start}] ` : ''}${chapter.title}`)
  const checkpointLines = (plan?.checkpoints || []).map((checkpoint) => `- ${checkpoint.time ? `[${checkpoint.time}] ` : ''}${checkpoint.question}`)
  const questionLines = (plan?.questions || []).map((question, index) => `${index + 1}. ${question}`)
  return [
    '---',
    `title: "${title.replace(/"/g, '\\"')}"`,
    `source: "${source}"`,
    `platform: ${plan?.platform || 'web'}`,
    plan?.videoId ? `videoId: "${plan.videoId}"` : '',
    plan?.duration ? `duration: "${plan.duration}"` : '',
    `transcript: ${plan?.transcriptAvailable ? 'true' : 'false'}`,
    `imported: ${imported}`,
    'tags: [视频, 伴学, 导入]',
    '---',
    '',
    `# ${title}`,
    '',
    source ? `> 来源：${source}` : '',
    plan?.platform || plan?.duration ? `> 平台：${plan.platform || '网页'}${plan.duration ? ` · 时长 ${plan.duration}` : ''}` : '',
    plan?.transcriptAvailable ? '> 已读取字幕，时间戳来自原字幕。' : '> 未读取到字幕：以下内容不含时间戳，仅基于标题、简介或手动补充。',
    '',
    '## 摘要',
    plan?.summary || '暂无摘要。',
    '',
    '## 章节',
    chapterLines.length ? chapterLines.join('\n') : '暂无章节（没有字幕时不会伪造时间轴）。',
    '',
    '## 检查点',
    checkpointLines.length ? checkpointLines.join('\n') : '暂无检查点。',
    '',
    '## 伴学问题',
    questionLines.length ? questionLines.join('\n') : '暂无问题。',
    '',
    '## 时间轴笔记',
    '- [ ] 在关键位置写一句自己的话；保存时会生成独立的时间戳笔记。',
    '',
  ].filter((line, index, all) => line !== '' || (all[index - 1] !== '' && index < all.length - 1)).join('\n')
}

export function parseVideoNoteContent(content, fallbackTitle = '') {
  const body = String(content || '')
  const meta = {}
  const front = body.match(/^---\n([\s\S]*?)\n---/)
  if (front) {
    for (const line of front[1].split('\n')) {
      const match = line.match(/^([A-Za-z_-]+):\s*(.*)$/)
      if (match) meta[match[1]] = match[2].replace(/^"|"$/g, '').replace(/\\"/g, '"')
    }
  }
  const section = (name) => {
    const match = body.match(new RegExp(`## ${name}\\s*\\n([\\s\\S]*?)(?:\\n## |$)`))
    return match ? match[1].trim() : ''
  }
  const lines = (name) => section(name).split('\n').map((line) => line.trim()).filter((line) => line.startsWith('- ') || /^\d+\.\s/.test(line))
  const parseTimeTitle = (line) => {
    const match = line.replace(/^[-*]\s*/, '').match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.+)$/)
    if (match) return { time: match[1], start: match[1], title: match[2], text: match[2] }
    return { title: line.replace(/^[-*]\s*/, ''), text: line.replace(/^[-*]\s*/, '') }
  }
  const title = str(meta.title || body.match(/^#\s+(.+)$/m)?.[1] || fallbackTitle, 160)
  return {
    title,
    sourceUrl: str(meta.source, 600),
    platform: str(meta.platform, 40),
    videoId: str(meta.videoId, 80),
    duration: str(meta.duration, 20),
    transcriptAvailable: meta.transcript === 'true',
    summary: section('摘要'),
    chapters: lines('章节').map(parseTimeTitle).slice(0, 12),
    checkpoints: lines('检查点').map((line) => {
      const item = parseTimeTitle(line)
      return { ...item, question: item.text }
    }).slice(0, 10),
    questions: lines('伴学问题').map((line) => line.replace(/^\d+[.、]\s*/, '')).slice(0, 5),
    content: body,
  }
}

export function collectImportedVideos(notes = []) {
  const seen = new Set()
  const videos = []
  for (const note of Array.isArray(notes) ? notes : []) {
    const content = String(note?.content ?? note?.body ?? '')
    if (!content || !/^---\n[\s\S]*?\n---/.test(content)) continue
    if (!/^platform:/m.test(content) && !/^source:/m.test(content)) continue
    const parsed = parseVideoNoteContent(content, note?.title || note?.name || '')
    if (!parsed.title) continue
    const key = parsed.sourceUrl || parsed.title
    if (seen.has(key)) continue
    seen.add(key)
    videos.push({ ...parsed, id: note.path || key, sheetPath: note.path || '', folder: note.folder || '' })
  }
  return videos
}

// 单个来源 → 候选条目。先用本地严格格式，再可选调用模型（模型不可用/失败时
// 回落到本地结果或一条带来源信息的待办，不静默丢弃）。
export async function extractCandidates(source, { useAI = false, aiJson } = {}) {
  const text = String(source?.text || '').trim()
  const sourceUrl = source?.type === 'url' ? str(source.finalUrl || source.url, 600) : ''
  const sourceName = source?.type === 'file' ? str(source.name, 200) : ''
  const mark = (item) => ({
    ...item,
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(sourceName ? { sourceName } : {}),
    ...(source?.type ? { sourceType: source.type } : {}),
    ...(text ? {} : { partial: true }),
    ...(source?.error ? { error: str(source.error, 300) } : {}),
  })
  let items = parsePaste(text).map(mark)

  if (videoKind(source)) {
    try {
      const video = await buildVideoStudyPlan(source, { useAI, aiJson })
      if (video) {
        const videoItems = video.tasks.map((item) => mark(item))
        if (!video.plan.transcriptAvailable) {
          for (const item of videoItems) {
            item.partial = true
            item.hint = video.plan.transcriptNotice
          }
        }
        if (videoItems[0]) videoItems[0].videoPlan = video.plan
        const extras = items.filter((item) => !video.tasks.some((task) => candidateTitle(task) === candidateTitle(item)))
        items = [...videoItems, ...extras]
      }
    } catch {
      // 视频伴学失败时仍保留链接降级候选，用户可以看到链接并手动补充。
    }
    if (!items.length) items = [mark(degradeLinkCandidate(source, { partial: !text }))]
    return items
  }

  if (source?.kind === 'zip') {
    const name = str(source.name, 200) || '压缩包'
    const count = Array.isArray(source.archiveEntries) ? source.archiveEntries.length : 0
    return [mark({
      kind: 'todo',
      text: `解压「${name}」并逐个导入其中的文件${count ? `（共 ${count} 个）` : ''}`,
      sourceName: name,
      sourceType: 'file',
      partial: true,
      hint: str(source.hint, 300),
    })]
  }

  if (!source?.media?.platform && ['audio', 'video'].includes(source?.kind)) {
    return [mark(degradeFileCandidate(source))]
  }

  if (useAI && typeof aiJson === 'function' && (text || source?.title || sourceUrl || sourceName)) {
    try {
      const data = await aiJson({
        system: AI_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: aiInput(source, text) }],
        temperature: 0.1,
        maxTokens: 2000,
      })
      const parsed = Array.isArray(data?.json?.items)
        ? data.json.items.map((item) => normalizeAiItem(item, {
          sourceUrl,
          sourceName,
          partial: !text,
        })).filter(Boolean)
        : []
      if (parsed.length) items = parsed.map(mark)
    } catch {
      // 模型失败不影响导入；保留本地严格格式的结果。
    }
  }

  if (!items.length) {
    if (source?.type === 'url') items = [mark(degradeLinkCandidate(source, { partial: !text }))]
    else if (source?.type === 'file') items = [mark(degradeFileCandidate(source))]
    else if (text) items = [mark(degradeTextCandidate(source))]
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