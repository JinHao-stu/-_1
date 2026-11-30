/**
 * 知栖视图入口：把 COISLE 的笔记 / 闪卡 / 伴学计划适配成宫殿格子。
 * 渲染与交互移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）。
 */
import React, { useMemo, useState } from 'react'
import { useApp } from '../../lib/app-context.jsx'
import { buildPalaceModel } from './model.js'
import PalaceCanvas from './PalaceCanvas.jsx'
import PalaceForge from './PalaceForge.jsx'
import PalaceAdd from './PalaceAdd.jsx'

export default function PalaceView({ onNavigate }) {
  const { notes = [], cards, plan } = useApp()
  const model = useMemo(() => buildPalaceModel({ notes, cards, plan }), [notes, cards, plan])
  const [forgeOpen, setForgeOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [skin, setSkin] = useState(() => { try { return localStorage.getItem('coisle.palace.skin') || 'watercolor' } catch { return 'watercolor' } })
  return (
    <div className={`palace-view is-skin-${skin}`}>
      <PalaceCanvas model={model} onNavigate={onNavigate} />
      <button
        type="button"
        className="palace-skin-trigger"
        onClick={() => setSkin((current) => {
          const next = current === 'watercolor' ? 'pixel' : 'watercolor'
          try { localStorage.setItem('coisle.palace.skin', next) } catch { /* ignore */ }
          return next
        })}
        title={skin === 'watercolor' ? '切换为像素皮肤' : '切换为水彩皮肤'}
      >
        {skin === 'watercolor' ? '◐ 水彩' : '▦ 像素'}
      </button>
      <button type="button" className="palace-add-trigger" onClick={() => setAddOpen(true)} title="把一本书、一部剧或一个念头放进宫殿">
        <span aria-hidden="true">＋</span> 放进一格
      </button>
      <button type="button" className="palace-forge-trigger" onClick={() => setForgeOpen(true)} title="从主题或笔记生成一座可走进去的宫殿">
        <span aria-hidden="true">✦</span> 生成宫殿
      </button>
      <PalaceForge open={forgeOpen} onClose={() => setForgeOpen(false)} />
      <PalaceAdd open={addOpen} onClose={() => setAddOpen(false)} />
    </div>
  )
}