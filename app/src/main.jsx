import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './styles/global.css'
import './styles/motion-quality.css'
// 引入全部 bits 组件：确保构建期校验全部 36 个组件（D6 Show-Me）
import './components/bits'

// 部署或本地重建后旧页面可能引用已删除的 chunk（知栖/灵感/专家团等懒加载视图 404）。
// 收到 Vite 预加载错误时自动刷新一次，避免用户看到“这个页面打不开”。
try {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()
    const key = 'coisle.chunkReloadAt'
    const last = Number(sessionStorage.getItem(key) || 0)
    if (Date.now() - last > 10000) {
      sessionStorage.setItem(key, String(Date.now()))
      window.location.reload()
    }
  })
} catch { /* ignore */ }

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
