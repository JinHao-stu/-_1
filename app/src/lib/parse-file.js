// 浏览器端文档解析：PDF（pdfjs-dist）与 DOCX（mammoth 浏览器包）。
// 云端 Function 没有原生 PDF 解析，这里把解析放在浏览器完成，只上传纯文本。
const MAX_CHARS = 300000

function tidy(text) {
  const clean = String(text || '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
  return { text: clean.slice(0, MAX_CHARS), truncated: clean.length > MAX_CHARS, chars: clean.length }
}

async function parsePdf(file) {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const data = new Uint8Array(await file.arrayBuffer())
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise
  const pages = []
  let total = 0
  try {
    for (let i = 1; i <= doc.numPages; i += 1) {
      if (total >= MAX_CHARS) break
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const lines = []
      let line = ''
      let lastY = null
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue
        const y = item.transform?.[5]
        if (lastY != null && y != null && Math.abs(y - lastY) > 2) {
          if (line.trim()) lines.push(line.trim())
          line = ''
        }
        line += item.str
        if (item.hasEOL) {
          if (line.trim()) lines.push(line.trim())
          line = ''
        }
        lastY = y
      }
      if (line.trim()) lines.push(line.trim())
      const pageText = lines.join('\n')
      pages.push(`<!-- page ${i}/${doc.numPages} -->\n${pageText}`)
      total += pageText.length
    }
    return { ...tidy(pages.join('\n\n')), pages: doc.numPages, kind: 'pdf' }
  } finally {
    try { await doc.destroy() } catch { /* ignore */ }
  }
}

async function parseDocx(file) {
  const mammoth = await import('mammoth/mammoth.browser.js')
  const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
  return { ...tidy(result.value), kind: 'docx' }
}

export async function parseDocumentFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase()
  if (ext === 'pdf' || file.type === 'application/pdf') return parsePdf(file)
  if (ext === 'docx' || file.type.includes('wordprocessingml')) return parseDocx(file)
  return null
}