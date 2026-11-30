/**
 * 知栖视图入口：把 COISLE 的笔记 / 闪卡 / 伴学计划适配成宫殿格子。
 * 渲染与交互移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Download, MoreHorizontal, Palette, RotateCcw, Upload } from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import { buildPalaceModel } from './model.js'
import { buildPalaceBackup, listSnapshots, restorePalaceBackup, restoreSnapshot, snapshotPalace } from './backup.js'
import { pullPalaceState, pushPalaceState } from './sync.js'
import { getOwnerScope } from '../../lib/owner-scope.js'
import PalaceCanvas from './PalaceCanvas.jsx'
import PalaceForge from './PalaceForge.jsx'
import PalaceAdd from './PalaceAdd.jsx'

function downloadBackup() {
  const data = buildPalaceBackup(getOwnerScope())
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `coisle-palace-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function whenText(value) {
  const date = new Date(String(value || ''))
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getMonth() + 1}.${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export default function PalaceView({ onNavigate, payload }) {
  const { notes = [], cards, plan } = useApp()
  const model = useMemo(() => buildPalaceModel({ notes, cards, plan }), [notes, cards, plan])
  const [forgeOpen, setForgeOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [snapshots, setSnapshots] = useState([])
  const [status, setStatus] = useState('')
  const importRef = useRef(null)
  const menuRef = useRef(null)
  const [skin, setSkin] = useState(() => { try { return localStorage.getItem('coisle.palace.skin') || 'watercolor' } catch { return 'watercolor' } })

  useEffect(() => {
    snapshotPalace(getOwnerScope())
    setSnapshots(listSnapshots(getOwnerScope()))
  }, [])

  useEffect(() => {
    let alive = true
    let timer = 0
    ;(async () => {
      try {
        const restored = await pullPalaceState()
        if (restored && alive) { window.location.reload(); return }
      } catch { /* 本地服务/云端不可用时继续用 localStorage */ }
      if (!alive) return
      pushPalaceState().catch(() => undefined)
      timer = window.setInterval(() => { pushPalaceState().catch(() => undefined) }, 6000)
    })()
    return () => {
      alive = false
      window.clearInterval(timer)
      pushPalaceState().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    if (!menuOpen) return undefined
    const close = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menuOpen])

  const toggleSkin = () => {
    setSkin((current) => {
      const next = current === 'watercolor' ? 'pixel' : 'watercolor'
      try { localStorage.setItem('coisle.palace.skin', next) } catch { /* ignore */ }
      return next
    })
  }

  const importBackup = async (file) => {
    if (!file) return
    try {
      const text = await file.text()
      if (!window.confirm('恢复备份会覆盖当前知栖的布局、卡片、灵感、进度和格内对话。继续？')) return
      const result = restorePalaceBackup(text, getOwnerScope())
      setStatus(`已恢复 ${result.restored} 项`)
      window.location.reload()
    } catch (err) {
      setStatus(String(err?.message || '恢复失败').slice(0, 120))
    }
  }

  const undoSnapshot = () => {
    const latest = snapshots[snapshots.length - 1]
    if (!latest) return
    if (!window.confirm(`恢复 ${whenText(latest.at)} 的本机快照？当前状态会先被留一份。`)) return
    try {
      restoreSnapshot(latest.index, getOwnerScope())
      window.location.reload()
    } catch (err) {
      setStatus(String(err?.message || '恢复快照失败').slice(0, 120))
    }
  }

  return (
    <div className={`palace-view is-skin-${skin}`}>
      <PalaceCanvas model={model} onNavigate={onNavigate} initialCellId={payload?.cellId} />
      <div className="palace-menu" ref={menuRef} onPointerDown={(event) => event.stopPropagation()}>
        <button
          type="button"
          className="palace-menu-trigger"
          aria-expanded={menuOpen}
          aria-label="宫殿工具：皮肤与备份"
          onClick={() => { setMenuOpen((open) => !open); setStatus('') }}
        >
          <MoreHorizontal size={15} />
        </button>
        {menuOpen ? (
          <div className="palace-menu-panel" role="menu">
            <button type="button" role="menuitem" onClick={toggleSkin}><Palette size={13} /> 皮肤：{skin === 'watercolor' ? '水彩' : '像素'} · 切换</button>
            <button type="button" role="menuitem" onClick={() => { downloadBackup(); setStatus('备份已下载'); }}><Download size={13} /> 导出知栖备份</button>
            <button type="button" role="menuitem" onClick={() => importRef.current?.click()}><Upload size={13} /> 从文件恢复</button>
            <button type="button" role="menuitem" onClick={undoSnapshot} disabled={!snapshots.length}><RotateCcw size={13} /> 恢复最近快照{snapshots.length ? ` · ${whenText(snapshots[snapshots.length - 1].at)}` : ''}</button>
            <p>备份包含布局、卡片、灵感、进度、格内对话与阅读偏好；EPUB/PDF 原文留在本机文件库，不写进 JSON。</p>
            {status ? <em>{status}</em> : null}
          </div>
        ) : null}
        <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={(event) => { importBackup(event.target.files?.[0]); event.target.value = '' }} />
      </div>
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