/**
 * 观测写回层 · 画布协作 / 梦境与种子 / 工作流编排的第二条边
 * ------------------------------------------------------------
 * v7 要求每个呈现面都有两条边：投影进来 + 观测写回。前一条边这三个面早就有了，
 * 后一条边以前只改自己的文档，事实层里什么也没留。这里统一成一次 POST：
 *   - 只发不拦：网络或服务失败只在控制台留一条可诊断信息，绝不打断用户交互
 *     （本地文档此时已经改好了，观测只是账本的一条补充证据）；
 *   - requestId 每次动作生成一次，服务端据此幂等，重试不会重复记账；
 *   - 不传 conceptId 的观测在服务端只能算参与度，所以这里也不会假装改了掌握度。
 */
import { api } from './api.js'

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const nonce = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

function refsOf(refs) {
  const list = Array.isArray(refs) ? refs : (refs == null ? [] : [refs])
  return list.map((item) => text(item, 120)).filter(Boolean).slice(0, 12)
}

/**
 * 记一次呈现面观测。
 * @returns {string} requestId（空串表示参数不足以成观测，直接跳过）
 */
export function recordSurfaceObservation({ surface, kind, conceptId = '', correct = null, note = '', refs = [], requestId = '' } = {}) {
  const target = text(surface, 20)
  if (!target) return ''
  const id = text(requestId, 100) || `${target}-${text(kind, 20) || 'engage'}-${nonce()}`
  const body = {
    surface: target,
    kind: text(kind, 20) || 'engage',
    conceptId: text(conceptId, 100),
    note: text(note, 240),
    refs: refsOf(refs),
    requestId: id,
  }
  if (typeof correct === 'boolean') body.correct = correct
  api('/api/learning/observation', { method: 'POST', body })
    .then((data) => {
      if (data && data.ok !== true) console.warn(`[observation] ${target}/${body.kind} 未被接受：`, data?.reason || data?.code || '')
      else if (data && data.duplicate) console.info(`[observation] ${target}/${body.kind} 重复请求已忽略`, id)
    })
    .catch((error) => {
      console.warn(`[observation] ${target}/${body.kind} 观测写回失败（不影响当前操作）：`, error?.message || error)
    })
  return id
}

/** 画布：一条候选连线被采纳（建立双向关系）或被驳回。 */
export function observeCanvasProposals(kind, proposals = [], note = '') {
  const list = (Array.isArray(proposals) ? proposals : []).slice(0, 12)
  if (!list.length) return ''
  return recordSurfaceObservation({
    surface: 'canvas',
    kind,
    refs: list.flatMap((item) => (item?.from && item?.to ? [`${text(item.from, 60)}>${text(item.to, 60)}`] : [item?.from || item?.to || item?.id])),
    note: text(note || list.map((item) => item?.reason || '').filter(Boolean).join(' / '), 240),
  })
}

/** 梦境与种子：种子被采纳（转成笔记 / 项目 / 取消归档）或被丢弃（归档 / 删除）。 */
export function observeSeed(kind, seed = {}, note = '') {
  return recordSurfaceObservation({
    surface: 'dream',
    kind,
    refs: [text(seed?.id, 60), ...(Array.isArray(seed?.concepts) ? seed.concepts : [])].filter(Boolean),
    note: text(note, 240),
  })
}

/** 工作流：一个节点跑完（成功 / 失败 / 停止）。节点失败属于工程结果，不当作答错。 */
export function observeWorkflowStep(flow = {}, step = {}, status = '') {
  const succeeded = status === 'succeeded'
  return recordSurfaceObservation({
    surface: 'workflow',
    kind: succeeded ? 'completion' : 'run',
    correct: succeeded,
    refs: [text(flow?.id, 60) || flow?.name, text(step?.id, 60)].filter(Boolean),
    note: text(`${step?.index >= 0 ? `第 ${Number(step.index) + 1} 步 ` : ''}${step?.title || step?.kind || '节点'} · ${succeeded ? '完成' : status}${step?.error ? `：${text(step.error, 80)}` : ''}`, 240),
  })
}
