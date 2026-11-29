import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import '@excalidraw/excalidraw/index.css'
import { Excalidraw, convertToExcalidrawElements } from '@excalidraw/excalidraw'
import { Download, Eraser, GitBranch, Undo2 } from 'lucide-react'
import HoldButton from '../../motion/HoldButton.jsx'
import { readScoped, writeScoped } from '../../lib/owner-scope.js'

// 自由画布 = Excalidraw（MIT）本体，但：
//  · 去掉上游的品牌印记（欢迎屏、左上菜单入口、水印），只保留画图能力
//  · 并进「思维导图 → 画布」这一页，并且和导图互通（导图一键铺到画板上）
//  · 场景自动存在本机，切换页签不丢
const SCENE_KEY = 'coisle.board.excalidraw.v1'

function loadScene() {
  try {
    const raw = readScoped(SCENE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data || !Array.isArray(data.elements)) return null
    return data
  } catch { return null }
}

function nodeLabel(node) {
  // 导图节点在不同入口下字段名不一样（text/title/label/name/data.text），逐个兜底
  const raw = node?.text ?? node?.title ?? node?.label ?? node?.name
    ?? node?.data?.text ?? node?.data?.title ?? node?.value ?? ''
  return String(raw).trim()
}

// 把思维导图铺成画板上的方框 + 连线。
// 用简单的层级树布局（x = 深度，y = 行序），不依赖导图内部坐标，
// 这样导图怎么排版都不会把画板算歪。
function treeToElements(root) {
  if (!root) return []
  const rows = []
  const walk = (node, depth) => {
    if (!node) return
    rows.push({ node, depth, label: nodeLabel(node) })
    const kids = Array.isArray(node.children) ? node.children : []
    kids.forEach((child) => walk(child, depth + 1))
  }
  walk(root, 0)

  const COL_W = 260
  const ROW_H = 96
  const elements = []
  const idOf = new Map()
  rows.forEach((row, index) => {
    const id = `mm_${index}`
    idOf.set(row.node, id)
    const color = row.depth === 0 ? '#a8446a' : row.depth === 1 ? '#4d7fb5' : '#857ea0'
    elements.push({
      type: 'rectangle',
      id,
      x: row.depth * COL_W,
      y: index * ROW_H,
      width: 200,
      height: 60,
      roundness: { type: 3 },
      backgroundColor: row.depth === 0 ? 'rgba(168,68,106,.12)' : 'rgba(77,127,181,.10)',
      strokeColor: color,
      strokeWidth: 1.5,
      label: { text: row.label || '未命名', fontSize: 15, textAlign: 'center', verticalAlign: 'middle' },
    })
  })
  rows.forEach((row, index) => {
    const kids = Array.isArray(row.node.children) ? row.node.children : []
    kids.forEach((child) => {
      const from = idOf.get(row.node)
      const to = idOf.get(child)
      if (!from || !to) return
      elements.push({
        type: 'arrow',
        id: `ar_${from}_${to}_${index}`,
        x: 0, y: 0, width: 0, height: 0,
        strokeColor: '#857ea0',
        strokeWidth: 1.4,
        start: { id: from },
        end: { id: to },
      })
    })
  })
  return elements
}

export default function ExcalidrawBoard({ tree, onBack, showToast }) {
  const apiRef = useRef(null)
  const initial = useMemo(() => loadScene(), [])
  const saveTimer = useRef(null)
  const [ready, setReady] = useState(false)

  const persist = useCallback((elements, appState, files) => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      try {
        writeScoped(SCENE_KEY, JSON.stringify({
          elements: elements || [],
          appState: { viewBackgroundColor: appState?.viewBackgroundColor },
          files: files || {},
        }))
      } catch { /* 存储不可用不打断绘画 */ }
    }, 600)
  }, [])

  useEffect(() => () => { if (saveTimer.current) window.clearTimeout(saveTimer.current) }, [])

  const pourMindmap = useCallback(() => {
    const api = apiRef.current
    if (!api) return
    const raw = treeToElements(tree)
    if (!raw.length) { showToast?.('导图里还没有节点', 'warn'); return }
    try {
      const elements = convertToExcalidrawElements(raw)
      api.updateScene({ elements, appState: { ...api.getAppState(), viewBackgroundColor: 'transparent' } })
      api.scrollToContent(elements, { fitToContent: true, animate: true })
      showToast?.(`已把 ${raw.length} 个图形铺到画板上`, 'success')
    } catch (err) {
      showToast?.(`铺到画板失败：${err?.message || err}`, 'warn')
    }
  }, [showToast, tree])

  const exportPng = useCallback(async () => {
    const api = apiRef.current
    if (!api) return
    try {
      const { exportToBlob } = await import('@excalidraw/excalidraw')
      const blob = await exportToBlob({
        elements: api.getSceneElements(),
        files: api.getFiles(),
        appState: { ...api.getAppState(), exportBackground: true },
        mimeType: 'image/png',
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `coisle-board-${Date.now()}.png`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch (err) {
      showToast?.(`导出失败：${err?.message || err}`, 'warn')
    }
  }, [showToast])

  return (
    <div className="coisle-board">
      <div className="coisle-board-bar">
        {onBack ? (
          <button type="button" className="coisle-board-btn" onClick={onBack}><Undo2 size={13} /> 回到思维导图</button>
        ) : null}
        <button type="button" className="coisle-board-btn is-accent" onClick={pourMindmap}>
          <GitBranch size={13} /> 把导图铺到画板
        </button>
        <button type="button" className="coisle-board-btn" onClick={exportPng}><Download size={13} /> 导出 PNG</button>
        <HoldButton
          holdMs={700}
          onConfirm={() => {
            const api = apiRef.current
            if (!api) return
            api.updateScene({ elements: [] })
            showToast?.('画板已清空', 'info')
          }}
        >
          <Eraser size={13} /> 按住清空
        </HoldButton>
        <span className="coisle-board-hint">曲线、箭头、手绘、图片都能画 · 自动保存在本机</span>
      </div>

      <div className="coisle-board-host">
        <Excalidraw
          excalidrawAPI={(api) => { apiRef.current = api; setReady(true) }}
          initialData={{
            ...(initial || {}),
            appState: { ...((initial && initial.appState) || {}), openSidebar: null },
          }}
          theme={document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'}
          langCode="zh-CN"
          onChange={(elements, appState, files) => persist(elements, appState, files)}
          UIOptions={{
            // 去掉上游欢迎屏（那一屏是 Excalidraw 自己的品牌页）
            welcomeScreen: false,
            canvasActions: { loadScene: false, export: false, saveAsImage: false },
          }}
        />
      </div>
    </div>
  )
}