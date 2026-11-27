import React, { useState } from 'react'
import { Github, PackagePlus, ShieldAlert, Star, X } from 'lucide-react'
import { Btn, Tag } from '../ui/ui.jsx'

// GitHub 技能候选：安装 / 先看看 / 不要。安装写入现有 skills 文档，由用户点击触发。
export default function SkillCandidateCard({ data, onInstall, onDismiss }) {
  const [ignored, setIgnored] = useState([])
  const [installing, setInstalling] = useState('')
  const [installed, setInstalled] = useState([])
  const candidates = (Array.isArray(data?.candidates) ? data.candidates : []).filter((item) => !ignored.includes(item.id))
  if (!data || !Array.isArray(data.candidates)) return null
  return (
    <section className="agent-skill-card" aria-label="发现可安装技能">
      <header className="agent-skill-head">
        <span className="ui-row" style={{ gap: 6 }}><Github size={14} /><b>找到 {data.candidates.length} 个候选技能</b></span>
        <Tag tone="outline">来自 GitHub</Tag>
      </header>
      {data.query ? <div className="agent-skill-query ui-mono">检索：{data.query}</div> : null}
      {candidates.length ? (
        <ul className="agent-skill-list">
          {candidates.map((item) => {
            const isInstalled = installed.includes(item.id)
            return (
              <li key={item.id} className="agent-skill-item">
                <div className="agent-skill-title-row">
                  <a href={item.url} target="_blank" rel="noreferrer noopener" className="agent-skill-title">
                    {item.fullName || item.name}
                  </a>
                  <span className="ui-row" style={{ gap: 8 }}>
                    <span className="ui-mono"><Star size={11} /> {item.stars || 0}</span>
                    {item.license ? <Tag tone="outline">{item.license}</Tag> : null}
                  </span>
                </div>
                {item.description ? <p className="agent-skill-desc">{item.description}</p> : null}
                {item.readme ? <pre className="agent-skill-readme">{String(item.readme).slice(0, 360)}</pre> : null}
                <div className="agent-skill-actions">
                  <Btn
                    size="sm"
                    variant={isInstalled ? 'subtle' : 'primary'}
                    disabled={Boolean(installing) || isInstalled}
                    onClick={async () => {
                      setInstalling(item.id)
                      try {
                        await onInstall?.(item.install || item)
                        setInstalled((list) => [...list, item.id])
                      } finally {
                        setInstalling('')
                      }
                    }}
                  >
                    <PackagePlus size={12} /> {isInstalled ? '已安装' : installing === item.id ? '安装中…' : '安装'}
                  </Btn>
                  <Btn size="sm" variant="ghost" onClick={() => window.open(item.url, '_blank', 'noopener')}>先看看</Btn>
                  <Btn size="sm" variant="text" onClick={() => setIgnored((list) => [...list, item.id])}>不要</Btn>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="ui-muted" style={{ padding: '6px 0' }}>{data.note || '没有剩余候选。'}</div>
      )}
      <div className="agent-skill-note">
        <ShieldAlert size={11} /> 公开仓库不代表已审计；安装只写入技能说明，不会执行仓库里的脚本。
        {onDismiss ? <button type="button" className="agent-skill-dismiss" onClick={onDismiss} aria-label="收起"><X size={12} /></button> : null}
      </div>
    </section>
  )
}