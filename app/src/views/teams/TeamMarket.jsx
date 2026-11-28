import React, { useEffect, useMemo, useState } from 'react'
import { Check, Download, Link2, Package, RefreshCw, Search, Sparkles } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { useApp } from '../../lib/app-context.jsx'
import { getMarketCatalog, installMarket, searchMarket } from '../../lib/api.js'
import './team-market.css'

const KIND_LABEL = { skill: '技能', plugin: '插件' }

/**
 * 技能 / 插件市场：候选来自内置精选 + 公开 GitHub 检索；安装会读取 README 后写入本地库。
 * 只做真实的安装动作，不伪造“已连接”。
 */
export default function TeamMarket({ open, onClose, onToast }) {
  const { refreshSkills, refreshPlugins } = useApp()
  const [kind, setKind] = useState('skill')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState({ skill: [], plugin: [] })
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  const [url, setUrl] = useState('')

  const load = async (refresh = false) => {
    setStatus('')
    try {
      const data = await getMarketCatalog(refresh)
      const candidates = data?.candidates || {}
      setItems({
        skill: Array.isArray(candidates.skills) ? candidates.skills : [],
        plugin: Array.isArray(candidates.plugins) ? candidates.plugins : [],
      })
      setNote(refresh ? '已同步市场候选（含公开 GitHub 检索）。' : '内置精选已就绪；输入关键词可再检索公开仓库。')
    } catch (error) {
      setNote(error?.message || '市场候选加载失败；仍可直接粘贴公开仓库地址安装。')
    }
  }

  useEffect(() => {
    if (open) load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const list = items[kind] || []
  const title = useMemo(() => `技能 / 插件市场 · ${KIND_LABEL[kind]}`, [kind])

  const doSearch = async () => {
    const q = query.trim()
    if (!q) { await load(false); return }
    setStatus('正在检索公开仓库…')
    try {
      const data = await searchMarket(kind, q)
      const next = Array.isArray(data?.candidates) ? data.candidates : []
      setItems((previous) => ({ ...previous, [kind]: next }))
      setNote(data?.note || `找到 ${next.length} 个候选。`)
    } catch (error) {
      setNote(error?.message || '检索失败，可直接粘贴仓库地址安装。')
    } finally {
      setStatus('')
    }
  }

  const install = async (item) => {
    const target = item?.url || item?.repo
    if (!target) return
    setBusy(target)
    setStatus('')
    try {
      const created = await installMarket(kind, item)
      if (kind === 'plugin') await refreshPlugins?.()
      else await refreshSkills?.()
      const message = `已安装「${created?.name || item.name || '市场条目'}」到本地${KIND_LABEL[kind]}库`
      setNote(message)
      onToast?.(message, 'success')
    } catch (error) {
      const message = error?.message || '安装失败；请确认是公开仓库并包含 README。'
      setNote(message)
      onToast?.(message, 'warn')
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle="候选来自内置精选与公开 GitHub；安装只读取 README，不执行仓库代码" width={720}>
      <div className="tm">
        <div className="tm-tabs" role="tablist" aria-label="市场类型">
          {['skill', 'plugin'].map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={kind === key}
              className={`tm-tab${kind === key ? ' is-on' : ''}`}
              onClick={() => { setKind(key); setQuery('') }}
            >
              {key === 'skill' ? <Sparkles size={13} /> : <Package size={13} />} {KIND_LABEL[key]}市场
            </button>
          ))}
          <span className="tm-spacer" />
          <button type="button" className="tm-ghost" onClick={() => load(true)} disabled={Boolean(busy)}>
            <RefreshCw size={12} /> 同步市场
          </button>
        </div>

        <div className="tm-search">
          <Search size={14} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') doSearch() }}
            placeholder={`搜索${KIND_LABEL[kind]}，例如：文献 / 复习 / 摘要`}
            aria-label="搜索市场"
          />
          <button type="button" onClick={doSearch} disabled={Boolean(busy)}>检索</button>
        </div>

        <div className="tm-url">
          <Link2 size={13} />
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="或粘贴一个公开 GitHub 仓库地址，一键安装"
            aria-label="从仓库地址安装"
          />
          <button type="button" onClick={() => { if (url.trim()) { install({ url: url.trim() }); setUrl('') } }} disabled={!url.trim() || Boolean(busy)}>
            安装
          </button>
        </div>

        {(note || status) ? <p className="tm-note" role="status">{status || note}</p> : null}

        <div className="tm-list">
          {list.length ? list.map((item) => {
            const key = item.url || item.repo || item.name
            const installed = busy === key
            return (
              <article key={key} className="tm-item">
                <div className="tm-item-head">
                  <b>{item.name}</b>
                  <span className="tm-source">{item.source === 'github' ? 'GitHub' : '精选'}{item.stars ? ` · ★${item.stars}` : ''}</span>
                </div>
                <p>{item.description || '暂无描述'}</p>
                <div className="tm-item-foot">
                  <span className="tm-repo">{item.repo || item.url}</span>
                  <button type="button" className="tm-install" onClick={() => install(item)} disabled={Boolean(busy)}>
                    {installed ? <><RefreshCw size={12} className="tm-spin" /> 安装中…</> : <><Download size={12} /> 安装</>}
                  </button>
                </div>
              </article>
            )
          }) : (
            <div className="tm-empty">
              <Package size={24} />
              <b>还没有候选</b>
              <span>输入关键词检索，或直接粘贴公开仓库地址安装；网络不可用时只会显示内置精选。</span>
            </div>
          )}
        </div>

        <p className="tm-foot"><Check size={11} /> 安装后可在「应用 · MCP」与设置里启用/停用；不会自动运行任何仓库脚本。</p>
      </div>
    </Modal>
  )
}