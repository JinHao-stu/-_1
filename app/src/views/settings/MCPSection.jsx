import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Cable, Check, ClipboardPaste, Copy, KeyRound, Plug, Play, RefreshCw, Server, Trash2,
} from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Switch, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import '../../styles/mcp.css'

const SAMPLE = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/Users/me/notes"]
    },
    "remote-search": {
      "type": "http",
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}`

const TRANSPORT_LABEL = { stdio: 'stdio · 仅配置', http: 'HTTP · 远程', sse: 'SSE · 远程' }

function safeUrl(value) {
  try {
    const url = new URL(String(value || ''))
    url.username = ''
    url.password = ''
    return url.toString()
  } catch {
    return ''
  }
}

function emptyArgumentValue(schema = {}) {
  if ('default' in schema) return schema.default
  if (schema.enum?.length) return schema.enum[0]
  if (schema.type === 'boolean') return false
  if (schema.type === 'number' || schema.type === 'integer') return 0
  if (schema.type === 'array') return []
  if (schema.type === 'object') return {}
  return ''
}

function initialArguments(tool) {
  const properties = tool?.inputSchema?.properties || {}
  return Object.fromEntries((tool?.inputSchema?.required || []).map((key) => [key, emptyArgumentValue(properties[key] || {})]))
}

export default function MCPSection({ cloud }) {
  const { mcp, importMcp, updateMcp, deleteMcp, executeMcp, offline } = useApp()
  const servers = useMemo(() => mcp?.servers || [], [mcp])
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [tools, setTools] = useState([])
  const [toolName, setToolName] = useState('')
  const [argsText, setArgsText] = useState('{}')
  const [connection, setConnection] = useState(null)
  const [result, setResult] = useState(null)
  const [executionError, setExecutionError] = useState('')
  const [executing, setExecuting] = useState('')
  const [toast, showToast] = useToast()
  const requestRef = useRef({ id: 0, controller: null })
  const selected = servers.find((server) => server.id === selectedId)
  const selectedTool = tools.find((tool) => tool.name === toolName)

  useEffect(() => {
    if (!servers.some((server) => server.id === selectedId)) {
      setSelectedId(servers.find((server) => server.transport !== 'stdio' && server.enabled !== false)?.id || '')
    }
  }, [servers, selectedId])

  useEffect(() => () => requestRef.current.controller?.abort(), [])

  function abortActiveRequest() {
    const current = requestRef.current
    current.controller?.abort()
    requestRef.current = { id: current.id + 1, controller: null }
    return requestRef.current.id
  }

  function beginRequest() {
    abortActiveRequest()
    const controller = new AbortController()
    const id = requestRef.current.id
    requestRef.current = { id, controller }
    return { id, signal: controller.signal }
  }

  const isCurrentRequest = (id) => requestRef.current.id === id && requestRef.current.controller !== null

  const resetExecution = (id) => {
    abortActiveRequest()
    setSelectedId(id)
    setTools([])
    setToolName('')
    setArgsText('{}')
    setConnection(null)
    setResult(null)
    setExecutionError('')
    setExecuting('')
  }

  const chooseTool = (name) => {
    setToolName(name)
    setArgsText(JSON.stringify(initialArguments(tools.find((tool) => tool.name === name)), null, 2))
    setResult(null)
    setExecutionError('')
  }

  const connect = async (listOnly = false) => {
    if (!selected || selected.transport === 'stdio' || offline) {
      if (selected && offline) showToast('MCP 执行需要连接服务端', 'warn')
      return
    }
    const request = beginRequest()
    setExecuting(listOnly ? 'list' : 'connect')
    setExecutionError('')
    setResult(null)
    try {
      const data = await executeMcp(selected.id, listOnly ? 'tools' : 'test', {}, { signal: request.signal })
      if (!isCurrentRequest(request.id)) return
      const nextTools = Array.isArray(data.tools) ? data.tools : []
      setTools(nextTools)
      setConnection(data)
      setToolName((current) => nextTools.some((tool) => tool.name === current) ? current : (nextTools[0]?.name || ''))
      setArgsText((current) => {
        const activeTool = nextTools.find((tool) => tool.name === toolName)
        return activeTool ? current : JSON.stringify(initialArguments(nextTools[0]), null, 2)
      })
      showToast(`已连接，发现 ${nextTools.length} 个工具`, 'success')
    } catch (err) {
      if (!isCurrentRequest(request.id) || request.signal.aborted) return
      setConnection(null)
      setTools([])
      setExecutionError(err.message || 'MCP 连接失败')
      showToast(err.message || 'MCP 连接失败', 'warn')
    } finally {
      if (isCurrentRequest(request.id)) setExecuting('')
    }
  }

  const invoke = async () => {
    if (!selected || !toolName) { showToast('请先连接并选择一个工具', 'warn'); return }
    let parsedArgs
    try {
      parsedArgs = JSON.parse(argsText || '{}')
      if (!parsedArgs || typeof parsedArgs !== 'object' || Array.isArray(parsedArgs)) throw new Error('参数必须是 JSON 对象')
      if (new TextEncoder().encode(JSON.stringify(parsedArgs)).byteLength > 128 * 1024) throw new Error('参数超过 128KB 限制')
    } catch (err) {
      setExecutionError(`参数 JSON 无效：${err.message}`)
      return
    }
    const request = beginRequest()
    setExecuting('call')
    setExecutionError('')
    setResult(null)
    try {
      const data = await executeMcp(selected.id, 'call', { tool: toolName, arguments: parsedArgs }, { signal: request.signal })
      if (!isCurrentRequest(request.id)) return
      setResult(data)
      if (data.isError) showToast('工具已执行，但返回 isError', 'warn')
    } catch (err) {
      if (!isCurrentRequest(request.id) || request.signal.aborted) return
      setExecutionError(err.message || 'MCP 工具调用失败')
    } finally {
      if (isCurrentRequest(request.id)) setExecuting('')
    }
  }

  const doImport = async () => {
    const raw = text.trim()
    if (!raw) { showToast('先粘贴 MCP 配置', 'warn'); return }
    if (offline) { showToast('MCP 导入需要连接服务端', 'warn'); return }
    setBusy(true)
    try {
      const result = await importMcp(raw)
      const skipped = result.skipped ? ` · 跳过 ${result.skipped} 个` : ''
      showToast(`已导入 ${result.imported} 个 MCP Server${skipped}`, 'success')
      if (result.reasons?.length) showToast(result.reasons[0], 'info')
      setText('')
      setOpen(false)
    } catch (err) {
      showToast(err.message || '导入失败', 'warn')
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (server) => {
    try {
      await updateMcp(server.id, { enabled: !server.enabled })
    } catch (err) {
      showToast(err.message || '更新失败', 'warn')
    }
  }

  const remove = async () => {
    if (!deleteTarget) return
    try {
      await deleteMcp(deleteTarget.id)
      setDeleteTarget(null)
      showToast('MCP Server 已移除', 'success')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    }
  }

  const copy = async (server) => {
    const payload = server.transport === 'stdio'
      ? { command: server.command, args: server.args }
      : { type: server.transport, url: safeUrl(server.url) }
    try {
      await navigator.clipboard.writeText(JSON.stringify({ [server.name]: payload }, null, 2))
      showToast('配置骨架已复制（不含密钥）', 'success')
    } catch {
      showToast('浏览器拒绝了剪贴板访问', 'warn')
    }
  }

  return (
    <>
      <section id="s-mcp" className="glass settings-section">
        <div className="settings-section-head">
          <div>
            <div className="settings-section-title">MCP Server 与工具</div>
            <div className="settings-section-desc">
              兼容 Claude Desktop / Cursor 的 <span className="ui-mono">mcpServers</span> 配置。远程 HTTP/SSE Server 可由服务端实际初始化、列出并调用工具；stdio 仅保存配置，不在服务端执行命令。
              {cloud ? ' 配置随你的 Qoder 账号云端同步。' : ' 当前为本地模式。'}
            </div>
          </div>
          <div className="ui-row">
            <Tag tone="info">{servers.length} 个</Tag>
            <Btn size="sm" variant="primary" onClick={() => setOpen(true)} icon={<ClipboardPaste size={12} />}>粘贴导入</Btn>
          </div>
        </div>

        {servers.length ? (
          <div className="mcp-list">
            {servers.map((server) => (
              <div key={server.id} className="mcp-row">
                <div className={`mcp-glyph${server.enabled ? ' is-on' : ''}`}>
                  {server.transport === 'stdio' ? <Server size={15} /> : <Cable size={15} />}
                </div>
                <div className="mcp-copy">
                  <div className="ui-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <b>{server.name}</b>
                    <Tag tone={server.transport === 'stdio' ? 'outline' : 'info'}>{TRANSPORT_LABEL[server.transport] || server.transport}</Tag>
                    {server.enabled ? <Tag tone="mastered">已启用</Tag> : <Tag tone="outline">已停用</Tag>}
                  </div>
                  <div className="mcp-target ui-mono">
                    {server.transport === 'stdio'
                      ? [server.command, ...(server.args || [])].join(' ')
                      : safeUrl(server.url)}
                  </div>
                  {server.description && <div className="ui-muted mcp-desc">{server.description}</div>}
                  {(server.envKeys?.length > 0 || server.headerKeys?.length > 0) && (
                    <div className="mcp-secrets">
                      <KeyRound size={10} />
                      {[...(server.envKeys || []), ...(server.headerKeys || [])].map((k) => (
                        <span key={k} className="ui-mono">{k}</span>
                      ))}
                      <em>值随配置保存，列表中不回显</em>
                    </div>
                  )}
                </div>
                <div className="mcp-tools">
                  <Switch on={server.enabled !== false} onChange={() => toggle(server)} label="启用 MCP Server" />
                  {server.transport !== 'stdio' && (
                    <Btn size="sm" variant="ghost" onClick={() => resetExecution(server.id)} icon={<Cable size={12} />}>连接 / 工具</Btn>
                  )}
                  <IconBtn label="复制配置骨架" onClick={() => copy(server)}><Copy size={13} /></IconBtn>
                  <IconBtn label="移除" onClick={() => setDeleteTarget(server)}><Trash2 size={13} /></IconBtn>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Plug size={20} />}
            title="还没有 MCP Server"
            desc="远程服务需要 url 与可选 headers；stdio 配置可以导入，但服务端不会启动本地命令。"
            actions={<Btn variant="ghost" onClick={() => setOpen(true)}>导入第一份配置</Btn>}
          />
        )}

        {selected && selected.transport !== 'stdio' && (
          <section id="mcp-execution" className="mcp-console" aria-label="MCP 工具执行">
            <div className="mcp-console-head">
              <div>
                <b>远程工具执行</b>
                <div className="ui-muted">{selected.name} · {safeUrl(selected.url)}</div>
              </div>
              <select className="ui-select mcp-server-select" value={selectedId} onChange={(event) => resetExecution(event.target.value)} aria-label="选择 MCP Server">
                {servers.filter((server) => server.transport !== 'stdio').map((server) => (
                  <option key={server.id} value={server.id} disabled={server.enabled === false}>{server.name}{server.enabled === false ? '（已停用）' : ''}</option>
                ))}
              </select>
            </div>
            <div className="ui-row mcp-connect-row">
              <Btn size="sm" variant="primary" onClick={() => connect(false)} disabled={Boolean(executing) || offline || selected.enabled === false} icon={executing === 'connect' ? <Spinner size={12} /> : <Plug size={12} />}>
                {executing === 'connect' ? '连接中' : '连接并测试'}
              </Btn>
              <Btn size="sm" variant="ghost" onClick={() => connect(true)} disabled={Boolean(executing) || offline || selected.enabled === false} icon={executing === 'list' ? <Spinner size={12} /> : <RefreshCw size={12} />}>刷新工具</Btn>
              {connection && (
                <span className="ui-muted mcp-connection-info">
                  已连接{connection.serverInfo?.name ? ` · ${connection.serverInfo.name}` : ''} · {tools.length} 个工具{connection.ms != null ? ` · ${connection.ms}ms` : ''}
                </span>
              )}
            </div>
            {selected.enabled === false && <div className="ui-muted">请先启用这个 Server。</div>}
            {offline && <div className="ui-muted">离线模式不能执行 MCP，请连接服务端。</div>}
            {executionError && <div className="mcp-error" role="alert">{executionError}</div>}
            {tools.length > 0 && (
              <div className="mcp-invoke">
                <div className="ui-field">
                  <label className="ui-field-label" htmlFor="mcp-tool">工具</label>
                  <select id="mcp-tool" className="ui-select" value={toolName} onChange={(event) => chooseTool(event.target.value)}>
                    {tools.map((tool) => <option key={tool.name} value={tool.name}>{tool.name}{tool.description ? ` — ${tool.description}` : ''}</option>)}
                  </select>
                </div>
                {selectedTool?.description && <div className="ui-muted mcp-tool-desc">{selectedTool.description}</div>}
                {selectedTool?.inputSchema && (
                  <details className="mcp-schema">
                    <summary>查看输入 JSON Schema</summary>
                    <pre>{JSON.stringify(selectedTool.inputSchema, null, 2)}</pre>
                  </details>
                )}
                <div className="ui-field">
                  <label className="ui-field-label" htmlFor="mcp-args">参数（JSON 对象）</label>
                  <textarea id="mcp-args" className="ui-textarea ui-mono mcp-args" rows={7} value={argsText} onChange={(event) => setArgsText(event.target.value)} spellCheck={false} />
                  <span className="ui-field-hint">必填字段会按 Schema 生成占位值，请修改后调用。上限 128KB。</span>
                </div>
                <Btn size="sm" variant="primary" onClick={invoke} disabled={Boolean(executing) || !toolName || offline || selected.enabled === false} icon={executing === 'call' ? <Spinner size={12} /> : <Play size={12} />}>
                  {executing === 'call' ? '调用中' : '调用工具'}
                </Btn>
                {result && (
                  <div className={`mcp-result${result.isError ? ' is-error' : ''}`} aria-live="polite">
                    <div className="ui-row">
                      <b>{result.tool}</b>
                      <Tag tone={result.isError ? 'warn' : 'mastered'}>{result.isError ? 'isError: true' : '执行完成'}</Tag>
                      {result.ms != null && <span className="ui-muted">{result.ms}ms</span>}
                    </div>
                    <pre>{JSON.stringify(result.result, null, 2)}</pre>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        <div className="ui-muted mcp-foot">
          <Check size={11} /> 远程调用会校验域名解析与每次重定向，禁止本地、私网、链路本地和元数据地址；响应上限 1MB，请求上限 30 秒。密钥不会回显或写入日志。
        </div>
      </section>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="导入 MCP Server"
        subtitle="粘贴 JSON。支持 mcpServers 映射、servers 数组、单条 Server 或原始 JSON 字符串。"
        width={680}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setText(SAMPLE)}>填入示例</Btn>
            <Btn size="sm" variant="ghost" onClick={() => setOpen(false)}>取消</Btn>
            <Btn size="sm" variant="primary" onClick={doImport} disabled={busy || offline} icon={busy ? <Spinner size={12} /> : <Plug size={12} />}>
              {busy ? '导入中' : '导入'}
            </Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">MCP 配置</span>
            <textarea
              className="ui-textarea mcp-paste"
              rows={13}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'{\n  "mcpServers": {\n    "my-server": { "command": "npx", "args": ["-y", "pkg"] }\n  }\n}'}
              autoFocus
            />
            <span className="ui-field-hint">示例里的 token 请替换成你自己的；保存后只会回显键名。</span>
          </div>
          {offline && <div className="ui-muted">离线模式无法写入 MCP 配置，请连接服务端后再试。</div>}
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="移除这个 MCP Server？"
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Btn>
            <Btn size="sm" variant="danger" onClick={remove}><Trash2 size={12} /> 移除</Btn>
          </>
        )}
      >
        <div className="ui-muted">{deleteTarget?.name}</div>
      </Modal>

      <SwipeToast toast={toast} />
    </>
  )
}