import React, { useEffect, useState } from 'react';
import BellToggleExact from './BellToggleReactBits.jsx';

/**
 * 兼容层：保留项目里 value/onChange 的用法，铃铛摆动、波纹、徽标、
 * 文字翻卷全部沿用 ReactBits BellToggle 原文实现。
 */
function useAppDark() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.dataset.theme === 'dark');
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export default function BellToggle({
  value = false, onChange, count = 0, size = 'sm', className = '', style,
  offLabel = '提醒我', onLabel = '已开启', badge = true, waves = true,
}) {
  const dark = useAppDark();
  const palette = dark
    ? { color: '#f5f5f5', background: '#27272a', onColor: '#18181b', onBackground: '#f5f5f5' }
    : { color: '#46403a', background: 'rgba(60, 52, 44, 0.08)', onColor: '#fbf8f3', onBackground: '#2b2622' };

  return (
    <BellToggleExact
      {...palette}
      pressed={value}
      onChange={onChange}
      count={count}
      size={size}
      badge={badge}
      waves={waves}
      clapper
      offLabel={offLabel}
      onLabel={onLabel}
      radius={20}
      className={className}
      style={style}
    />
  );
}
