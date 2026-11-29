/**
 * 知栖视图入口：把 COISLE 的笔记 / 闪卡 / 伴学计划适配成宫殿格子。
 * 渲染与交互移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）。
 */
import React, { useMemo, useState } from 'react'
import { useApp } from '../../lib/app-context.jsx'
import { buildPalaceModel } from './model.js'
import PalaceCanvas from './PalaceCanvas.jsx'
import PalaceForge from './PalaceForge.jsx'

export default function PalaceView({ onNavigate }) {
  const { notes = [], cards, plan } = useApp()
  const model = useMemo(() => buildPalaceModel({ notes, cards, plan }), [notes, cards, plan])
  const [forgeOpen, setForgeOpen] = useState(false)
  return (
    <div className="palace-view">
      <PalaceCanvas model={model} onNavigate={onNavigate} />
      <button type="button" className="palace-forge-trigger" onClick={() => setForgeOpen(true)} title="从主题或笔记生成一座可走进去的宫殿">
        <span aria-hidden="true">✦</span> 生成宫殿
      </button>
      <PalaceForge open={forgeOpen} onClose={() => setForgeOpen(false)} />
    </div>
  )
}