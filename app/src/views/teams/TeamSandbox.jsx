import React, { useEffect, useMemo, useState } from 'react'
import {
  Bot, Brain, Check, Globe2, Package, Plug, Plus, Save, Sparkles, Wrench,
} from 'lucide-react'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import './team-sandbox.css'

// 专家团独立沙箱设置：模型 / MCP / 技能 / 插件 / 浏览器 / 指令全部在团队页内改，
// 不再跳到全局设置。每个 Bot 的配置互不影响；产物（笔记、任务、文件、来源）仍与全站互通。
function toggle(list, id, max = 8) {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id].slice(0, max)
}

function BotCard({ member, catalog, draft, setDraft, onSave, saving, onOpenMember, onToast }) {
  const skills = catalog.skills || []
  const plugins = catalog.plugins || []
  const mcpServers = catalog.mcpServers || []
  const profiles = catalog.profiles || []
  const shared = new Set(member.sharedSkillIds || [])
  const dirty = JSON.stringify(draft) !== JSON.stringify(member)
  return (
    <article className={`tgs-bot${dirty ? ' is-dirty' : ''}`}>
      <header className="tgs-bot-head">
        <AgentAvatar name={member.name} role={member.role} size={28} />
        <div className="tgs-bot-id">
          <b>{member.name}</b>
          <small>{member.role}</small>
        </div>
        <button type="button" className="tgs-mini" onClick={() => onOpenMember?.(member)} title={`打开 ${member.name} 的私聊与私有记忆`}>
          <Brain size={10} /> 记忆 {member.memoryCount || 0}
        </button>
        <span className={`tgs-bot-state${dirty ? ' is-dirty' : ''}`}>{dirty ? '未保存' : '已保存'}</span>
      </header>

      <div className="tgs-grid">
        <label className="tgs-field">
          <span>模型</span>
          <select value={draft.profileId || ''} onChange={(event) => setDraft({ ...draft, profileId: event.target.value })}>
            <option value="">跟随团队默认</option>
            {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {profile.model}</option>)}
          </select>
        </label>
        <label className="tgs-field">
          <span>浏览器</span>
          <button
            type="button"
            className={`tgs-switch${draft.browser !== false ? ' is-on' : ''}`}
            aria-pressed={draft.browser !== false}
            onClick={() => setDraft({ ...draft, browser: draft.browser === false })}
          >
            <Globe2 size={11} /> {draft.browser !== false ? '独立浏览器开启' : '已关闭'}
          </button>
        </label>
      </div>

      <label className="tgs-field">
        <span>角色指令 · 只影响这个 Bot</span>
        <textarea
          rows={3}
          value={draft.instructions || ''}
          onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
          placeholder="只做什么、不做什么、输出格式与边界。"
        />
      </label>

      <div className="tgs-group">
        <div className="tgs-group-head"><span><Sparkles size={11} /> 技能</span><small>{(draft.skillIds || []).length} 个私有</small></div>
        <div className="tgs-chips">
          {[...shared].map((id) => {
            const skill = skills.find((item) => item.id === id)
            return skill ? <span key={`shared_${id}`} className="tgs-chip is-shared" title="团队共享技能">{skill.name}<em>共享</em></span> : null
          })}
          {skills.filter((skill) => !shared.has(skill.id)).map((skill) => {
            const on = (draft.skillIds || []).includes(skill.id)
            return (
              <button key={skill.id} type="button" className={`tgs-chip${on ? ' is-on' : ''}`} onClick={() => setDraft({ ...draft, skillIds: toggle(draft.skillIds || [], skill.id) })} title={skill.description || skill.name}>
                {on ? <Check size={9} /> : null}{skill.name}
              </button>
            )
          })}
          {!skills.length ? <span className="tgs-muted">技能库为空。先在团队页打开技能市场安装。</span> : null}
        </div>
      </div>

      <div className="tgs-group">
        <div className="tgs-group-head"><span><Plug size={11} /> MCP</span><small>{(draft.mcpServerIds || []).length ? `仅选中的 ${draft.mcpServerIds.length} 个` : '默认全部'}</small></div>
        <div className="tgs-chips">
          {mcpServers.map((server) => {
            const on = (draft.mcpServerIds || []).includes(server.id)
            return (
              <button key={server.id} type="button" className={`tgs-chip${on ? ' is-on' : ''}`} onClick={() => setDraft({ ...draft, mcpServerIds: toggle(draft.mcpServerIds || [], server.id) })} title={`${server.name} · ${server.transport || 'http'}`}>
                {on ? <Check size={9} /> : null}{server.name}
              </button>
            )
          })}
          {!mcpServers.length ? <span className="tgs-muted">还没有 MCP Server。下面可以直接添加，不用跳设置页。</span> : null}
        </div>
      </div>

      <div className="tgs-group">
        <div className="tgs-group-head"><span><Package size={11} /> 插件</span><small>{(draft.pluginIds || []).length} 个</small></div>
        <div className="tgs-chips">
          {plugins.map((plugin) => {
            const on = (draft.pluginIds || []).includes(plugin.id)
            return (
              <button key={plugin.id} type="button" className={`tgs-chip${on ? ' is-on' : ''}`} onClick={() => setDraft({ ...draft, pluginIds: toggle(draft.pluginIds || [], plugin.id) })} title={plugin.description || plugin.name}>
                {on ? <Check size={9} /> : null}{plugin.name}
              </button>
            )
          })}
          {!plugins.length ? <span className="tgs-muted">插件库为空；安装后在这里为每个 Bot 独立挂载。</span> : null}
        </div>
      </div>

      <footer className="tgs-bot-foot">
        <span className="tgs-muted">产物仍与全站互通：笔记、任务、文件、来源都会进入同一个团队与知识库。</span>
        <Btn size="sm" variant={dirty ? 'primary' : 'ghost'} onClick={() => onSave(draft)} disabled={saving || !dirty} icon={saving ? <Spinner size={11} /> : <Save size={11} />}>
          {saving ? '保存中…' : dirty ? '保存这个 Bot' : '已保存'}
        </Btn>
      </footer>
    </article>
  )
}

