import { useCallback, useRef, useState } from 'react'

// ============================================================
// C-05 视图层共享小工具（仅 src/views 使用，不依赖 bits 内部实现）
// ============================================================

// 轻提示状态：配合 bits 的 SwipeToast 使用
// 用法：const [toast, showToast] = useToast() → <SwipeToast toast={toast} />
// toast 形状：{ id, tone: 'info' | 'success' | 'warn', text }
export function useToast() {
  const [toast, setToast] = useState(null)
  const timer = useRef(null)
  const show = useCallback((text, tone = 'info', ms = 3200) => {
    if (timer.current) clearTimeout(timer.current)
    setToast({ id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, message: text, tone })
    timer.current = setTimeout(() => setToast(null), ms)
  }, [])
  return [toast, show]
}

// className 拼接小工具
export const cx = (...args) => args.filter(Boolean).join(' ')

// 知识图谱三态元信息（与 demo-map.js 对齐；语义色 §1.2 全产品唯一来源）
export const STATE_META = {
  mastered: { label: '已掌握', color: 'var(--sem-mastered)', soft: 'var(--sem-mastered-soft)' },
  learning: { label: '生长中', color: 'var(--sem-learning)', soft: 'var(--sem-learning-soft)' },
  unverified: { label: '证据不足', color: 'var(--sem-unverified)', soft: 'var(--sem-unverified-soft)' },
}

// 连线样式（按子节点状态）：掌握=实线 / 生长中=虚线 / 证据不足=点线
export const EDGE_DASH = {
  mastered: '0',
  learning: '1.6 1.6',
  unverified: '0.4 1.9',
}
