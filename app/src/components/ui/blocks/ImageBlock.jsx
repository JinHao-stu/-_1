import React, { useEffect, useState } from 'react'
import BlockFrame from './BlockFrame.jsx'

export default function ImageBlock({ block }) {
  const [state, setState] = useState('loading')
  useEffect(() => setState('loading'), [block.src])

  return (
    <BlockFrame type="image" title={block.title} caption={block.caption} evidence={block.evidence}>
      <figure className="ui-image-wrap">
        {state === 'loading' ? <div className="ui-block-skeleton is-image" aria-hidden="true" /> : null}
        {state === 'error' ? (
          <div className="ui-image-fallback" role="img" aria-label={block.alt}>
            <strong>{block.alt}</strong>
            <span>{block.caption || '图片未能加载。可能是链接失效、需要登录，或当前网络不可达。'}</span>
          </div>
        ) : (
          <img
            src={block.src}
            alt={block.alt}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            style={{ display: state === 'loading' ? 'none' : 'block', maxWidth: '100%' }}
            onLoad={() => setState('ready')}
            onError={() => setState('error')}
          />
        )}
        {block.caption && state !== 'error' ? <figcaption className="ui-image-caption">{block.caption}</figcaption> : null}
      </figure>
    </BlockFrame>
  )
}