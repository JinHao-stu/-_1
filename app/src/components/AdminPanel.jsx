import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check, Download, Globe2, KeyRound, Lock, RefreshCw, ScrollText, ShieldAlert, Upload, X,
} from 'lucide-react'
import {
  addAdminOwner, clearAdminCache, disableAdminSite, disableAdminTotp, enableAdminTotp, getAdminAuth, getAdminLogs, getAdminOwners, getAdminSite, getAdminUser, getAdminUsers, getHealth,
  loginAdmin, removeAdminOwner, rotateAdminPassword, setupAdminTotp, saveAdminSite, saveAdminSitePolicy, setAdminToken, testAdminSite,
} from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'
import Modal from './ui/Modal.jsx'
import PasswordStrength from '../motion/PasswordStrength.jsx'
import AdminDashboard from './admin/AdminDashboard.jsx'
import { Btn, Spinner, Switch, Tag } from './ui/ui.jsx'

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
  const [authState, setAuthState] = useState('loading')
  const [auth, setAuth] = useState(null)
  const [password, setPassword] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authErr, setAuthErr] = useState('')
  const [setupMode, setSetupMode] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const [totpNeeded, setTotpNeeded] = useState(false)
  const [totpBusy, setTotpBusy] = useState(false)
  const [totpSetup, setTotpSetup] = useState(null)
  const [owners, setOwners] = useState([])
  const [logs, setLogs] = useState([])
  const [logChain, setLogChain] = useState(null)
  const [users, setUsers] = useState([])
  const [userDetail, setUserDetail] = useState(null)
  const [detailBusy, setDetailBusy] = useState('')
  const [usersBusy, setUsersBusy] = useState(false)
  const [userQuery, setUserQuery] = useState('')
  const [logsBusy, setLogsBusy] = useState(false)
  const [logLevel, setLogLevel] = useState('')
  const [cacheBusy, setCacheBusy] = useState(false)
  const [cacheResult, setCacheResult] = useState(null)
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
  // 成员管理：站长名单的增删。后端接口一直存在，但界面此前只有一个只读展示。
  const [ownerIdInput, setOwnerIdInput] = useState('')
  const [ownerNameInput, setOwnerNameInput] = useState('')
  const [ownerBusy, setOwnerBusy] = useState(false)
  const addOwner = async () => {
    const id = ownerIdInput.trim()
    if (!id || ownerBusy) return
    setOwnerBusy(true)
    try {
      const payload = await addAdminOwner({ id, name: ownerNameInput.trim() || id })
      setOwners(Array.isArray(payload?.owners) ? payload.owners : owners)
      setOwnerIdInput('')
      setOwnerNameInput('')
      showToast('已加入站长名单', 'success')
    } catch (err) {
      showToast(err?.message || '添加失败', 'warn')
    } finally { setOwnerBusy(false) }
  }
  const removeOwner = async (id) => {
    if (!id || ownerBusy) return
    setOwnerBusy(true)
    try {
      const payload = await removeAdminOwner(id)
      setOwners(Array.isArray(payload?.owners) ? payload.owners : owners.filter((o) => o.id !== id))
      showToast('已移出站长名单', 'success')
    } catch (err) {
      showToast(err?.message || '移除失败', 'warn')
    } finally { setOwnerBusy(false) }
  }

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

  const loadOwners = useCallback(async () => {
    setOwnerBusy(true)
    try {
      const payload = await getAdminOwners()
      setOwners(Array.isArray(payload?.owners) ? payload.owners : [])
    } catch (err) {
      showToast(err.message || '无法读取站长名单')
    } finally {
      setOwnerBusy(false)
    }
  }, [showToast])

  const loadLogs = useCallback(async (level = logLevel) => {
    setLogsBusy(true)
    try {
      const payload = await getAdminLogs({ level, limit: 100 })
      setLogs(Array.isArray(payload?.events) ? payload.events : [])
      setLogChain(payload?.chain || null)
    } catch (err) {
      showToast(err.message || '无法读取管理日志')
    } finally {
      setLogsBusy(false)
    }
  }, [logLevel, showToast])

  const loadUsers = useCallback(async () => {
    setUsersBusy(true)
    try {
      const payload = await getAdminUsers()
      setUsers(Array.isArray(payload?.users) ? payload.users : [])
    } catch (err) {
      showToast(err.message || '无法读取用户用量')
    } finally {
      setUsersBusy(false)
    }
  }, [showToast])

  const openUser = async (ownerId) => {
    if (userDetail?.user?.ownerId === ownerId) { setUserDetail(null); return }
    setDetailBusy(ownerId)
    try {
      setUserDetail(await getAdminUser(ownerId))
    } catch (err) {
      showToast(err.message || '无法读取该用户用量')
    } finally {
      setDetailBusy('')
    }
  }

  const loadAuth = useCallback(async () => {
    setAuthErr('')
    try {
      const payload = await getAdminAuth()
      setAuth(payload)
      if (!payload?.authenticated && payload?.hasPassword === false) setSetupMode(true)
      setAuthState(payload?.authenticated ? 'authorized' : 'locked')
      if (payload?.authenticated) {
        setOwners(payload.owners || [])
        await Promise.all([loadHealth(), loadSite(), loadOwners(), loadLogs(), loadUsers()])
      }
    } catch (err) {
      setAuth(null)
      setAuthState('locked')
      setAuthErr(err?.message || '无法验证管理员状态')
    }
  }, [loadHealth, loadLogs, loadOwners, loadSite])

  useEffect(() => { loadAuth() }, [loadAuth])

  const authenticate = async () => {
    if (authBusy || password.length < 8) return
    setAuthBusy(true)
    setAuthErr('')
    try {
      const payload = await loginAdmin(password, totpCode)
      setAdminToken(payload.token)
      setPassword('')
      setTotpCode('')
      setTotpNeeded(false)
      const status = await getAdminAuth()
      setAuth(status)
      setOwners(status.owners || [])
      setAuthState('authorized')
      await Promise.all([loadHealth(), loadSite(), loadLogs()])
      showToast(payload.bootstrap ? '管理员已初始化，首位站长已绑定当前账号' : '管理员身份已验证', 'success')
    } catch (err) {
      setAdminToken('')
      setAuthState('locked')
      if (/ADMIN_TOTP/.test(String(err.code || ''))) setTotpNeeded(true)
      setAuthErr(err.message || '管理员验证失败')
    } finally {
      setAuthBusy(false)
    }
  }

  const changePassword = async () => {
    if (password.length < 8) { setAuthErr('新管理密码至少 8 个字符'); return }
    setAuthBusy(true)
    setAuthErr('')
    try {
      const payload = await rotateAdminPassword(password)
      setAdminToken(payload.token)
      setOwners(payload.owners || [])
      setPassword('')
      await loadLogs()
      showToast('管理密码已轮换，当前会话仍有效', 'success')
    } catch (err) {
      setAuthErr(err.message || '密码轮换失败')
    } finally {
      setAuthBusy(false)
    }
  }

  const unlockSession = () => {
    setAdminToken('')
    setAuth(null)
    setOwners([])
    setLogs([])
    setSite(null)
    setHealth(null)
    setAuthState('locked')
  }

  const clearCache = async () => {
    setCacheBusy(true)
    setCacheResult(null)
    try {
      const payload = await clearAdminCache()
      setCacheResult({ ok: true, message: `已清理 ${payload.cleared.length} 类运行缓存` })
      await Promise.all([loadHealth(), loadSite(), loadLogs()])
    } catch (err) {
      setCacheResult({ ok: false, message: err.message || '缓存清理失败' })
    } finally {
      setCacheBusy(false)
    }
  }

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

  const savePolicy = async (override) => {
    const body = override && typeof override === 'object' ? override : policyForm
    setPolicyBusy(true)
    setPolicyErr('')
    try {
      const payload = await saveAdminSitePolicy(body)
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
            apiKey: p.hasKey ? '••••••' : '',
            hasKey: Boolean(p.hasKey),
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

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const port = typeof window !== 'undefined'
    ? (window.location.port || (window.location.protocol === 'https:' ? '443' : '80'))
    : '8787'
  const dataDir = health?.dataDir || config?.dataDir || ''
  const configPath = dataDir ? `${String(dataDir).replace(/\/+$/, '')}/config.json` : '(离线 / 未知)'
  const profiles = config?.profiles || []

  const startTotpSetup = async () => {
    setTotpBusy(true)
    try {
      const payload = await setupAdminTotp()
      setTotpSetup(payload)
      setTotpCode('')
      showToast('已生成两步验证密钥，请用验证器扫码或手动添加', 'success')
    } catch (err) {
      showToast(err.message || '无法生成两步验证密钥')
    } finally {
      setTotpBusy(false)
    }
  }

  const confirmTotpEnable = async () => {
    if (totpCode.length !== 6) return
    setTotpBusy(true)
    try {
      await enableAdminTotp(totpCode)
      setAuth((current) => ({ ...(current || {}), totpEnabled: true }))
      setTotpSetup(null)
      setTotpCode('')
      showToast('两步验证已启用', 'success')
    } catch (err) {
      showToast(err.message || '验证码不正确')
    } finally {
      setTotpBusy(false)
    }
  }

  const turnOffTotp = async () => {
    if (totpCode.length !== 6) { showToast('请输入当前验证器中的 6 位验证码', 'info'); return }
    setTotpBusy(true)
    try {
      await disableAdminTotp(totpCode)
      setAuth((current) => ({ ...(current || {}), totpEnabled: false }))
      setTotpCode('')
      showToast('两步验证已关闭', 'info')
    } catch (err) {
      showToast(err.message || '关闭两步验证失败')
    } finally {
      setTotpBusy(false)
    }
  }

  if (authState !== 'authorized') {
    return (
      <div className="ui-card admin-lock" role="region" aria-label="管理员身份验证">
        <div className="admin-lock-icon"><Lock size={20} /></div>
        <div className="ui-section-label">ADMIN AUTHENTICATION</div>
        <h3 className="serif-display">{setupMode ? '创建站长密码' : '解锁高级模式'}</h3>
        <p className="ui-muted">
          {setupMode
            ? '仅在站点尚未设置管理密码时可用。创建后，当前 Qoder 账号会成为首位站长；之后可添加多个站长，所有管理接口都会校验短期签名会话。'
            : '请输入管理密码。只有名单中的 Qoder 账号可以进入；会话 12 分钟后自动失效。'}
        </p>
        <label className="ui-field">
          <span className="ui-field-label">{setupMode ? '设置管理密码' : '管理密码'}</span>
          <input
            className="ui-input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') authenticate() }}
            minLength={8}
            maxLength={512}
            autoComplete={setupMode ? 'new-password' : 'current-password'}
            placeholder={setupMode ? '至少 8 个字符' : '输入管理密码'}
          />
          {setupMode ? <PasswordStrength value={password} /> : null}
          {password.length > 0 && password.length < 8 ? (
            <span className="ui-field-hint">至少 8 个字符，当前 {password.length} 个；达标后才能创建或登录。</span>
          ) : null}
        </label>
        {totpNeeded ? (
          <label className="ui-field">
            <span className="ui-field-label">两步验证码</span>
            <input
              className="ui-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(event) => { if (event.key === 'Enter') authenticate() }}
              placeholder="6 位验证码"
            />
          </label>
        ) : null}
        {authErr ? <div className="result-line err" role="alert">{authErr}</div> : null}
        <div className="ui-row" style={{ marginTop: 12 }}>
          <Btn variant="primary" onClick={authenticate} disabled={authBusy || password.length < 8} icon={authBusy ? <Spinner size={12} /> : <KeyRound size={12} />}>
            {authBusy ? '验证中…' : setupMode ? '创建管理员' : '进入高级模式'}
          </Btn>
          <Btn variant="ghost" onClick={loadAuth} disabled={authBusy}>重新检查</Btn>
        </div>
        {!setupMode ? (
          <button type="button" className="admin-setup-link" onClick={() => { setSetupMode(true); setAuthErr('') }}>
            首次部署？创建站长密码
          </button>
        ) : (
          <button type="button" className="admin-setup-link" onClick={() => { setSetupMode(false); setAuthErr('') }}>
            已有密码，返回登录
          </button>
        )}
        <div className="ui-muted" style={{ marginTop: 10 }}>密码只用于服务端 PBKDF2 校验；浏览器仅获得短期 HMAC 会话令牌。</div>
      </div>
    )
  }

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
        <Tag tone="outline"><ShieldAlert size={10} /> 服务端权限校验</Tag>
      </div>

<AdminDashboard
        site={site}
        users={users}
        logs={logs}
        policyForm={policyForm}
        setPolicyForm={setPolicyForm}
        onSavePolicy={savePolicy}
        policyBusy={policyBusy}
        policyErr={policyErr}
        onRefresh={() => Promise.all([loadHealth(), loadSite(), loadOwners(), loadLogs(), loadUsers()])}
        onOpenUser={openUser}
        onClearCache={clearCache}
        showToast={showToast}
      />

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
            <div className="ui-section-label" style={{ margin: 0 }}>批量导入技能</div>
            <div className="ui-muted" style={{ marginTop: 4 }}>
              JSON 支持数组、{'{'} skills: [...] {'}'} 或单个技能对象。连接器请在「设置 → MCP Server」中配置；这里只导入{cloud ? '你自己的' : '本地'}技能指令。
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

      <div className="ui-card admin-operations" style={{ padding: 14 }}>
        <div className="ui-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <div className="ui-section-label" style={{ margin: 0 }}>站长账号与会话</div>
            <div className="ui-muted" style={{ marginTop: 4 }}>管理权限只属于站点所有者；其他 Qoder 账号看不到入口，也无法调用管理接口。</div>
          </div>
          <Tag tone="outline">仅所有者</Tag>
        </div>
        <div className="admin-owner-list" aria-label="站长账号">
          {owners.length ? owners.map((owner, index) => (
            <div className="admin-owner-row" key={owner.id}>
              <span className="ui-mono" title={owner.id}>{owner.name || owner.id}</span>
              <span className="ui-muted">{index === 0 ? '站点所有者' : '协管'}</span>
              {index === 0 ? <span className="ui-mono" style={{ fontSize: 10, color: 'var(--ink-3)' }}>不可移除</span> : (
                <button
                  type="button"
                  className="admin-owner-remove"
                  onClick={() => removeOwner(owner.id)}
                  disabled={ownerBusy}
                >
                  移除
                </button>
              )}
            </div>
          )) : <div className="ui-muted">还没有站长账号。</div>}
        </div>
        <div className="admin-owner-add">
          <input
            className="ui-input"
            value={ownerIdInput}
            onChange={(event) => setOwnerIdInput(event.target.value)}
            placeholder="Qoder 账号 ID"
            aria-label="要加入的 Qoder 账号 ID"
          />
          <input
            className="ui-input"
            value={ownerNameInput}
            onChange={(event) => setOwnerNameInput(event.target.value)}
            placeholder="备注名（可选）"
            aria-label="成员备注名"
          />
          <Btn size="sm" variant="ghost" onClick={addOwner} disabled={ownerBusy || !ownerIdInput.trim()}>加入名单</Btn>
        </div>
        <div className="ui-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <Btn size="sm" variant="ghost" onClick={changePassword} disabled={authBusy || password.length < 8} icon={<KeyRound size={12} />}>轮换管理密码</Btn>
          <Btn size="sm" variant="ghost" onClick={unlockSession} icon={<Lock size={12} />}>退出管理会话</Btn>
        </div>
        <div className="ui-muted" style={{ marginTop: 8 }}>密码轮换会使其他浏览器上的管理会话立即失效。</div>
      </div>

      <div className="ui-card" style={{ padding: 14 }}>
        <div className="ui-between" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
          <div className="ui-section-label" style={{ margin: 0 }}>两步验证（TOTP）</div>
          <Tag tone={auth?.totpEnabled ? 'mastered' : 'outline'}>{auth?.totpEnabled ? '已启用' : '未启用'}</Tag>
        </div>
        {auth?.totpEnabled ? (
          <div className="ui-stack" style={{ gap: 8 }}>
            <p className="ui-muted" style={{ margin: 0 }}>登录管理后台时需要密码 + 验证器 6 位验证码。关闭需要当前验证码。</p>
            <div className="ui-row">
              <input className="ui-input" inputMode="numeric" value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="当前 6 位验证码" aria-label="两步验证码" />
              <Btn size="sm" variant="ghost" onClick={turnOffTotp} disabled={totpBusy || totpCode.length !== 6}>关闭两步验证</Btn>
            </div>
          </div>
        ) : totpSetup ? (
          <div className="ui-stack" style={{ gap: 8 }}>
            <p className="ui-muted" style={{ margin: 0 }}>把下面密钥加入验证器（Google Authenticator、1Password 等），再输入当前验证码确认。</p>
            <div className="ui-mono" style={{ wordBreak: 'break-all', padding: '8px 10px', borderRadius: 10, background: 'var(--bg-2)' }}>{totpSetup.secret}</div>
            <details><summary className="ui-muted">查看 otpauth 链接</summary><div className="ui-mono" style={{ wordBreak: 'break-all', fontSize: 10.5 }}>{totpSetup.uri}</div></details>
            <div className="ui-row">
              <input className="ui-input" inputMode="numeric" value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6 位验证码" aria-label="两步验证码" />
              <Btn size="sm" variant="primary" onClick={confirmTotpEnable} disabled={totpBusy || totpCode.length !== 6}>确认启用</Btn>
              <Btn size="sm" variant="ghost" onClick={startTotpSetup} disabled={totpBusy}>重新生成</Btn>
            </div>
          </div>
        ) : (
          <div className="ui-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Btn size="sm" variant="ghost" onClick={startTotpSetup} disabled={totpBusy} icon={<KeyRound size={12} />}>启用两步验证</Btn>
            <span className="ui-muted">可选。启用后管理登录需要验证器生成的 6 位码。</span>
          </div>
        )}
      </div>

      <div className="ui-card admin-cache-dashboard" style={{ padding: 14 }}>
        <div className="ui-between" style={{ marginBottom: 10 }}>
          <div>
            <div className="ui-section-label" style={{ margin: 0 }}>缓存与运维看板</div>
            <div className="ui-muted" style={{ marginTop: 4 }}>清理站点运行缓存，不会删除用户笔记、闪卡、对话或配置。</div>
          </div>
          <Btn size="sm" variant="primary" onClick={clearCache} disabled={cacheBusy} icon={cacheBusy ? <Spinner size={12} /> : <RefreshCw size={12} />}>
            {cacheBusy ? '清理中…' : '清理站点缓存'}
          </Btn>
        </div>
        {cacheResult ? <div className={`result-line ${cacheResult.ok ? 'ok' : 'err'}`}>{cacheResult.message}</div> : null}
        <div className="ui-between" style={{ marginTop: 12, marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
          <div className="ui-section-label" style={{ margin: 0 }}><ScrollText size={12} /> 管理日志</div>
          <div className="ui-row">
            {logChain ? <Tag tone={logChain.ok ? 'outline' : 'warn'}>{logChain.ok ? '哈希链完整' : '哈希链异常'}</Tag> : null}
            <select className="ui-select" value={logLevel} onChange={(e) => { setLogLevel(e.target.value); loadLogs(e.target.value) }} aria-label="日志级别">
              <option value="">全部</option>
              <option value="info">信息</option>
              <option value="warn">警告</option>
              <option value="error">错误</option>
            </select>
            <Btn size="sm" variant="ghost" onClick={() => loadLogs()} disabled={logsBusy}>刷新</Btn>
          </div>
        </div>
        {logsBusy ? <div className="ui-muted">读取日志中…</div> : logs.length ? (
          <div className="admin-log-list" role="log">
            {logs.map((event) => (
              <div key={event.id} className={`admin-log-row level-${event.level}`}>
                <span className="ui-mono">{event.at}</span>
                <span className="admin-log-kind">{event.kind}</span>
                <span className="admin-log-message" title={event.message}>{event.message}</span>
                <span className="ui-mono">{event.status || '—'}</span>
              </div>
            ))}
          </div>
        ) : <div className="ui-muted">暂无管理日志。</div>}
      </div>

      <div className="ui-card admin-users-dashboard" style={{ padding: 14 }}>
        <div className="ui-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <div className="ui-section-label" style={{ margin: 0 }}>用户与公共 Token 看板</div>
            <div className="ui-muted" style={{ marginTop: 4 }}>按真实 coisle_api_usage 聚合；不展示密钥或用户笔记内容。</div>
          </div>
          <div className="ui-row">
            <input className="ui-input" value={userQuery} onChange={(event) => setUserQuery(event.target.value)} placeholder="搜索用户 ID…" aria-label="搜索用户" />
            <Btn size="sm" variant="ghost" onClick={loadUsers} disabled={usersBusy}>刷新</Btn>
          </div>
        </div>
        <div className="side-kv"><span>公共 Token</span><span className="ui-mono">{site?.usage?.monthly?.tokens ?? 0} / 月 · {site?.usage?.daily?.tokens ?? 0} / 日</span></div>
        <div className="side-kv"><span>用户数</span><span className="ui-mono">{users.length}</span></div>
        <div className="admin-user-table" role="table" aria-label="用户用量">
          <div role="row" className="admin-user-head"><span>用户</span><span>请求</span><span>Token</span><span>最后活跃</span></div>
          {users.filter((item) => !userQuery.trim() || item.ownerId.includes(userQuery.trim())).slice(0, 50).map((item) => (
            <div
              key={item.ownerId}
              role="row"
              tabIndex={0}
              className={`admin-user-row is-clickable${userDetail?.user?.ownerId === item.ownerId ? ' is-active' : ''}`}
              onClick={() => openUser(item.ownerId)}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openUser(item.ownerId) } }}
              title="查看该用户的逐日用量"
            >
              <span className="ui-mono" title={item.ownerId}>{item.ownerId}{detailBusy === item.ownerId ? ' …' : ''}</span>
              <span>{item.requests}</span>
              <span>{item.tokens}</span>
              <span className="ui-mono">{String(item.lastActive || '').slice(0, 16).replace('T', ' ') || '—'}</span>
            </div>
          ))}
        </div>
        {userDetail ? (
          <div className="admin-user-detail" aria-label="用户用量详情">
            <div className="ui-between">
              <b className="ui-mono">{userDetail.user?.ownerId}</b>
              <button type="button" className="admin-setup-link" onClick={() => setUserDetail(null)}>收起</button>
            </div>
            <div className="side-kv"><span>今日</span><span className="ui-mono">{userDetail.summary?.daily?.requests ?? 0} 次 · {userDetail.summary?.daily?.tokens ?? 0} tokens</span></div>
            <div className="side-kv"><span>本月</span><span className="ui-mono">{userDetail.summary?.monthly?.requests ?? 0} 次 · {userDetail.summary?.monthly?.tokens ?? 0} tokens</span></div>
            <div className="admin-user-periods">
              {(userDetail.rows || []).slice(0, 8).map((row) => (
                <div key={row.period} className="side-kv">
                  <span className="ui-mono">{row.period}</span>
                  <span>{row.requests} 次 · {(Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0)} tokens</span>
                </div>
              ))}
              {!userDetail.rows?.length ? <div className="ui-muted">还没有逐日记录。</div> : null}
            </div>
          </div>
        ) : null}
      </div>

      <div className="ui-row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Tag tone="outline">Session · sessionStorage.coisle.admin.token</Tag>
        <Tag tone="warn">{cloud ? '直接写入云端' : '直接写入磁盘'}</Tag>
        <span className="ui-muted">解锁状态在关闭标签页后失效。</span>
      </div>

      {children}
    </div>
  )
}