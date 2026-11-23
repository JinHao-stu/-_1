import { useMemo } from 'react';

/** DriftWall — 柔和光斑缓慢漂浮背景层（克制的氛围底，不拦截交互） */
export default function DriftWall({ density = 5, className = '', style }) {
  const blobs = useMemo(
    () =>
      Array.from({ length: density }, (_, i) => {
        // 基于 index 的伪随机，重渲染保持稳定
        const rand = (n) => (((Math.sin(i * 127.1 + n * 311.7) * 43758.5453) % 1) + 1) % 1;
        return {
          left: rand(1) * 88,
          top: rand(2) * 82,
          size: 180 + rand(3) * 340,
          dur: 26 + rand(4) * 30,
          delay: -rand(5) * 30,
          dx: (rand(6) - 0.5) * 120,
          dy: (rand(7) - 0.5) * 90,
          hue: i % 2, // 交替使用两种主题色
        };
      }),
    [density]
  );

  return (
    <div
      className={className}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        ...style,
      }}
      aria-hidden="true"
    >
      {blobs.map((b, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            left: `${b.left}%`,
            top: `${b.top}%`,
            width: b.size,
            height: b.size,
            borderRadius: '50%',
            background: `radial-gradient(closest-side, ${
              b.hue ? 'var(--accent-2-soft)' : 'var(--accent-soft)'
            }, transparent)`,
            filter: 'blur(30px)',
            animation: `bit-drift ${b.dur}s ease-in-out ${b.delay}s infinite`,
            '--dx': `${b.dx}px`,
            '--dy': `${b.dy}px`,
          }}
        />
      ))}
    </div>
  );
}
