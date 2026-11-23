/** BorderGlow — 呼吸发光边框卡（color 传入 CSS 颜色变量或值） */
export default function BorderGlow({ children, color = 'var(--glow)', className = '', style }) {
  return (
    <div
      className={`bit-glow-card${className ? ' ' + className : ''}`}
      style={{ '--bglow': color, ...style }}
    >
      {children}
    </div>
  );
}
