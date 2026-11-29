// Excalidraw 的预构建包会读取 process.env.IS_PREACT。Vite 不会自动注入 process，
// 因此在一个静态模块里先补一个最小 shim；必须在动态 import Excalidraw 之前执行。
if (typeof globalThis !== 'undefined') {
  const current = globalThis.process
  if (!current || typeof current !== 'object') {
    globalThis.process = { env: { IS_PREACT: 'false', NODE_ENV: 'production' } }
  } else if (!current.env) {
    current.env = { IS_PREACT: 'false' }
  } else if (current.env.IS_PREACT == null) {
    current.env.IS_PREACT = 'false'
  }
}

let loader = null

export function loadExcalidraw() {
  if (!loader) {
    loader = import('@excalidraw/excalidraw')
  }
  return loader
}