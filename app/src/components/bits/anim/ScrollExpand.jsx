import { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';

/** ScrollExpand — 随滚动进度从收起态展开全部内容（底部渐隐同步消退） */
export default function ScrollExpand({ children, collapsedHeight = 180, className = '', style }) {
  const ref = useRef(null);
  const inner = useRef(null);
  const [full, setFull] = useState(collapsedHeight * 3);

  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start 0.85', 'end 0.55'],
  });

  // 测量内容自然高度，内容变化时跟随
  useEffect(() => {
    const measure = () => setFull(inner.current?.scrollHeight ?? 0);
    measure();
    const ro = new ResizeObserver(measure);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, [children]);

  const height = useTransform(scrollYProgress, [0, 1], [collapsedHeight, full || collapsedHeight * 3]);
  const fade = useTransform(scrollYProgress, [0, 0.55], [1, 0]);

  return (
    <div ref={ref} className={className} style={{ position: 'relative', ...style }}>
      <motion.div style={{ height, overflow: 'hidden' }}>
        <div ref={inner}>{children}</div>
      </motion.div>
      {/* 收起态底部渐隐遮罩 */}
      <motion.div
        style={{
          opacity: fade,
          pointerEvents: 'none',
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 72,
          background: 'linear-gradient(to bottom, transparent, var(--bg-0))',
        }}
      />
    </div>
  );
}
