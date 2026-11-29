import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Brain, Camera, Copy, Layers, Pencil, ReceiptText, ShieldCheck, Sparkles,
  Star, Trash2, Trophy, TrendingUp,
} from 'lucide-react'
import SpotlightCard from '../../components/bits/comp/SpotlightCard.jsx'
import CircularText from '../../components/bits/text/CircularText.jsx'
import Counter from '../../components/Counter.jsx'
import HoloCard from '../../components/bits/comp/HoloCard.jsx'
import { CARD_SKINS, writeCardSkin } from '../../lib/card-skins.js'
import ParallaxTicket from '../../motion/ParallaxTicket.jsx'
import CardNav from '../../components/bits/comp/CardNav.jsx'
import { Btn, Spinner, Tag } from '../../components/ui/ui.jsx'
import Modal from '../../components/ui/Modal.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import LanyardProfile from '../../components/LanyardProfile.jsx'
import TwinPanel from '../../components/TwinPanel.jsx'
import SocialStrip from '../../components/SocialStrip.jsx'
import Stepper from '../../components/Stepper.jsx'
import UsageDashboard from '../../components/UsageDashboard.jsx'
import WeeklyReview from '../../components/growth/WeeklyReview.jsx'
import CommitmentCard from '../../components/growth/CommitmentCard.jsx'
import SeedBoard from '../../components/growth/SeedBoard.jsx'
import ProjectBoard from '../../components/growth/ProjectBoard.jsx'
import StatusMark from '../../components/StatusMark.jsx'
import MorphTooltip from '../../components/motion/MorphTooltip.jsx'
import {
  ACCENT_OPTIONS, STATUS_PRESETS, fileToAvatarDataUrl, loadIdentityCard, loadProfileSettings, saveProfileField,
} from '../../components/personalization.js'
import { onOwnerScopeChange } from '../../lib/owner-scope.js'
import { getAdminIdentity } from '../../lib/api.js'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import '../../styles/polish.css'
import '../../styles/growth.css'

