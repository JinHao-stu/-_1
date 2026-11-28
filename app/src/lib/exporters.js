const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;')

function inlineMarkdown(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/!\[([^\]]*)\]\((data:image\/[^)]+|https?:\/\/[^\s)]+)\)/g, '<img src="$2" alt="$1" loading="lazy" />')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>')
}

// Markdown 表格：以 | 开头的连续行、第二行为分隔行时转成 <table>。
function markdownTable(raw) {
  const lines = String(raw || '').split('\n')
  const rows = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) continue
    rows.push(trimmed.slice(1, -1).split('|').map((cell) => cell.trim()))
    if (rows.length >= 60) break
  }
  if (rows.length < 2) return null
  const header = rows[0]
  const separatorWidths = rows[1].map((cell) => cell.replace(/:?-{2,}:?/g, '').length === 0 ? '---' : cell)
  const isSeparator = rows[1].length === header.length && separatorWidths.every((cell, index) => header[index] !== undefined && cell !== '')
  if (!isSeparator) return null
  const columnCount = Math.min(40, header.length)
  const cell = (value) => `<td>${inlineMarkdown(String(value ?? ''))}</td>`
  const headCell = (value) => `<th>${inlineMarkdown(String(value ?? ''))}</th>`
  return [
    '<table><thead><tr>',
    header.slice(0, columnCount).map(headCell).join(''),
    '</tr></thead><tbody>',
    rows.slice(2).slice(0, 50).map((row) => `<tr>${row.slice(0, columnCount).map(cell).join('')}</tr>`).join(''),
    '</tbody></table>',
  ].join('')
}

export function markdownToSafeHtml(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n')
  const html = []
  let paragraph = []
  let list = ''
  let tableBuffer = []
  const flushParagraph = () => {
    if (paragraph.length) html.push(`<p>${inlineMarkdown(paragraph.join(' '))}</p>`)
    paragraph = []
  }
  const closeList = () => {
    if (list) html.push(`</${list}>`)
    list = ''
  }
  const flushTable = () => {
    if (!tableBuffer.length) return
    const table = markdownTable(tableBuffer.join('\n'))
    html.push(table || `<p>${inlineMarkdown(tableBuffer[0])}</p>`)
    tableBuffer = []
  }
  for (const line of lines) {
    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/)
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/)
    const isTableLine = line.trim().startsWith('|')
    if (isTableLine) {
      flushParagraph(); closeList(); tableBuffer.push(line)
      continue
    }
    flushTable()
    if (heading) {
      flushParagraph(); closeList()
      const level = heading[1].length
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`)
    } else if (bullet || ordered) {
      flushParagraph()
      const nextList = bullet ? 'ul' : 'ol'
      if (list !== nextList) { closeList(); html.push(`<${nextList}>`); list = nextList }
      html.push(`<li>${inlineMarkdown((bullet || ordered)[1])}</li>`)
    } else if (!line.trim()) {
      flushParagraph(); closeList()
    } else if (/^>\s?/.test(line)) {
      flushParagraph(); closeList()
      html.push(`<blockquote>${inlineMarkdown(line.replace(/^>\s?/, ''))}</blockquote>`)
    } else {
      closeList()
      paragraph.push(line)
    }
  }
  flushParagraph(); closeList(); flushTable()
  return html.join('\n')
}

export function buildExportDocument({ title = 'COISLE 导出', markdown = '', author = 'COISLE 共屿' } = {}) {
  const safeTitle = escapeHtml(title)
  const safeAuthor = escapeHtml(author)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${safeTitle}</title><style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#18201d;max-width:820px;margin:48px auto;padding:0 28px;line-height:1.75}h1,h2,h3{line-height:1.3}h1{font-size:28px}h2{font-size:22px;margin-top:32px}blockquote{border-left:3px solid #638d80;margin:20px 0;padding:4px 18px;color:#52615b;background:#f3f7f5}code{background:#f1f3f2;padding:2px 5px;border-radius:4px}a{color:#286b58}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd6d1;padding:7px}@media print{body{margin:0;max-width:none;padding:0}a{color:inherit;text-decoration:none}h1,h2,h3{break-after:avoid}blockquote,table{break-inside:avoid}}
</style></head><body><article><h1>${safeTitle}</h1><div class="export-meta">${safeAuthor} · ${escapeHtml(new Date().toLocaleDateString('zh-CN'))}</div>${markdownToSafeHtml(markdown)}</article></body></html>`
}

function saveBlob(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const safeFilename = (title, extension) => `${String(title || 'coisle-export').replace(/[\\/:*?"<>|]/g, '-').slice(0, 80)}.${extension}`

export function exportMarkdown({ title = 'COISLE 导出', markdown = '' } = {}) {
  saveBlob(`# ${title}\n\n${markdown}`, 'text/markdown;charset=utf-8', safeFilename(title, 'md'))
}

function wordRuns(text, TextRun, ExternalHyperlink) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g)
  return parts.filter(Boolean).map((part) => {
    const bold = part.startsWith('**') && part.endsWith('**')
    const code = part.startsWith('`') && part.endsWith('`')
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/)
    if (link) return new ExternalHyperlink({ link: link[2], children: [new TextRun({ text: link[1], style: 'Hyperlink' })] })
    return new TextRun({
      text: bold ? part.slice(2, -2) : code ? part.slice(1, -1) : part,
      bold,
      font: code ? 'Consolas' : undefined,
    })
  })
}

export async function exportDoc({ title = 'COISLE 导出', markdown = '' } = {}) {
  const { Document, Packer, Paragraph, HeadingLevel, TextRun, ExternalHyperlink } = await import('docx')
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n')
  const paragraphs = [new Paragraph({ text: title, heading: HeadingLevel.TITLE })]
  for (const line of lines) {
    if (!line.trim()) continue
    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/)
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/)
    const quote = line.match(/^>\s?(.+)$/)
    if (heading) {
      paragraphs.push(new Paragraph({
        heading: Object.values(HeadingLevel).find((level) => String(level).endsWith(String(heading[1].length))),
        children: wordRuns(heading[2], TextRun, ExternalHyperlink),
      }))
    } else if (bullet || ordered) {
      paragraphs.push(new Paragraph({ children: wordRuns((bullet || ordered)[1], TextRun, ExternalHyperlink), bullet: bullet ? { level: 0 } : undefined, numbering: ordered ? { reference: 'coisle-numbering', level: 0 } : undefined }))
    } else if (quote) {
      paragraphs.push(new Paragraph({ children: wordRuns(quote[1], TextRun, ExternalHyperlink), indent: { left: 480 }, border: { left: { style: 'single', size: 12, color: '638D80', space: 8 } } }))
    } else {
      paragraphs.push(new Paragraph({ children: wordRuns(line, TextRun, ExternalHyperlink) }))
    }
  }
  const document = new Document({
    creator: 'COISLE 共屿',
    title,
    numbering: { config: [{ reference: 'coisle-numbering', levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: 'left', style: { paragraph: { indent: { left: 480, hanging: 240 } } } }] }] },
    sections: [{ children: paragraphs }],
  })
  const buffer = await Packer.toBuffer(document)
  saveBlob(buffer, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', safeFilename(title, 'docx'))
}

export function exportPdf({ title = 'COISLE 导出', markdown = '' } = {}) {
  const printWindow = window.open('', '_blank')
  if (!printWindow) throw new Error('浏览器拦截了打印窗口，请允许弹出窗口后重试')
  printWindow.opener = null
  printWindow.document.write(buildExportDocument({ title, markdown }))
  printWindow.document.close()
  printWindow.focus()
  setTimeout(() => printWindow.print(), 250)
}
