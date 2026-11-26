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
      <div className="admin-view">
        <div className="admin-view-inner">
          <div className="ui-card admin-view-denied" role="alert">
            <ShieldCheck size={22} color="var(--sem-warn)" />
            <div>
              <div className="serif-display" style={{ fontSize: 22, marginBottom: 6 }}>无权访问</div>
              <div className="ui-muted">当前 Qoder 账号不是站长，站长管理界面不对普通用户开放。</div>
            </div>
            <Btn size="sm" variant="ghost" onClick={onBack} icon={<ArrowLeft size={12} />}>返回工作台</Btn>
          </div>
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