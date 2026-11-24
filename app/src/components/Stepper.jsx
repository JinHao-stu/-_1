import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Check, Compass, KeyRound, SkipForward, Sparkles, Upload,
} from 'lucide-react'
import Modal from './ui/Modal.jsx'
import { Btn, Spinner, Tag } from './ui/ui.jsx'
import { useApp } from '../lib/app-context.jsx'

const ONBOARD_KEY = 'coisle.onboarded'

const STEPS = [
  {
    id: 'welcome',
    kicker: '01 · 欢迎',
    title: '欢迎来到 COISLE',
    desc: '一座只属于你的知识小岛：笔记、闪卡、对话与回执都留在本机。',
  },
  {
    id: 'api',
    kicker: '02 · 连接 API',
    title: '接入一个模型',
    desc: 'BYO API：填一个你信任的端点，密钥只写入本机 data/config.json。',
  },
  {
    id: 'vault',
    kicker: '03 · 笔记库',
    title: '选择或导入笔记库',
    desc: '直接读写标准 Markdown，支持 [[双链]]、#标签 与 frontmatter。',
  },
  {
    id: 'diagnose',
    kicker: '04 · 开始诊断',
    title: '从一次诊断开始',
    desc: '不是考试：用一道最小验证题找到卡点，再决定下一步学什么。',
  },
]

function markOnboarded() {
  try { localStorage.setItem(ONBOARD_KEY, '1') } catch { /* ignore */ }
}

