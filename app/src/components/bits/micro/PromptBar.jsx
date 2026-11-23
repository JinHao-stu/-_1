import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUp, Globe, Paperclip } from 'lucide-react';

/* 四模式（纪律 D1：作业默认 Guide 带我做） */
const MODES = [
  { id: 'teach', label: '讲给我' },
  { id: 'guide', label: '带我做' },
  { id: 'execute', label: '帮我做' },
  { id: 'cocreate', label: '一起创' },
];

/* 工具按钮（阻止抢占输入框焦点） */
function ToolBtn({ children, title }) {
  return (
    <button
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      style={{
        width: 30,
        height: 30,
        borderRadius: '50%',
        border: 'none',
        background: 'transparent',
        color: 'var(--ink-2)',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {children}
    </button>
  );
}

/** PromptBar — 主输入框：有机圆角、四模式微菜单、工具按钮、聚焦流光 */
export default function PromptBar({
  onSubmit,
  placeholder = '输入你的问题，或描述想完成的学习…',
  className = '',
  style,
}) {
  const [value, setValue] = useState('');
  const [mode, setMode] = useState('guide');
  const [focus, setFocus] = useState(false);

  const send = () => {
    const v = value.trim();
    if (!v) return;
    onSubmit?.(v, mode);
    setValue('');
  };

  return (
    <div
      className={`pb-shell${focus ? ' pb-focus' : ''}${className ? ' ' + className : ''}`}
      style={style}
    >
      {/* 输入区 */}
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: '16px 16px 8px 20px' }}>
        <textarea
          rows={1}
          value={value}
          placeholder={placeholder}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          style={{
            flex: 1,
            resize: 'none',
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--ink-0)',
            fontSize: 15,
            lineHeight: 1.6,
            maxHeight: 140,
            fontFamily: 'inherit',
          }}
        />
        <span style={{ display: 'flex', gap: 4 }}>
          <ToolBtn title="附件">
            <Paperclip size={16} />
          </ToolBtn>
          <ToolBtn title="联网检索">
            <Globe size={16} />
          </ToolBtn>
        </span>
      </div>
      {/* 底栏：四模式微菜单 + 发送 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 12px 12px 16px' }}>
        {MODES.map((m) => {
          const on = m.id === mode;
          return (
            <button
              key={m.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setMode(m.id)}
              style={{
                border: 'none',
                cursor: 'pointer',
                fontSize: 12,
                padding: '5px 12px',
                borderRadius: 'var(--r-pill)',
                transition: 'all .2s',
                background: on ? 'var(--accent-soft)' : 'transparent',
                color: on ? 'var(--accent)' : 'var(--ink-2)',
                fontWeight: on ? 600 : 400,
              }}
            >
              {m.label}
            </button>
          );
        })}
        <span style={{ flex: 1 }} />
        <motion.button
          onClick={send}
          whileTap={{ scale: 0.92 }}
          style={{
            width: 34,
            height: 34,
            borderRadius: '50%',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: value.trim() ? 'var(--accent)' : 'var(--line-strong)',
            color: 'var(--bg-1)',
          }}
          aria-label="发送"
        >
          <ArrowUp size={16} />
        </motion.button>
      </div>
    </div>
  );
}
