import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check, Download, Globe2, KeyRound, Lock, RefreshCw, ShieldAlert, Upload, X,
} from 'lucide-react'
import {
  disableAdminSite, getAdminSite, getHealth, saveAdminSite, saveAdminSitePolicy, testAdminSite,
} from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'
import Modal from './ui/Modal.jsx'
import { Btn, Spinner, Switch, Tag } from './ui/ui.jsx'

// 管理员密码只参与前端会话解锁；不写入 localStorage，也不在 UI 中回显。
const ADMIN_PASSWORD = '918206'
const ADMIN_SESSION_KEY = 'coisle.admin'
const CONFIG_EXPORT_PROTOCOL = 'coisle.config-export/v1'
const PROFILE_TYPES = ['openai', 'anthropic', 'gemini', 'ollama', 'custom']
const TYPE_LABEL = { openai: 'OpenAI 兼容', anthropic: 'Anthropic', gemini: 'Gemini', ollama: 'Ollama', custom: '自定义' }
const SITE_FORM_DEFAULT = {
  type: 'openai',
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  model: 'qwen-plus',
  apiKey: '',
}
const POLICY_DEFAULT = {
  enabled: true,
  ownerBypass: true,
  limits: { dailyRequests: 60, dailyTokens: 120000, monthlyTokens: 1500000 },
}

function readAdminSession() {
  try { return sessionStorage.getItem(ADMIN_SESSION_KEY) === '1' } catch { return false }
}

function sanitizeProfile(raw, index) {
  if (!raw || typeof raw !== 'object') return null
  const name = String(raw.name || '').trim()
  if (!name) return null
  const profile = {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : `import_${Date.now().toString(36)}_${index}`,
    name: name.slice(0, 60),
    type: PROFILE_TYPES.includes(raw.type) ? raw.type : 'openai',
    baseUrl: String(raw.baseUrl || '').trim().slice(0, 500),
    model: String(raw.model || '').trim().slice(0, 120),
  }
  // 只接受脱敏占位符（含 •）。明文密钥不会从导入文件写入磁盘；
  // 省略 apiKey 时服务端 mergeConfig 会保留该 id 已保存的密钥。
  if (typeof raw.apiKey === 'string' && raw.apiKey.includes('•')) profile.apiKey = raw.apiKey
  return profile
}

function buildConfigPatch(raw) {
  const source = raw?.config && typeof raw.config === 'object' ? raw.config : raw
  const patch = {}
  if (Array.isArray(source?.profiles)) {
    patch.profiles = source.profiles.map(sanitizeProfile).filter(Boolean)
  }
  if (typeof source?.vaultPath === 'string') patch.vaultPath = source.vaultPath.trim()
  if (source?.prefs && typeof source.prefs === 'object') {
    const prefs = {}
    for (const key of ['defaultMode', 'style', 'temperature', 'maxTokens']) {
      if (source.prefs[key] !== undefined) prefs[key] = source.prefs[key]
    }
    if (Object.keys(prefs).length) patch.prefs = prefs
  }
  const active = source?.activeProfileId
  if (typeof active === 'string' && Array.isArray(patch.profiles) && patch.profiles.some((p) => p.id === active)) {
    patch.activeProfileId = active
  } else if (typeof active === 'string' && !patch.profiles) {
    patch.activeProfileId = active
  }
  return patch
}

