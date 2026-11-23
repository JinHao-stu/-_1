import { useRef } from 'react';

/** SpotlightCard — 鼠标聚光灯卡（光斑跟随 + 边框点亮，纯 CSS 变量驱动） */
export default function SpotlightCard({ children, className = '', style }) {
  const ref = useRef(null);

  const move = (e) => {
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--sp-x', `${e.clientX - r.left}px`);
    ref.current.style.setProperty('--sp-y', `${e.clientY - r.top}px`);
  };

  return (
    <div
      ref={ref}
      className={`sp-card${className ? ' ' + className : ''}`}
      onMouseMove={move}
      style={style}
    >
      {children}
    </div>
  );
}
