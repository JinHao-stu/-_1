import { useState, isValidElement, createElement } from 'react';
import { motion } from 'framer-motion';

/** 归一化 icon：兼容 组件函数 / forwardRef 组件对象 / React 元素 / 字符串 */
function renderIcon(icon) {
  if (!icon) return null;
  // 组件（函数或 forwardRef/memo 对象）→ 创建元素
  if (typeof icon === 'function' || (typeof icon === 'object' && icon.$$typeof && !isValidElement(icon))) {
    return createElement(icon, { size: 20, strokeWidth: 1.6 });
  }
  if (isValidElement(icon)) return icon; // 已是元素，直接渲染
  return null;
}

/** LineSidebar — 左侧细线图标导航：激活胶囊高亮，hover 或受控展开文字标签 */
export default function LineSidebar({ items = [], onItem, expanded, className = '', style }) {
  const [hover, setHover] = useState(false);
  const open = expanded ?? hover; // 受控优先，否则 hover 展开

  return (
    <motion.nav
      animate={{ width: open ? 208 : 68 }}
      transition={{ type: 'spring', stiffness: 260, damping: 28 }}
      className={className}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
        padding: '12px 10px',
        borderRadius: 26,
        background: 'var(--rail-bg)',
        border: '1px solid var(--line)',
        boxShadow: 'var(--shadow-float)',
        backdropFilter: 'blur(26px) saturate(1.4)',
        WebkitBackdropFilter: 'blur(26px) saturate(1.4)',
        ...style,
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {items.map((it) => {
        const iconNode = renderIcon(it.icon); // 归一化后的图标节点
        return (
          <button
            key={it.id}
            onClick={() => onItem?.(it.id)}
            className="line-nav-item"
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: '10px 12px',
              marginTop: it.bottom ? 'auto' : 0,
              border: 'none',
              background: 'transparent',
              borderRadius: 'var(--r-pill)',
              color: it.active ? 'var(--accent)' : 'var(--ink-2)',
              cursor: 'pointer',
              overflow: 'hidden',
              textAlign: 'left',
            }}
          >
            {/* 激活高亮胶囊（切换时平滑滑动） */}
            {it.active && (
              <motion.span
                layoutId="line-sidebar-pill"
                transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: 'var(--r-pill)',
                  background: 'linear-gradient(135deg, var(--accent-soft), var(--accent-2-soft))',
                  border: '1px solid var(--line-strong)',
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,.35)',
                }}
              />
            )}
            <span style={{ display: 'flex', zIndex: 1, flexShrink: 0 }}>
              {iconNode}
            </span>
            <motion.span
              animate={{ opacity: open ? 1 : 0, x: open ? 0 : -8 }}
              transition={{ duration: 0.2 }}
              style={{
                zIndex: 1,
                fontSize: 13.5,
                whiteSpace: 'nowrap',
                fontWeight: it.active ? 600 : 400,
              }}
            >
              {it.label}
            </motion.span>
          </button>
        );
      })}
    </motion.nav>
  );
}
