/**
 * Artifact 注册表：产物统一身份与版本。
 * 只做纯函数；存储仍由 sessions/notes/cards 等现有文档持有。
 */
export const ARTIFACT_KINDS = Object.freeze(['note', 'card', 'plan', 'mindmap', 'palace', 'team', 'quiz', 'canvas', 'workflow', 'browser', 'music', 'game', 'exam', 'drawing', 'doc', 'deck', 'sheet'])
export const ARTIFACT_LABELS = Object.freeze({
  note: '笔记', card: '闪卡', plan: '计划', mindmap: '导图', palace: '知栖', team: '专家团',
  quiz: '小测', canvas: '画布', workflow: '工作流', browser: '网页快照', music: '音乐',
  game: '游戏', exam: '考试', drawing: '画图', doc: '文档', deck: '演示', sheet: '表格',
})

const text = (value, max = 300) => String(value ?? '').trim().slice(0, max)
const int = (value, fallback = 0, max = 1_000_000) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.trunc(n))) : fallback
}

export function normalizeArtifact(raw, now = new Date()) {
  if (!raw || typeof raw !== 'object') return null
  const kind = ARTIFACT_KINDS.includes(raw.kind) ? raw.kind : 'note'
  const id = text(raw.id, 180)
  if (!id) return null
  return {
    id,
    kind,
    title: text(raw.title, 180) || ARTIFACT_LABELS[kind],
    view: text(raw.view, 40) || 'vault',
    payload: raw.payload && typeof raw.payload === 'object' && !Array.isArray(raw.payload) ? raw.payload : null,
    version: Math.max(1, int(raw.version, 1)),
    source: text(raw.source, 120) || 'session',
    baseVersion: int(raw.baseVersion, 0),
    at: text(raw.at, 40) || now.toISOString(),
  }
}

/** 同一 id 再写入视为新版本；旧 baseVersion 不允许覆盖新版本。 */
export function mergeArtifact(previous, next, now = new Date()) {
  const item = normalizeArtifact(next, now)
  if (!item) return previous || null
  if (!previous) return item
  if (item.baseVersion && item.baseVersion < previous.version) {
    return { ...previous, conflict: true, rejectedVersion: item.version }
  }
  return {
    ...previous,
    ...item,
    version: Math.max(previous.version + 1, item.version),
    baseVersion: previous.version,
    conflict: false,
  }
}

export function artifactKey(artifact) {
  return `${artifact?.kind || 'note'}:${artifact?.id || ''}`
}