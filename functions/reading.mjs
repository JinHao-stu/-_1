// ============================================================
// 阅读与房间记录 · EPUB 进度、阅读偏好、房间内对话
// ------------------------------------------------------------
// 这三样以前都只写在浏览器本地：换设备进度就没了，房间里聊过的话也没了。
// 这里收成一份文档，按「谁的更新用谁的」合并：
//   - locations：每个格子的 EPUB CFI 位置，带更新时间；
//   - prefs：字号与主题这类小偏好；
//   - rooms：房间对话，每间限长，总量有硬上限。
// 合并策略是逐键取较新者，不做整份覆盖——否则两台设备轮流用会互相抹掉进度。
// ============================================================

export const READING_LIMITS = Object.freeze({
  cells: 400,
  cfiChars: 400,
  rooms: 120,
  messagesPerRoom: 40,
  textChars: 1200,
  totalChars: 2_400_000,
})

const TEXT_SIZES = [70, 80, 90, 100, 110, 120, 130, 150, 175, 200]
const THEMES = ['paper', 'sepia', 'night']

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const timeOf = (value) => {
  const t = Date.parse(value ?? '')
  return Number.isFinite(t) ? t : 0
}

function normalizeLocation(raw) {
  const cfi = text(raw?.cfi ?? raw, READING_LIMITS.cfiChars)
  if (!cfi || !/^(epubcfi|file:|#)/i.test(cfi)) return null
  return { cfi, updatedAt: text(raw?.updatedAt, 40) || new Date(0).toISOString() }
}

function normalizeMessage(raw) {
  if (!isRecord(raw)) return null
  const role = ['user', 'member', 'system', 'assistant'].includes(text(raw.role, 20)) ? text(raw.role, 20) : 'user'
  const content = text(raw.content ?? raw.text, READING_LIMITS.textChars)
  if (!content) return null
  return {
    id: text(raw.id, 80) || `msg_${timeOf(raw.at) || Date.now()}`,
    role,
    name: text(raw.name, 80),
    content,
    at: text(raw.at, 40) || new Date().toISOString(),
  }
}

export function normalizeReading(input) {
  const source = isRecord(input) ? input : {}
  const locations = {}
  const rawLocations = isRecord(source.locations) ? source.locations : {}
  for (const [key, value] of Object.entries(rawLocations).slice(0, READING_LIMITS.cells)) {
    const id = text(key, 100)
    const location = normalizeLocation(value)
    if (id && location) locations[id] = location
  }
  const rooms = {}
  const rawRooms = isRecord(source.rooms) ? source.rooms : {}
  for (const [key, value] of Object.entries(rawRooms).slice(0, READING_LIMITS.rooms)) {
    const id = text(key, 100)
    const list = (Array.isArray(value?.messages) ? value.messages : Array.isArray(value) ? value : [])
      .slice(-READING_LIMITS.messagesPerRoom)
      .map(normalizeMessage)
      .filter(Boolean)
    if (id && list.length) rooms[id] = { id, messages: list, updatedAt: text(value?.updatedAt, 40) || list.at(-1).at }
  }
  const prefs = isRecord(source.prefs) ? source.prefs : {}
  const size = Number(prefs.fontSize)
  const fontSizeOk = TEXT_SIZES.includes(size)
  const themeOk = THEMES.includes(text(prefs.theme, 20))
  return {
    version: 1,
    locations,
    rooms,
    // 「没设过」与「设成默认值」必须可区分：非法或缺失一律记 null，合并只覆盖非 null。
    // 否则一次坏写入就把用户已设好的偏好抹平——默认值本身合法，事后推不出原状态。
    prefs: {
      fontSize: fontSizeOk ? size : null,
      theme: themeOk ? text(prefs.theme, 20) : null,
      updatedAt: text(prefs.updatedAt, 40) || '',
    },
    updatedAt: text(source.updatedAt, 40),
  }
}

/**
 * 逐键合并：同一格子 / 同一房间都取更新时间较新的那份。
 * 返回的 changed 列出实际被覆盖的键，前端据此判断要不要提示「已恢复云端进度」。
 */
export function mergeReading(local, remote) {
  const a = normalizeReading(local)
  const b = normalizeReading(remote)
  const merged = { version: 1, locations: { ...a.locations }, rooms: { ...a.rooms }, prefs: { ...a.prefs }, updatedAt: new Date().toISOString() }
  const changed = { locations: [], rooms: [], prefs: false }
  for (const [id, location] of Object.entries(b.locations)) {
    const mine = merged.locations[id]
    if (!mine || timeOf(location.updatedAt) > timeOf(mine.updatedAt)) {
      merged.locations[id] = location
      changed.locations.push(id)
    }
  }
  for (const [id, room] of Object.entries(b.rooms)) {
    const mine = merged.rooms[id]
    if (!mine || timeOf(room.updatedAt) > timeOf(mine.updatedAt)) {
      merged.rooms[id] = room
      changed.rooms.push(id)
    }
  }
  if (timeOf(b.prefs.updatedAt) > timeOf(a.prefs.updatedAt)) {
    const nextSize = b.prefs.fontSize ?? a.prefs.fontSize
    const nextTheme = b.prefs.theme ?? a.prefs.theme
    if (nextSize !== a.prefs.fontSize || nextTheme !== a.prefs.theme) changed.prefs = true
    merged.prefs = { fontSize: nextSize, theme: nextTheme, updatedAt: b.prefs.updatedAt || a.prefs.updatedAt }
  }
  if (JSON.stringify(merged).length > READING_LIMITS.totalChars) {
    // 超限时先砍最旧房间的对话：进度与偏好必须保住，历史聊天可以少留。
    const ids = Object.keys(merged.rooms).sort((x, y) => timeOf(merged.rooms[x].updatedAt) - timeOf(merged.rooms[y].updatedAt))
    while (JSON.stringify(merged).length > READING_LIMITS.totalChars && ids.length) delete merged.rooms[ids.shift()]
  }
  return { merged, changed }
}

/** 记录一次阅读位置：CFI 不合法就拒绝，不写脏进度。 */
export function recordLocation(input, cellId, cfi, now = new Date()) {
  const state = normalizeReading(input)
  const id = text(cellId, 100)
  const location = normalizeLocation({ cfi, updatedAt: now.toISOString() })
  if (!id || !location) return { state, ok: false, reason: '进度位置不合法' }
  state.locations[id] = location
  state.updatedAt = location.updatedAt
  return { state, ok: true }
}

export function recordRoomChat(input, roomId, messages, now = new Date()) {
  const state = normalizeReading(input)
  const id = text(roomId, 100)
  const list = (Array.isArray(messages) ? messages : []).slice(-READING_LIMITS.messagesPerRoom).map(normalizeMessage).filter(Boolean)
  if (!id) return { state, ok: false, reason: '缺少房间 id' }
  if (!list.length) {
    delete state.rooms[id]
    return { state, ok: true, cleared: true }
  }
  state.rooms[id] = { id, messages: list, updatedAt: now.toISOString() }
  state.updatedAt = now.toISOString()
  return { state, ok: true }
}

export function recordPrefs(input, prefs, now = new Date()) {
  const state = normalizeReading(input)
  const size = Number(prefs?.fontSize)
  state.prefs = {
    fontSize: TEXT_SIZES.includes(size) ? size : (state.prefs.fontSize ?? null),
    theme: THEMES.includes(text(prefs?.theme, 20)) ? text(prefs.theme, 20) : (state.prefs.theme ?? null),
    updatedAt: now.toISOString(),
  }
  return { state, ok: true }
}

/** 给消费者看的生效值：null 才落回默认，已设过的值不会被覆盖。 */
export function effectivePrefs(state) {
  const normalized = normalizeReading(state)
  return {
    fontSize: normalized.prefs.fontSize ?? 100,
    theme: normalized.prefs.theme ?? 'paper',
    updatedAt: normalized.prefs.updatedAt,
  }
}

export function readingDigest(input) {
  const state = normalizeReading(input)
  return {
    locations: Object.keys(state.locations).length,
    rooms: Object.keys(state.rooms).length,
    messages: Object.values(state.rooms).reduce((sum, room) => sum + room.messages.length, 0),
    prefs: effectivePrefs(state),
    bytes: JSON.stringify(state).length,
  }
}
