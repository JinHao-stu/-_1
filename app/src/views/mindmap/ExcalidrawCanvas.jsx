import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  ArrowRightLeft, Download, FileText, Image as ImageIcon, Loader2, RefreshCw, Table2, Trash2,
} from 'lucide-react'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { ownerScopedKey } from '../../lib/owner-scope.js'
import { loadExcalidraw } from './excalidraw-runtime.js'
import { buildScene, cardSkeleton, sceneDiff } from './excalidraw-scene.js'
import { loadScene, pullScene, saveScene } from './doc-library.js'
import '@excalidraw/excalidraw/index.css'

const STORE_KEY = 'coisle.mindmap.excalidraw.v2'

const downloadBlob = (blob, name) => {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1200)
}

const downloadText = (text, name, type) => downloadBlob(new Blob([text], { type }), name)

const readImageFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('读取图片失败'))
  reader.onload = () => resolve(String(reader.result || ''))
  reader.readAsDataURL(file)
})

const imageSize = (dataURL) => new Promise((resolve) => {
  const image = new Image()
  image.onload = () => resolve({ width: image.naturalWidth || 480, height: image.naturalHeight || 320 })
  image.onerror = () => resolve({ width: 480, height: 320 })
  image.src = dataURL
})

// 场景读写走文档库的场景层：本地缓存即时可用，云端才是事实源。
const readSavedScene = () => {
  const scene = loadScene('excalidraw')
  return scene && Array.isArray(scene.elements) ? scene : null
}

const idMapFromElements = (elements) => {
  const map = new Map()
  for (const element of elements || []) {
    const nodeId = element?.customData?.coisleNodeId
    if (nodeId) map.set(element.id, nodeId)
    if (typeof element?.id === 'string' && element.id.startsWith('mmn_')) {
      // customData 丢失时仍可从稳定 id 反查（仅用于兼容旧场景）。
      const guessed = element.id.slice(4)
      if (guessed && !map.has(element.id)) map.set(element.id, guessed)
    }
  }
  return map
}

/**
 * 自由画布：官方 @excalidraw/excalidraw React 组件。
 *
 * - 使用官方 props 与自定义 MainMenu 去掉默认品牌入口；
 * - 场景在本机持久化，并可与当前脑图节点双向同步；
 * - 导出 PNG / SVG / JSON，插入 Markdown、表格与图片卡片。
 */
