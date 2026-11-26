import React from 'react'
import BlockFrame from './BlockFrame.jsx'
import SafeSvg from './SafeSvg.jsx'

const SIZES = {
  sm: { box: 18, pad: 5 },
  md: { box: 26, pad: 7 },
  lg: { box: 42, pad: 10 },
}

export default function IconBlock({ block }) {
  const size = SIZES[block.size] || SIZES.md
  return (
    <BlockFrame type="icon" compact title={block.title} caption={block.caption} evidence={block.evidence}>
      <div className="ui-icon-row">
        <span className="ui-icon-box" style={{ padding: size.pad }}>
          <SafeSvg
            className="is-icon"
            viewBox={block.viewBox}
            ariaLabel={block.label || '图标'}
            elements={block.elements}
            style={{ width: size.box, height: size.box }}
          />
        </span>
        {block.label ? <span className="ui-icon-label">{block.label}</span> : null}
      </div>
    </BlockFrame>
  )
}