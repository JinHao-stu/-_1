import Code39 from '../lib/code39.jsx'
import React, {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react'
import {
  animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useSpring, useTransform,
} from 'framer-motion'
import QrCode from './QrCode.jsx'
import Modal from './ui/Modal.jsx'
import { qrPayload } from '../lib/qr.js'
import './lanyard.css'

const PULL_RANGE = 130
const SWAY_FACTOR = 0.12

// 两条挂绳：从固定绳环的两侧出发，以三次贝塞尔终止于工牌金属夹。
// sway 让绳带在横向拖动时轻微滞后，产生织物的弹性感。
function strapPath(lx, ly, bx, by, sway, variant) {
  const dy = by - ly
  const dx = bx - lx
  const c1x = lx + dx * (0.14 + variant) + sway
  const c1y = ly + Math.max(26, dy * 0.52)
  const c2x = bx - dx * 0.06 + sway * 0.35
  const c2y = by - Math.max(20, dy * 0.42)
  return `M ${lx.toFixed(2)} ${ly.toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${bx.toFixed(2)} ${by.toFixed(2)}`
}

/**
 * LanyardProfile — 可拖拽的工牌：挂绳会随工牌拉伸、倾斜，松手有弹簧回正与阻尼。
 * 挂绳由 SVG 绘制并逐帧跟随弹簧位移；绳环固定，绳带终点始终藏在金属夹下方，
 * 因此静止与拖动过程中都不会出现「工牌与绳子分离」。
 */
export default function LanyardProfile({
  name = '学习者',
  avatar = '',
  bio = '',
  status = '',
  accent = 'rose',
  memberCode = '',
  uid = '',
  showCode39 = false,
  className = '',
}) {
  const [qrOpen, setQrOpen] = useState(false)
  const qrValue = qrPayload(memberCode, uid)
  const initial = (name || '学').trim().slice(0, 1) || '学'
  const stageRef = useRef(null)
  const badgeRef = useRef(null)
  const clipRef = useRef(null)
  const loopRef = useRef(null)
  const strapLRef = useRef(null)
  const strapRRef = useRef(null)
  const sheenLRef = useRef(null)
  const sheenRRef = useRef(null)
  const geomRef = useRef(null)
  const drag = useRef(null)
  const rawId = useId()
  const gradientId = `lanyard-strap-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const sx = useSpring(x, { stiffness: 170, damping: 14, mass: 0.7 })
  const sy = useSpring(y, { stiffness: 170, damping: 14, mass: 0.7 })
  const rotate = useTransform(sx, [-80, 0, 80], [-10, 0, 10])
  const reduceMotion = useReducedMotion()

  // 逐帧计算绳带几何：跟随弹簧（含松手回弹），而不是只跟随指针。
  const drawRig = useCallback(() => {
    const geom = geomRef.current
    if (!geom) return
    const vx = sx.get()
    const vy = sy.get()
    const angle = (vx / 8) * (Math.PI / 180)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const transform = (px, py) => {
      const rx = px - geom.originX
      const ry = py - geom.originY
      return [
        geom.originX + rx * cos - ry * sin + vx,
        geom.originY + rx * sin + ry * cos + vy,
      ]
    }

    const [clipLx, clipLy] = transform(geom.clipLeftX, geom.clipY)
    const [clipRx, clipRy] = transform(geom.clipRightX, geom.clipY)
    const sway = -vx * SWAY_FACTOR

    const dL = strapPath(geom.loopLeftX, geom.loopY, clipLx, clipLy, sway, 0)
    const dR = strapPath(geom.loopRightX, geom.loopY, clipRx, clipRy, sway * 0.8, 0.02)
    if (strapLRef.current) strapLRef.current.setAttribute('d', dL)
    if (strapRRef.current) strapRRef.current.setAttribute('d', dR)
    if (sheenLRef.current) sheenLRef.current.setAttribute('d', dL)
    if (sheenRRef.current) sheenRRef.current.setAttribute('d', dR)
  }, [sx, sy])

  useMotionValueEvent(sx, 'change', drawRig)
  useMotionValueEvent(sy, 'change', drawRig)

  const measure = useCallback(() => {
    const stage = stageRef.current
    const badge = badgeRef.current
    const clip = clipRef.current
    const loop = loopRef.current
    if (!stage || !badge || !clip || !loop) return
    // offset* 是布局坐标，不受 framer-motion transform 影响，拖动中测量也安全。
    // 绳环是 left:50% + translateX(-50%)：视觉中心即舞台中心，不能用 offsetLeft + 宽度/2
    //（offsetLeft 不计 transform，会把中心算偏半个环宽）。
    const stageWidth = stage.offsetWidth || 236
    const centerX = stageWidth / 2
    const badgeTop = badge.offsetTop
    geomRef.current = {
      originX: centerX,
      originY: badgeTop - 20, // 与 .lanyard-badge transform-origin: 50% -20px 对齐
      loopLeftX: centerX - 26,
      loopRightX: centerX + 26,
      loopY: loop.offsetTop + loop.offsetHeight - 6,
      clipLeftX: centerX - 9,
      clipRightX: centerX + 9,
      clipY: badgeTop + badge.clientTop + clip.offsetTop + 12,
    }
    drawRig()
  }, [drawRig])

  useLayoutEffect(() => {
    measure()
  }, [measure, name, bio, status, avatar])

  useEffect(() => {
    const stage = stageRef.current
    const badge = badgeRef.current
    if (!stage || !badge) return undefined
    const onResize = () => measure()
    window.addEventListener('resize', onResize)
    let observer
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onResize)
      observer.observe(stage)
      observer.observe(badge)
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(onResize).catch(() => {})
    }
    return () => {
      window.removeEventListener('resize', onResize)
      observer?.disconnect()
    }
  }, [measure])

  const setStageVar = (key, value) => {
    if (stageRef.current) stageRef.current.style.setProperty(key, value)
  }

  const onDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { startX: e.clientX, startY: e.clientY, ox: x.get(), oy: y.get() }
    if (stageRef.current) stageRef.current.classList.add('is-dragging')
  }

  const onMove = (e) => {
    if (!drag.current) return
    const dx = e.clientX - drag.current.startX
    const dy = e.clientY - drag.current.startY
    const nx = Math.max(-78, Math.min(78, drag.current.ox + dx))
    const ny = Math.max(-36, Math.min(96, drag.current.oy + dy))
    x.set(nx)
    y.set(ny)
    const pull = Math.min(1, Math.hypot(nx, ny) / PULL_RANGE)
    setStageVar('--dx', `${nx.toFixed(1)}px`)
    setStageVar('--dy', `${ny.toFixed(1)}px`)
    setStageVar('--pull', pull.toFixed(3))
  }

  const onUp = () => {
    drag.current = null
    if (stageRef.current) {
      stageRef.current.classList.remove('is-dragging')
      stageRef.current.style.removeProperty('--dx')
      stageRef.current.style.removeProperty('--dy')
      stageRef.current.style.removeProperty('--pull')
    }
    if (reduceMotion) {
      x.set(0)
      y.set(0)
      return
    }
    animate(x, 0, { type: 'spring', stiffness: 150, damping: 11, mass: 0.8 })
    animate(y, 0, { type: 'spring', stiffness: 150, damping: 11, mass: 0.8 })
  }

  return (
    <>
      <div
        ref={stageRef}
        className={`lanyard-stage ${className}`.trim()}
        role="group"
        aria-label={`COISLE 身份卡：${name || '学习者'}`}
      >
      <svg
        className="lanyard-rig"
        width="100%"
        height="100%"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="0" y1="40" x2="0" y2="138">
            <stop offset="0" stopColor="#211c29" />
            <stop offset="0.38" stopColor="#5c526d" />
            <stop offset="0.64" stopColor="#3a3345" />
            <stop offset="1" stopColor="#241f2b" />
          </linearGradient>
        </defs>
        <path ref={strapLRef} className="lanyard-strap-band" stroke={`url(#${gradientId})`} d="" />
        <path ref={strapRRef} className="lanyard-strap-band" stroke={`url(#${gradientId})`} d="" />
        <path ref={sheenLRef} className="lanyard-strap-sheen" d="" />
        <path ref={sheenRRef} className="lanyard-strap-sheen" d="" />
      </svg>

      <div ref={loopRef} className="lanyard-loop" aria-hidden="true" />

      <motion.div
        ref={badgeRef}
        className={`lanyard-badge lanyard-accent-${accent}`}
        style={{ x: sx, y: sy, rotate }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        whileTap={{ scale: 0.985 }}
        title="拖动工牌，松手会回弹"
      >
        <div className="lanyard-punch" aria-hidden="true" />
        <div ref={clipRef} className="lanyard-clip" aria-hidden="true" />

        <div className="lanyard-brand" aria-hidden="true">
          <span>COISLE</span>
          <span className="lanyard-brand-dot" />
          <span>UNIQUE ID</span>
        </div>

        <div className="lanyard-avatar">
          {avatar
            ? <img src={avatar} alt={`${name || '学习者'}的头像`} draggable={false} />
            : <span className="lanyard-avatar-fallback serif-display">{initial}</span>}
        </div>

        <div className="lanyard-name serif-display">{name || '学习者'}</div>
        {status ? <div className="lanyard-status">{status}</div> : null}
        {bio ? <div className="lanyard-bio">{bio}</div> : null}

        <div className="lanyard-meta">
          <span>MEMBER · {memberCode || 'MEM-LOCAL'}</span>
          <span className="lanyard-signal" aria-hidden="true" />
        </div>

        {qrValue ? (
          <div className="lanyard-qr">
            <button
              type="button"
              className="lanyard-qr-btn"
              onClick={() => setQrOpen(true)}
              onPointerDown={(event) => event.stopPropagation()}
              aria-label={`放大身份二维码 ${memberCode}`}
              title="点击放大二维码，方便手机相机扫描"
            >
              <QrCode value={qrValue} size={96} dark label={`身份二维码 ${memberCode}`} />
            </button>
            <span className="lanyard-qr-caption">{memberCode}</span>
          </div>
        ) : null}

        {/* 可选的小号 Code39：默认关闭，仅作怀旧/离线备查，不参与扫码。 */}
        {showCode39 && memberCode ? (
          <div className="lanyard-code39 is-shown" aria-hidden="true">
            <Code39 value={memberCode.replace(/-/g, '')} height={14} />
          </div>
        ) : null}
      </motion.div>
      </div>

      <Modal
        open={qrOpen && Boolean(qrValue)}
        onClose={() => setQrOpen(false)}
        title="身份二维码"
        subtitle="静态展示 · 手机相机可直接扫描"
        width={360}
      >
        <div className="lanyard-qr-modal">
          <div className="lanyard-qr-board">
            <QrCode value={qrValue} size={240} dark label={`身份二维码 ${memberCode}`} />
          </div>
          <div className="lanyard-qr-modal-code ui-mono">{memberCode}</div>
          <div className="lanyard-qr-modal-uid ui-mono" title={uid}>{uid}</div>
          <p className="lanyard-qr-modal-hint">
            扫码内容为 COISLE:1:&lt;编号&gt;:&lt;uid&gt;。卡片本身带轻微挂绳位移，扫码请以这个静态大图为准。
          </p>
        </div>
      </Modal>
    </>
  )
}