export default function ProfileView({ onNavigate }) {
  const { vault, cards, runs, memory, conversations, config, cloud, plan } = useApp()
  const [profile, setProfile] = useState(loadProfileSettings)
  const [profileTab, setProfileTab] = useState('p-growth')
  const [identity, setIdentity] = useState({ uid: '', code: '' })
  const [adminIdentity, setAdminIdentity] = useState(null)
  const [editOpen, setEditOpen] = useState(false)
  const [form, setForm] = useState({ name: '', bio: '', status: '', statusIcon: 'focus' })
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [onboardOpen, setOnboardOpen] = useState(false)
  const [toast, showToast] = useToast()
  const [growthVersion, setGrowthVersion] = useState(0)
  const refs = useRef({})
  const avatarInputRef = useRef(null)

  // 首次运行：没有完成标记时自动打开引导（每个浏览器会话最多自动弹一次）
  useEffect(() => {
    let timer
    try {
      if (!localStorage.getItem('coisle.onboarded') && !sessionStorage.getItem('coisle.onboardShown')) {
        timer = setTimeout(() => {
          try { sessionStorage.setItem('coisle.onboardShown', '1') } catch { /* ignore */ }
          setOnboardOpen(true)
        }, 800)
      }
    } catch { /* ignore */ }
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    let alive = true
    const refresh = () => {
      loadIdentityCard()
        .then((card) => { if (alive) setIdentity(card) })
        .catch(() => { /* 身份卡读取失败时保持上次值 */ })
    }
    refresh()
    // Shell 在 /api/me 返回后才写入 owner scope；如果本页先挂载，
    // 等到 owner 就绪事件后再读一次，避免把 uid 写进 guest 命名空间。
    const off = onOwnerScopeChange(refresh)
    return () => { alive = false; off() }
  }, [cloud])

  useEffect(() => {
    let alive = true
    getAdminIdentity()
      .then((data) => { if (alive) setAdminIdentity(data || null) })
      .catch(() => { if (alive) setAdminIdentity(null) })
    return () => { alive = false }
  }, [])

  const adminGranted = adminIdentity?.isAdmin === true || adminIdentity?.authenticated === true

  const openOnboarding = () => {
    try { sessionStorage.setItem('coisle.onboardShown', '1') } catch { /* ignore */ }
    setOnboardOpen(true)
  }

  const scrollTo = (id) => refs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const patchProfile = (patch) => {
    setProfile((prev) => ({ ...prev, ...patch }))
    for (const [key, value] of Object.entries(patch)) saveProfileField(key, value)
  }

  const openEdit = () => {
    setForm({ name: profile.name, bio: profile.bio, status: profile.status, statusIcon: profile.statusIcon })
    setEditOpen(true)
  }

  const saveProfileForm = () => {
    const next = {
      name: form.name.trim().slice(0, 24) || '学习者',
      bio: form.bio.trim().slice(0, 160),
      status: form.status.trim().slice(0, 60),
      statusIcon: form.statusIcon || 'focus',
    }
    patchProfile(next)
    setEditOpen(false)
    showToast('个人资料已更新', 'success')
  }

  const handleAvatarFile = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setAvatarBusy(true)
    try {
      const dataUrl = await fileToAvatarDataUrl(file)
      const persisted = saveProfileField('avatar', dataUrl)
      setProfile((prev) => ({ ...prev, avatar: dataUrl }))
      showToast(
        persisted ? '头像已更新' : '头像已更新，但浏览器存储空间不足；刷新后可能丢失',
        persisted ? 'success' : 'warn',
      )
    } catch (err) {
      showToast(err.message || '头像读取失败', 'warn')
    } finally {
      setAvatarBusy(false)
    }
  }

  const removeAvatar = () => {
    saveProfileField('avatar', '')
    setProfile((prev) => ({ ...prev, avatar: '' }))
    showToast('已移除头像', 'info')
  }

  const chooseCardAccent = (key) => {
    patchProfile({ cardAccent: key })
    const label = ACCENT_OPTIONS.find((option) => option.key === key)?.label || key
    showToast(`身份卡配色 · ${label}`, 'success')
  }

  const copyUid = async () => {
    const text = identity.uid
    if (!text) {
      showToast('uid 还在生成中，请稍后再试', 'info')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      showToast('uid 已复制', 'success')
    } catch {
      showToast('浏览器拒绝写入剪贴板，请手动选择复制', 'warn')
    }
  }

  const stats = useMemo(() => ({
    notes: vault.stats.notes,
    cards: cards.stats.total,
    reviews: cards.reviews.length,
    runs: runs.length,
    memory: memory.length,
    conversations: conversations.length,
  }), [vault.stats, cards.stats, cards.reviews, runs.length, memory.length, conversations.length])

  const achievements = useMemo(() => [
    { id: 'a1', title: '第一篇笔记', desc: '在 COISLE 写下第一行 Markdown', done: stats.notes >= 1, rare: false },
    { id: 'a2', title: '第一张闪卡', desc: '把一个知识点拆成问答', done: stats.cards >= 1, rare: false },
    { id: 'a3', title: '第一次主动回忆', desc: '完成一次闪卡评分', done: stats.reviews >= 1, rare: false },
    { id: 'a4', title: '第一次真实对话', desc: '接入模型并完成一次流式回答', done: stats.runs >= 1, rare: false },
    { id: 'a5', title: '连接模型', desc: '配置至少一个 API', done: (config?.profiles || []).length >= 1, rare: false },
    { id: 'a6', title: '复习 10 次', desc: '十次主动回忆，不是十次重读', done: stats.reviews >= 10, rare: true },
    { id: 'a7', title: '十篇笔记', desc: '知识库开始形成网络', done: stats.notes >= 10, rare: true },
    { id: 'a8', title: '记忆 5 条', desc: '把有效的经验写进长期记忆', done: stats.memory >= 5, rare: false },
  ], [stats, config])

  const recentRuns = runs.slice(0, 6)
  const recentReviews = cards.reviews.slice(-6).reverse()
  const PROFILE_TABS = [
    { id: 'p-growth', label: '成长' },
    { id: 'p-identity', label: '身份' },
    { id: 'p-stats', label: '数据' },
    { id: 'p-wall', label: '成就墙' },
    { id: 'p-history', label: '记录' },
  ]
  const jumpToProfileSection = (id) => {
    setProfileTab(id)
    const element = refs.current[id]
    if (element?.scrollIntoView) element.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const uidDisplay = identity.uid
    ? `${identity.uid.slice(0, 8)}…${identity.uid.slice(-4)}`
    : '生成中…'

  return (
    <div className="profile-view">
      <div className="profile-inner">
        <SpotlightCard>
          <div style={{ padding: '24px 28px', display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
            <div className="avatar-ring">
              <div className="avatar-core" style={profile.avatar ? { background: 'var(--bg-2)', overflow: 'hidden' } : undefined}>
                {profile.avatar
                  ? <img src={profile.avatar} alt="头像" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <span className="serif-display" style={{ fontSize: 26, color: '#fff' }}>{profile.name.slice(0, 1)}</span>}
              </div>
              <div className="avatar-ring-text">
                <CircularText text={cloud ? 'CLOUD SYNC · YOUR NOTES · YOUR CARDS · ' : 'LOCAL FIRST · YOUR NOTES · YOUR CARDS · '} radius={72} speed={26} />
              </div>
            </div>

            <div style={{ flex: 1, minWidth: 220 }}>
              <h1 className="serif-display" style={{ fontSize: 34, color: 'var(--ink-0)' }}>{profile.name}</h1>
              <p className="ui-row" style={{ marginTop: 5, gap: 7, fontSize: 12.5, color: 'var(--ink-1)' }}>
                <StatusMark icon={profile.statusIcon} size={16} />
                {cloud && String(profile.status || '').includes('本地优先')
                  ? '云端同步 · 正在构建自己的知识库'
                  : (profile.status || (cloud ? '云端同步 · 随时可修正' : '本地优先 · 随时可修正'))}
              </p>
              <p className="ui-muted" style={{ marginTop: 6, lineHeight: 1.7 }}>
                {profile.bio || '还没有简介。写一句你希望 COISLE 记住的当前状态。'}
              </p>
              <p className="ui-muted" style={{ marginTop: 6 }}>
                {stats.notes} 篇笔记 · {stats.cards} 张闪卡 · {stats.reviews} 次主动回忆 · {stats.runs} 次真实对话
              </p>
              <p className="ui-muted" style={{ marginTop: 6, lineHeight: 1.7 }}>
                知识库位置：{cloud ? 'Qoder 云端文档库' : (vault.root || '本地默认库')}。{cloud ? '按 Qoder 账号同步。' : '数据都在你自己的磁盘上。'}
              </p>
              <div className="ui-row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
                <Btn size="sm" variant="ghost" onClick={openEdit} icon={<Pencil size={12} />}>编辑资料</Btn>
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarBusy}
                  icon={avatarBusy ? <Spinner size={12} /> : <Camera size={12} />}
                >
                  {avatarBusy ? '读取中…' : '上传头像'}
                </Btn>
                <Btn size="sm" variant="ghost" onClick={openOnboarding} icon={<Sparkles size={12} />}>新手引导</Btn>
                <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('settings')}>记忆与隐私</Btn>
              </div>
            </div>

            <div style={{
              flex: 'none', maxWidth: 280, padding: '12px 16px', borderRadius: 'var(--r-squircle)',
              border: '1px dashed var(--line-strong)', fontSize: 11.5, color: 'var(--ink-2)', lineHeight: 1.65,
            }}>
              <div className="ui-mono" style={{ fontSize: 9, color: 'var(--ink-3)', letterSpacing: '.08em', marginBottom: 7 }}>ABILITY · 正在形成的能力</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {(() => {
                  const list = (plan?.mastery?.concepts || [])
                    .filter((item) => item && item.name && Number(item.attempts) > 0)
                    .sort((a, b) => Number(b.mastery || 0) - Number(a.mastery || 0))
                    .slice(0, 4)
                  if (!list.length) return <span style={{ fontSize: 10.5 }}>做几道题后，这里会按真实掌握度出现能力标签。</span>
                  return list.map((item) => (
                    <span key={item.id || item.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 7px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--bg-1)', fontSize: 10 }}>
                      {item.name}<b style={{ fontFamily: 'var(--font-mono)', fontWeight: 500, color: 'var(--accent)' }}>{Math.round(Number(item.mastery || 0) * 100)}%</b>
                    </span>
                  ))
                })()}
              </div>
              <div style={{ marginTop: 7, fontSize: 9.5, color: 'var(--ink-3)' }}>不排名、不贴人格标签；每一条都能在画像里追溯证据并纠正。</div>
            </div>
          </div>
        </SpotlightCard>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <MorphTooltip
            items={PROFILE_TABS}
            value={profileTab}
            onChange={jumpToProfileSection}
            label="个人主页分区"
          />
        </div>

        <TwinPanel />

        <section id="p-growth" className="growth-section" ref={(el) => { refs.current['p-growth'] = el }} style={{ scrollMarginTop: 16 }}>
          <div className="growth-section-head">
            <div>
              <div className="ui-mono">GROWTH · 共同成长</div>
              <h2 className="serif-display">把想法养成自己的东西</h2>
              <p>
                周检只看已经发生的事实；种子负责起步，项目负责往下走。三者都可以随时放下，
                这里不制造连续天数，也不替你决定下一步。
              </p>
            </div>
          </div>
          <WeeklyReview onNavigate={onNavigate} />
          <CommitmentCard />
          <div className="growth-grid">
            <SeedBoard
              refreshKey={growthVersion}
              onChanged={() => setGrowthVersion((value) => value + 1)}
              onNavigate={onNavigate}
            />
            <ProjectBoard
              refreshKey={growthVersion}
              onChanged={() => setGrowthVersion((value) => value + 1)}
              onNavigate={onNavigate}
            />
          </div>
        </section>

        <SocialStrip />

        <section id="p-identity" ref={(el) => { refs.current['p-identity'] = el }} style={{ scrollMarginTop: 16 }}>
          <div className="glass" style={{
            borderRadius: 'var(--r-card)', padding: '20px 28px',
            display: 'flex', alignItems: 'center', gap: 36, flexWrap: 'wrap',
          }}>
            <LanyardProfile
              name={profile.name}
              avatar={profile.avatar}
              bio={profile.bio}
              status={profile.status}
              accent={profile.cardAccent}
              memberCode={identity.code}
              uid={identity.uid}
            />
            <div style={{ flex: 1, minWidth: 260 }}>
              <div className="ui-mono">IDENTITY · 身份卡</div>
              <h2 className="serif-display" style={{ fontSize: 24, color: 'var(--ink-0)', marginTop: 4 }}>把身份挂在身上</h2>
              <p className="ui-muted" style={{ marginTop: 8, lineHeight: 1.75 }}>
                挂绳、金属夹与工牌全部由 CSS 绘制。卡片读取本机头像、称呼、简介与状态；
                二维码会打开一张可保存、可打招呼的 COISLE 名片。点击工牌上的二维码可放大。
              </p>

              <div style={{
                marginTop: 14, padding: '10px 14px', borderRadius: 12,
                border: '1px dashed var(--line-strong)', background: 'var(--bg-1)',
              }}>
                <div className="ui-row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <span className="ui-mono" style={{ fontSize: 11 }}>MEMBER · {identity.code || '生成中…'}</span>
                  <span className="ui-mono" style={{ fontSize: 11, color: 'var(--ink-3)' }} title={identity.uid || ''}>
                    uid · {uidDisplay}
                  </span>
                </div>
                <div className="ui-row" style={{ marginTop: 8, gap: 8, flexWrap: 'wrap' }}>
                  <Btn size="sm" variant="ghost" onClick={copyUid} icon={<Copy size={12} />}>复制 uid</Btn>
                  <Btn
                    size="sm"
                    variant="ghost"
                    icon={<Sparkles size={12} />}
                    onClick={() => {
                      const params = new URLSearchParams({ n: String(profile.name || '').slice(0, 24), s: String(profile.status || '').slice(0, 48), a: profile.cardAccent })
                      const url = `${window.location.origin}/#u/${encodeURIComponent(identity.code)}?${params.toString()}`
                      window.open(url, '_blank', 'noopener')
                    }}
                  >
                    预览名片
                  </Btn>
                  <span className="ui-field-hint" style={{ flex: 1, minWidth: 180 }}>
                    这是你的唯一编号：换设备可重新生成，同一账号（云端）跨设备一致。
                  </span>
                </div>
              </div>

              <div className="ui-field" style={{ marginTop: 16 }}>
                <span className="ui-field-label">自定义卡片 · 配色</span>
                <div className="ui-row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  {ACCENT_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className={`quick-chip${profile.cardAccent === option.key ? ' is-on' : ''}`}
                      style={{
                        padding: '7px 12px', fontSize: 12,
                        ...(profile.cardAccent === option.key
                          ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)', fontWeight: 600 }
                          : null),
                      }}
                      onClick={() => chooseCardAccent(option.key)}
                      title={option.hint}
                    >
                      <span className="accent-swatch" style={{ background: option.swatch }} aria-hidden="true" />
                      {option.label}
                    </button>
                  ))}
                </div>
                <span className="ui-field-hint">只保存在本机：localStorage「coisle.profile.cardAccent」。</span>
              </div>

              <div className="ui-row" style={{ marginTop: 14, flexWrap: 'wrap' }}>
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarBusy}
                  icon={avatarBusy ? <Spinner size={12} /> : <Camera size={12} />}
                >
                  {avatarBusy ? '读取中…' : '上传头像'}
                </Btn>
                <Btn size="sm" variant="ghost" onClick={openEdit} icon={<Pencil size={12} />}>编辑名称 / 简介</Btn>
                {profile.avatar && (
                  <Btn size="sm" variant="ghost" onClick={removeAvatar} icon={<Trash2 size={12} />}>移除头像</Btn>
                )}
                {adminGranted ? (
                  <Btn
                    size="sm"
                    variant="ghost"
                    icon={<ShieldCheck size={12} />}
                    onClick={() => { try { window.location.hash = 'admin' } catch { /* ignore */ } onNavigate?.('settings') }}
                  >
                    {adminIdentity.isOwner ? '站长管理' : '管理员'}
                  </Btn>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        <CardNav
          cards={[
            { id: 'nav-stats', icon: <TrendingUp size={15} />, title: '数据总览', desc: '笔记 · 闪卡 · 对话', onClick: () => scrollTo('p-stats') },
            { id: 'nav-wall', icon: <Trophy size={15} />, title: '里程碑', desc: '只记录真实发生的事', onClick: () => scrollTo('p-wall') },
            { id: 'nav-history', icon: <ReceiptText size={15} />, title: '最近活动', desc: '对话与复习记录', onClick: () => scrollTo('p-history') },
          ]}
        />

        <section id="p-stats" ref={(el) => { refs.current['p-stats'] = el }} style={{ scrollMarginTop: 16 }}>
          <div className="glass" style={{ borderRadius: 'var(--r-card)', padding: '20px 28px', display: 'flex', alignItems: 'baseline', gap: 40, flexWrap: 'wrap' }}>
            <span className="ui-mono" style={{ marginRight: 'auto' }}>STATS · 数据总览</span>
            {[
              { label: '笔记', value: stats.notes, suffix: ' 篇' },
              { label: '闪卡', value: stats.cards, suffix: ' 张' },
              { label: '主动回忆', value: stats.reviews, suffix: ' 次' },
              { label: '真实对话', value: stats.runs, suffix: ' 次' },
            ].map((s) => (
              <div key={s.label} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span className="serif-display" style={{ fontSize: 28, color: 'var(--ink-0)', fontVariantNumeric: 'tabular-nums' }}>
                  <Counter value={s.value} duration={1.1} suffix={s.suffix} />
                </span>
                <span className="stat-label">{s.label}</span>
              </div>
            ))}
          </div>
        </section>

        <section id="p-ticket" style={{ marginBottom: 18 }}>
          <div className="ui-between" style={{ marginBottom: 10 }}>
            <span className="serif-display" style={{ fontSize: 21, color: 'var(--ink-0)' }}>带走这张票</span>
            <span className="ui-muted" style={{ fontSize: 12 }}>扫码即可在手机上打开 COISLE</span>
          </div>
          <ParallaxTicket
            title="COISLE · 共屿"
            subtitle="YOUR NOTES · YOUR ISLAND"
            url={typeof window !== 'undefined' ? window.location.origin : ''}
            meta="把问题想到底"
          />
        </section>

        <section id="p-wall" ref={(el) => { refs.current['p-wall'] = el }} style={{ scrollMarginTop: 16 }}>
          <div className="ui-between" style={{ marginBottom: 12 }}>
            <span className="serif-display" style={{ fontSize: 21, color: 'var(--ink-0)' }}>里程碑</span>
            <span className="ui-mono">{achievements.filter((a) => a.done).length} / {achievements.length} 已达成</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 14 }}>
            {achievements.map((a) => (
              <HoloCard key={a.id} collectible>
                <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 8, minHeight: 128, opacity: a.done ? 1 : 0.55 }}>
                  <div className="ui-between">
                    <Star size={14} color={a.rare ? 'var(--sem-unverified)' : 'var(--accent-2)'} fill={a.done ? (a.rare ? 'var(--sem-unverified)' : 'var(--accent-2)') : 'none'} />
                    <Tag tone={a.done ? 'mastered' : 'outline'}>{a.done ? '已达成' : '未达成'}</Tag>
                  </div>
                  <div className="serif-display" style={{ fontSize: 16, color: 'var(--ink-0)', lineHeight: 1.4 }}>{a.title}</div>
                  <div className="ui-muted" style={{ flex: 1 }}>{a.desc}</div>
                  {(() => {
                    const reward = CARD_SKINS.find((skin) => skin.unlock === a.id)
                    if (!reward) return null
                    return (
                      <button
                        type="button"
                        className={`ach-reward${a.done ? ' is-ready' : ''}`}
                        disabled={!a.done}
                        onClick={() => writeCardSkin(reward.id)}
                        title={a.done ? '把这张卡面设成闪卡外观' : '达成后自动解锁'}
                      >
                        <i className={`is-skin-${reward.id}`} aria-hidden="true" />
                        <span>卡面 · {reward.name}</span>
                        <em>{a.done ? '使用' : '未解锁'}</em>
                      </button>
                    )
                  })()}
                </div>
              </HoloCard>
            ))}
          </div>
        </section>

        <section id="p-history" ref={(el) => { refs.current['p-history'] = el }} style={{ scrollMarginTop: 16 }}>
          <div className="ui-between" style={{ marginBottom: 12 }}>
            <span className="serif-display" style={{ fontSize: 21, color: 'var(--ink-0)' }}>最近活动</span>
            <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onNavigate?.('receipt')}>查看全部回执</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 16 }}>
            <div className="ui-card" style={{ padding: 16 }}>
              <div className="ui-section-label">对话</div>
              {recentRuns.length ? recentRuns.map((r) => (
                <div key={r.id} className="home-list-item" style={{ cursor: 'default' }}>
                  <ReceiptText size={12} style={{ flex: 'none', color: 'var(--ink-3)' }} />
                  <span>{r.title || r.question}</span>
                  <span className="home-list-meta">{new Date(r.createdAt || r.startedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}</span>
                </div>
              )) : <div className="ui-muted">还没有真实对话。接入模型后，这里会出现可追溯的记录。</div>}
            </div>
            <div className="ui-card" style={{ padding: 16 }}>
              <div className="ui-section-label">复习</div>
              {recentReviews.length ? recentReviews.map((r) => {
                const card = cards.items.find((c) => c.id === r.cardId)
                return (
                  <div key={r.id} className="home-list-item" style={{ cursor: 'default' }}>
                    <Layers size={12} style={{ flex: 'none', color: 'var(--ink-3)' }} />
                    <span>{card?.front || '（卡片已删除）'}</span>
                    <span className="home-list-meta">{['忘记', '困难', '记得', '轻松'][r.grade] || r.grade}</span>
                  </div>
                )
              }) : <div className="ui-muted">还没有复习记录。打开闪卡，做一组主动回忆。</div>}
            </div>
          </div>
        </section>

        <section>
          <div className="glass" style={{ borderRadius: 'var(--r-card)', padding: 18, display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <Brain size={16} color="var(--accent)" />
            <div style={{ flex: 1, minWidth: 240 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>经验分享</div>
              <div className="ui-muted">把验证过的经验卡发布到知识社区；别人导入后会进入各自的本地经验库，投票与采用数跨设备累计。</div>
            </div>
            <Tag tone="accent">已接入</Tag>
            <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('community')}>去知识社区</Btn>
          </div>
        </section>
      </div>

      <input
        ref={avatarInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={handleAvatarFile}
      />

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="编辑个人资料"
        subtitle="只保存在本机浏览器（localStorage）；不涉及账号，也不会上传。"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setEditOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={saveProfileForm}>保存</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-row" style={{ gap: 12 }}>
            <span style={{
              width: 52, height: 52, borderRadius: '50%', overflow: 'hidden', flex: 'none',
              display: 'grid', placeItems: 'center',
              background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
              color: '#fff', fontSize: 20,
            }}>
              {profile.avatar
                ? <img src={profile.avatar} alt="头像预览" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : (profile.name.slice(0, 1) || '学')}
            </span>
            <Btn
              size="sm"
              variant="ghost"
              onClick={() => avatarInputRef.current?.click()}
              disabled={avatarBusy}
              icon={avatarBusy ? <Spinner size={12} /> : <Camera size={12} />}
            >
              {avatarBusy ? '读取中…' : '上传 / 更换头像'}
            </Btn>
            {profile.avatar && (
              <Btn size="sm" variant="ghost" onClick={removeAvatar} icon={<Trash2 size={12} />}>移除</Btn>
            )}
          </div>
          <div className="ui-field">
            <span className="ui-field-label">显示名称</span>
            <input className="ui-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={24} autoFocus placeholder="例如：小林" />
          </div>
          <div className="ui-field">
            <span className="ui-field-label">状态</span>
            <input className="ui-input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} maxLength={60} placeholder="例如：正在整理秋招笔记" />
          </div>
          <div className="ui-field">
            <span className="ui-field-label">灵动状态</span>
            <div className="status-picker" role="radiogroup" aria-label="灵动状态图标">
              {STATUS_PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="radio"
                  aria-checked={form.statusIcon === p.key}
                  className={`status-chip${form.statusIcon === p.key ? ' is-on' : ''}`}
                  onClick={() => setForm((prev) => ({
                    ...prev,
                    statusIcon: p.key,
                    status: prev.status.trim() ? prev.status : p.text,
                  }))}
                >
                  <StatusMark icon={p.key} size={20} />
                  <span>
                    <b>{p.label}</b>
                    <small>{p.hint}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">简介</span>
            <textarea className="ui-textarea" rows={3} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} maxLength={160} placeholder="一句你希望 COISLE 记住的当前状态" />
            <span className="ui-field-hint">{form.bio.length} / 160</span>
          </div>
        </div>
      </Modal>

      <UsageDashboard />

      <Stepper
        open={onboardOpen}
        onClose={() => setOnboardOpen(false)}
        onNavigate={(target) => { setOnboardOpen(false); onNavigate?.(target) }}
      />

      <SwipeToast toast={toast} />
    </div>
  )
}