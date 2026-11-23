import { motion } from 'framer-motion';

/** SplitText — 文字按字符逐个入场（y 位移 + 模糊消散，stagger 依次点亮） */
export default function SplitText({ text = '', delay = 0, className = '', style }) {
  const chars = Array.from(text);
  return (
    <span className={className} style={style} aria-label={text}>
      {chars.map((ch, i) => (
        <motion.span
          key={`${ch}-${i}`}
          style={{ display: 'inline-block', whiteSpace: 'pre' }}
          initial={{ opacity: 0, y: '0.65em', filter: 'blur(8px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ delay: delay + i * 0.034, duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        >
          {ch}
        </motion.span>
      ))}
    </span>
  );
}
