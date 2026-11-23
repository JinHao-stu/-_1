import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import '../styles/splash.css';

const EASE = 'cubic-bezier(0.72, 0, 0.16, 1)';

function viewport() {
  if (typeof window === 'undefined') return { vw: 1280, vh: 800 };
  return { vw: window.innerWidth, vh: window.innerHeight };
}

/**
 * 把测量到的矩形换算成 clip-path: inset(... round ...)。
 * 入参可以是 DOMRect，也可以是 { x, y, width, height, radius }。
 */
function rectToInset(rect) {
  const { vw, vh } = viewport();
  if (!rect) {
    const w = Math.min(420, Math.max(200, vw - 40));
    const h = 88;
    const x = Math.round((vw - w) / 2);
    const y = Math.round((vh - h) / 2);
    return `inset(${y}px ${Math.round(vw - x - w)}px ${Math.round(vh - y - h)}px ${x}px round 30px)`;
  }

  const rawX = Number(rect.x ?? rect.left ?? 0);
  const rawY = Number(rect.y ?? rect.top ?? 0);
  const rawW = Number(rect.width ?? 0);
  const rawH = Number(rect.height ?? 0);
  const x = Math.max(0, Math.min(vw, Number.isFinite(rawX) ? rawX : 0));
  const y = Math.max(0, Math.min(vh, Number.isFinite(rawY) ? rawY : 0));
  const w = Math.max(0, Math.min(vw - x, Number.isFinite(rawW) ? rawW : 0));
  const h = Math.max(0, Math.min(vh - y, Number.isFinite(rawH) ? rawH : 0));
  const radius = Math.max(0, Math.min(Number(rect.radius ?? 30) || 0, Math.min(w, h) / 2));

  return `inset(${Math.round(y)}px ${Math.round(vw - x - w)}px ${Math.round(vh - y - h)}px ${Math.round(
    x
  )}px round ${Math.round(radius)}px)`;
}

/**
 * ScrollExpand — 从来源元素矩形开始、以液态光带铺满视口的转场层。
 *
 * 设计用途：提交 / 跳过开屏时，让输入框「长成」整个界面。
 * 视觉：clip-path 展开 + 轻微 scale + 模糊 + 玫瑰/琥珀柔光扫过。
 *
 * Props
 *   originRect  来源矩形（DOMRect 或 { x, y, width, height, radius }）；缺省为视口中央的小面板
 *   duration    展开时长（ms，默认 860）
 *   onComplete  展开结束回调（只调用一次）
 *   zIndex      层级（默认 1300）
 *   children    可选，居中显示的内容
 *   className / style 透传到根节点
 *
 * 尊重 prefers-reduced-motion：改为约 220ms 的整屏淡入。
 */
export default function ScrollExpand({
  originRect,
  duration = 860,
  onComplete,
  children,
  className = '',
  style,
  zIndex = 1300,
}) {
  const reduced = Boolean(useReducedMotion());
  const [expanded, setExpanded] = useState(false);
  const completed = useRef(false);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  const fromInset = useRef(rectToInset(originRect));
  const toInset = 'inset(0px 0px 0px 0px round 0px)';
  const total = reduced ? 220 : duration;

  useEffect(() => {
    if (completed.current) return undefined;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setExpanded(true));
    });
    const t = setTimeout(() => {
      if (completed.current) return;
      completed.current = true;
      completeRef.current?.();
    }, Math.max(80, reduced ? total : total + 40));

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      clearTimeout(t);
    };
  }, [reduced, total]);

  const rootStyle = reduced
    ? {
        zIndex,
        clipPath: toInset,
        opacity: expanded ? 1 : 0,
        transition: `opacity ${total}ms ease`,
        ...style,
      }
    : {
        zIndex,
        clipPath: expanded ? toInset : fromInset.current,
        transition: `clip-path ${duration}ms ${EASE}`,
        ...style,
      };

  const surfaceStyle = reduced
    ? undefined
    : {
        transform: expanded ? 'scale(1)' : 'scale(0.985)',
        transition: `transform ${duration}ms ${EASE}`,
      };

  return (
    <div
      className={`splash-expand${className ? ` ${className}` : ''}`}
      style={rootStyle}
      data-expanded={expanded ? 'true' : 'false'}
      aria-hidden="true"
    >
      <div className="se-surface" style={surfaceStyle}>
        <span className="se-glow se-glow-rose" />
        <span className="se-glow se-glow-amber" />
        <span className="se-band" />
        <span className="se-grain" />
      </div>
      {children ? <div className="se-content">{children}</div> : null}
    </div>
  );
}