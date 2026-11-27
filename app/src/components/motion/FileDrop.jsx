import React, { useEffect, useRef, useState } from 'react'
import { Check, FileUp, Upload, X } from 'lucide-react'
import { usePrefersReducedMotion, useTicker } from './spring.js'
import './FileDrop.css'

const RING_RADIUS = 9
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

function formatSize(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

/**
 * FileDrop — 拖入时区域抬升、文件 chip 飞入、圆环进度、完成变绿打勾。
 * 仅负责交互与进度表现；读取/解析交给 onFiles。
 *
 * 用法：
 *   <FileDrop
 *     accept=".md,.txt,.pdf"
 *     onFiles={(files) => importFiles(files)}  // 可返回 Promise
 *   />
 */
export default function FileDrop({
  onFiles,
  accept,
  multiple = true,
  label = '把文件拖到这里',
  hint = '支持 Markdown、PDF、图片等；也可以点击选择。',
  className = '',
}) {
  const reduce = usePrefersReducedMotion()
  const [dragging, setDragging] = useState(false)
  const [files, setFiles] = useState([])
  const [active, setActive] = useState(false)
  const inputRef = useRef(null)
  const dragCountRef = useRef(0)
  const ringRefs = useRef({})
  const progressRef = useRef({})
  const timersRef = useRef([])
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      timersRef.current.forEach((timer) => clearTimeout(timer))
    }
  }, [])

  const uploading = files.some((file) => file.status === 'uploading') || active

  useTicker((dt) => {
    const ids = Object.keys(progressRef.current)
    let any = false
    for (const id of ids) {
      const current = progressRef.current[id]
      if (current == null || current >= 0.9) continue
      any = true
      const next = current + (0.9 - current) * Math.min(1, dt * 2.6)
      progressRef.current[id] = next
      const ring = ringRefs.current[id]
      if (ring) {
        const bar = ring.querySelector('.fd-bar')
        if (bar) bar.style.strokeDashoffset = String(RING_LENGTH * (1 - next))
        const labelEl = ring.querySelector('.fd-ring-label')
        if (labelEl) labelEl.textContent = `${Math.round(next * 100)}%`
      }
    }
    if (!any && !uploading) setActive(false)
  }, uploading)

  const complete = (ids) => {
    if (!aliveRef.current) return
    ids.forEach((id) => { progressRef.current[id] = 1 })
    setFiles((list) => list.map((file) => (ids.includes(file.id) ? { ...file, status: 'done', progress: 1 } : file)))
    setActive(false)
  }

  const fail = (ids) => {
    if (!aliveRef.current) return
    setFiles((list) => list.map((file) => (ids.includes(file.id) ? { ...file, status: 'error' } : file)))
    setActive(false)
  }

  const handleFiles = (fileList) => {
    const incoming = Array.from(fileList || []).filter((file) => file && typeof file.name === 'string')
    if (!incoming.length) return
    const stamp = Date.now().toString(36)
    const records = incoming.map((file, index) => {
      const id = `fd_${stamp}_${index}_${Math.random().toString(36).slice(2, 6)}`
      progressRef.current[id] = 0
      return { id, name: file.name, size: file.size, status: 'uploading', progress: 0 }
    })
    setFiles((list) => [...records, ...list].slice(0, 8))
    setActive(true)
    const ids = records.map((record) => record.id)
    let result
    try {
      result = onFiles?.(incoming)
    } catch {
      fail(ids)
      return
    }
    if (result && typeof result.then === 'function') {
      result.then(() => complete(ids)).catch(() => fail(ids))
    } else {
      const timer = setTimeout(() => complete(ids), reduce ? 60 : 780)
      timersRef.current.push(timer)
    }
  }

  const onDragEnter = (event) => {
    event.preventDefault()
    if (!event.dataTransfer) return
    dragCountRef.current += 1
    setDragging(true)
  }
  const onDragOver = (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }
  const onDragLeave = (event) => {
    event.preventDefault()
    dragCountRef.current = Math.max(0, dragCountRef.current - 1)
    if (!dragCountRef.current) setDragging(false)
  }
  const onDrop = (event) => {
    event.preventDefault()
    dragCountRef.current = 0
    setDragging(false)
    handleFiles(event.dataTransfer?.files)
  }

  const removeFile = (id) => {
    delete progressRef.current[id]
    delete ringRefs.current[id]
    setFiles((list) => list.filter((file) => file.id !== id))
  }

  return (
    <div className={`file-drop ${className}`.trim()}>
      <div
        className={`fd-zone${dragging ? ' is-dragging' : ''}${reduce ? ' is-reduced' : ''}`}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        aria-label="文件拖放区域"
      >
        <div className="fd-zone-icon" aria-hidden="true">
          <FileUp size={20} strokeWidth={1.5} />
        </div>
        <div className="fd-zone-copy">
          <b>{dragging ? '松手即可导入' : label}</b>
          <span>{hint}</span>
        </div>
        <button type="button" className="fd-browse" onClick={() => inputRef.current?.click()}>
          <Upload size={13} /> 选择文件
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          hidden
          onChange={(event) => {
            handleFiles(event.target.files)
            event.target.value = ''
          }}
        />
      </div>

      {files.length ? (
        <ul className="fd-list" aria-label="已选择的文件">
          {files.map((file) => (
            <li key={file.id} className={`fd-chip is-${file.status}`}>
              {file.status === 'done' ? (
                <span className="fd-check" aria-hidden="true"><Check size={12} strokeWidth={2.6} /></span>
              ) : file.status === 'error' ? (
                <span className="fd-check is-error" aria-hidden="true"><X size={12} strokeWidth={2.6} /></span>
              ) : (
                <span
                  className="fd-ring"
                  ref={(element) => { if (element) ringRefs.current[file.id] = element; else delete ringRefs.current[file.id] }}
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 24 24">
                    <circle className="fd-track" cx="12" cy="12" r={RING_RADIUS} />
                    <circle
                      className="fd-bar"
                      cx="12"
                      cy="12"
                      r={RING_RADIUS}
                      strokeDasharray={RING_LENGTH}
                      strokeDashoffset={RING_LENGTH}
                    />
                  </svg>
                  <span className="fd-ring-label">0%</span>
                </span>
              )}
              <span className="fd-chip-copy">
                <span className="fd-chip-name" title={file.name}>{file.name}</span>
                <span className="fd-chip-meta">
                  {file.status === 'done' ? '已导入' : file.status === 'error' ? '导入失败' : formatSize(file.size)}
                </span>
              </span>
              <button type="button" className="fd-chip-x" onClick={() => removeFile(file.id)} aria-label={`移除 ${file.name}`}>
                <X size={11} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <span className="motion-sr-only" aria-live="polite">
        {files.length ? `${files.filter((file) => file.status === 'done').length} 个文件已导入，共 ${files.length} 个` : ''}
      </span>
    </div>
  )
}