export default function Stepper({ open, onClose, onNavigate }) {
  const { config, vault, importNotes, offline } = useApp()
  const [step, setStep] = useState(0)
  const [vaultBusy, setVaultBusy] = useState(false)
  const [vaultMsg, setVaultMsg] = useState('')
  const [vaultErr, setVaultErr] = useState('')
  const [dismissed, setDismissed] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setDismissed(false)
    setStep(0)
    setVaultMsg('')
    setVaultErr('')
  }, [open])

  const profiles = config?.profiles || []
  const activeProfile = profiles.find((p) => p.id === config?.activeProfileId) || profiles[0]
  const noteCount = vault?.notes?.length || 0

  const finish = () => {
    markOnboarded()
    setDismissed(true)
    onClose?.()
  }

  const startDiagnosis = () => {
    markOnboarded()
    setDismissed(true)
    onClose?.()
    onNavigate?.('chat')
  }

  const handleVaultImport = async (event) => {
    const files = Array.from(event.target.files || [])
    if (event.target) event.target.value = ''
    if (!files.length) return
    setVaultBusy(true)
    setVaultErr('')
    setVaultMsg('')
    try {
      const payload = []
      for (const file of files) {
        if (!/\.(md|markdown)$/i.test(file.name)) continue
        if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name} 超过 2MB，请先在 Obsidian 中拆分`)
        payload.push({ path: file.name, name: file.name, content: await file.text() })
      }
      if (!payload.length) throw new Error('请选择 .md / .markdown 文件')
      const imported = await importNotes(payload)
      setVaultMsg(`已导入 ${imported.length} 篇笔记${offline ? '（当前为浏览器降级模式，仅保存在本机浏览器）' : ''}`)
    } catch (err) {
      setVaultErr(err.message || '导入失败')
    } finally {
      setVaultBusy(false)
    }
  }

  const progress = ((step + 1) / STEPS.length) * 100

  return (
    <Modal
      open={open && !dismissed}
      onClose={finish}
      title="新手引导"
      subtitle="四步完成首跑配置；随时可以跳过，之后在个人主页或设置里重新打开。"
      width={660}
      footer={(
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', flexWrap: 'wrap' }}>
          <Btn variant="ghost" size="sm" onClick={finish} icon={<SkipForward size={12} />}>跳过引导</Btn>
          <span className="ui-spacer" />
          {step > 0 && (
            <Btn variant="ghost" size="sm" onClick={() => setStep((s) => Math.max(0, s - 1))} icon={<ArrowLeft size={12} />}>上一步</Btn>
          )}
          {step < STEPS.length - 1 ? (
            <Btn variant="primary" size="sm" onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>
              下一步 <ArrowRight size={12} />
            </Btn>
          ) : (
            <Btn variant="primary" size="sm" onClick={finish} icon={<Check size={12} />}>完成引导</Btn>
          )}
        </div>
      )}
    >
      <div className="ui-stack" style={{ gap: 20 }}>
        <div>
          <div style={{ height: 4, borderRadius: 999, background: 'var(--line)', overflow: 'hidden' }}>
            <div style={{
              width: `${progress}%`, height: '100%', borderRadius: 999,
              background: 'linear-gradient(90deg, var(--accent), var(--accent-2))',
              transition: 'width 260ms var(--ease-out)',
            }} />
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={`quick-chip${i === step ? ' is-on' : ''}`}
                style={{
                  padding: '5px 9px', fontSize: 10.5, opacity: i > step ? 0.65 : 1,
                  ...(i === step
                    ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)', fontWeight: 600 }
                    : null),
                }}
                onClick={() => setStep(i)}
              >
                {i < step ? <Check size={10} /> : null}
                {s.kicker}
              </button>
            ))}
          </div>
        </div>

        <div className="ui-row" style={{ gap: 10, alignItems: 'center' }}>
          <span style={{
            width: 40, height: 40, borderRadius: 13, flex: 'none', display: 'grid', placeItems: 'center',
            background: 'var(--accent-soft)', color: 'var(--accent)',
          }}>
            {step === 0 ? <Sparkles size={18} /> : step === 1 ? <KeyRound size={18} /> : step === 2 ? <BookOpen size={18} /> : <Compass size={18} />}
          </span>
          <div>
            <div className="serif-display" style={{ fontSize: 25, color: 'var(--ink-0)', lineHeight: 1.2 }}>{STEPS[step].title}</div>
            <div className="ui-muted" style={{ marginTop: 3 }}>{STEPS[step].desc}</div>
          </div>
        </div>

        {step === 0 && (
          <div className="ui-stack" style={{ gap: 10 }}>
            {[
              ['笔记是你的', 'Obsidian .md 文件保持原样，COISLE 不锁你的数据。'],
              ['模型由你选择', 'OpenAI 兼容、Anthropic、Gemini 或本地 Ollama，都能接。'],
              ['每次回答可追溯', '回执记录用了哪些笔记、哪些模型，以及下一步。'],
            ].map(([title, desc]) => (
              <div key={title} className="ui-row" style={{ alignItems: 'flex-start', gap: 10 }}>
                <span style={{
                  width: 20, height: 20, borderRadius: '50%', flex: 'none', display: 'grid', placeItems: 'center',
                  background: 'var(--sem-mastered-soft)', color: 'var(--sem-mastered)', marginTop: 1,
                }}>
                  <Check size={12} />
                </span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-0)' }}>{title}</div>
                  <div className="ui-muted">{desc}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        {step === 1 && (
          <div className="ui-stack" style={{ gap: 12 }}>
            {profiles.length ? (
              <div className="memory-row" style={{ marginBottom: 0 }}>
                <div className="ui-between" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <div className="ui-row" style={{ gap: 8 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-0)' }}>{activeProfile?.name || '模型配置'}</span>
                      <Tag tone="mastered">可用</Tag>
                    </div>
                    <div className="ui-mono" style={{ marginTop: 4 }}>{activeProfile?.model} · {activeProfile?.baseUrl}</div>
                  </div>
                  <Tag tone="accent">已连接</Tag>
                </div>
              </div>
            ) : (
              <div style={{
                padding: '16px 18px', borderRadius: 'var(--r-soft)', border: '1px dashed var(--line-strong)',
                background: 'var(--bg-1)', color: 'var(--ink-2)', fontSize: 12.5, lineHeight: 1.7,
              }}>
                还没有模型配置。可以先跳过，之后在「设置 → 模型与 API」添加；真实对话需要端点与模型名称。
              </div>
            )}
            <div className="ui-row" style={{ flexWrap: 'wrap' }}>
              <Btn variant="ghost" size="sm" onClick={() => onNavigate?.('settings')} icon={<KeyRound size={12} />}>打开模型设置</Btn>
              <span className="ui-muted">密钥只写入本机 data/config.json（权限 600）。</span>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="ui-stack" style={{ gap: 12 }}>
            <div className="side-kv"><span>当前库</span><span className="ui-mono" style={{ wordBreak: 'break-all' }}>{vault?.root || '本地默认库'}</span></div>
            <div className="side-kv"><span>笔记</span><span className="ui-mono">{noteCount} 篇</span></div>
            <div className="ui-row" style={{ flexWrap: 'wrap' }}>
              <Btn
                variant="ghost"
                size="sm"
                onClick={() => fileRef.current?.click()}
                disabled={vaultBusy}
                icon={vaultBusy ? <Spinner size={12} /> : <Upload size={12} />}
              >
                {vaultBusy ? '读取中…' : '导入 Markdown'}
              </Btn>
              <Btn variant="ghost" size="sm" onClick={() => onNavigate?.('vault')} icon={<BookOpen size={12} />}>打开笔记库</Btn>
              <input
                ref={fileRef}
                type="file"
                accept=".md,.markdown,text/markdown"
                multiple
                hidden
                onChange={handleVaultImport}
              />
            </div>
            {vaultMsg ? <div className="result-line ok">{vaultMsg}</div> : null}
            {vaultErr ? <div className="result-line err">{vaultErr}</div> : null}
            <div className="ui-muted">
              导入的笔记会放到「导入」文件夹；也可以跳过，之后在「设置 → 笔记库」选择任意 Obsidian 目录。
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="ui-stack" style={{ gap: 12 }}>
            <div style={{ padding: '14px 16px', borderRadius: 'var(--r-soft)', background: 'var(--bg-1)', border: '1px solid var(--line)', fontSize: 12.5, color: 'var(--ink-1)', lineHeight: 1.75 }}>
              诊断会先问一个具体问题，再记录你的卡点与下一步。<b style={{ color: 'var(--ink-0)' }}>没有分数，也没有排名</b>；你可以随时修正画像。
            </div>
            <div className="ui-row" style={{ flexWrap: 'wrap' }}>
              <Btn variant="primary" size="sm" onClick={startDiagnosis} icon={<Compass size={12} />}>去对话页开始诊断</Btn>
              <Btn variant="ghost" size="sm" onClick={finish}>先自己看看</Btn>
            </div>
            <div className="ui-muted">完成状态保存在本机 localStorage：coisle.onboarded。</div>
          </div>
        )}
      </div>
    </Modal>
  )
}