const TABLE = 'coisle_api_usage'
const TIME_ZONE = 'Asia/Shanghai'

export const DEFAULT_SITE_POLICY = {
  enabled: true,
  ownerBypass: true,
  // 自治区总闸：关掉之后 /region/api/* 一律 410，前端把入口整块摘掉。
  // 默认 true 是对既有站点的向后兼容（老数据没这个字段 = 保持开启）。
  regionEnabled: true,
  limits: {
    dailyRequests: 60,
    dailyTokens: 120000,
    monthlyTokens: 1500000,
  },
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

export function normalizeSitePolicy(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const limits = source.limits && typeof source.limits === 'object' ? source.limits : {}
  return {
    enabled: source.enabled !== false,
    ownerBypass: source.ownerBypass !== false,
    regionEnabled: source.regionEnabled !== false,
    limits: {
      dailyRequests: clampInt(limits.dailyRequests, 0, 100000, DEFAULT_SITE_POLICY.limits.dailyRequests),
      dailyTokens: clampInt(limits.dailyTokens, 0, 50000000, DEFAULT_SITE_POLICY.limits.dailyTokens),
      monthlyTokens: clampInt(limits.monthlyTokens, 0, 500000000, DEFAULT_SITE_POLICY.limits.monthlyTokens),
    },
  }
}

function dateParts(date = new Date()) {
  const text = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
  return { day: text, month: text.slice(0, 7) }
}

export function usagePeriods(date = new Date()) {
  return dateParts(date)
}

export function dayResetAt(date = new Date()) {
  const { day } = dateParts(date)
  return new Date(new Date(`${day}T00:00:00+08:00`).getTime() + 24 * 60 * 60 * 1000).toISOString()
}

export function monthResetAt(date = new Date()) {
  const { month } = dateParts(date)
  const [year, mon] = month.split('-').map(Number)
  const next = new Date(Date.UTC(year, mon, 1, -8, 0, 0))
  return next.toISOString()
}

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3)
}

export function estimatePromptTokens({ messages, system } = {}) {
  const parts = [String(system || '')]
  for (const message of Array.isArray(messages) ? messages : []) {
    parts.push(String(message?.content || ''))
  }
  return estimateTokens(parts.join('\n'))
}

function number(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function emptyRow(ownerId, period) {
  return { owner_id: ownerId, period, requests: 0, prompt_tokens: 0, completion_tokens: 0, chars: 0 }
}

function normalizeRow(row, ownerId, period) {
  return {
    owner_id: String(row?.owner_id || ownerId || ''),
    period: String(row?.period || period || ''),
    requests: number(row?.requests),
    prompt_tokens: number(row?.prompt_tokens),
    completion_tokens: number(row?.completion_tokens),
    chars: number(row?.chars),
  }
}

function tokensOf(row) {
  return number(row.prompt_tokens) + number(row.completion_tokens)
}

async function readRow(db, ownerId, period) {
  const { data, error } = await db
    .from(TABLE)
    .select('owner_id,period,requests,prompt_tokens,completion_tokens,chars')
    .eq('owner_id', ownerId)
    .eq('period', period)
    .limit(1)
  if (error) throw new Error('usage_read_failed')
  const row = Array.isArray(data) ? data[0] : null
  return row ? normalizeRow(row, ownerId, period) : null
}

async function readRowMeta(db, ownerId, period) {
  const { data, error } = await db
    .from(TABLE)
    .select('owner_id,period,requests,prompt_tokens,completion_tokens,chars,updated_at')
    .eq('owner_id', ownerId)
    .eq('period', period)
    .limit(1)
  if (error) throw new Error('usage_read_failed')
  const row = Array.isArray(data) ? data[0] : null
  return row || null
}

async function bump(db, ownerId, period, delta) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const existing = await readRowMeta(db, ownerId, period)
    let now = new Date().toISOString()
    if (!existing) {
      const row = {
        owner_id: ownerId,
        period,
        requests: delta.requests,
        prompt_tokens: delta.promptTokens,
        completion_tokens: delta.completionTokens,
        chars: delta.chars,
        updated_at: now,
      }
      try {
        const { error } = await db.from(TABLE).insert(row)
        if (!error) return
      } catch { /* fall through to CAS retry */ }
      continue
    }
    const base = normalizeRow(existing, ownerId, period)
    const expectedMs = Date.parse(existing.updated_at)
    if (Number.isFinite(expectedMs) && Date.parse(now) <= expectedMs) {
      now = new Date(expectedMs + 1).toISOString()
    }
    const next = {
      requests: base.requests + delta.requests,
      prompt_tokens: base.prompt_tokens + delta.promptTokens,
      completion_tokens: base.completion_tokens + delta.completionTokens,
      chars: base.chars + delta.chars,
      updated_at: now,
    }
    const { data, error } = await db
      .from(TABLE)
      .update(next)
      .eq('owner_id', ownerId)
      .eq('period', period)
      .eq('updated_at', existing.updated_at)
      .select('owner_id')
    if (error) throw new Error('usage_write_failed')
    if (Array.isArray(data) && data.length > 0) return
  }
  throw new Error('usage_write_conflict')
}