const ExcalidrawCanvas = forwardRef(function ExcalidrawCanvas({
  layout, doc, tree, theme = 'light', selectedId = '', onSync, showToast,
}, ref) {
  const [lib, setLib] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [initialData, setInitialData] = useState(null)
  const [sceneKey, setSceneKey] = useState(0)
  const [busy, setBusy] = useState('')
  const [cardOpen, setCardOpen] = useState(false)
  const [cardType, setCardType] = useState('markdown')
  const [cardTitle, setCardTitle] = useState('')
  const [cardBody, setCardBody] = useState('')
  const [exportOpen, setExportOpen] = useState(false)
  const [elementCount, setElementCount] = useState(0)
  const apiRef = useRef(null)
  const elementsRef = useRef([])
  const filesRef = useRef({})
  const appStateRef = useRef(null)
  const idMapRef = useRef(new Map())
  const timerRef = useRef(null)
  const imageInputRef = useRef(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  useEffect(() => {
    let alive = true
    loadExcalidraw()
      .then(async (mod) => {
        if (!alive) return
        setLib(mod)
        const built = buildScene(mod, layout, { theme, title: tree?.root?.title || '思维导图' })
        // 先与云端对齐一次：换设备或清缓存后不至于对着空白画布。
        await pullScene('excalidraw').catch(() => {})
        const saved = readSavedScene()
        if (saved?.elements?.length) {
          const savedIds = new Set(saved.elements.map((element) => element.id))
          const savedNodeIds = new Set([...idMapFromElements(saved.elements).values()])
          const extra = built.scene.elements.filter((element) => {
            if (element.customData?.coisleKind === 'mindnode') return !savedNodeIds.has(element.customData.coisleNodeId)
            if (element.customData?.coisleKind === 'mindedge') {
              const from = element.customData.coisleFromNodeId
              const to = element.customData.coisleToNodeId
              return !saved.elements.some((item) => item.customData?.coisleFromNodeId === from && item.customData?.coisleToNodeId === to)
            }
            return false
          })
          const elements = [...saved.elements, ...extra.filter((element) => !savedIds.has(element.id))]
          idMapRef.current = idMapFromElements(elements)
          setInitialData({
            elements,
            appState: { ...(saved.appState || {}), showWelcomeScreen: false, theme, name: tree?.root?.title || '思维导图' },
            files: saved.files || {},
            scrollToContent: true,
          })
        } else {
          idMapRef.current = built.idMap
          setInitialData(built.scene)
        }
        setSceneKey((value) => value + 1)
      })
      .catch((error) => {
        if (alive) setLoadError(error?.message || '画布加载失败')
      })
    return () => { alive = false }
    // 只在首次挂载时读取场景；后续用「载入导图」按钮显式合并。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const persist = useCallback((elements, appState, files) => {
    if (!lib) return
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      try {
        const json = lib.serializeAsJSON(elements, appState, files, 'local')
        saveScene('excalidraw', { ...json, updatedAt: new Date().toISOString() })
      } catch {
        // 图片很多时 localStorage 可能超限；不阻断画布交互。
      }
    }, 700)
  }, [lib])

  const persistNow = useCallback(() => {
    if (!lib) return
    try {
      const json = lib.serializeAsJSON(elementsRef.current, appStateRef.current, filesRef.current, 'local')
      saveScene('excalidraw', { ...json, updatedAt: new Date().toISOString() })
    } catch { /* storage full or unavailable */ }
  }, [lib])

  useEffect(() => () => persistNow(), [persistNow])

  const onChange = useCallback((elements, appState, files) => {
    elementsRef.current = elements
    appStateRef.current = appState
    filesRef.current = files || {}
    setElementCount((elements || []).filter((element) => !element.isDeleted).length)
    if (lib) {
      // 同步维护 idMap：新建节点元素也能在本次会话内反查。
      for (const element of elements || []) {
        const nodeId = element?.customData?.coisleNodeId
        if (nodeId) idMapRef.current.set(element.id, nodeId)
      }
      persist(elements, appState, files)
    }
  }, [lib, persist])

  const getScene = () => {
    const api = apiRef.current
    if (!api) return null
    return {
      elements: api.getSceneElements().filter((element) => !element.isDeleted),
      appState: api.getAppState(),
      files: api.getFiles(),
    }
  }

  const syncToMap = useCallback((options = {}) => {
    const scene = getScene()
    if (!scene) return false
    persistNow()
    const diff = sceneDiff(scene.elements, scene.files, idMapRef.current, layout, doc?.nodes || [])
    const hasChanges = diff.positions.size || diff.additions.length || diff.edgeAdditions.length
    if (!hasChanges) {
      if (!options.silent) showToast?.('画布还没有可同步的改动；拖动节点或插入卡片后再试', 'info')
      return false
    }
    onSync?.(diff)
    if (!options.silent) {
      showToast?.(`已同步画布：${diff.positions.size} 个节点位置${diff.additions.length ? `，${diff.additions.length} 张新卡片` : ''}`, 'success')
    }
    return true
  }, [doc?.nodes, layout, onSync, persistNow, showToast])

  const loadFromMap = useCallback(() => {
    const api = apiRef.current
    if (!api || !lib) return
    const built = buildScene(lib, layout, { theme, title: tree?.root?.title || '思维导图' })
    const current = api.getSceneElements()
    const kept = current.filter((element) => !['mindnode', 'mindedge'].includes(element?.customData?.coisleKind))
    const next = [...kept, ...built.scene.elements]
    idMapRef.current = built.idMap
    api.updateScene({
      elements: next,
      appState: { ...(api.getAppState() || {}), viewBackgroundColor: built.scene.appState.viewBackgroundColor },
      captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY,
    })
    showToast?.(`已把导图 ${built.nodeElements.size} 个节点载入画布（保留自由绘制内容）`, 'success')
  }, [layout, lib, showToast, theme, tree?.root?.title])

  const openCard = (type) => {
    setCardType(type)
    setCardTitle(type === 'table' ? '数据表' : 'Markdown 卡片')
    setCardBody(type === 'table' ? '指标\t数值\t备注\n样本量\t128\t从笔记导入' : '## 小标题\n\n在这里写 **Markdown**，卡片会保存完整正文。')
    setCardOpen(true)
  }

  const insertCard = () => {
    const api = apiRef.current
    if (!api || !lib) return
    const appState = api.getAppState()
    const zoom = appState?.zoom?.value || 1
    const width = appState?.width || 900
    const height = appState?.height || 600
    const cx = (width / 2 - (appState?.scrollX || 0)) / zoom
    const cy = (height / 2 - (appState?.scrollY || 0)) / zoom
    const skeleton = cardSkeleton({
      title: cardTitle.trim() || (cardType === 'table' ? '数据表' : 'Markdown 卡片'),
      body: cardBody,
      type: cardType,
      x: Math.round(cx - 170),
      y: Math.round(cy - 90),
      width: cardType === 'table' ? 420 : 340,
    })
    const created = lib.convertToExcalidrawElements([skeleton], { regenerateIds: true })
    api.updateScene({
      elements: [...api.getSceneElements(), ...created],
      appState: {
        selectedElementIds: Object.fromEntries(created.map((element) => [element.id, true])),
      },
      captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY,
    })
    setCardOpen(false)
    showToast?.(cardType === 'table' ? '已插入表格卡片；双击可继续编辑' : '已插入 Markdown 卡片；双击可继续编辑', 'success')
  }

  const importImageFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const api = apiRef.current
    if (!api || !lib) return
    setBusy('image')
    try {
      if (!file.type.startsWith('image/')) throw new Error('请选择图片文件')
      if (file.size > 8 * 1024 * 1024) throw new Error('图片超过 8MB，请先压缩')
      const dataURL = await readImageFile(file)
      const mimeType = file.type || 'image/png'
      const fileId = `coisle_img_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
      const size = await imageSize(dataURL)
      const scale = Math.min(1, 480 / Math.max(size.width, size.height))
      const width = Math.max(80, Math.round(size.width * scale))
      const height = Math.max(60, Math.round(size.height * scale))
      const appState = api.getAppState()
      const zoom = appState?.zoom?.value || 1
      const cx = ((appState?.width || 900) / 2 - (appState?.scrollX || 0)) / zoom
      const cy = ((appState?.height || 600) / 2 - (appState?.scrollY || 0)) / zoom
      const binary = {
        id: fileId,
        dataURL,
        mimeType,
        created: Date.now(),
        lastRetrieved: Date.now(),
        status: 'saved',
      }
      api.addFiles([binary])
      const created = lib.convertToExcalidrawElements([{
        type: 'image',
        x: Math.round(cx - width / 2),
        y: Math.round(cy - height / 2),
        width,
        height,
        fileId,
        customData: {
          coisleKind: 'mindimage',
          coisleTitle: file.name.replace(/\.[^.]+$/, '').slice(0, 160) || '画布图片',
        },
      }], { regenerateIds: true })
      api.updateScene({
        elements: [...api.getSceneElements(), ...created],
        appState: { selectedElementIds: Object.fromEntries(created.map((element) => [element.id, true])) },
        captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY,
      })
      showToast?.(`已插入图片：${file.name}`, 'success')
    } catch (error) {
      showToast?.(error?.message || '导入图片失败', 'warn')
    } finally {
      if (mountedRef.current) setBusy('')
    }
  }

  const exportScene = async (kind) => {
    const scene = getScene()
    if (!scene || !lib) return
    setExportOpen(false)
    setBusy(kind)
    try {
      const appState = { ...scene.appState, exportWithDarkMode: theme === 'dark', exportBackground: true }
      const base = tree?.root?.title || 'mindmap'
      if (kind === 'png') {
        const blob = await lib.exportToBlob({ elements: scene.elements, appState, files: scene.files, mimeType: 'image/png', quality: 0.95, exportPadding: 24 })
        downloadBlob(blob, `${base}.png`)
      } else if (kind === 'svg') {
        const svg = await lib.exportToSvg({ elements: scene.elements, appState, files: scene.files, exportPadding: 24 })
        downloadText(new XMLSerializer().serializeToString(svg), `${base}.svg`, 'image/svg+xml;charset=utf-8')
      } else if (kind === 'json') {
        downloadText(lib.serializeAsJSON(scene.elements, scene.appState, scene.files, 'local'), `${base}.excalidraw.json`, 'application/json;charset=utf-8')
      }
      showToast?.(`已导出 ${kind.toUpperCase()}`, 'success')
    } catch (error) {
      showToast?.(error?.message || '导出失败', 'warn')
    } finally {
      if (mountedRef.current) setBusy('')
    }
  }

  const clearScene = () => {
    const api = apiRef.current
    if (!api || !lib) return
    if (!window.confirm('清空画布上的全部图形？导图节点本身不会删除，可以用「载入导图」恢复。')) return
    api.updateScene({ elements: [], captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY })
    idMapRef.current = new Map()
  }

  useImperativeHandle(ref, () => ({
    syncToMap,
    loadFromMap,
    getScene,
  }), [loadFromMap, syncToMap])

  const status = useMemo(() => ({ count: elementCount, ready: Boolean(lib) }), [elementCount, lib])

  if (loadError) {
    return (
      <div className="mme-shell">
        <div className="mme-error" role="alert">
          <strong>Excalidraw 没有加载成功</strong>
          <span>{loadError}</span>
          <Btn size="sm" variant="ghost" onClick={() => window.location.reload()}>重新加载</Btn>
        </div>
      </div>
    )
  }

  if (!lib || !initialData) {
    return (
      <div className="mme-shell">
        <div className="mme-loading" role="status"><Spinner size={18} /><span>正在加载 Excalidraw 自由画布…</span></div>
      </div>
    )
  }

  const { Excalidraw, MainMenu } = lib

  return (
    <div className="mme-shell" data-theme={theme}>
      <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden onChange={importImageFile} />
      <div className="mme-bar">
        <div className="mme-bar-title">
          <span className="ui-mono">FREE CANVAS</span>
          <strong>自由画布</strong>
          <span className="mme-bar-hint">拖动 / 框选 / 缩放 / 撤销复制粘贴均由画布原生提供</span>
        </div>
        <div className="mme-actions">
          <Btn size="sm" variant="ghost" onClick={loadFromMap} icon={<RefreshCw size={12} />} title="把当前导图的节点与连线载入画布（保留自由绘制内容）">载入导图</Btn>
          <Btn size="sm" variant="primary" onClick={syncToMap} icon={<ArrowRightLeft size={12} />} title="把画布上的节点位置、文字与新卡片同步回导图">同步回导图</Btn>
          <Btn size="sm" variant="ghost" onClick={() => openCard('markdown')} icon={<FileText size={12} />}>MD 卡片</Btn>
          <Btn size="sm" variant="ghost" onClick={() => openCard('table')} icon={<Table2 size={12} />}>表格</Btn>
          <Btn size="sm" variant="ghost" onClick={() => imageInputRef.current?.click()} icon={<ImageIcon size={12} />} title="插入图片（也可使用左侧图片工具或直接拖入）">图片</Btn>
          <div className="mme-export">
            <Btn size="sm" variant="ghost" onClick={() => setExportOpen((value) => !value)} icon={busy ? <Loader2 size={12} className="mme-spin" /> : <Download size={12} />} aria-expanded={exportOpen}>导出</Btn>
            {exportOpen ? (
              <div className="mme-export-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => exportScene('png')}>PNG 图片</button>
                <button type="button" role="menuitem" onClick={() => exportScene('svg')}>SVG 矢量图</button>
                <button type="button" role="menuitem" onClick={() => exportScene('json')}>JSON 场景</button>
              </div>
            ) : null}
          </div>
          <IconBtn label="清空画布图形" onClick={clearScene}><Trash2 size={13} /></IconBtn>
        </div>
      </div>
      <div className="mme-canvas">
        <Excalidraw
          key={sceneKey}
          initialData={initialData}
          excalidrawAPI={(api) => { apiRef.current = api }}
          theme={theme}
          name={tree?.root?.title || 'COISLE 自由画布'}
          detectScroll={false}
          handleKeyboardGlobally={false}
          UIOptions={{
            canvasActions: {
              changeViewBackgroundColor: true,
              clearCanvas: true,
              export: false,
              loadScene: false,
              saveToActiveFile: false,
              toggleTheme: false,
              saveAsImage: false,
            },
            tools: { image: true },
          }}
          onChange={onChange}
        >
          <MainMenu>
            <MainMenu.Item onSelect={() => openCard('markdown')}>插入 Markdown 卡片</MainMenu.Item>
            <MainMenu.Item onSelect={() => openCard('table')}>插入表格卡片</MainMenu.Item>
            <MainMenu.Item onSelect={() => { imageInputRef.current?.click() }}>插入图片</MainMenu.Item>
            <MainMenu.Separator />
            <MainMenu.Item onSelect={loadFromMap}>载入当前导图</MainMenu.Item>
            <MainMenu.Item onSelect={syncToMap}>同步回导图</MainMenu.Item>
            <MainMenu.Separator />
            <MainMenu.Item onSelect={() => exportScene('png')}>导出 PNG</MainMenu.Item>
            <MainMenu.Item onSelect={() => exportScene('svg')}>导出 SVG</MainMenu.Item>
            <MainMenu.Item onSelect={() => exportScene('json')}>导出 JSON</MainMenu.Item>
          </MainMenu>
        </Excalidraw>
      </div>
      <div className="mme-foot">
        <span className="ui-mono">{status.count} 个图形</span>
        <span>画布与导图共享节点：拖动后点「同步回导图」，或在切回脑图时自动同步。</span>
        <span className="ui-mono">MIT · 见 THIRD_PARTY_NOTICES</span>
      </div>

      <Modal
        open={cardOpen}
        onClose={() => setCardOpen(false)}
        title={cardType === 'table' ? '插入表格卡片' : '插入 Markdown 卡片'}
        subtitle="卡片会作为可拖拽的 Excalidraw 图形存在；同步回导图后成为导图里的浮动主题。"
        width={640}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setCardOpen(false)}>取消</Btn>
            <Btn size="sm" variant="primary" onClick={insertCard}>插入画布</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <label className="ui-field">
            <span className="ui-field-label">标题</span>
            <input className="ui-input" value={cardTitle} maxLength={160} onChange={(event) => setCardTitle(event.target.value)} />
          </label>
          <label className="ui-field">
            <span className="ui-field-label">{cardType === 'table' ? '表格内容（Tab 分隔，可粘贴 Excel）' : 'Markdown 正文'}</span>
            <textarea className="ui-textarea mme-card-textarea" rows={10} value={cardBody} onChange={(event) => setCardBody(event.target.value)} spellCheck={false} />
          </label>
        </div>
      </Modal>
    </div>
  )
})

export default ExcalidrawCanvas