import React from 'react'
import BlockFrame from './BlockFrame.jsx'
import SafeSvg from './SafeSvg.jsx'

export default function SvgBlock({ block }) {
  return (
    <BlockFrame type="svg" title={block.title} caption={block.caption} evidence={block.evidence}>
      <SafeSvg viewBox={block.viewBox} ariaLabel={block.ariaLabel} elements={block.elements} />
    </BlockFrame>
  )
}