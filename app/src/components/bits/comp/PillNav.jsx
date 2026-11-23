import React, { useEffect, useMemo, useState } from 'react';
import PillNavExact from './PillNavReactBits.jsx';

/**
 * 兼容层：把项目里 options/value/onChange 的用法接到 ReactBits PillNav 原文实现上，
 * 动效、质感、配色完全使用上游源码，不做二次发挥。
 */
const NavButton = React.forwardRef(({ href, children, ...rest }, ref) => (
  <button type="button" ref={ref} {...rest}>
    {children}
  </button>
));
NavButton.displayName = 'PillNavButton';

function useAppTheme() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.dataset.theme === 'dark');
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return dark ? 'dark' : 'light';
}

export default function PillNav({
  options = [], value, onChange, className = '', style, size = 'sm',
  logo, theme, surface = 'glass', layout = 'joined', hoverEffect = 'fill',
  collapse = 'never', ariaLabel = '导航',
}) {
  const autoTheme = useAppTheme();
  const items = useMemo(
    () =>
      (options || []).map((o) => {
        const id = typeof o === 'string' ? o : o.id ?? o.value ?? String(o.label);
        const label = typeof o === 'string' ? o : o.label ?? String(id);
        return { label, href: `#${id}`, id };
      }),
    [options],
  );
  const activeId = value ?? items[0]?.id;
  const activeHref = items.find((i) => i.id === activeId)?.href;

  return (
    <PillNavExact
      items={items}
      activeHref={activeHref}
      onItemClick={(_item, index) => onChange?.(items[index]?.id)}
      linkComponent={NavButton}
      theme={theme || autoTheme}
      layout={layout}
      size={size}
      surface={surface}
      hoverEffect={hoverEffect}
      collapse={collapse}
      ariaLabel={ariaLabel}
      logo={logo}
      className={className}
      style={style}
    />
  );
}
