/** LogoLoop — 无限横向滚动 marquee（hover 暂停），items 为任意节点数组 */
export default function LogoLoop({ items = [], speed = 30, className = '', style }) {
  const row = (key) => (
    <div key={key} style={{ display: 'flex', gap: 48, paddingRight: 48, flexShrink: 0 }}>
      {items.map((it, i) => (
        <div
          key={i}
          style={{ display: 'flex', alignItems: 'center', color: 'var(--ink-2)', fontSize: 15, whiteSpace: 'nowrap' }}
        >
          {it}
        </div>
      ))}
    </div>
  );

  return (
    <div
      className={`bit-marquee${className ? ' ' + className : ''}`}
      style={{ '--mq-dur': `${speed}s`, ...style }}
    >
      {row('a')}
      {row('b')}
    </div>
  );
}