export default function TeamSandbox({
  team, catalog, onUpdateTeam, onToast, onOpenMember, onOpenMarket, onAddMcp,
}) {
  const [drafts, setDrafts] = useState({})
  const [saving, setSaving] = useState('')
  const [supervisorDraft, setSupervisorDraft] = useState(() => team.supervisor || { enabled: true, name: '团队主管', instructions: '', profileId: '' })
  const [supervisorSaving, setSupervisorSaving] = useState(false)
  const [mcpName, setMcpName] = useState('')
  const [mcpUrl, setMcpUrl] = useState('')
  const [mcpBusy, setMcpBusy] = useState(false)

  useEffect(() => {
    setDrafts(Object.fromEntries((team.members || []).map((member) => [member.id, {
      ...member,
      sharedSkillIds: [...(member.sharedSkillIds || team.skillIds || [])],
      skillIds: [...(member.skillIds || [])],
      pluginIds: [...(member.pluginIds || [])],
      mcpServerIds: [...(member.mcpServerIds || [])],
    }])))
    setSupervisorDraft(team.supervisor || { enabled: true, name: '团队主管', instructions: '', profileId: '' })
  }, [team])

  const members = useMemo(() => team.members || [], [team.members])
  const profiles = catalog?.profiles || []

  const saveMember = async (draft) => {
    if (!draft?.id) return
    setSaving(draft.id)
    try {
      await onUpdateTeam(team.id, {
        members: members.map((member) => (member.id === draft.id ? {
          ...member,
          profileId: draft.profileId || '',
          instructions: String(draft.instructions || '').trim(),
          skillIds: (draft.skillIds || []).slice(0, 8),
          pluginIds: (draft.pluginIds || []).slice(0, 8),
          mcpServerIds: (draft.mcpServerIds || []).slice(0, 8),
          browser: draft.browser !== false,
        } : member)),
      })
      onToast?.(`${draft.name} 的沙箱设置已保存`, 'success')
    } catch (error) {
      onToast?.(error?.message || '保存失败', 'warn')
    } finally {
      setSaving('')
    }
  }

  const saveSupervisor = async () => {
    setSupervisorSaving(true)
    try {
      await onUpdateTeam(team.id, {
        supervisor: {
          enabled: supervisorDraft.enabled !== false,
          name: String(supervisorDraft.name || '').trim().slice(0, 40) || '团队主管',
          instructions: String(supervisorDraft.instructions || '').slice(0, 2000),
          profileId: supervisorDraft.profileId || '',
        },
      })
      onToast?.('团队主管设置已保存', 'success')
    } catch (error) {
      onToast?.(error?.message || '保存失败', 'warn')
    } finally {
      setSupervisorSaving(false)
    }
  }

  const addMcp = async () => {
    const name = mcpName.trim()
    const url = mcpUrl.trim()
    if (!name || !url) { onToast?.('填写名称和 MCP 地址', 'warn'); return }
    if (!/^https?:\/\//i.test(url)) { onToast?.('MCP 地址需要以 http:// 或 https:// 开头', 'warn'); return }
    setMcpBusy(true)
    try {
      await onAddMcp?.({ name, transport: 'http', url, enabled: true })
      setMcpName('')
      setMcpUrl('')
      onToast?.('MCP Server 已添加，可在每个 Bot 上单独勾选', 'success')
    } catch (error) {
      onToast?.(error?.message || '添加 MCP 失败', 'warn')
    } finally {
      setMcpBusy(false)
    }
  }

  return (
    <div className="tgs">
      <header className="tgs-head">
        <div>
          <span className="tgs-kicker">SANDBOX · 每个 Bot 独立</span>
          <h3>模型 / MCP / 技能 / 插件</h3>
          <p>全部在团队页内完成，不再跳设置。勾选只影响这一位 Bot；团队共享技能对所有成员生效。</p>
        </div>
        <Btn size="sm" variant="ghost" onClick={onOpenMarket} icon={<Package size={11} />}>技能市场</Btn>
      </header>

      <section className="tgs-supervisor">
        <div className="tgs-supervisor-head">
          <span className="tgs-supervisor-mark"><Bot size={13} /></span>
          <div>
            <b>{supervisorDraft.name || '团队主管'} · 团队内领队</b>
            <small>只在本团队内拆单与收口；跨团队任务统一交给全局大总管。</small>
          </div>
          <button type="button" className={`tgs-switch${supervisorDraft.enabled !== false ? ' is-on' : ''}`} onClick={() => setSupervisorDraft({ ...supervisorDraft, enabled: supervisorDraft.enabled === false })}>
            {supervisorDraft.enabled !== false ? '已启用' : '已停用'}
          </button>
        </div>
        <div className="tgs-grid">
          <label className="tgs-field">
            <span>名字</span>
            <input value={supervisorDraft.name || ''} maxLength={40} onChange={(event) => setSupervisorDraft({ ...supervisorDraft, name: event.target.value })} />
          </label>
          <label className="tgs-field">
            <span>独立模型</span>
            <select value={supervisorDraft.profileId || ''} onChange={(event) => setSupervisorDraft({ ...supervisorDraft, profileId: event.target.value })}>
              <option value="">跟随团队默认</option>
              {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {profile.model}</option>)}
            </select>
          </label>
        </div>
        <label className="tgs-field">
          <span>派单规则</span>
          <textarea rows={2} value={supervisorDraft.instructions || ''} onChange={(event) => setSupervisorDraft({ ...supervisorDraft, instructions: event.target.value })} placeholder="例如：先按团队职责拆单，每个团队只做自己那部分；不要替成员编造来源。" />
        </label>
        <div className="tgs-supervisor-foot">
          <span className="tgs-muted">执行链沿用 runTeam / teamchat；不会另起一套并行系统。</span>
          <Btn size="sm" variant="ghost" onClick={saveSupervisor} disabled={supervisorSaving} icon={supervisorSaving ? <Spinner size={11} /> : <Save size={11} />}>{supervisorSaving ? '保存中…' : '保存团队主管'}</Btn>
        </div>
      </section>

      <section className="tgs-mcp-add">
        <div className="tgs-group-head"><span><Plug size={11} /> 添加 MCP Server</span><small>不用离开团队页</small></div>
        <div className="tgs-mcp-row">
          <input value={mcpName} onChange={(event) => setMcpName(event.target.value)} placeholder="名称，例如 fetch" maxLength={40} />
          <input value={mcpUrl} onChange={(event) => setMcpUrl(event.target.value)} placeholder="https://example.com/mcp" />
          <Btn size="sm" variant="ghost" onClick={addMcp} disabled={mcpBusy} icon={mcpBusy ? <Spinner size={11} /> : <Plus size={11} />}>{mcpBusy ? '添加中…' : '添加'}</Btn>
        </div>
      </section>

      <div className="tgs-bots">
        {members.map((member) => (
          <BotCard
            key={member.id}
            member={{ ...member, sharedSkillIds: member.sharedSkillIds || team.skillIds || [] }}
            catalog={catalog || {}}
            draft={drafts[member.id] || member}
            setDraft={(draft) => setDrafts((current) => ({ ...current, [member.id]: draft }))}
            onSave={saveMember}
            saving={saving === member.id}
            onOpenMember={onOpenMember}
            onToast={onToast}
          />
        ))}
        {!members.length ? <div className="tgs-empty"><Wrench size={16} /> 这个团队还没有成员；先编辑团队补上专家。</div> : null}
      </div>
    </div>
  )
}