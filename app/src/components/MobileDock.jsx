import React from 'react'
import { Bot, MoreHorizontal, Settings2, Sparkles } from 'lucide-react'
import Dock from './bits/comp/Dock.jsx'

const iconOf = (Icon) => (Icon ? <Icon size={19} strokeWidth={1.5} /> : null)

/**
 * 手机端主导航：ReactBits Dock 原文实现（放大、跳跃、长按菜单）。
 * 只负责呈现与点击，视图切换仍走 Shell 里同一套 onItem。
 */
export default function MobileDock({ items = [], onItem, onAssistant, unread = 0 }) {
  const primaryIds = ['chat', 'vault', 'cards', 'plan', 'teams']
  const primary = items.filter((it) => primaryIds.includes(it.id))
  const rest = items.filter((it) => !primaryIds.includes(it.id) && it.id !== 'new')

  const dockItems = [
    ...primary.map((it) => ({
      icon: iconOf(it.icon),
      label: it.label,
      active: it.active,
      onClick: () => onItem?.(it.id),
    })),
    { separator: true },
    {
      icon: iconOf(Sparkles),
      label: '全局 AI',
      badge: unread || undefined,
      onClick: () => onAssistant?.(),
    },
    {
      icon: iconOf(MoreHorizontal),
      label: '更多',
      menu: rest.map((it) => ({ label: it.label, icon: iconOf(it.icon), onClick: () => onItem?.(it.id) })),
    },
    {
      icon: iconOf(Settings2),
      label: '设置',
      active: items.find((it) => it.id === 'settings')?.active,
      onClick: () => onItem?.('settings'),
    },
  ]

  return (
    <div className="mobile-dock" onPointerDown={(e) => e.stopPropagation()}>
      <Dock items={dockItems} position="bottom" baseItemSize={46} magnification={64} distance={170} panelHeight={60} gap={8} />
    </div>
  )
}
