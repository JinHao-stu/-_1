'use strict'

// 同时启动本地 API 与 Vite 开发服务器。
// 用项目内 Node 运行时也可以直接：node ../server/dev.js

const { spawn } = require('child_process')
const net = require('net')
const path = require('path')

const node = process.execPath
const serverEntry = path.join(__dirname, 'index.js')
const appDir = path.join(__dirname, '..', 'app')
const viteEntry = path.join(appDir, 'node_modules', 'vite', 'bin', 'vite.js')
const DEFAULT_PORT = 8787

const children = []

function portFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(port, host)
  })
}

// 端口被别的项目占走时不能让 API 静默退出：以前发生过——8787 被另一个本地服务占着，
// API 起不来，Vite 却照样把 /api 代理到 8787，于是页面能开、数据全是空的，
// 用户看到的只是一句"网页加载失败"。这里自动换端口，并让代理跟着走。
async function pickPort(preferred) {
  if (await portFree(preferred)) return preferred
  for (let candidate = preferred + 1; candidate <= preferred + 20; candidate += 1) {
    if (await portFree(candidate)) return candidate
  }
  return preferred
}

function start(cmd, args, cwd, env) {
  const child = spawn(cmd, args, { stdio: 'inherit', cwd, env })
  children.push(child)
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`[dev] 子进程退出：${path.basename(args[0] || cmd)} code=${code}`)
  })
  return child
}

async function main() {
  const requested = Number(process.env.PORT || DEFAULT_PORT) || DEFAULT_PORT
  const port = await pickPort(requested)
  const origin = `http://127.0.0.1:${port}`
  if (port !== requested) {
    console.warn(`\n[dev] ${requested} 已被别的进程占用（可能是你另一个本地服务）。API 改用 ${port}，Vite 的 /api 会自动跟过去。\n`)
  }
  console.log(`\n  COISLE dev · API :${port} · Vite :5173\n`)

  const env = { ...process.env, PORT: String(port), COISLE_API_ORIGIN: origin }
  const api = start(node, [serverEntry], __dirname, env)
  api.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[dev] API 没起来（code=${code}）。检查 ${origin} 是否被占用，或看上面的报错。`)
    }
  })
  await new Promise((resolve) => setTimeout(resolve, 350))
  start(node, [viteEntry, '--host', '127.0.0.1'], appDir, env)
}

function shutdown(signal) {
  for (const child of children) {
    if (!child.killed) child.kill(signal)
  }
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

main().catch((error) => {
  console.error('[dev] 启动失败：', error?.message || error)
  process.exit(1)
})
