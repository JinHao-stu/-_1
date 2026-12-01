import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const proxy = {
  '/api': {
    target: 'http://127.0.0.1:8787',
    changeOrigin: true,
  },
}

export default defineConfig({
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
})