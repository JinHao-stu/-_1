import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './styles/global.css'
import './styles/motion-quality.css'
// 引入全部 bits 组件：确保构建期校验全部 36 个组件（D6 Show-Me）
import './components/bits'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
