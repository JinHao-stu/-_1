import React, { useEffect, useMemo, useState } from 'react';
import DockExact from './DockReactBits.jsx';

/**
 * 兼容层：沿用项目里的 items（含 separator / disabled / danger），
 * 放大、跳跃、菜单、贴边等动效全部来自 ReactBits Dock 原文实现。
 */
function useAppTheme() {
  const [light, setLight] = useState(() => document.documentElement.dataset.theme !== 'dark');
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setLight(root.dataset.theme !== 'dark');
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return light ? 'light' : 'dark';
}

export default function Dock({ items = [], className = '', style, position = 'bottom', theme, ...rest }) {
  const autoTheme = useAppTheme();
  const mapped = useMemo(
    () =>
      items.map((it) => {
        if (it?.separator) return { separator: true };
        const runnable = !it.disabled;
        return {
          icon: it.icon,
          label: it.label,
          badge: it.badge,
          active: it.active,
          menu: it.menu,
          onClick: runnable ? () => it.onClick?.() : undefined,
        };
      }),
    [items],
  );

  return (
    <DockExact
      items={mapped}
      position={position}
      theme={theme || autoTheme}
      className={className}
      style={style}
      {...rest}
    />
  );
}
