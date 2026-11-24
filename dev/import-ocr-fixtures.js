// Deterministic, generated fixtures for the real browser import/OCR test.
const encoder = new TextEncoder()

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const name = encoder.encode(type)
  const body = new Uint8Array(name.length + data.length)
  body.set(name)
  body.set(data, name.length)
  const result = new Uint8Array(body.length + 8)
  const view = new DataView(result.buffer)
  view.setUint32(0, data.length)
  result.set(body, 4)
  view.setUint32(result.length - 4, crc32(body))
  return result
}

async function deflate(bytes) {
  if (typeof CompressionStream !== 'function') throw new Error('Fixture generation needs CompressionStream')
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function concat(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

async function pngFromRaw(width, height, colorType, raw) {
  const header = new Uint8Array(13)
  const headerView = new DataView(header.buffer)
  headerView.setUint32(0, width)
  headerView.setUint32(4, height)
  header[8] = 8
  header[9] = colorType
  return concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', await deflate(raw)),
    pngChunk('IEND', new Uint8Array()),
  ])
}

async function rgbPng(width, height, rgb) {
  const stride = width * 3
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * (stride + 1)
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x
      raw[row + 1 + x * 3] = rgb[pixel * 3]
      raw[row + 2 + x * 3] = rgb[pixel * 3 + 1]
      raw[row + 3 + x * 3] = rgb[pixel * 3 + 2]
    }
  }
  return pngFromRaw(width, height, 2, raw)
}

function webpChunk(type, payload) {
  const chunk = new Uint8Array(8 + payload.length + (payload.length % 2))
  const view = new DataView(chunk.buffer)
  view.setUint32(4, payload.length, true)
  chunk.set(encoder.encode(type), 0)
  chunk.set(payload, 8)
  return chunk
}

function extendedWebpHeader(canvasWidth, canvasHeight, bitmapWidth, bitmapHeight) {
  const canvas = new Uint8Array(10)
  canvas[4] = (canvasWidth - 1) & 0xff
  canvas[5] = ((canvasWidth - 1) >>> 8) & 0xff
  canvas[6] = ((canvasWidth - 1) >>> 16) & 0xff
  canvas[7] = (canvasHeight - 1) & 0xff
  canvas[8] = ((canvasHeight - 1) >>> 8) & 0xff
  canvas[9] = ((canvasHeight - 1) >>> 16) & 0xff
  const bitmap = new Uint8Array(5)
  bitmap[0] = 0x2f
  new DataView(bitmap.buffer).setUint32(1, ((bitmapWidth - 1) & 0x3fff) | (((bitmapHeight - 1) & 0x3fff) << 14), true)
  const chunks = concat([webpChunk('VP8X', canvas), webpChunk('VP8L', bitmap)])
  const header = new Uint8Array(12)
  header.set(encoder.encode('RIFF'))
  new DataView(header.buffer).setUint32(4, 4 + chunks.length, true)
  header.set(encoder.encode('WEBP'), 8)
  return concat([header, chunks])
}

// A valid, highly compressible PNG: only ~25KB on disk but 25 million decoded pixels.
async function solidPng(width, height) {
  const raw = new Uint8Array((width + 1) * height)
  for (let y = 0; y < height; y += 1) raw.fill(255, y * (width + 1) + 1, (y + 1) * (width + 1))
  return pngFromRaw(width, height, 0, raw)
}

export async function textPng(lines, { width = 1500, height = 420 } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#111111'
  context.font = 'bold 72px Arial, sans-serif'
  context.textBaseline = 'top'
  lines.forEach((line, index) => context.fillText(line, 65, 70 + index * 125))
  const image = context.getImageData(0, 0, width, height)
  const rgb = new Uint8Array(width * height * 3)
  for (let i = 0; i < width * height; i += 1) {
    rgb[i * 3] = image.data[i * 4]
    rgb[i * 3 + 1] = image.data[i * 4 + 1]
    rgb[i * 3 + 2] = image.data[i * 4 + 2]
  }
  return rgbPng(width, height, rgb)
}

