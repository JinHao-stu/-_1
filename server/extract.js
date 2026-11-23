'use strict'

// 文件正文提取：PDF / DOCX / 纯文本。仅在本机运行，不把文件上传到第三方。
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')

const MAX_CHARS = 240000

let pdfParse = null
let mammoth = null
try { pdfParse = require(path.join(__dirname, '..', 'app', 'node_modules', 'pdf-parse')) } catch { /* optional */ }
try { mammoth = require(path.join(__dirname, '..', 'app', 'node_modules', 'mammoth')) } catch { /* optional */ }

function trimText(text) {
  const clean = String(text || '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
  return { text: clean.slice(0, MAX_CHARS), truncated: clean.length > MAX_CHARS, chars: clean.length }
}

async function extractText(buffer, filename = '', mime = '') {
  const ext = path.extname(filename).toLowerCase()
  if (ext === '.pdf' || mime === 'application/pdf') {
    if (!pdfParse) throw new Error('PDF 解析库未安装')
    const result = await pdfParse(buffer)
    return { ...trimText(result.text), pages: result.numpages, kind: 'pdf' }
  }
  if (ext === '.docx' || mime.includes('wordprocessingml')) {
    if (!mammoth) throw new Error('DOCX 解析库未安装')
    const result = await mammoth.extractRawText({ buffer })
    return { ...trimText(result.value), kind: 'docx' }
  }
  if (['.txt', '.md', '.markdown', '.csv', '.json', '.log', '.tex', '.bib', '.html', '.htm', '.xml'].includes(ext) || mime.startsWith('text/')) {
    return { ...trimText(buffer.toString('utf8')), kind: 'text' }
  }
  // macOS textutil 兜底：rtf / doc / html
  if (process.platform === 'darwin' && ['.rtf', '.doc', '.html', '.htm'].includes(ext)) {
    const tmp = path.join(os.tmpdir(), `coisle-extract-${process.pid}-${Date.now()}${ext}`)
    try {
      fs.writeFileSync(tmp, buffer)
      const text = await new Promise((resolve, reject) => {
        execFile('textutil', ['-convert', 'txt', '-stdout', tmp], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
          if (err) reject(err)
          else resolve(stdout)
        })
      })
      return { ...trimText(text), kind: 'textutil' }
    } finally {
      try { fs.unlinkSync(tmp) } catch { /* ignore */ }
    }
  }
  throw new Error('暂不支持该文件类型；支持 PDF / DOCX / TXT / MD / CSV / JSON / TEX / RTF')
}

module.exports = { extractText, MAX_CHARS }