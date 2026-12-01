/**
 * 逐面开关：新链路出问题时可以只关掉一个面，旧实现继续跑。
 * 存储只在本机，不影响服务端。
 */
const KEY = 'coisle.runtime.flags.v1'
export const DEFAULT_FLAGS = Object.freeze({
  sessionSpine: true,
  serverDirector: true,
  crossPageLinks: true,
  generatedGames: true,
  videoProxy: true,
  artifactRegistry: true,
  diagnosticProbe: true,
})

export function readFlags() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return { ...DEFAULT_FLAGS, ...(raw && typeof raw === 'object' ? raw : {}) }
  } catch {
    return { ...DEFAULT_FLAGS }
  }
}

export function flagOn(name, fallback = true) {
  const flags = readFlags()
  return Object.prototype.hasOwnProperty.call(flags, name) ? flags[name] !== false : fallback
}

export function setFlag(name, value) {
  const flags = readFlags()
  flags[name] = value !== false
  try { localStorage.setItem(KEY, JSON.stringify(flags)) } catch { /* quota */ }
  return flags
}