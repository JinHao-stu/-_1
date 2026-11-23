import { motion } from 'framer-motion';

/** BlurText — 按词模糊渐显（整词一起浮现，词间依次 stagger） */
export default function BlurText({ text = '', delay = 0, className = '', style }) {
  const words = text.split(' ');
  return (
    <span className={className} style={style} aria-label={text}>
      {words.map((w, i) => (
        <motion.span
          key={`${w}-${i}`}
          style={{ display: 'inline-block', whiteSpace: 'pre' }}
          initial={{ opacity: 0, filter: 'blur(10px)', y: '0.3em' }}
          animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
          transition={{ delay: delay + i * 0.09, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        >
          {w}
          {i < words.length - 1 ? ' ' : ''}
        </motion.span>
      ))}
    </span>
  );
}
