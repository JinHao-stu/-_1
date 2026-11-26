import React from 'react'
import { Server } from 'lucide-react'
import openaiLogo from '../../assets/logos/openai.svg'
import anthropicLogo from '../../assets/logos/anthropic.svg'
import geminiLogo from '../../assets/logos/googlegemini.svg'
import deepseekLogo from '../../assets/logos/deepseek.svg'
import openrouterLogo from '../../assets/logos/openrouter.svg'
import ollamaLogo from '../../assets/logos/ollama.svg'
import './provider-logos.css'

/**
 * 厂商 logo：静态资源本地打包，不依赖运行时外链。
 * 来源：Simple Icons（CC0）https://simpleicons.org/ — openai / anthropic / googlegemini / deepseek / openrouter / ollama
 * mono 标记的图形为黑色，深色主题下用 CSS filter invert 反白；自定义端点用 lucide Server 图标。
 */
const LOGOS = {
  openai: { src: openaiLogo, mono: true },
  anthropic: { src: anthropicLogo, mono: true },
  gemini: { src: geminiLogo },
  deepseek: { src: deepseekLogo },
  openrouter: { src: openrouterLogo },
  ollama: { src: ollamaLogo, mono: true },
}

export default function ProviderGlyph({ provider, size = 34, className = '' }) {
  const meta = LOGOS[provider]
  return (
    <span
      className={`provider-glyph${meta?.mono ? ' is-mono' : ''}${className ? ` ${className}` : ''}`}
      data-brand={provider || 'custom'}
      style={{ '--glyph-size': `${size}px` }}
      aria-hidden="true"
    >
      {meta
        ? <img src={meta.src} alt="" draggable="false" />
        : <Server size={Math.round(size * 0.46)} strokeWidth={1.9} />}
    </span>
  )
}