export default function AdminPanel({ showToast = () => {}, children = null }) {
  const { config, saveConfig, addSkill, cloud } = useApp()
  const [unlocked, setUnlocked] = useState(readAdminSession)
  const [pwOpen, setPwOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [pwErr, setPwErr] = useState('')
  const [health, setHealth] = useState(null)
  const [healthBusy, setHealthBusy] = useState(false)
  const [healthErr, setHealthErr] = useState('')
  const [site, setSite] = useState(null)
  const [siteForm, setSiteForm] = useState(SITE_FORM_DEFAULT)
  const [siteBusy, setSiteBusy] = useState(false)
  const [siteTestBusy, setSiteTestBusy] = useState(false)
  const [siteErr, setSiteErr] = useState('')
  const [siteResult, setSiteResult] = useState(null)
  const [policyForm, setPolicyForm] = useState(POLICY_DEFAULT)
  const [policyBusy, setPolicyBusy] = useState(false)
  const [policyErr, setPolicyErr] = useState('')
  const [importPreview, setImportPreview] = useState(null)
  const [importErr, setImportErr] = useState('')
  const [importBusy, setImportBusy] = useState(false)
  const [skillsBusy, setSkillsBusy] = useState(false)
  const configFileRef = useRef(null)
  const skillsFileRef = useRef(null)

  const loadHealth = useCallback(async () => {
    setHealthBusy(true)
    setHealthErr('')
    try {
      const payload = await getHealth()
      setHealth(payload)
    } catch (err) {
      setHealth(null)
      setHealthErr(err?.message || (cloud ? '无法连接云端服务' : '无法连接本地服务'))
    } finally {
      setHealthBusy(false)
    }
  }, [cloud])

  const loadSite = useCallback(async () => {
    if (!cloud) return
    setSiteErr('')
    try {
      const payload = await getAdminSite()
      setSite(payload)
      if (payload?.policy) {
        setPolicyForm({
          enabled: payload.policy.enabled !== false,
          ownerBypass: payload.policy.ownerBypass !== false,
          limits: { ...POLICY_DEFAULT.limits, ...(payload.policy.limits || {}) },
        })
      }
      if (payload?.profile) {
        setSiteForm({
          type: payload.profile.type || 'openai',
          baseUrl: payload.profile.baseUrl || '',
          model: payload.profile.model || '',
          apiKey: '',
        })
      }
    } catch (err) {
      setSiteErr(err?.message || '无法读取站点公共 API 状态')
    }
  }, [cloud])

  useEffect(() => {
    if (!unlocked) return
    loadHealth()
    loadSite()
  }, [unlocked, loadHealth, loadSite])

  const saveSite = async () => {
    setSiteBusy(true)
    setSiteErr('')
    setSiteResult(null)
    try {
      const payload = await saveAdminSite(siteForm)
      setSite(payload)
      setSiteForm((form) => ({ ...form, apiKey: '' }))
      setSiteResult({ ok: true, message: '公共 API 已保存并生效' })
      showToast('站点公共 API 已启用', 'success')
      loadHealth()
    } catch (err) {
      setSiteErr(err?.message || '保存失败')
    } finally {
      setSiteBusy(false)
    }
  }

  const testSite = async () => {
    setSiteTestBusy(true)
    setSiteErr('')
    setSiteResult(null)
    try {
      const result = await testAdminSite(siteForm)
      setSiteResult({ ok: true, message: result.message || '连接成功' })
    } catch (err) {
      setSiteResult({ ok: false, message: err?.message || '连接失败' })
    } finally {
      setSiteTestBusy(false)
    }
  }

  const disableSite = async () => {
    setSiteBusy(true)
    setSiteErr('')
    try {
      await disableAdminSite()
      setSite((s) => ({ ...(s || {}), configured: false, source: 'none', profile: null }))
      setSiteResult({ ok: true, message: '公共 API 已停用' })
      loadHealth()
    } catch (err) {
      setSiteErr(err?.message || '停用失败')
    } finally {
      setSiteBusy(false)
    }
  }

  const savePolicy = async () => {
    setPolicyBusy(true)
    setPolicyErr('')
    try {
      const payload = await saveAdminSitePolicy(policyForm)
      setSite((s) => ({
        ...(s || {}),
        enabled: payload?.policy?.enabled !== false,
        policy: payload?.policy || s?.policy,
        usage: payload?.usage || s?.usage,
      }))
      if (payload?.policy) {
        setPolicyForm({
          enabled: payload.policy.enabled !== false,
          ownerBypass: payload.policy.ownerBypass !== false,
          limits: { ...POLICY_DEFAULT.limits, ...(payload.policy.limits || {}) },
        })
      }
      showToast(payload?.policy?.enabled === false ? '公共 API 已暂停' : '公共 API 限额已保存', 'success')
      loadHealth()
    } catch (err) {
      setPolicyErr(err?.message || '保存失败')
    } finally {
      setPolicyBusy(false)
    }
  }

  const openPassword = () => {
    setPw('')
    setPwErr('')
    setPwOpen(true)
  }

  const tryUnlock = () => {
    if (pw !== ADMIN_PASSWORD) {
      setPwErr('密码不正确')
      return
    }
    try { sessionStorage.setItem(ADMIN_SESSION_KEY, '1') } catch { /* ignore */ }
    setPwOpen(false)
    setPw('')
    setPwErr('')
    setUnlocked(true)
    showToast('高级面板已解锁（仅当前浏览器会话）', 'success')
  }

  const lock = () => {
    try { sessionStorage.removeItem(ADMIN_SESSION_KEY) } catch { /* ignore */ }
    setUnlocked(false)
    setHealth(null)
    setImportPreview(null)
    setImportErr('')
    showToast('高级面板已锁定', 'info')
  }

  const exportConfig = () => {
    try {
      const payload = {
        protocol: CONFIG_EXPORT_PROTOCOL,
        exportedAt: new Date().toISOString(),
        note: 'API Key 已脱敏；导入时不会写入明文密钥。',
        config: {
          version: config?.version,
          activeProfileId: config?.activeProfileId,
          vaultPath: config?.vaultPath || '',
          prefs: config?.prefs || {},
          profiles: (config?.profiles || []).map((p) => ({
            id: p.id,
            name: p.name,
            type: p.type,
            baseUrl: p.baseUrl,
            model: p.model,
            apiKey: p.apiKey,
            hasKey: p.hasKey,
          })),
        },
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `coisle-config-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      showToast('配置已导出（密钥已脱敏）', 'success')
    } catch (err) {
      showToast(err.message || '导出失败', 'warn')
    }
  }

  const onConfigFile = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setImportErr('')
    setImportPreview(null)
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('文件过大（上限 2MB）')
      const raw = JSON.parse(await file.text())
      const source = raw?.config && typeof raw.config === 'object' ? raw.config : raw
      if (!source || typeof source !== 'object') throw new Error('JSON 结构无效')
      const profiles = Array.isArray(source.profiles) ? source.profiles.map(sanitizeProfile).filter(Boolean) : null
      const hasPrefs = source.prefs && typeof source.prefs === 'object' && Object.keys(source.prefs).length > 0
      if (profiles === null && typeof source.vaultPath !== 'string' && !hasPrefs) {
        throw new Error('没有可导入的 profiles / vaultPath / prefs 字段')
      }
      setImportPreview({
        fileName: file.name,
        source,
        profileCount: profiles === null ? null : profiles.length,
        warnings: [
          profiles && profiles.length === 0 ? 'profiles 中没有有效条目；应用时会保留现有模型配置。' : null,
          '文件中的明文 API Key 会被忽略；密钥需回到「模型与 API」重新填写。',
        ].filter(Boolean),
      })
    } catch (err) {
      setImportErr(err.message || '解析失败')
    }
  }

  const applyImport = async () => {
    if (!importPreview) return
    setImportBusy(true)
    try {
      const patch = buildConfigPatch(importPreview.source)
      if (Array.isArray(patch.profiles) && patch.profiles.length === 0) delete patch.profiles
      if (Array.isArray(patch.profiles) && !patch.activeProfileId && config?.activeProfileId
        && patch.profiles.some((p) => p.id === config.activeProfileId)) {
        patch.activeProfileId = config.activeProfileId
      }
      if (patch.prefs) patch.prefs = { ...(config?.prefs || {}), ...patch.prefs }
      if (!Object.keys(patch).length) throw new Error('没有可应用的字段')
      await saveConfig(patch)
      setImportPreview(null)
      showToast('配置已导入（已有密钥保持不变）', 'success')
    } catch (err) {
      showToast(err.message || '导入失败', 'warn')
    } finally {
      setImportBusy(false)
    }
  }

  const onSkillsFile = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setSkillsBusy(true)
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('文件过大（上限 2MB）')
      const data = JSON.parse(await file.text())
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.skills)
          ? data.skills
          : (data && typeof data === 'object' ? [data] : [])
      const valid = list
        .map((item) => ({
          name: String(item?.name || '').trim(),
          description: String(item?.description || '').trim(),
          instructions: String(item?.instructions || item?.prompt || item?.body || '').trim(),
          enabled: item?.enabled !== false,
        }))
        .filter((item) => item.name && item.instructions)
      if (!valid.length) throw new Error('没有找到同时包含 name 与 instructions 的技能条目')
      let imported = 0
      for (const item of valid.slice(0, 50)) {
        await addSkill({
          name: item.name.slice(0, 60),
          description: item.description.slice(0, 200),
          instructions: item.instructions.slice(0, 8000),
          enabled: item.enabled,
        })
        imported += 1
      }
      const skipped = list.length - valid.length
      showToast(`已导入 ${imported} 个技能${skipped > 0 ? `，跳过 ${skipped} 条无效数据` : ''}`, 'success')
    } catch (err) {
      showToast(err.message || '技能导入失败', 'warn')
    } finally {
      setSkillsBusy(false)
    }
  }

  if (!unlocked) {
    return (
      <>
        <div
          role="button"
          tabIndex={0}
          onClick={openPassword}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              openPassword()
            }
          }}
          style={{
            width: '100%', textAlign: 'left', cursor: 'pointer',
            padding: '22px 24px', borderRadius: 'var(--r-soft)',
            border: '1px dashed var(--line-strong)', background: 'var(--bg-1)',
            display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap',
            color: 'var(--ink-0)',
          }}
        >
          <span style={{
            width: 46, height: 46, borderRadius: 15, flex: 'none', display: 'grid', placeItems: 'center',
            background: 'var(--accent-soft)', color: 'var(--accent)',
          }}>
            <Lock size={20} />
          </span>
          <span style={{ flex: 1, minWidth: 220 }}>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>高级面板已锁定</span>
            <span className="ui-muted" style={{ display: 'block', marginTop: 4 }}>
              需要管理员密码。解锁只在当前浏览器会话（sessionStorage: coisle.admin）内有效，关闭标签页即失效。
            </span>
          </span>
          <Tag tone="outline">Locked</Tag>
        </div>

        <Modal
          open={pwOpen}
          onClose={() => setPwOpen(false)}
          title="解锁高级面板"
          subtitle="密码不会显示或保存；解锁状态只保留在当前标签页会话。"
          footer={(
            <>
              <Btn variant="ghost" size="sm" onClick={() => setPwOpen(false)}>取消</Btn>
              <Btn variant="primary" size="sm" onClick={tryUnlock} icon={<Lock size={12} />}>解锁</Btn>
            </>
          )}
        >
          <div className="ui-stack">
            <div className="ui-field">
              <span className="ui-field-label">管理员密码</span>
              <input
                className="ui-input"
                type="password"
                value={pw}
                onChange={(event) => { setPw(event.target.value); setPwErr('') }}
                onKeyDown={(event) => { if (event.key === 'Enter') tryUnlock() }}
                placeholder="输入密码"
                autoComplete="current-password"
                autoFocus
              />
              {pwErr ? <span className="result-line err">{pwErr}</span> : null}
            </div>
            <div className="ui-muted" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <ShieldAlert size={14} style={{ flex: 'none', marginTop: 2 }} />
              <span>{cloud ? '此面板用于站点公共 API 与云端配置运维；只在你明确知道要做什么时使用。' : '此面板绕过常规设置界面，会直接读写本地配置；只在你明确知道要做什么时使用。'}</span>
            </div>
          </div>
        </Modal>
      </>
    )
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const port = typeof window !== 'undefined'
    ? (window.location.port || (window.location.protocol === 'https:' ? '443' : '80'))
    : '8787'
  const dataDir = health?.dataDir || config?.dataDir || ''
  const configPath = dataDir ? `${String(dataDir).replace(/\/+$/, '')}/config.json` : '(离线 / 未知)'
  const profiles = config?.profiles || []

  return (
    <div className="ui-stack" style={{ gap: 16 }}>
      <div style={{
        display: 'flex', alignItems: 'flex-start', gap: 10,
        padding: '12px 14px', borderRadius: 14,
        border: '1px solid var(--sem-warn)', background: 'var(--sem-warn-soft)',
        color: 'var(--ink-1)', fontSize: 12.5, lineHeight: 1.7,
      }}>
        <ShieldAlert size={16} color="var(--sem-warn)" style={{ flex: 'none', marginTop: 1 }} />
        <div style={{ flex: 1 }}>
          <b style={{ color: 'var(--ink-0)' }}>{cloud ? '云端高级模式：' : '高级模式：绕过常规 UI。'}</b>
          {cloud
            ? '这里的配置写入站点服务端。公共 API Key 只在服务端使用、接口返回脱敏；首次保存的登录账号成为站长，仅该账号可修改。错误导入仍可能覆盖你的模型配置，请先导出备份。'
            : ' 这里的操作会直接读写本机 data/config.json 与技能库；错误导入可能覆盖模型配置或笔记库路径。请先导出备份。'}
        </div>
        <Btn size="sm" variant="ghost" onClick={lock} icon={<Lock size={12} />}>锁定</Btn>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12 }}>
        <div className="ui-card" style={{ padding: 14 }}>
          <div className="ui-between" style={{ marginBottom: 10 }}>
            <span className="ui-section-label" style={{ margin: 0 }}>{cloud ? '云端服务' : '本地 API'}</span>
            <Btn size="sm" variant="ghost" onClick={() => { loadHealth(); loadSite() }} disabled={healthBusy} icon={healthBusy ? <Spinner size={12} /> : <RefreshCw size={12} />}>
              刷新
            </Btn>
          </div>
          {cloud ? (
            <>
              <div className="side-kv"><span>站点</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{origin}</span></div>
              <div className="side-kv">
                <span>健康</span>
                <span style={{ color: health?.ok ? 'var(--sem-mastered)' : 'var(--sem-warn)' }}>
                  {healthBusy ? '检查中…' : health?.ok ? `正常 · v${health.version || '?'}` : (healthErr || '未连接')}
                </span>
              </div>
              <div className="side-kv"><span>登录</span><span>Qoder 账号</span></div>
              <div className="side-kv"><span>存储</span><span>云端文档库 · 按账号隔离</span></div>
              <div className="side-kv">
                <span>公共 API</span>
                <span style={{ color: (site?.configured ?? health?.hasSiteProfile) ? 'var(--sem-mastered)' : 'var(--sem-warn)' }}>
                  {(site?.configured ?? health?.hasSiteProfile) ? '已启用' : '未配置'}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="side-kv"><span>地址</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{origin}</span></div>
              <div className="side-kv"><span>端口</span><span className="ui-mono">{port}</span></div>
              <div className="side-kv">
                <span>健康</span>
                <span style={{ color: health?.ok ? 'var(--sem-mastered)' : 'var(--sem-warn)' }}>
                  {healthBusy ? '检查中…' : health?.ok ? `正常 · v${health.version || '?'} · ${health.node || ''}` : (healthErr || '未连接')}
                </span>
              </div>
              <div className="side-kv"><span>运行</span><span className="ui-mono">{health ? `${health.uptime || 0}s · ${health.hasProfile ? '有模型配置' : '无模型配置'}` : '—'}</span></div>
              {typeof window !== 'undefined' && /:(5173|3000)$/.test(window.location.host) ? (
                <div className="ui-muted" style={{ marginTop: 6 }}>当前为开发服务器端口；/api 由 Vite 代理到本地服务。</div>
              ) : null}
            </>
          )}
        </div>

        <div className="ui-card" style={{ padding: 14 }}>
          <div className="ui-section-label" style={{ marginBottom: 10 }}>{cloud ? '数据与密钥' : '配置文件'}</div>
          {cloud ? (
            <>
              <div className="side-kv"><span>数据</span><span>配置 / 笔记 / 闪卡 / 对话 / 记忆 / 回执</span></div>
              <div className="side-kv"><span>密钥</span><span>仅服务端保存，读取时脱敏</span></div>
              <div className="side-kv"><span>权限</span><span>按 Qoder 账号隔离</span></div>
              <div className="side-kv"><span>备份</span><span className="ui-mono">JSON 导入 / 导出</span></div>
              <div className="ui-muted" style={{ marginTop: 6 }}>不再使用本机路径；刷新页面或更换设备后数据仍在云端。</div>
            </>
          ) : (
            <>
              <div className="side-kv"><span>路径</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{configPath}</span></div>
              <div className="side-kv"><span>权限</span><span className="ui-mono">600 · 仅本机用户可读</span></div>
              <div className="side-kv"><span>数据目录</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{dataDir || '—'}</span></div>
              <div className="side-kv"><span>技能文件</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{dataDir ? `${String(dataDir).replace(/\/+$/, '')}/skills.json` : '—'}</span></div>
            </>
          )}
        </div>
      </div>

      {cloud ? (
        <div className="ui-card" style={{ padding: 14 }}>
          <div className="ui-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div className="ui-section-label" style={{ margin: 0 }}>站点公共 API</div>
              <div className="ui-muted" style={{ marginTop: 4 }}>未配置个人模型的访客默认使用它。Key 只在服务端使用，接口返回脱敏。</div>
            </div>
            <Tag tone={site?.configured ? (site?.enabled === false ? 'warn' : 'mastered') : 'outline'}>
              {site?.configured ? (site?.enabled === false ? '已暂停' : '已启用') : '未配置'}
            </Tag>
          </div>

          <div className="side-kv"><span>来源</span><span>{site?.source === 'secrets' ? '站点设置 Secrets' : site?.source === 'database' ? '页面内配置' : '未配置'}</span></div>
          <div className="side-kv"><span>当前模型</span><span className="ui-mono">{site?.profile?.model || '—'}</span></div>
          <div className="side-kv"><span>端点</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{site?.profile?.baseUrl || '—'}</span></div>
          <div className="side-kv"><span>Key</span><span className="ui-mono">{site?.profile?.apiKey || '—'}</span></div>
          <div className="side-kv"><span>站长</span><span>{site?.owner?.claimed ? (site.owner.isOwner ? '当前账号' : (site.owner.name || '其他账号')) : '首次保存的账号'}</span></div>

          {site?.source === 'secrets' ? (
            <div className="ui-muted" style={{ marginTop: 8 }}>当前公共 API 来自站点 Secrets，页面内修改已锁定。</div>
          ) : site?.owner?.claimed && !site.owner.isOwner ? (
            <div className="ui-muted" style={{ marginTop: 8 }}>公共 API 已由站长配置，仅站长账号可修改。</div>
          ) : (
            <>
              <div className="form-grid" style={{ marginTop: 12 }}>
                <div className="ui-field">
                  <span className="ui-field-label">协议</span>
                  <select className="ui-select" value={siteForm.type} onChange={(e) => setSiteForm({ ...siteForm, type: e.target.value })}>
                    <option value="openai">OpenAI 兼容（百炼 / DeepSeek / Kimi…）</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="custom">自定义</option>
                  </select>
                </div>
                <div className="ui-field">
                  <span className="ui-field-label">模型</span>
                  <input className="ui-input" value={siteForm.model} onChange={(e) => setSiteForm({ ...siteForm, model: e.target.value })} placeholder="qwen-plus" />
                </div>
                <div className="ui-field span-2">
                  <span className="ui-field-label">Base URL</span>
                  <input className="ui-input" value={siteForm.baseUrl} onChange={(e) => setSiteForm({ ...siteForm, baseUrl: e.target.value })} placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1" />
                </div>
                <div className="ui-field span-2">
                  <span className="ui-field-label">公共 API Key {site?.profile?.hasKey && <span className="ui-muted">（已保存；留空不修改）</span>}</span>
                  <input className="ui-input" type="password" value={siteForm.apiKey} onChange={(e) => setSiteForm({ ...siteForm, apiKey: e.target.value })} placeholder={site?.profile?.hasKey ? '••••••（已保存，留空保持不变）' : 'sk-...'} autoComplete="off" />
                  <span className="ui-field-hint">百炼示例：https://dashscope.aliyuncs.com/compatible-mode/v1 · qwen-plus。Key 不会返回给浏览器。</span>
                </div>
              </div>
              {siteResult ? (
                <div className={`result-line ${siteResult.ok ? 'ok' : 'err'}`}>
                  {siteResult.ok ? <Check size={11} style={{ verticalAlign: '-1px' }} /> : <X size={11} style={{ verticalAlign: '-1px' }} />} {siteResult.message}
                </div>
              ) : null}
              {siteErr ? <div className="result-line err">{siteErr}</div> : null}
              <div className="ui-row" style={{ marginTop: 10 }}>
                <Btn size="sm" variant="primary" onClick={saveSite} disabled={siteBusy} icon={siteBusy ? <Spinner size={12} /> : <Globe2 size={12} />}>
                  {siteBusy ? '保存中…' : '保存并启用'}
                </Btn>
                <Btn size="sm" variant="ghost" onClick={testSite} disabled={siteTestBusy} icon={siteTestBusy ? <Spinner size={12} /> : <KeyRound size={12} />}>
                  {siteTestBusy ? '测试中…' : '测试连接'}
                </Btn>
                {site?.configured ? <Btn size="sm" variant="ghost" onClick={disableSite} disabled={siteBusy}>停用</Btn> : null}
              </div>
              <div className="ui-muted" style={{ marginTop: 8 }}>首次保存的登录账号成为站长；此后仅该账号可修改或停用。</div>
            </>
          )}
        </div>
      ) : null}

      {cloud ? (
        <div className="ui-card" style={{ padding: 14 }}>
          <div className="ui-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div className="ui-section-label" style={{ margin: 0 }}>公共 API 用量与限额</div>
              <div className="ui-muted" style={{ marginTop: 4 }}>只限制站点公共 API；使用自己的 Key 不占额度。填 0 表示不限；Token 按文本长度估算。</div>
            </div>
            <Tag tone={policyForm.enabled ? 'mastered' : 'warn'}>{policyForm.enabled ? '对外开放' : '已暂停'}</Tag>
          </div>

          <div className="settings-switch-row">
            <div style={{ flex: 1 }}>
              <div className="settings-switch-title">允许访客使用站点公共 API</div>
              <div className="ui-muted">关闭后配置仍在；访客需在「设置 → 模型与 API」中使用自己的 Key。</div>
            </div>
            <Switch
              on={policyForm.enabled}
              onChange={(v) => setPolicyForm((form) => ({ ...form, enabled: v }))}
              label="允许访客使用站点公共 API"
            />
          </div>

          <div className="form-grid" style={{ marginTop: 10 }}>
            <div className="ui-field">
              <span className="ui-field-label">每人每日请求</span>
              <input
                className="ui-input"
                type="number"
                min="0"
                value={policyForm.limits.dailyRequests}
                onChange={(e) => setPolicyForm((form) => ({ ...form, limits: { ...form.limits, dailyRequests: Number(e.target.value) || 0 } }))}
              />
            </div>
            <div className="ui-field">
              <span className="ui-field-label">每人每日 Token</span>
              <input
                className="ui-input"
                type="number"
                min="0"
                value={policyForm.limits.dailyTokens}
                onChange={(e) => setPolicyForm((form) => ({ ...form, limits: { ...form.limits, dailyTokens: Number(e.target.value) || 0 } }))}
              />
            </div>
            <div className="ui-field span-2">
              <span className="ui-field-label">每人每月 Token</span>
              <input
                className="ui-input"
                type="number"
                min="0"
                value={policyForm.limits.monthlyTokens}
                onChange={(e) => setPolicyForm((form) => ({ ...form, limits: { ...form.limits, monthlyTokens: Number(e.target.value) || 0 } }))}
              />
            </div>
          </div>

          <div className="settings-switch-row" style={{ marginTop: 10 }}>
            <div style={{ flex: 1 }}>
              <div className="settings-switch-title">站长不受限额</div>
              <div className="ui-muted">站长账号仍会记录用量，但不会被拦截。</div>
            </div>
            <Switch
              on={policyForm.ownerBypass}
              onChange={(v) => setPolicyForm((form) => ({ ...form, ownerBypass: v }))}
              label="站长不受限额"
            />
          </div>

          <div className="side-kv" style={{ marginTop: 10 }}><span>今日请求</span><span className="ui-mono">{site?.usage?.daily?.requests ?? 0}</span></div>
          <div className="side-kv"><span>今日 Token</span><span className="ui-mono">{site?.usage?.daily?.tokens ?? 0}</span></div>
          <div className="side-kv"><span>本月 Token</span><span className="ui-mono">{site?.usage?.monthly?.tokens ?? 0}</span></div>
          {site?.usage?.top?.length ? (
            <div style={{ marginTop: 8 }}>
              <div className="ui-section-label" style={{ fontSize: 11 }}>今日用户排行</div>
              {site.usage.top.map((row) => (
                <div key={row.ownerId} className="side-kv">
                  <span className="ui-mono" style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.ownerId}</span>
                  <span className="ui-mono">{row.requests} 次 · {row.tokens} tok</span>
                </div>
              ))}
            </div>
          ) : null}
          {policyErr ? <div className="result-line err">{policyErr}</div> : null}
          <div className="ui-row" style={{ marginTop: 10 }}>
            <Btn size="sm" variant="primary" onClick={savePolicy} disabled={policyBusy} icon={policyBusy ? <Spinner size={12} /> : null}>
              {policyBusy ? '保存中…' : '保存限额策略'}
            </Btn>
            <Btn size="sm" variant="ghost" onClick={loadSite}>刷新用量</Btn>
          </div>
        </div>
      ) : null}

      <div className="ui-card" style={{ padding: 14 }}>
        <div className="ui-between" style={{ marginBottom: 10 }}>
          <span className="ui-section-label" style={{ margin: 0 }}>Provider 配置摘要</span>
          <Tag tone="outline">{profiles.length} 个</Tag>
        </div>
        {profiles.length ? (
          <div className="ui-stack" style={{ gap: 8 }}>
            {profiles.map((profile) => (
              <div key={profile.id} className="memory-row" style={{ marginBottom: 0 }}>
                <div className="ui-between" style={{ alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="ui-row" style={{ gap: 7, flexWrap: 'wrap' }}>
                      <span className="profile-name">{profile.name}</span>
                      {profile.id === config?.activeProfileId ? <Tag tone="accent">默认</Tag> : null}
                      {profile.hasKey || profile.type === 'ollama' ? <Tag tone="mastered">Key 已存</Tag> : <Tag tone="outline">无 Key</Tag>}
                    </div>
                    <div className="profile-meta">{TYPE_LABEL[profile.type] || profile.type} · {profile.model || '(未填写模型)'} · {profile.baseUrl || '(无端点)'}</div>
                  </div>
                  <span className="ui-mono" style={{ flex: 'none' }}>{profile.apiKey || (profile.hasKey ? '••••••' : '—')}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="ui-muted">还没有模型配置。可以先在「模型与 API」中添加。</div>
        )}
      </div>

      <div className="ui-card" style={{ padding: 14 }}>
        <div className="ui-between" style={{ alignItems: 'flex-start', marginBottom: 10, flexWrap: 'wrap' }}>
          <div>
            <div className="ui-section-label" style={{ margin: 0 }}>原始配置（JSON）</div>
            <div className="ui-muted" style={{ marginTop: 4 }}>导出会脱敏 API Key；导入只应用 profiles / vaultPath / prefs，明文密钥不会写入。</div>
          </div>
          <div className="ui-row">
            <Btn size="sm" variant="ghost" onClick={exportConfig} icon={<Download size={12} />}>导出 JSON</Btn>
            <Btn size="sm" variant="ghost" onClick={() => configFileRef.current?.click()} icon={<Upload size={12} />}>选择 JSON</Btn>
            <input ref={configFileRef} type="file" accept="application/json,.json" hidden onChange={onConfigFile} />
          </div>
        </div>
        {importErr ? <div className="result-line err">{importErr}</div> : null}
        {importPreview ? (
          <div style={{ marginTop: 8, padding: '12px 14px', borderRadius: 14, border: '1px solid var(--line-strong)', background: 'var(--bg-1)' }}>
            <div className="ui-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="ui-mono">已读取</span>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{importPreview.fileName}</span>
              {importPreview.profileCount !== null ? <Tag tone="outline">{importPreview.profileCount} 个 provider</Tag> : null}
            </div>
            {importPreview.warnings.map((warning) => (
              <div key={warning} className="ui-muted" style={{ marginTop: 6 }}>· {warning}</div>
            ))}
            <div className="ui-row" style={{ marginTop: 10 }}>
              <Btn size="sm" variant="primary" onClick={applyImport} disabled={importBusy} icon={importBusy ? <Spinner size={12} /> : null}>
                {importBusy ? '应用中…' : '应用导入'}
              </Btn>
              <Btn size="sm" variant="ghost" onClick={() => setImportPreview(null)}>取消</Btn>
            </div>
          </div>
        ) : null}
      </div>

      <div className="ui-card" style={{ padding: 14 }}>
        <div className="ui-between" style={{ alignItems: 'flex-start', marginBottom: 10, flexWrap: 'wrap' }}>
          <div>
            <div className="ui-section-label" style={{ margin: 0 }}>导入技能 / 连接器（占位）</div>
            <div className="ui-muted" style={{ marginTop: 4 }}>
              JSON 支持数组、{'{'} skills: [...] {'}'} 或单个技能对象。MCP / 第三方连接器尚未接入，这里只导入{cloud ? '你自己的' : '本地'}技能指令。
            </div>
          </div>
          <Btn
            size="sm"
            variant="ghost"
            onClick={() => skillsFileRef.current?.click()}
            disabled={skillsBusy}
            icon={skillsBusy ? <Spinner size={12} /> : <Upload size={12} />}
          >
            {skillsBusy ? '导入中…' : '选择技能 JSON'}
          </Btn>
          <input ref={skillsFileRef} type="file" accept="application/json,.json" hidden onChange={onSkillsFile} />
        </div>
        <div className="ui-muted">会调用现有 addSkill；服务端最多保留 50 条技能。</div>
      </div>

      <div className="ui-row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Tag tone="outline">Session · sessionStorage.coisle.admin</Tag>
        <Tag tone="warn">{cloud ? '直接写入云端' : '直接写入磁盘'}</Tag>
        <span className="ui-muted">解锁状态在关闭标签页后失效。</span>
      </div>

      {children}
    </div>
  )
}