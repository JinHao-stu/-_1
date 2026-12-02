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
export default function BlockFrame({
  type = 'unknown',
  title = '',
  caption = '',
  evidence = '',
  compact = false,
  children,
}) {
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
        {evidence ? <Tag tone="accent" title="证据或数据来源">{evidence}</Tag> : null}
      </header>
      <div className="ui-block-body">{children}</div>
    </section>
  )
}