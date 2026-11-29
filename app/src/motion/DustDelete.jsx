import React, { useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import './motion.css'

// Dust delete：点删除时，按钮先碎成一把尘，再真正执行。
// 手感来自 designbookmark 的 dust-delete（粒子初速随机、重力下坠、快速淡出）。
// 这里用 DOM 粒子 + CSS 过渡实现，不引入 canvas，代价小、可直接放在列表里。
const PARTICLE_COUNT = 14

export default function DustDelete({ onConfirm, label = '删除', title = '', size = 11, className = '' }) {
  const [bursting, setBursting] = useState(false)
  const timerRef = useRef(null)

  const trigger = (event) => {
    event?.stopPropagation?.()
    if (bursting) return
    setBursting(true)
    timerRef.current = window.setTimeout(() => {
      setBursting(false)
      onConfirm?.()
    }, 280)
  }

  return (
    <button
      type="button"
      className={`dust-delete ${bursting ? 'is-bursting' : ''} ${className}`.trim()}
      onClick={trigger}
      aria-label={label}
      title={title || label}
    >
      <span className="dust-delete-icon"><Trash2 size={size} /></span>
      {bursting ? (
        <span className="dust-delete-particles" aria-hidden="true">
          {Array.from({ length: PARTICLE_COUNT }).map((_, i) => {
            const angle = (i / PARTICLE_COUNT) * Math.PI * 2 + Math.random() * 0.5
            const dist = 14 + Math.random() * 18
            return (
              <i
                key={i}
                style={{
                  '--dx': `${Math.cos(angle) * dist}px`,
                  '--dy': `${Math.sin(angle) * dist + 8}px`,
                  '--delay': `${Math.random() * 40}ms`,
                  '--size': `${1.5 + Math.random() * 2}px`,
                }}
              />
            )
          })}
        </span>
      ) : null}
    </button>
  )
}