export async function recordUsage(db, ownerId, usage = {}, { source = 'site' } = {}) {
  const delta = {
    requests: Math.max(1, Math.round(number(usage.requests) || 1)),
    promptTokens: Math.round(number(usage.promptTokens)),
    completionTokens: Math.round(number(usage.completionTokens)),
    chars: Math.round(number(usage.chars)),
  }
  const { day, month } = dateParts()
  const suffix = source === 'own' ? '@own' : ''
  await Promise.all([
    bump(db, ownerId, `${day}${suffix}`, delta),
    bump(db, ownerId, `${month}${suffix}`, delta),
  ])
}

function deny(status, code, message, { limits, used, resetAt, period }) {
  return {
    ok: false,
    status,
    code,
    message,
    extra: { resetAt, period, limits, used },
  }
}

function quotaState(limits, daily, monthly, resetAt) {
  return {
    limits,
    used: {
      dailyRequests: daily.requests,
      dailyTokens: tokensOf(daily),
      monthlyTokens: tokensOf(monthly),
    },
    resetAt,
  }
}

export async function checkQuota(db, ownerId, policy, { siteOwnerId = '' } = {}) {
  const normalized = normalizeSitePolicy(policy)
  const { day, month } = dateParts()
  const resetAt = normalized.limits.dailyRequests || normalized.limits.dailyTokens
    ? dayResetAt()
    : monthResetAt()
  if (!normalized.enabled) {
    return deny(403, 'site_api_disabled', '站点公共 API 已由管理员暂停。你仍可在「设置 → 模型与 API」中使用自己的 Key。', {
      limits: normalized.limits,
      used: null,
      resetAt: null,
      period: day,
    })
  }
  if (normalized.ownerBypass && siteOwnerId && ownerId === siteOwnerId) {
    return { ok: true, bypass: true, quota: { limits: normalized.limits, used: null, bypass: true, resetAt: null, period: day } }
  }
  let daily
  let monthly
  try {
    [daily, monthly] = await Promise.all([
      readRow(db, ownerId, day).then((row) => row || emptyRow(ownerId, day)),
      readRow(db, ownerId, month).then((row) => row || emptyRow(ownerId, month)),
    ])
  } catch {
    return { ok: true, degraded: true, quota: { limits: normalized.limits, used: null, degraded: true, resetAt, period: day } }
  }
  const state = quotaState(normalized.limits, daily, monthly, resetAt)
  if (normalized.limits.dailyRequests > 0 && daily.requests >= normalized.limits.dailyRequests) {
    return deny(429, 'quota_exceeded', `今日公共 API 请求额度已用完（${daily.requests}/${normalized.limits.dailyRequests}）。${formatReset(resetAt)} 重置，或使用自己的 Key。`, {
      limits: normalized.limits,
      used: state.used,
      resetAt,
      period: day,
    })
  }
  if (normalized.limits.dailyTokens > 0 && tokensOf(daily) >= normalized.limits.dailyTokens) {
    return deny(429, 'quota_exceeded', `今日公共 API Token 额度已用完（${tokensOf(daily)}/${normalized.limits.dailyTokens}）。${formatReset(resetAt)} 重置，或使用自己的 Key。`, {
      limits: normalized.limits,
      used: state.used,
      resetAt,
      period: day,
    })
  }
  if (normalized.limits.monthlyTokens > 0 && tokensOf(monthly) >= normalized.limits.monthlyTokens) {
    return deny(429, 'quota_exceeded', `本月公共 API Token 额度已用完（${tokensOf(monthly)}/${normalized.limits.monthlyTokens}）。${formatReset(monthResetAt())} 重置，或使用自己的 Key。`, {
      limits: normalized.limits,
      used: state.used,
      resetAt: monthResetAt(),
      period: month,
    })
  }
  return { ok: true, quota: { ...state, period: day } }
}

