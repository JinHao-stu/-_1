/**
 * 记忆宫殿视图入口：把 COISLE 的笔记 / 闪卡 / 伴学计划适配成宫殿格子。
 * 渲染与交互移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）。
 */
import React, { useMemo } from 'react'
import { useApp } from '../../lib/app-context.jsx'
import { buildPalaceModel } from './model.js'
import PalaceCanvas from './PalaceCanvas.jsx'

export default function PalaceView({ onNavigate }) {
  const { notes = [], cards, plan } = useApp()
  const model = useMemo(() => buildPalaceModel({ notes, cards, plan }), [notes, cards, plan])
  return (
    <div className="palace-view">
      <PalaceCanvas model={model} onNavigate={onNavigate} />
    </div>
  )
}