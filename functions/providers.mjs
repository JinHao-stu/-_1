'use strict'

// 多模型适配层：OpenAI 兼容 / Anthropic / Gemini。
// 只使用 Node 内置 fetch；上游请求可被客户端断开时中止。

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '')
}

function endpoint(profile, kind) {
  const base = trimSlash(profile.baseUrl)
  if (profile.type === 'anthropic') {
    const root = /\/v1$/.test(base) ? base : `${base}/v1`
    return kind === 'models' ? `${root}/models` : `${root}/messages`
  }
  if (profile.type === 'gemini') {
    const root = /\/v1beta$/.test(base) ? base : `${base}/v1beta`
    return `${root}/models`
  }
  // openai / ollama / custom
  if (kind === 'models') return `${base}/models`
  return `${base}/chat/completions`
}

function headersFor(profile) {
  const h = { 'Content-Type': 'application/json' }
  if (profile.type === 'anthropic') {
    h['x-api-key'] = profile.apiKey
    h['anthropic-version'] = '2023-06-01'
  } else if (profile.type === 'gemini') {
    h['x-goog-api-key'] = profile.apiKey
  } else {
    if (profile.apiKey) h.Authorization = `Bearer ${profile.apiKey}`
  }
  return h
}

function normalizeMessages(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((m) => m && m.content != null)
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user', content: String(m.content) }))
}

// Anthropic / Gemini 要求 user/model 交替出现；把相邻同角色消息合并。
function mergeAlternating(msgs) {
  const out = []
  for (const m of msgs) {
    if (m.role === 'system') continue
    const last = out[out.length - 1]
    if (last && last.role === m.role) last.content += `\n\n${m.content}`
    else out.push({ ...m })
  }
  return out
}

function buildRequest(profile, { messages, system, temperature, maxTokens, stream, reasoningEffort }) {
  const msgs = normalizeMessages(messages)
  const temp = Number.isFinite(Number(temperature)) ? Number(temperature) : 0.7
  const max = Number.isFinite(Number(maxTokens)) ? Number(maxTokens) : 2048
  const effort = ['low', 'medium', 'high'].includes(reasoningEffort) ? reasoningEffort : ''

  if (profile.type === 'anthropic') {
    const body = {
      model: profile.model,
      max_tokens: max,
      temperature: temp,
      stream: Boolean(stream),
      messages: mergeAlternating(msgs).map((m) => ({ role: m.role, content: m.content })),
    }
    if (system) body.system = system
    return { url: endpoint(profile, 'chat'), headers: headersFor(profile), body }
  }

  if (profile.type === 'gemini') {
    const contents = []
    for (const m of mergeAlternating(msgs)) {
      contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })
    }
    const body = {
      contents,
      generationConfig: { temperature: temp, maxOutputTokens: max },
    }
    if (system) body.systemInstruction = { parts: [{ text: system }] }
    const base = trimSlash(profile.baseUrl)
    const root = /\/v1beta$/.test(base) ? base : `${base}/v1beta`
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent'
    return {
      url: `${root}/models/${encodeURIComponent(profile.model)}:${method}`,
      headers: headersFor(profile),
      body,
    }
  }

  // OpenAI 兼容
  const body = {
    model: profile.model,
    messages: system ? [{ role: 'system', content: system }, ...msgs] : msgs,
    temperature: temp,
    max_tokens: max,
    stream: Boolean(stream),
  }
  // 推理强度：只在明确支持的端点上发送，避免未知字段被上游 400。
  if (effort) {
    const host = String(profile.baseUrl || '')
    if (/openrouter\.ai/i.test(host)) body.reasoning = { effort }
    else if (/^(?:o[1-9](?:-|$)|gpt-5|gpt-6)/i.test(String(profile.model || ''))) body.reasoning_effort = effort
  }
  return { url: endpoint(profile, 'chat'), headers: headersFor(profile), body }
}

function errorFromBody(status, text) {
  let msg = text
  try {
    const j = JSON.parse(text)
    msg = j.error?.message || j.message || j.error?.type || text
  } catch { /* keep raw */ }
  const err = new Error(`上游返回 ${status}：${String(msg).slice(0, 500)}`)
  err.status = status
  return err
}

// 新一代 OpenAI 模型把 max_tokens 改成了 max_completion_tokens，且部分模型不接受 temperature。
// 收到明确的 400 时做一次等价重试，避免用户被迫理解各家的参数变迁。
async function postWithFallback(url, headers, body, signal) {
  let payload = body
  let res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal })
  if (res.ok || res.status !== 400) return res
  const text = await res.clone().text()
  let changed = false
  if (/max_completion_tokens/i.test(text) && payload.max_tokens != null) {
    const { max_tokens: mt, ...rest } = payload
    payload = { ...rest, max_completion_tokens: mt }
    changed = true
  }
  if (/temperature/i.test(text) && payload.temperature != null) {
    const { temperature, ...rest } = payload
    payload = rest
    changed = true
  }
  if (!changed) return res
  res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal })
  return res
}