export async function makePdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
  ]
  const pageIds = []
  const kids = []
  const binaryObjects = new Map()
  for (const page of pages) {
    const pageId = objects.length + 1
    const contentId = pageId + 1
    const imageId = page.type === 'image' ? contentId + 1 : null
    const fontId = page.type === 'text' ? contentId + 1 : null
    pageIds.push(pageId)
    if (page.type === 'image') {
      const resources = `<< /XObject << /Im0 ${imageId} 0 R >> >>`
      objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 168] /Resources ${resources} /Contents ${contentId} 0 R >>`)
      objects.push('image content placeholder')
      objects.push('image binary placeholder')
    } else if (page.type === 'text') {
      objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`)
      const escaped = String(page.text || '').replace(/([\\()])/g, '\\$1')
      const stream = encoder.encode(`BT /F1 28 Tf 72 740 Td (${escaped}) Tj ET`)
      if (page.repeatText) {
        const operators = `BT /F1 12 Tf 72 740 Td\n${'(x) Tj 0.001 0 Td\n'.repeat(page.repeatText)}ET`
        const compressed = await deflate(encoder.encode(operators))
        objects.push('compressed text placeholder')
        binaryObjects.set(contentId, concat([
          encoder.encode(`${contentId} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`),
          compressed,
          encoder.encode('\nendstream\nendobj\n'),
        ]))
      } else {
        objects.push(`<< /Length ${stream.length} >>\nstream\n${new TextDecoder().decode(stream)}\nendstream`)
      }
      objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    } else {
      objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R >>`)
      objects.push('<< /Length 0 >>\nstream\n\nendstream')
    }
    kids.push(`${pageId} 0 R`)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`

  // Replace placeholder streams with byte-exact image/content objects before offsets are calculated.
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index]
    if (page.type !== 'image') continue
    const pageId = pageIds[index]
    const imageBytes = pngIdat(page.png)
    const stream = encoder.encode('q 600 0 0 168 0 0 cm /Im0 Do Q')
    binaryObjects.set(pageId + 1, concat([
      encoder.encode(`${pageId + 1} 0 obj\n<< /Length ${stream.length} >>\nstream\n`), stream, encoder.encode('\nendstream\nendobj\n'),
    ]))
    binaryObjects.set(pageId + 2, concat([
      encoder.encode(`${pageId + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width 1500 /Height 420 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${imageBytes.length} >>\nstream\n`),
      imageBytes,
      encoder.encode('\nendstream\nendobj\n'),
    ]))
  }

  const parts = [encoder.encode('%PDF-1.4\n')]
  const offsets = [0]
  let length = parts[0].length
  objects.forEach((object, index) => {
    offsets.push(length)
    const bytes = binaryObjects.get(index + 1) || encoder.encode(`${index + 1} 0 obj\n${object}\nendobj\n`)
    parts.push(bytes)
    length += bytes.length
  })
  const xrefOffset = length
  parts.push(encoder.encode(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \r\n`))
  for (let index = 1; index <= objects.length; index += 1) {
    parts.push(encoder.encode(`${String(offsets[index]).padStart(10, '0')} 00000 n \r\n`))
  }
  parts.push(encoder.encode(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`))
  return concat(parts)
}

function pngIdat(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const parts = []
  let offset = 8
  while (offset < png.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8))
    if (type === 'IDAT') parts.push(png.slice(offset + 8, offset + 8 + length))
    offset += length + 12
  }
  if (!parts.length) throw new Error('PNG fixture has no IDAT data')
  return concat(parts)
}

function storedZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const [name, value] of Object.entries(entries)) {
    const path = encoder.encode(name)
    const data = typeof value === 'string' ? encoder.encode(value) : value
    const checksum = crc32(data)
    const local = new Uint8Array(30 + path.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 20, true)
    localView.setUint32(14, checksum, true)
    localView.setUint32(18, data.length, true)
    localView.setUint32(22, data.length, true)
    localView.setUint16(26, path.length, true)
    local.set(path, 30)
    localParts.push(local, data)
    const central = new Uint8Array(46 + path.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint32(16, checksum, true)
    centralView.setUint32(20, data.length, true)
    centralView.setUint32(24, data.length, true)
    centralView.setUint16(28, path.length, true)
    centralView.setUint32(42, offset, true)
    central.set(path, 46)
    centralParts.push(central)
    offset += local.length + data.length
  }
  const central = concat(centralParts)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, Object.keys(entries).length, true)
  endView.setUint16(10, Object.keys(entries).length, true)
  endView.setUint32(12, central.length, true)
  endView.setUint32(16, offset, true)
  return concat([...localParts, central, end])
}

export function docxFixture() {
  return storedZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DOCX local text 11223</w:t></w:r></w:p></w:body></w:document>',
  })
}

export async function makeImportOcrFixtures() {
  const lines = ['LOCAL OCR 12345', 'SECOND LINE 67890']
  const png = await textPng(lines)
  const probe = await createImageBitmap(new Blob([png], { type: 'image/png' })).catch((error) => {
    throw new Error(`Generated PNG fixture is invalid: ${error.message}`)
  })
  probe.close()
  const canvas = document.createElement('canvas')
  canvas.width = 1500
  canvas.height = 420
  const context = canvas.getContext('2d')
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }))
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const toBytes = (type, quality) => new Promise((resolve) => canvas.toBlob(async (blob) => resolve(new Uint8Array(await blob.arrayBuffer())), type, quality))
  const jpg = await toBytes('image/jpeg', 0.96)
  const webp = await toBytes('image/webp', 0.96)
  const secondPng = await textPng(['PDF PAGE TWO 24680', 'SCANNED DOCUMENT'])
  const blankPng = await rgbPng(900, 300, new Uint8Array(900 * 300 * 3).fill(255))
  const pixelBomb = await solidPng(5000, 5000)
  const webpBomb = extendedWebpHeader(1500, 420, 5000, 5000)
  const hugePageCountPdf = await makePdf(Array.from({ length: 301 }, () => ({ type: 'blank' })))
  const textWorkPdf = await makePdf([{ type: 'text', text: '', repeatText: 20001 }])
  return {
    png: new File([png], 'scan.png', { type: 'image/png' }),
    jpg: new File([jpg], 'scan.jpg', { type: 'image/jpeg' }),
    webp: new File([webp], 'scan.webp', { type: 'image/webp' }),
    scannedPdf: new File([await makePdf([{ type: 'image', png }, { type: 'image', png: secondPng }])], 'scan.pdf', { type: 'application/pdf' }),
    mixedPdf: new File([await makePdf([{ type: 'text', text: 'Embedded PDF text 24680' }, { type: 'image', png: secondPng }])], 'mixed.pdf', { type: 'application/pdf' }),
    textPdf: new File([await makePdf([{ type: 'text', text: 'Embedded PDF text 24680' }])], 'text.pdf', { type: 'application/pdf' }),
    blankPdf: new File([await makePdf([{ type: 'blank' }])], 'blank.pdf', { type: 'application/pdf' }),
    blankPng: new File([blankPng], 'blank.png', { type: 'image/png' }),
    corruptPng: new File([encoder.encode('not a png')], 'corrupt.png', { type: 'image/png' }),
    pixelBomb: new File([pixelBomb], 'pixel-bomb.png', { type: 'image/png' }),
    webpBomb: new File([webpBomb], 'pixel-bomb.webp', { type: 'image/webp' }),
    hugePageCountPdf: new File([hugePageCountPdf], 'too-many-pages.pdf', { type: 'application/pdf' }),
    textWorkPdf: new File([textWorkPdf], 'too-much-text-work.pdf', { type: 'application/pdf' }),
    docx: new File([docxFixture()], 'sample.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    markdown: new File(['# Markdown fixture\n\nLOCAL markdown 31415'], 'sample.md', { type: 'text/markdown' }),
    text: new File(['Plain text fixture 27182'], 'sample.txt', { type: 'text/plain' }),
  }
}