function formatReset(iso) {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: TIME_ZONE,
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return ''
  }
}

function totals(rows) {
  return rows.reduce((acc, row) => ({
    requests: acc.requests + number(row.requests),
    tokens: acc.tokens + tokensOf(row),
    chars: acc.chars + number(row.chars),
  }), { requests: 0, tokens: 0, chars: 0 })
}

export async function getUsageSummary(db, { ownerId, isOwner = false, date = new Date() } = {}) {
  const { day, month } = dateParts(date)
  if (!isOwner) {
    const [daily, monthly] = await Promise.all([
      readRow(db, ownerId, day).catch(() => emptyRow(ownerId, day)),
      readRow(db, ownerId, month).catch(() => emptyRow(ownerId, month)),
    ]).then(([d, m]) => [d || emptyRow(ownerId, day), m || emptyRow(ownerId, month)])
    return {
      scope: 'self',
      day,
      month,
      daily: { requests: daily.requests, tokens: tokensOf(daily), chars: daily.chars },
      monthly: { requests: monthly.requests, tokens: tokensOf(monthly), chars: monthly.chars },
      top: [],
    }
  }
  try {
    const [dailyResult, monthlyResult] = await Promise.all([
      db.from(TABLE).select('owner_id,period,requests,prompt_tokens,completion_tokens,chars').eq('period', day),
      db.from(TABLE).select('owner_id,period,requests,prompt_tokens,completion_tokens,chars').eq('period', month),
    ])
    if (dailyResult.error || monthlyResult.error) throw new Error('usage_read_failed')
    const rows = (dailyResult.data || []).map((row) => normalizeRow(row, row.owner_id, day))
    const top = rows
      .slice()
      .sort((a, b) => b.requests - a.requests || tokensOf(b) - tokensOf(a))
      .slice(0, 8)
      .map((row) => ({ ownerId: row.owner_id, requests: row.requests, tokens: tokensOf(row) }))
    return {
      scope: 'site',
      day,
      month,
      daily: totals(rows),
      monthly: totals((monthlyResult.data || []).map((row) => normalizeRow(row, row.owner_id, month))),
      top,
    }
  } catch {
    const daily = await readRow(db, ownerId, day).catch(() => null)
    const monthly = await readRow(db, ownerId, month).catch(() => null)
    return {
      scope: 'self',
      day,
      month,
      degraded: true,
      daily: { requests: daily?.requests || 0, tokens: daily ? tokensOf(daily) : 0, chars: daily?.chars || 0 },
      monthly: { requests: monthly?.requests || 0, tokens: monthly ? tokensOf(monthly) : 0, chars: monthly?.chars || 0 },
      top: [],
    }
  }
}