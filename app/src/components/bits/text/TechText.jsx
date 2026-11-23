import { useCallback, useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

const GLYPHS = 'アイウエオカキクケコ<>/\\[]{}=+*^?#%&';

/**
 * 确定性伪随机字形：同一 (index, tick) 结果稳定，
 * 避免逐帧 Math.random 造成的抖动不可复现问题。
 */
function glyphAt(index, tick, glyphs) {
  const noise = Math.sin((index + 1) * 12.9898 + (tick + 1) * 78.233) * 43758.5453;
  const n = Math.floor(Math.abs(noise) * 1000);
  return glyphs[n % glyphs.length];
}

function scrambleAll(text, glyphs) {
  return Array.from(text)
    .map((ch, i) => (ch === ' ' ? ch : glyphAt(i, 0, glyphs)))
    .join('');
}

/**
 * TechText — 字符乱码扫描 / 从左到右逐字解码。
 *
 * 默认保持原有交互：hover 时触发一次解码。
 * 新增可选能力（向后兼容）：
 *   autoStart     挂载后自动播放（先显示乱码，delay 后开始解码）
 *   delay         自动播放前的等待毫秒数
 *   interval      每一帧间隔毫秒数
 *   scrambleChars 自定义乱码字符集
 *   onDone        解码完成回调
 *
 * 尊重 prefers-reduced-motion：直接呈现原文，不逐帧闪烁。
 */
export default function TechText({
  text = '',
  className = '',
  style,
  autoStart = false,
  delay = 0,
  interval = 42,
  scrambleChars = '',
  onDone,
}) {
  const [display, setDisplay] = useState(text);
  const [scrambling, setScrambling] = useState(false);
  const timer = useRef(null);
  const running = useRef(false);
  const textRef = useRef(text);
  const intervalRef = useRef(interval);
  const glyphsRef = useRef(scrambleChars || GLYPHS);
  const onDoneRef = useRef(onDone);
  const reduced = useReducedMotion();

  textRef.current = text;
  intervalRef.current = interval;
  glyphsRef.current = scrambleChars || GLYPHS;
  onDoneRef.current = onDone;

  const decode = useCallback(() => {
    if (running.current) return;
    const chars = Array.from(textRef.current || '');
    if (reduced || chars.length === 0) {
      setDisplay(textRef.current || '');
      setScrambling(false);
      onDoneRef.current?.();
      return;
    }

    running.current = true;
    setScrambling(true);
    let revealed = 0;
    let ticks = 0;
    clearInterval(timer.current);
    timer.current = setInterval(() => {
      ticks += 1;
      if (ticks % 2 === 0) revealed = Math.min(chars.length, revealed + 1); // 定格推进
      const glyphs = glyphsRef.current;
      setDisplay(
        chars
          .map((ch, i) => (i < revealed || ch === ' ' ? ch : glyphAt(i, ticks, glyphs)))
          .join('')
      );
      if (revealed >= chars.length) {
        clearInterval(timer.current);
        timer.current = null;
        running.current = false;
        setDisplay(textRef.current || '');
        setScrambling(false);
        onDoneRef.current?.();
      }
    }, Math.max(16, intervalRef.current));
  }, [reduced]);

  const start = () => {
    if (!running.current) decode();
  };

  useEffect(() => {
    clearInterval(timer.current);
    timer.current = null;
    running.current = false;
    setScrambling(false);
    setDisplay(text);

    if (!autoStart) return undefined;
    if (reduced) return undefined;

    setDisplay(scrambleAll(text, glyphsRef.current));
    const t = setTimeout(decode, Math.max(0, delay));
    return () => {
      clearTimeout(t);
      clearInterval(timer.current);
      timer.current = null;
      running.current = false;
    };
  }, [text, autoStart, delay, reduced, decode]);

  useEffect(() => () => clearInterval(timer.current), []);

  return (
    <span
      className={className}
      style={{ cursor: 'default', ...style }}
      onMouseEnter={start}
      aria-label={text}
      data-scrambling={scrambling ? 'true' : 'false'}
    >
      {display}
    </span>
  );
}