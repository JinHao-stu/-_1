import { ApiError, CLOUD, apiUrl } from '../../lib/api.js'

// 与 lib/api.js 的 streamChat 相同的 SSE 解析，但额外识别真实推理片段：
//   data: {"type":"reasoning","text":"…"}
//   event: reasoning \n data: {"text":"…"}
//   data: {"type":"delta","text":"…","reasoning":"…"}
// 注意：reasoning 只来自上游真实返回（见 server/providers.js），前端不做任何补写。
export async function streamChatWithReasoning(payload, { onMeta, onDelta, onReasoning, onRetry, onReset, signal } = {}) {
  let res
  try {
    res = await fetch(apiUrl('/api/chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError(CLOUD ? '无法连接云端服务，请稍后重试' : '无法连接本地服务（请确认服务正在运行）', { code: 'OFFLINE' })
  }
  if (!res.ok) {
    const text = await res.text()
    let data = null
    try { data = JSON.parse(text) } catch { /* ignore */ }
    throw new ApiError(data?.error || data?.message || `请求失败（${res.status}）`, {
      code: data?.code || (res.status === 401 ? 'login_required' : undefined),
      status: res.status,
      resetAt: data?.resetAt,
      used: data?.used,
      limits: data?.limits,
      period: data?.period,
    })
  }
  if (!res.body) throw new ApiError('本地服务没有返回流式内容', { code: 'EMPTY' })

  const reader = res.body.getReader()
  const readWithIdle = async (idleMs = 90000) => {
    let timer
    try {
      return await Promise.race([
        reader.read(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new ApiError('模型 90 秒没有返回新内容，连接已中断。请重试或更换模型。', { code: 'STALLED' })), idleMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  const decoder = new TextDecoder()
  let buffer = ''
  let meta = null
  let done = null
  let pendingEvent = ''

  while (true) {
    const { value, done: end } = await readWithIdle()
    if (end) break
    buffer += decoder.decode(value, { stream: true })
    let idx
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) { pendingEvent = ''; continue }
      if (line.startsWith('event:')) {
        pendingEvent = line.slice(6).trim()
        continue
      }
      if (!line.startsWith('data:')) continue
      const raw = line.slice(5).trim()
      if (!raw) continue
      let event
      try { event = JSON.parse(raw) } catch { pendingEvent = ''; continue }

      // 纯 SSE 事件名形式：event: reasoning + data: {"text": "..."}
      if (pendingEvent === 'reasoning') {
        const text = typeof event === 'string' ? event : (event.text ?? event.reasoning ?? event.content ?? '')
        if (text) onReasoning?.(String(text))
        pendingEvent = ''
        continue
      }
      pendingEvent = ''

      const type = event?.type
      if (type === 'meta') { meta = event; onMeta?.(event) }
      else if (type === 'reasoning') {
        const text = event.text ?? event.reasoning ?? ''
        if (text) onReasoning?.(String(text))
      } else if (type === 'delta') {
        if (event.reasoning) onReasoning?.(String(event.reasoning))
        if (event.text) onDelta?.(String(event.text))
      } else if (type === 'done') done = event
      else if (type === 'retry') {
        onRetry?.(event)
        if (event.reset) onReset?.()
      }
      else if (type === 'error') throw new ApiError(event.message || '模型调用失败', { code: 'UPSTREAM' })
      else if (type === 'aborted') return { meta, done: null, aborted: true }
    }
  }
  return { meta, done, truncated: Boolean(done?.truncated) || (!done && !signal?.aborted) }
}