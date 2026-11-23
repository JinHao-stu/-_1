import { useId } from 'react';

/** CircularText — 文字沿圆环旋转（SVG textPath），speed 越大转越快 */
export default function CircularText({ text = '', radius = 70, speed = 1, className = '', style }) {
  const id = useId();
  const size = radius * 2 + 40;
  const duration = Math.max(4, 24 / Math.max(speed, 0.1));

  return (
    <div
      className={className}
      style={{ width: size, height: size, position: 'relative', ...style }}
      aria-label={text}
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        style={{ animation: `bit-spin ${duration}s linear infinite`, overflow: 'visible' }}
      >
        <defs>
          <path
            id={id}
            d={`M ${size / 2}, ${size / 2 - radius} a ${radius},${radius} 0 1,1 -0.01,0`}
            fill="none"
          />
        </defs>
        <text fill="var(--ink-1)" fontSize={Math.max(11, radius / 5)} letterSpacing="2.5">
          <textPath href={`#${id}`}>{text}</textPath>
        </text>
      </svg>
    </div>
  );
}