// 只提取各提供商「真实返回」的推理片段；上游没有给就返回空字符串，绝不伪造。
// - OpenAI 兼容：delta.reasoning_content（DeepSeek 等）/ delta.reasoning（OpenRouter 等）
// - Anthropic：thinking_delta / thinking content block
// - Gemini：parts[].thought === true 的思考片段
function isReasoningPart(part) {
  if (!part || typeof part !== 'object') return false
  return part.type === 'reasoning' || part.type === 'thinking' || part.thought === true
}

function reasoningOf(data, profile) {
  if (!data || typeof data !== 'object') return ''
  if (profile.type === 'anthropic') {
    if (data.type === 'content_block_delta') {
      const d = data.delta || {}
      return d.type === 'thinking_delta' && typeof d.thinking === 'string' ? d.thinking : ''
    }
    if (data.type === 'content_block_start') {
      const cb = data.content_block || {}
      return cb.type === 'thinking' && typeof cb.thinking === 'string' ? cb.thinking : ''
    }
    if (Array.isArray(data.content)) {
      return data.content
        .filter((c) => c && c.type === 'thinking' && typeof c.thinking === 'string')
        .map((c) => c.thinking)
        .join('')
    }
    return ''
  }
  if (profile.type === 'gemini') {
    const parts = data.candidates?.[0]?.content?.parts || []
    return parts.filter((p) => p && p.thought === true && typeof p.text === 'string').map((p) => p.text).join('')
  }
  const choice = data.choices?.[0]
  const message = choice?.delta || choice?.message || {}
  const raw = message.reasoning_content ?? message.reasoning
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('')
  if (Array.isArray(message.content)) {
    return message.content.filter(isReasoningPart).map((p) => p.text || '').join('')
  }
  return ''
}

function extractText(data, profile) {
  if (!data || typeof data !== 'object') return ''
  if (profile.type === 'anthropic') {
    if (data.type === 'content_block_delta') return data.delta?.text || ''
    if (data.type === 'content_block_start') return data.content_block?.text || ''
    if (data.type === 'message_start') return data.message?.content?.[0]?.text || ''
    return ''
  }
  if (profile.type === 'gemini') {
    const parts = data.candidates?.[0]?.content?.parts || []
    return parts.filter((p) => p && p.thought !== true).map((p) => p.text || '').join('')
  }
  const choice = data.choices?.[0]
  const delta = choice?.delta?.content ?? choice?.message?.content ?? ''
  if (typeof delta === 'string') return delta
  if (Array.isArray(delta)) return delta.filter((p) => !isReasoningPart(p)).map((p) => p.text || '').join('')
  return ''
}

function upstreamErrorOf(json, profile) {
  if (!json || typeof json !== 'object') return null
  if (json.error) {
    return String(json.error.message || json.error.type || JSON.stringify(json.error)).slice(0, 500)
  }
  if (profile.type === 'anthropic' && json.type === 'error') {
    return String(json.error?.message || 'Anthropic 返回错误').slice(0, 500)
  }
  if (profile.type === 'gemini') {
    const blocked = json.promptFeedback?.blockReason
    if (blocked) return `Gemini 拒绝生成：${blocked}`
    const reason = json.candidates?.[0]?.finishReason
    if (reason && ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(reason) && !extractText(json, profile)) {
      return `Gemini 因 ${reason} 停止生成`
    }
  }
  return null
}

async function callProvider(profile, opts, signal) {
  if (!profile) throw new Error('尚未配置模型')
  if (!profile.baseUrl) throw new Error('缺少 Base URL')
  if (!profile.model) throw new Error('缺少模型名称')
  const { url, headers, body } = buildRequest(profile, { ...opts, stream: false })
  const res = await postWithFallback(url, headers, body, signal)
  const text = await res.text()
  if (!res.ok) throw errorFromBody(res.status, text)
  let json
  try { json = JSON.parse(text) } catch { throw new Error('上游返回非 JSON 内容') }
  const upstreamError = upstreamErrorOf(json, profile)
  if (upstreamError) throw new Error(upstreamError)
  if (profile.type === 'anthropic') {
    return (json.content || []).filter((c) => !isReasoningPart(c)).map((c) => c.text || '').join('')
  }
  if (profile.type === 'gemini') {
    return (json.candidates?.[0]?.content?.parts || []).filter((p) => p && p.thought !== true).map((p) => p.text || '').join('')
  }
  const content = json.choices?.[0]?.message?.content
  if (Array.isArray(content)) return content.filter((p) => !isReasoningPart(p)).map((p) => p.text || '').join('')
  return content || ''
}

