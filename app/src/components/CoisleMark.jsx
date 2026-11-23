import React from 'react'

/**
 * COISLE 品牌标记（方向 B）：带缺口的圆角方环 + 左下圆点。
 * 使用 currentColor，适配明暗主题；strokeWidth 以 24px 视图为基准换算。
 */
export default function CoisleMark({ size = 24, strokeWidth = 1.5, className = '' }) {
  const sw = (Number(strokeWidth) || 1.5) * (64 / 24)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={`coisle-mark${className ? ` ${className}` : ''}`}
      aria-hidden="true"
      style={{ display: 'block', color: 'inherit' }}
    >
      <path
        d="M44 9H28C17 9 9 17 9 28V36C9 47 17 55 28 55H36C47 55 55 47 55 36V30"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="22.5" cy="38.5" r="4" fill="currentColor" />
    </svg>
  )
}