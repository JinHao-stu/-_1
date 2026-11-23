import React, { useEffect, useRef, useState } from 'react';
import { Menu as MenuIcon, X } from 'lucide-react';

/* 右侧竖排操作菜单：展开后逐项错落入场。 */
export default function StaggeredMenu({ label = '菜单', items = [], side = 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className={`staggered-menu is-${side}${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="staggered-menu-trigger"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <X size={15} /> : <MenuIcon size={15} />}
      </button>
      {open && (
        <div className="staggered-menu-list" role="menu" aria-label={label}>
          {items.map((it, i) => (
            <button
              key={it.id || it.label}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              className={`staggered-menu-item${it.danger ? ' is-danger' : ''}`}
              style={{ '--i': i }}
              onClick={() => { setOpen(false); it.onClick?.(); }}
            >
              {it.icon ? <span className="sm-ico">{it.icon}</span> : null}
              <span className="sm-label">{it.label}</span>
              {it.hint ? <span className="sm-hint ui-mono">{it.hint}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
