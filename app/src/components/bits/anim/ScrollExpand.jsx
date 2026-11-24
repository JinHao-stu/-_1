import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useScroll } from 'framer-motion';

/**
 * ScrollExpand — 收起态随滚动展开；滚动容器不可用时仍可点击展开。
 * 之前只依赖 useScroll：页面没有可滚动距离时高度永远停在 collapsedHeight，
 * 下方内容被永久截断。这里保留滚动渐进，同时提供确定可用的显式展开。
 */
export default function ScrollExpand({ children, collapsedHeight = 180, className = '', style }) {
  const ref = useRef(null);
  const inner = useRef(null);
  const [full, setFull] = useState(collapsedHeight * 3);
  const [expanded, setExpanded] = useState(false);

  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start 0.9', 'end 0.55'],
  });

  useEffect(() => {
    const measure = () => setFull(inner.current?.scrollHeight ?? 0);
    measure();
    const ro = new ResizeObserver(measure);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, [children]);

  useEffect(() => {
    const unsub = scrollYProgress.on('change', (v) => { if (v > 0.55) setExpanded(true) });
    return unsub;
  }, [scrollYProgress]);

  useEffect(() => {
    if (expanded && inner.current) setFull(inner.current.scrollHeight);
  }, [expanded]);

  const overflows = full > collapsedHeight + 12;

  return (
    <div ref={ref} className={className} style={{ position: 'relative', ...style }}>
      <motion.div
        style={{ overflow: 'hidden' }}
        animate={{ height: expanded ? full : collapsedHeight }}
        initial={false}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      >
        <div ref={inner}>{children}</div>
      </motion.div>

      <AnimatePresence>
        {overflows && !expanded && (
          <motion.div
            key="fade"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="scroll-expand-fade"
            style={{ position: 'absolute', left: 0, right: 0, bottom: 34, height: 76, pointerEvents: 'none', background: 'linear-gradient(to bottom, transparent, var(--bg-0))' }}
          />
        )}
        {overflows && !expanded && (
          <motion.div
            key="more"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, display: 'flex', justifyContent: 'center' }}
          >
            <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm scroll-expand-btn" onClick={() => setExpanded(true)}>
              展开阅读全部
            </button>
          </motion.div>
        )}
        {expanded && overflows && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}>
            <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => setExpanded(false)}>收起</button>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}