// 兼容两种调用方式：
//   streamProvider(profile, opts, onDelta, signal, onReasoning)
//   streamProvider(profile, opts, { onDelta, onReasoning, signal })
// onReasoning 只在提供商真实返回推理片段时被调用（OpenAI reasoning_content /
// Anthropic thinking_delta / Gemini thought parts），没有就永远不会触发。
async function streamProvider(profile, opts, onDelta, signal, onReasoning) {
  let deltaCb = onDelta
  let reasoningCb = onReasoning
  let abortSignal = signal
  if (onDelta && typeof onDelta === 'object') {
    deltaCb = onDelta.onDelta
    reasoningCb = onDelta.onReasoning
    abortSignal = onDelta.signal ?? signal
  }
  if (!profile) throw new Error('尚未配置模型')
  const { url, headers, body } = buildRequest(profile, { ...opts, stream: true })
  const res = await postWithFallback(url, headers, body, abortSignal)
  if (!res.ok) {
    const text = await res.text()
    throw errorFromBody(res.status, text)
  }
  const ctype = res.headers.get('content-type') || ''
  if (!res.body || ctype.includes('application/json')) {
    const text = await res.text()
    let json
    try { json = JSON.parse(text) } catch { throw new Error('上游返回非流式内容') }
    let out
    if (profile.type === 'anthropic') {
      out = (json.content || []).filter((c) => !isReasoningPart(c)).map((c) => c.text || '').join('')
    } else if (profile.type === 'gemini') {
      out = (json.candidates?.[0]?.content?.parts || []).filter((p) => p && p.thought !== true).map((p) => p.text || '').join('')
    } else {
      const content = json.choices?.[0]?.message?.content
      out = Array.isArray(content)
        ? content.filter((p) => !isReasoningPart(p)).map((p) => (typeof p === 'string' ? p : p?.text || '')).join('')
        : (content || '')
    }
    if (upstreamErrorOf(json, profile)) throw new Error(upstreamErrorOf(json, profile))
    if (!out.trim()) throw new Error('模型返回了空内容')
    const reasoning = reasoningOf(json, profile)
    if (reasoning && reasoningCb) reasoningCb(reasoning)
    if (deltaCb) deltaCb(out)
    const nonStreamReason = json.choices?.[0]?.finish_reason || json.stop_reason || json.candidates?.[0]?.finishReason || ''
    return { text: out, finishReason: String(nonStreamReason || '') }
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  let finishReason = ''
  let done = false
  while (!done) {
    const { value, done: end } = await reader.read()
    if (end) break
    buffer += decoder.decode(value, { stream: true })
    let idx
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '')
      buffer = buffer.slice(idx + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload) continue
      if (payload === '[DONE]') { done = true; break }
      let json
      try { json = JSON.parse(payload) } catch { continue }
      const upstreamError = upstreamErrorOf(json, profile)
      if (upstreamError) throw new Error(upstreamError)
      const reasonPiece = json.choices?.[0]?.finish_reason || json.delta?.stop_reason || json.message?.stop_reason || json.candidates?.[0]?.finishReason
      if (reasonPiece) finishReason = String(reasonPiece)
      const reasoningPiece = reasoningOf(json, profile)
      if (reasoningPiece && reasoningCb) reasoningCb(reasoningPiece)
      const piece = extractText(json, profile)
      if (piece) { full += piece; if (deltaCb) deltaCb(piece) }
    }
  }
  if (!full.trim()) throw new Error('模型没有返回内容（可能被安全策略拦截，或上游返回为空）')
  return { text: full, finishReason }
}

function guessDefaultBase(type) {
  switch (type) {
    case 'anthropic': return 'https://api.anthropic.com'
    case 'gemini': return 'https://generativelanguage.googleapis.com'
    case 'ollama': return 'http://127.0.0.1:11434/v1'
    default: return 'https://api.openai.com/v1'
  }
}

async function listModels(profile, signal) {
  if (!profile?.baseUrl) throw new Error('缺少 Base URL')
  const url = endpoint(profile, 'models')
  const res = await fetch(url, { headers: headersFor(profile), signal })
  const text = await res.text()
  if (!res.ok) throw errorFromBody(res.status, text)
  const json = JSON.parse(text)
  let ids = []
  if (profile.type === 'gemini') ids = (json.models || []).map((m) => String(m.name || '').replace(/^models\//, '')).filter(Boolean)
  else ids = (json.data || json.models || []).map((m) => m.id || m.name).filter(Boolean)
  return [...new Set(ids)].sort()
}

async function testConnection(profile, signal) {
  const started = Date.now()
  const text = await callProvider(profile, {
    messages: [{ role: 'user', content: '只回复两个字母：OK' }],
    system: '',
    temperature: 0,
    maxTokens: 16,
  }, signal)
  return { ok: true, latency: Date.now() - started, sample: String(text).slice(0, 60) }
}

export {
  callProvider,
  streamProvider,
  listModels,
  testConnection,
  guessDefaultBase,
}