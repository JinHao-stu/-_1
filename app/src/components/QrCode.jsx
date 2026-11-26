import React, { useMemo } from 'react'
import { QR_QUIET_ZONE, createQrMatrix, qrPath } from '../lib/qr.js'

/**
 * QrCode — 纯 SVG 二维码。
 * 4 模块静区 + 纯白底 + 纯黑模块；模块边长取整，避免亚像素发糊。
 * dark=true 时仍保留白底板（深色主题下不要反色，否则相机识别率骤降）。
 */
export default function QrCode({
  value = '',
  size = 96,
  dark = false,
  label = '',
  title = '',
  className = '',
  onClick,
}) {
  const matrix = useMemo(() => {
    try { return createQrMatrix(value) } catch { return null }
  }, [value])

  const drawing = useMemo(() => {
    if (!matrix) return null
    return qrPath(matrix.modules, { quiet: QR_QUIET_ZONE })
  }, [matrix])

  if (!matrix || !drawing) return null

  const target = Math.max(21, Math.round(Number(size) || 96))
  // 整数模块边长：实际像素可能略小于 size，外层容器负责居中。
  const moduleSize = Math.max(1, Math.floor(target / drawing.units))
  const pixels = moduleSize * drawing.units
  const accessibleLabel = label || `二维码 ${matrix.text}`

  return (
    <svg
      className={`qr-code${dark ? ' qr-code-dark' : ''}${className ? ` ${className}` : ''}`}
      width={pixels}
      height={pixels}
      viewBox={`0 0 ${drawing.units} ${drawing.units}`}
      role="img"
      aria-label={accessibleLabel}
      shapeRendering="crispEdges"
      focusable="false"
      onClick={onClick}
      style={{ display: 'block', background: '#ffffff' }}
    >
      <title>{title || accessibleLabel}</title>
      <rect x="0" y="0" width={drawing.units} height={drawing.units} fill="#ffffff" />
      <path d={drawing.d} fill="#000000" />
    </svg>
  )
}