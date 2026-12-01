import { branchColor, estimateMindNodeBox, uniqueId } from '../../lib/mindmap.js'

// Excalidraw 元素 id 必须稳定且唯一，才能在「画布 → 导图」时把矩形/文本反查回节点。
// 纯字符清洗会让大量中文/路径节点收敛成同样的下划线，因此拼上 FNV-1a 哈希。
const hashText = (value) => {
  let hash = 2166136261
  const text = String(value || '')
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
const safeId = (value) => `${hashText(value)}_${String(value || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32)}`
export const nodeElementId = (nodeId) => `mmn_${safeId(nodeId)}`
const edgeElementId = (edge) => `mme_${safeId(edge.from)}_${safeId(edge.to)}`

const textForNode = (node) => String(node.title || '').replace(/\s+/g, ' ').trim().slice(0, 120)

const MARKDOWN_LABEL_LIMIT = 1400
const stripMarkdownForLabel = (value) => String(value || '')
  .replace(/```[\s\S]*?```/g, (match) => match.replace(/```[\w-]*\n?/g, '').slice(0, 90))
  .replace(/^#{1,6}\s*/gm, '')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/[*_~`>]/g, '')
  .replace(/\n{3,}/g, '\n\n')
  .trim()
  .slice(0, MARKDOWN_LABEL_LIMIT)

export function cardSkeleton({ title, body, type = 'markdown', x = 0, y = 0, width = 320 }) {
  const label = [title, type === 'table' ? String(body || '') : stripMarkdownForLabel(body)]
    .filter(Boolean)
    .join('\n\n')
  const lines = Math.max(2, Math.min(24, label.split('\n').length + Math.ceil(label.length / 42)))
  const height = Math.max(96, Math.min(520, 34 + lines * 20))
  return {
    type: 'rectangle',
    x,
    y,
    width,
    height,
    strokeColor: '#8aa0b8',
    backgroundColor: '#fbfdff',
    strokeWidth: 1,
    roughness: 0,
    roundness: { type: 3 },
    label: {
      text: label.slice(0, 4000),
      fontSize: 14,
      fontFamily: 2,
      textAlign: 'left',
      verticalAlign: 'top',
      strokeColor: '#263442',
    },
    customData: {
      coisleKind: 'mindcard',
      coisleCardType: type,
      coisleTitle: String(title || '卡片').slice(0, 160),
      coisleBody: String(body || '').slice(0, 60000),
    },
  }
}

// 把当前脑图布局转换成 Excalidraw 场景：矩形 + 绑定文字 + 连线。
// 元素 id 与 customData 同时记录节点 id，任何一方丢失都还能反查。
export function buildScene(lib, layout, { theme = 'light', title = '思维导图' } = {}) {
  const dark = theme === 'dark'
  const skeleton = []
  const idMap = new Map()
  const nodeElements = new Map()
  const nodes = (layout?.nodes || []).filter((node) => node.visible)
  for (const node of nodes) {
    const box = node.box || estimateMindNodeBox(node)
    const elementId = nodeElementId(node.id)
    idMap.set(elementId, node.id)
    nodeElements.set(node.id, elementId)
    const color = branchColor(node.branch, dark ? 'dark' : 'light')
    skeleton.push({
      type: 'rectangle',
      id: elementId,
      x: Math.round(node.x - box.w / 2),
      y: Math.round(node.y - box.h / 2),
      width: box.w,
      height: box.h,
      strokeColor: color,
      backgroundColor: dark
        ? (node.depth === 0 ? '#27313d' : node.depth === 1 ? '#202833' : '#1b222b')
        : (node.depth === 0 ? '#eef4fa' : node.depth === 1 ? '#f7f9fb' : '#ffffff'),
      strokeWidth: node.depth === 0 ? 2 : 1.2,
      roughness: 0,
      roundness: { type: 3 },
      label: {
        text: textForNode(node),
        fontSize: node.depth === 0 ? 16 : node.depth === 1 ? 14 : 13,
        fontFamily: 2,
        textAlign: 'center',
        verticalAlign: 'middle',
        strokeColor: dark ? '#e6edf5' : '#1d2733',
      },
      customData: {
        coisleKind: 'mindnode',
        coisleNodeId: node.id,
        coisleTitle: node.title,
        coisleDepth: node.depth,
      },
    })
  }
  for (const edge of layout?.edges || []) {
    const from = nodeElements.get(edge.from)
    const to = nodeElements.get(edge.to)
    if (!from || !to) continue
    skeleton.push({
      type: 'arrow',
      id: edgeElementId(edge),
      x: Math.round(edge.x1),
      y: Math.round(edge.y1),
      points: [[0, 0], [Math.round(edge.x2 - edge.x1), Math.round(edge.y2 - edge.y1)]],
      strokeColor: branchColor(edge.branch, dark ? 'dark' : 'light'),
      strokeWidth: 1.4,
      strokeStyle: 'solid',
      roughness: 0,
      endArrowhead: null,
      customData: {
        coisleKind: 'mindedge',
        coisleFromNodeId: edge.from,
        coisleToNodeId: edge.to,
      },
    })
  }
  const elements = skeleton.length ? lib.convertToExcalidrawElements(skeleton, { regenerateIds: false }) : []
  return {
    idMap,
    nodeElements,
    scene: {
      elements,
      appState: {
        viewBackgroundColor: dark ? '#16141b' : '#f6f3ee',
        gridSize: null,
        gridModeEnabled: false,
        showWelcomeScreen: false,
        name: title,
        theme,
      },
      files: {},
      scrollToContent: true,
    },
  }
}

export function sceneDiff(elements, files, idMap, layout, existingNodes = []) {
  const active = (elements || []).filter((element) => element && !element.isDeleted)
  const byId = new Map(active.map((element) => [element.id, element]))
  const positions = new Map()
  for (const element of active) {
    const nodeId = idMap.get(element.id) || element.customData?.coisleNodeId
    if (!nodeId) continue
    if (!['rectangle', 'ellipse', 'diamond'].includes(element.type)) continue
    const boundText = (element.boundElements || [])
      .filter((item) => item.type === 'text')
      .map((item) => byId.get(item.id))
      .find(Boolean)
    const title = String(
      boundText?.text
      || element.customData?.coisleTitle
      || '',
    ).trim().slice(0, 160)
    positions.set(nodeId, {
      x: Math.round(element.x + (element.width || 0) / 2),
      y: Math.round(element.y + (element.height || 0) / 2),
      title: title || undefined,
    })
  }

  const existingIds = new Set((existingNodes || []).map((node) => node.id))
  const additions = []
  const elementToNode = new Map(idMap)
  for (const element of active) {
    if (!['rectangle', 'text', 'image'].includes(element.type)) continue
    if (idMap.has(element.id)) continue
    const local = element.customData || {}
    if (local.coisleKind === 'mindcard') {
      const id = `cv_${safeId(element.id)}`
      const boundText = (element.boundElements || []).map((item) => byId.get(item.id)).find(Boolean)
      const title = String(boundText?.text || local.coisleTitle || '画布卡片').split('\n')[0].slice(0, 160)
      if (existingIds.has(id)) {
        additions.push({ id, update: true, title, body: String(local.coisleBody || boundText?.text || '').slice(0, 6000) })
      } else {
        additions.push({
          id,
          title,
          body: String(local.coisleBody || boundText?.text || '').slice(0, 6000),
          x: Math.round(element.x + (element.width || 0) / 2),
          y: Math.round(element.y + (element.height || 0) / 2),
        })
      }
      elementToNode.set(element.id, id)
      existingIds.add(id)
    } else if (element.type === 'image' && local.coisleKind === 'mindimage') {
      const id = `cv_${safeId(element.id)}`
      const file = files?.[element.fileId]
      if (file?.dataURL && !existingIds.has(id)) {
        additions.push({
          id,
          title: String(local.coisleTitle || '画布图片').slice(0, 160),
          body: '',
          image: file.dataURL,
          x: Math.round(element.x + (element.width || 0) / 2),
          y: Math.round(element.y + (element.height || 0) / 2),
        })
        elementToNode.set(element.id, id)
        existingIds.add(id)
      }
    }
  }

  // 用户新画的、两端都绑定到节点矩形的箭头，映射成导图关系。
  const edgeAdditions = []
  for (const element of active) {
    if (element.type !== 'arrow' && element.type !== 'line') continue
    if (element.customData?.coisleKind === 'mindedge') continue
    const fromElement = element.startBinding?.elementId || element.customData?.coisleFromElement
    const toElement = element.endBinding?.elementId || element.customData?.coisleToElement
    const from = elementToNode.get(fromElement)
    const to = elementToNode.get(toElement)
    if (from && to && from !== to) {
      edgeAdditions.push({ id: `cve_${safeId(element.id)}`, from, to })
    }
  }

  return { positions, additions, edgeAdditions }
}

export function newCardNode(additions, attachToId, makeEdge) {
  const nodes = []
  const edges = []
  for (const item of additions || []) {
    nodes.push({
      id: item.id || uniqueId('canvas'),
      kind: 'text',
      title: String(item.title || '画布卡片').slice(0, 160),
      body: String(item.body || '').slice(0, 6000),
      image: item.image || '',
      attachment: null,
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      w: 224,
      tone: 'neutral',
      roomId: null,
      color: '',
      free: true,
    })
    if (attachToId) edges.push(makeEdge(attachToId, item.id))
  }
  return { nodes, edges }
}