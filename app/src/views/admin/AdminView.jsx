import React from 'react'
import { ArrowLeft, ShieldCheck } from 'lucide-react'
import AdminPanel from '../../components/AdminPanel.jsx'
import { Btn, Tag } from '../../components/ui/ui.jsx'
import { useToast } from '../shared.js'
import '../../styles/admin-view.css'

export default function AdminView({ canAdmin = false, onBack }) {
  const [toast, showToast] = useToast()

  if (!canAdmin) {
    return (
      <div className="admin-view admin-view-gate">
        <div className="admin-gate-card" role="alert">
          <span className="admin-gate-icon"><ShieldCheck size={26} /></span>
          <div className="ui-mono admin-kicker">OWNER ONLY · 站长专用</div>
          <h1 className="serif-display">站长管理</h1>
          <p className="ui-muted">
            当前 Qoder 账号不在站长名单里。这个页面只负责公共 API、限额、站长名单、两步验证与运行日志，
            不对普通学习者开放，以免误改全站配置。
          </p>
          <ul className="admin-gate-list">
            <li>公共 API Key 与调用限额</li>
            <li>站长名单、两步验证与管理会话</li>
            <li>逐用户用量、限制与运行日志</li>
          </ul>
          <div className="admin-gate-actions">
            <Btn variant="primary" size="sm" onClick={onBack} icon={<ArrowLeft size={12} />}>返回工作台</Btn>
          </div>
          <p className="admin-gate-hint">如果你是站长：请用站长 Qoder 账号登录，再从地址栏 #admin 进入。</p>
        </div>
      </div>
    )
  }

  return (
    <div className="admin-view">
      <div className="admin-view-inner">
        <header className="admin-view-head">
          <div>
            <div className="ui-mono admin-kicker"><ShieldCheck size={12} /> SITE ADMIN · OWNER ONLY</div>
            <h1 className="serif-display">站长管理</h1>
            <p className="ui-muted admin-view-sub">仅站长账号可见。管理公共 API、限额、站长名单、两步验证、日志与运行缓存。</p>
          </div>
          <div className="admin-view-badges">
            <Tag tone="outline"><ShieldCheck size={10} /> 仅站长可见</Tag>
            <Btn size="sm" variant="ghost" onClick={onBack} icon={<ArrowLeft size={12} />}>返回工作台</Btn>
          </div>
        </header>
        <AdminPanel showToast={showToast} />
      </div>
    </div>
  )
}