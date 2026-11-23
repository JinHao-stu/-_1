import { AnimatePresence, motion } from 'framer-motion';

/** AnimatedList — 列表项入场 / 增删均带动画（AnimatePresence + layout） */
export default function AnimatedList({ items = [], className = '', style }) {
  return (
    <motion.ul
      layout
      className={className}
      style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8, ...style }}
    >
      <AnimatePresence initial={false}>
        {items.map((item, i) => {
          const key = item?.id ?? item?.key ?? i;
          const content = item?.content ?? item;
          return (
            <motion.li
              key={key}
              layout
              initial={{ opacity: 0, y: -12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: -24, transition: { duration: 0.18 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              style={{
                padding: '12px 16px',
                borderRadius: 'var(--r-soft)',
                background: 'var(--bg-glass)',
                border: '1px solid var(--line)',
                fontSize: 14,
                color: 'var(--ink-1)',
              }}
            >
              {content}
            </motion.li>
          );
        })}
      </AnimatePresence>
    </motion.ul>
  );
}
