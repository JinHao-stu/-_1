import React, { useMemo, useState } from 'react'
import {
  Cable, Check, ClipboardPaste, Copy, KeyRound, Plug, Server, Trash2,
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

const TRANSPORT_LABEL = { stdio: 'stdio · 本地进程', http: 'HTTP · 远程', sse: 'SSE · 远程' }

export default function MCPSection({ cloud }) {
  const { mcp, importMcp, updateMcp, deleteMcp, offline } = useApp()
  const servers = useMemo(() => mcp?.servers || [], [mcp])
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [toast, showToast] = useToast()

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
      : { type: server.transport, url: server.url }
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
            <div className="settings-section-title">MCP Server 导入</div>
            <div className="settings-section-desc">
              兼容 Claude Desktop / Cursor 的 <span className="ui-mono">mcpServers</span> 配置，也接受单条 Server 或数组。导入后可启停、复制与删除；环境变量和请求头只显示键名，不回传明文。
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
                      : server.url}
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
            desc="从任意支持 MCP 的客户端复制配置即可：stdio 需要 command 与 args，远程服务需要 url 与可选 headers。"
            actions={<Btn variant="ghost" onClick={() => setOpen(true)}>导入第一份配置</Btn>}
          />
        )}

        <div className="ui-muted mcp-foot">
          <Check size={11} /> 导入只登记配置与启停状态，不会在页面里执行外部命令；密钥值不会出现在接口响应中。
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