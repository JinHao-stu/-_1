import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  BookOpen, CalendarDays, Check, ChevronRight, Clock3, Command, FileText, FlaskConical,
  FolderOpen, Globe2, History, ListTree, Paperclip, Plug, Presentation, Puzzle, X,
  Sparkles, Target, Workflow,
} from 'lucide-react'
import './ai.css'

function MenuItem({ icon, label, hint, badge, disabled, checked, onClick }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`ai-plus-item${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`.trim()}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="ai-plus-icon" aria-hidden="true">{icon}</span>
      <span className="ai-plus-copy">
        <span className="ai-plus-label">{label}</span>
        {hint ? <span className="ai-plus-hint">{hint}</span> : null}
      </span>
      {checked ? <Check size={13} className="ai-plus-check" /> : null}
      {badge ? <span className="ai-plus-badge">{badge}</span> : null}
      {!badge && !checked && !disabled ? <ChevronRight size={11} className="ai-plus-chevron" aria-hidden="true" /> : null}
    </button>
  )
}

function Group({ label, children }) {
  return (
    <div className="ai-plus-group">
      <div className="ai-plus-group-label">{label}</div>
      {children}
    </div>
  )
}

/**
 * Prompt 输入框左下「+」菜单。菜单挂到 body，不会被输入框或容器裁切。
 * 能接现有视图的条目直接跳转；没有实现的入口明确标注「即将上线」，不伪造功能。
 */
