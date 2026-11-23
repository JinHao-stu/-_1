'use strict'

// 同时启动本地 API（8787）与 Vite 开发服务器（5173）。
// 用项目内 Node 运行时也可以直接：node ../server/dev.js

const { spawn } = require('child_process')
const path = require('path')

const node = process.execPath
const serverEntry = path.join(__dirname, 'index.js')
const appDir = path.join(__dirname, '..', 'app')
const viteEntry = path.join(appDir, 'node_modules', 'vite', 'bin', 'vite.js')

const children = []

function start(cmd, args, cwd) {
  const child = spawn(cmd, args, { stdio: 'inherit', cwd, env: process.env })
  children.push(child)
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`[dev] 子进程退出：${path.basename(args[0] || cmd)} code=${code}`)
  })
  return child
}

console.log('\n  COISLE dev · API :8787 · Vite :5173\n')
start(node, [serverEntry], __dirname)
setTimeout(() => {
  start(node, [viteEntry, '--host', '127.0.0.1'], appDir)
}, 350)

function shutdown(signal) {
  for (const child of children) {
    if (!child.killed) child.kill(signal)
  }
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))