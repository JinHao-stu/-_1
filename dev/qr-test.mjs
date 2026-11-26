// 身份卡二维码单元测试：矩阵、静区、payload，以及 vendored qrcode-generator 交叉校验。
// 运行：node --test dev/qr-test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'

import qrcode from '../app/src/lib/qr-generator.js'
import {
  QR_EC_LEVEL, QR_QUIET_ZONE, createQrMatrix, qrPath, qrPayload,
} from '../app/src/lib/qr.js'

const FIXED_TEXT = 'COISLE:1:MEM-ABCD-EFGH:0123456789abcdef'

test('二维码矩阵非空且为方阵，默认 ECC M', () => {
  const matrix = createQrMatrix(FIXED_TEXT)
  assert.equal(matrix.text, FIXED_TEXT)
  assert.equal(matrix.ecLevel, QR_EC_LEVEL)
  assert.equal(QR_EC_LEVEL, 'M')
  assert.ok(Array.isArray(matrix.modules))
  assert.ok(matrix.modules.length >= 21, '矩阵尺寸至少 21 模块')
  assert.equal(matrix.modules.length % 4, 1, 'QR 版本尺寸满足 4n+17')
  assert.equal(matrix.version, (matrix.modules.length - 17) / 4)
  assert.equal(matrix.size, matrix.modules.length)

  let dark = 0
  let light = 0
  for (const row of matrix.modules) {
    assert.equal(row.length, matrix.size, '每一行长度等于矩阵尺寸')
    for (const cell of row) {
      assert.equal(typeof cell, 'boolean')
      if (cell) dark += 1
      else light += 1
    }
  }
  assert.ok(dark > 0, '存在深色模块')
  assert.ok(light > 0, '存在浅色模块')

  // 39 字节内容在 ECC M 下应落在版本 3（29 × 29）。
  assert.equal(matrix.size, 29)
  assert.equal(matrix.version, 3)
})

test('vendored qrcode-generator 输出与矩阵逐格一致', () => {
  const matrix = createQrMatrix(FIXED_TEXT)
  const vendor = qrcode(0, 'M')
  vendor.addData(FIXED_TEXT, 'Byte')
  vendor.make()
  assert.equal(vendor.getModuleCount(), matrix.size)
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      assert.equal(
        matrix.modules[row][col],
        Boolean(vendor.isDark(row, col)),
        `模块 (${row},${col}) 与 vendored 库不一致`,
      )
    }
  }
})

test('SVG path 保留 4 模块静区', () => {
  const matrix = createQrMatrix(FIXED_TEXT)
  const drawing = qrPath(matrix.modules)
  assert.equal(drawing.quiet, QR_QUIET_ZONE)
  assert.equal(QR_QUIET_ZONE, 4)
  assert.equal(drawing.units, matrix.size + QR_QUIET_ZONE * 2)
  assert.ok(drawing.d.length > 0)
  assert.ok(drawing.d.startsWith('M'), 'path 以 M 指令开始')
  assert.ok(drawing.bounds.minX >= QR_QUIET_ZONE, '左侧静区')
  assert.ok(drawing.bounds.minY >= QR_QUIET_ZONE, '上侧静区')
  assert.ok(drawing.bounds.maxX <= matrix.size + QR_QUIET_ZONE, '右侧静区')
  assert.ok(drawing.bounds.maxY <= matrix.size + QR_QUIET_ZONE, '下侧静区')

  // 行宽不一致的矩阵应被拒绝。
  const malformed = matrix.modules.map((row) => [...row])
  malformed[0] = malformed[0].slice(0, -1)
  assert.throws(() => qrPath(malformed), '行宽不一致的矩阵应被拒绝')
})

test('身份卡 payload 格式为 COISLE:1:<code>:<uid>', () => {
  assert.equal(qrPayload('MEM-ABCD-EFGH', '0123456789abcdef'), FIXED_TEXT)
  assert.equal(qrPayload('', 'uid'), '')
  assert.equal(qrPayload('MEM-ABCD-EFGH', ''), '')
  assert.equal(qrPayload(null, undefined), '')
})

test('空内容拒绝生成', () => {
  assert.throws(() => createQrMatrix(''), /不能为空/)
})