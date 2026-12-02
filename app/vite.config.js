import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 本地 API 地址。默认 8787，但那个端口很容易被别的本地进程占走。
// 真出过事：端口被另一个项目占用时，/api 会被静默代理到那个服务——
// 页面不报错，只是所有数据都是空的，看起来就像"网页加载失败"。
// 所以启动时探一次，认错了就大声说，而不是让用户去猜。
const apiOrigin = process.env.COISLE_API_ORIGIN || 'http://127.0.0.1:8787'

async function checkApiOrigin() {
  let payload = null
  try {
    const response = await fetch(`${apiOrigin}/api/health`, { signal: AbortSignal.timeout(1500) })
    payload = await response.json().catch(() => null)
  } catch (error) {
    console.warn(`\n[coisle] 连不上本地 API ${apiOrigin}（${String(error?.message || error).slice(0, 60)}）`)
    console.warn('[coisle] 先起服务：npm run dev:api；换端口时 PORT=8899 node server/index.js，并配 COISLE_API_ORIGIN。\n')
    return
  }
  if (!payload || payload.ok !== true || payload.dataDir === undefined) {
    console.warn(`\n[coisle] ${apiOrigin} 有应答，但它不像 COISLE 的 API：/api/health 返回 ${JSON.stringify(payload ?? null).slice(0, 80)}`)
    console.warn('[coisle] 端口很可能被别的项目占了，/api 会被代理到那边。用 COISLE_API_ORIGIN=http://127.0.0.1:8899 指到正确实例。\n')
  }
}

const proxy = {
  '/api': {
    target: apiOrigin,
    changeOrigin: true,
  },
}

export default defineConfig(async () => {
  await checkApiOrigin()
  return {
  plugins: [react()],
  server: {
    port: 5173,
    open: false,
    forwardConsole: false,
    // 前端直接复用仓库根的 functions/ 纯函数（director、learner-state、artifact-registry 等），
    // 开发服务器默认不允许访问 app/ 之外的文件，会把模块请求挡成 403。
    fs: { allow: ['..'] },
    proxy,
  },
  preview: {
    port: 4173,
    proxy,
  },
  }
})