export default function PlusMenu({
  planMode = false,
  onTogglePlan,
  onUpload,
  onNavigate,
  skills = [],
  plugins = [],
  onPickTool,
  onAttach,
  onResearch,
  onLab,
  onTimer,
  onMcp,
  mcp = null,
  onCommands,
  className = '',
}) {
  const [open, setOpen] = useState(false)
  const [deck, setDeck] = useState('')
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState(null)
  const triggerRef = useRef(null)
  const panelRef = useRef(null)

  const compute = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const margin = 12
    const gap = 10
    const width = Math.min(306, vw - margin * 2)
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin))
    const spaceAbove = rect.top - gap - margin
    const spaceBelow = vh - rect.bottom - gap - margin
    const openUp = spaceAbove >= 300 || spaceBelow < 280
    const maxHeight = Math.max(200, Math.min(480, openUp ? spaceAbove : spaceBelow))
    setPos({
      left,
      width,
      maxHeight,
      openUp,
      top: rect.bottom + gap,
      bottom: vh - rect.top + gap,
    })
  }, [])

  useLayoutEffect(() => {
    if (!open) return undefined
    compute()
    const onResize = () => compute()
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onResize, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onResize, true)
    }
  }, [open, compute])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (triggerRef.current?.contains(event.target)) return
      if (panelRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const run = (fn) => { setOpen(false); fn?.() }
  const go = (view, payload) => run(() => onNavigate?.(view, payload))

  const mcpServers = (Array.isArray(mcp?.servers) ? mcp.servers : []).filter((server) => (
    server
    && server.enabled !== false
    && server.name
    && server.transport !== 'stdio'
    && !(server.command && !server.url)
  ))
  const skillList = (Array.isArray(skills) ? skills : []).filter((skill) => skill?.name)
  const pluginList = (Array.isArray(plugins) ? plugins : []).filter((plugin) => plugin?.name)
  // 一个搜索框同时找技能 / 插件 / MCP，不再让用户记住它们分别藏在哪一节。
  const q = query.trim().toLowerCase()
  const hit = (...values) => !q || values.some((value) => String(value || '').toLowerCase().includes(q))
  const skillHits = skillList.filter((skill) => hit(skill.name, skill.description))
  const pluginHits = pluginList.filter((plugin) => hit(plugin.name, plugin.description))
  const mcpHits = mcpServers.filter((server) => hit(server.name, server.description))
  const totalHits = q ? skillHits.length + pluginHits.length + mcpHits.length : 0
  const capChip = (label) => <span className="ai-plus-badge">{label}</span>

  return (
    <div className={`ai-plus ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className={`ai-bar-btn ai-plus-trigger${open ? ' is-on' : ''}`}
        aria-label="更多入口"
        aria-haspopup="menu"
        aria-expanded={open}
        title="更多入口"
        onClick={() => setOpen((value) => !value)}
      >
        <span className={`ai-plus-glyph${open ? ' is-open' : ''}`} aria-hidden="true"><span /><span /></span>
      </button>

      {typeof document !== 'undefined' && createPortal(
        open && pos ? (
          <div
            ref={panelRef}
            className="ai-plus-panel"
            role="menu"
            aria-label="更多入口"
            style={{
              position: 'fixed',
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
              top: pos.openUp ? 'auto' : pos.top,
              bottom: pos.openUp ? pos.bottom : 'auto',
            }}
          >
            <div className="ai-plus-search">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜技能 / 插件 / MCP…"
                aria-label="搜索技能、插件与 MCP"
              />
              {query ? <button type="button" onClick={() => setQuery('')} aria-label="清空搜索"><X size={11} /></button> : null}
            </div>

            {q ? (
              <Group label={`搜索结果 · ${totalHits}`}>
                {skillHits.slice(0, 6).map((skill) => (
                  <MenuItem key={`q-skill-${skill.id || skill.name}`} icon={<Sparkles size={13} />} label={skill.name} hint={skill.description || '技能 · 本轮启用'} badge="技能" onClick={() => run(() => onPickTool?.({ type: 'skill', id: skill.id || skill.name, name: skill.name, description: skill.description, instructions: skill.instructions }))} />
                ))}
                {pluginHits.slice(0, 6).map((plugin) => (
                  <MenuItem key={`q-plugin-${plugin.id || plugin.name}`} icon={<Puzzle size={13} />} label={plugin.name} hint={plugin.description || '插件 · 本轮启用'} badge="插件" onClick={() => run(() => onPickTool?.({ type: 'plugin', id: plugin.id || plugin.name, name: plugin.name, description: plugin.description, instructions: plugin.instructions }))} />
                ))}
                {mcpHits.slice(0, 6).map((server) => (
                  <MenuItem key={`q-mcp-${server.name}`} icon={<Plug size={13} />} label={server.name} hint={`${Array.isArray(server.tools) ? server.tools.length : 0} 个工具 · 本轮启用`} badge="MCP" onClick={() => run(() => {
                    const safeName = String(server.name).replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 60)
                    onPickTool?.({ type: 'mcp', id: `mcp:${safeName}`, name: safeName, description: `MCP Server · ${Array.isArray(server.tools) ? server.tools.length : 0} tools`, instructions: `本轮启用 MCP Server「${safeName}」；只有在需要其工具时才调用，不要编造工具结果。` })
                  })} />
                ))}
                {!totalHits ? <div className="ai-plus-empty">没有匹配的技能 / 插件 / MCP。可以去设置里安装或新建。</div> : null}
              </Group>
            ) : null}

            <Group label="附加到本轮">
              <MenuItem icon={<Target size={14} />} label="今日目标" hint="把计划里的目标与待办加入本轮上下文" onClick={() => run(() => onAttach?.('goal'))} />
              <MenuItem icon={<CalendarDays size={14} />} label="计划与作业" hint="把当前计划、作业与本周安排加入本轮" onClick={() => run(() => onAttach?.('plan'))} />
              <MenuItem icon={<Presentation size={14} />} label="PPT 大纲" hint="附加一条指令：把本轮内容整理成演示稿" onClick={() => run(() => onAttach?.('slides'))} />
              <MenuItem icon={<Globe2 size={14} />} label="最近网页" hint="把内置浏览器最近访问的网页加入引用" onClick={() => run(() => onAttach?.('site'))} />
              <MenuItem icon={<FolderOpen size={14} />} label="笔记索引" hint="把最近笔记加入本轮可检索范围" onClick={() => run(() => onAttach?.('notes'))} />
              <MenuItem icon={<History size={14} />} label="学习回执" hint="把最近运行与回执加入本轮上下文" onClick={() => run(() => onAttach?.('receipt'))} />
              <MenuItem icon={<ListTree size={14} />} label="导图指令" hint="附加指令：把本轮整理成思维导图" onClick={() => run(() => onAttach?.('mindmap'))} />
            </Group>

            <Group label="能力">
              <MenuItem icon={<Plug size={14} />} label="插件" hint={deck === 'plugins' ? '收起插件列表' : '在本轮直接启用一个插件'} checked={deck === 'plugins'} onClick={() => setDeck(deck === 'plugins' ? '' : 'plugins')} />
              {deck === 'plugins' ? (
                pluginList.length ? pluginList.slice(0, 12).map((plugin) => (
                  <MenuItem
                    key={`inline-plugin-${plugin.id || plugin.name}`}
                    icon={<Puzzle size={13} />}
                    label={plugin.name}
                    hint={plugin.description || '本轮启用'}
                    onClick={() => run(() => onPickTool?.({ type: 'plugin', id: plugin.id || plugin.name, name: plugin.name, description: plugin.description, instructions: plugin.instructions }))}
                  />
                )) : <div className="ai-plus-empty">还没有插件；可去设置里从 README 生成。</div>
              ) : null}
              <MenuItem icon={<Sparkles size={14} />} label="技能" hint={deck === 'skills' ? '收起技能列表' : '在本轮直接启用一个技能'} checked={deck === 'skills'} onClick={() => setDeck(deck === 'skills' ? '' : 'skills')} />
              {deck === 'skills' ? (
                skillList.length ? skillList.slice(0, 12).map((skill) => (
                  <MenuItem
                    key={`inline-skill-${skill.id || skill.name}`}
                    icon={<Sparkles size={13} />}
                    label={skill.name}
                    hint={skill.description || '本轮启用'}
                    onClick={() => run(() => onPickTool?.({ type: 'skill', id: skill.id || skill.name, name: skill.name, description: skill.description, instructions: skill.instructions }))}
                  />
                )) : <div className="ai-plus-empty">还没有技能；可去设置里创建或从 GitHub 安装。</div>
              ) : null}
              <MenuItem icon={<Workflow size={14} />} label="自动化" hint="工作流页面：把重复步骤串起来（独立页面）" onClick={() => go('workflows')} />
            </Group>

            <Group label="本轮">
              <MenuItem
                icon={<Command size={14} />}
                label="指令"
                hint="⌘/ 打开命令面板：新对话 / 计时 / 考考我 / 导图…"
                onClick={() => run(() => {
                  window.dispatchEvent(new CustomEvent('coisle:commands'))
                  onCommands?.()
                })}
              />
              <MenuItem
                icon={<ListTree size={14} />}
                label="计划模式"
                hint={planMode ? '已开启：先给计划，确认后再执行' : '先给结构化计划，再执行'}
                checked={planMode}
                onClick={() => run(() => onTogglePlan?.())}
              />
              <MenuItem icon={<Paperclip size={14} />} label="上传文件" hint="PDF / DOCX / 图片 / Markdown 作为上下文" onClick={() => run(onUpload)} />
              <MenuItem icon={<BookOpen size={14} />} label="查文献" hint="Crossref / OpenAlex / S2 / arXiv" onClick={() => run(onResearch)} />
              <MenuItem icon={<FlaskConical size={14} />} label="交互实验" hint="内嵌可调参数的实验卡" onClick={() => run(onLab)} />
              <MenuItem icon={<Clock3 size={14} />} label="专注计时" hint="番茄钟与短专注" onClick={() => run(onTimer)} />
              <MenuItem
                icon={<FileText size={14} />}
                label="MCP Server"
                hint={mcpServers.length ? (deck === 'mcp' ? '收起 MCP 列表' : '本轮直接启用一个远程工具') : '配置与测试远程工具'}
                checked={deck === 'mcp'}
                onClick={() => { if (!mcpServers.length) { run(onMcp); return } setDeck(deck === 'mcp' ? '' : 'mcp') }}
              />
              {deck === 'mcp' ? (
                mcpServers.length ? mcpServers.slice(0, 12).map((server) => (
                  <MenuItem
                    key={`inline-mcp-${server.name}`}
                    icon={<FileText size={13} />}
                    label={server.name}
                    hint={`${Array.isArray(server.tools) ? server.tools.length : 0} 个工具 · 本轮启用`}
                    onClick={() => run(() => {
                      const safeName = String(server.name).replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 60)
                      onPickTool?.({
                        type: 'mcp',
                        id: `mcp:${safeName}`,
                        name: safeName,
                        description: `MCP Server · ${Array.isArray(server.tools) ? server.tools.length : 0} tools`,
                        instructions: `本轮启用 MCP Server「${safeName}」；只有在需要其工具时才调用，不要编造工具结果。`,
                      })
                    })}
                  />
                )) : <MenuItem icon={<FileText size={13} />} label="还没有 MCP" hint="去设置里添加一个" onClick={() => run(onMcp)} />
              ) : null}
            </Group>

            {skillList.length || pluginList.length ? (
              <Group label="本轮注入">
                {skillList.slice(0, 5).map((skill) => (
                  <MenuItem
                    key={`skill-${skill.id || skill.name}`}
                    icon={<Sparkles size={13} />}
                    label={skill.name}
                    hint={skill.description || '加入本轮上下文'}
                    onClick={() => run(() => onPickTool?.({
                      type: 'skill', id: skill.id || skill.name, name: skill.name,
                      description: skill.description, instructions: skill.instructions,
                    }))}
                  />
                ))}
                {pluginList.slice(0, 5).map((plugin) => (
                  <MenuItem
                    key={`plugin-${plugin.id || plugin.name}`}
                    icon={<Puzzle size={13} />}
                    label={plugin.name}
                    hint={plugin.description || '加入本轮上下文'}
                    onClick={() => run(() => onPickTool?.({
                      type: 'plugin', id: plugin.id || plugin.name, name: plugin.name,
                      description: plugin.description, instructions: plugin.instructions,
                    }))}
                  />
                ))}
              </Group>
            ) : null}

            <div className="ai-plus-foot">除「自动化」外，这里的功能都会附加到本轮：成为可移除的引用或指令，不会把你切到别的页面。</div>
          </div>
        ) : null,
        document.body,
      )}
    </div>
  )
}