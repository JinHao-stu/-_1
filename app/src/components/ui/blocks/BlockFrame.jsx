import React from 'react'
import { Tag } from '../ui.jsx'
import './blocks.css'

const LABELS = {
  prose: '讲解',
  figure: '图示',
  svg: '矢量图示',
  icon: '图标',
  diagram: '思维导图',
  plot: '函数图像',
  image: '图片',
  sim: '交互实验',
  game: '小游戏',
  quiz: '主动考核',
  diagnostic: '前测',
  post_check: '后测',
  steps: '分步例题',
  compare: '对比',
  video: '视频伴看',
  unknown: '展示块',
  code: '现场生成',
}

/**
 * 生成式界面统一卡片：kicker（块类型）+ 标题 + 说明 + 证据角标。
 * 所有块共用，保证标题、说明与证据位置一致。
 */
/**
 * 证据既可能是作者写的一句话，也可能是结构化行（{title,url,tier}）。
 * 一律拼成字符串：把对象直接交给 React 会抛 Minified React error #31，整块被错误边界吃掉。
 */
function evidenceLabel(evidence) {
  if (!evidence) return ''
  if (typeof evidence === 'string') return evidence.slice(0, 160)
  const rows = Array.isArray(evidence) ? evidence : [evidence]
  const parts = rows
    .map((row) => (typeof row === 'string' ? row : String(row?.title || row?.name || row?.url || row?.id || '')))
    .filter(Boolean)
    .slice(0, 3)
  if (!parts.length) return ''
  if (rows.length <= 3) return parts.join(' · ')
  return `${parts.join(' · ')} 等 ${rows.length} 条`
}
export default function BlockFrame({
  type = 'unknown',
  title = '',
  caption = '',
  evidence = '',
  compact = false,
  children,
}) {
  const evidenceText = evidenceLabel(evidence)
  const label = LABELS[type] || LABELS.unknown
  const heading = title && title !== label ? title : ''
  return (
    <section className={`ui-block${compact ? ' is-compact' : ''}`} aria-label={heading || label}>
      <header className="ui-block-head">
        <div className="ui-block-headings">
          <span className="ui-block-kicker">{label}</span>
          {heading ? <h4 className="ui-block-title">{heading}</h4> : null}
          {caption ? <p className="ui-block-caption">{caption}</p> : null}
        </div>
        {evidenceText ? <Tag tone="accent" title="证据或数据来源">{evidenceText}</Tag> : null}
      </header>
      <div className="ui-block-body">{children}</div>
    </section>
  )
}