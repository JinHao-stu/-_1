/**
 * 分屏对照：把两份导图并排放在同一屏里。
 * - 每边可选文档、选一个节点，然后「建立关联」在两边各挂一个互相引用的节点；
 * - 预览用 mindmapToSvg 渲染成图片，不复制一套拖拽逻辑，保证和主画布的布局一致；
 * - 关联记录写在文档库的 links 里，重新打开仍然在。
 */
import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, Columns2, FilePlus2, Link2, RefreshCw, X } from 'lucide-react'
import { buildMindTree, layoutMindMap, mindmapToSvg } from '../../lib/mindmap.js'
import { flattenDocOptions, rootIdOf } from './doc-library.js'

function currentTheme() {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

function previewUrl(body, rootId, theme) {
  if (!body?.nodes?.length) return ''
  try {
    const tree = buildMindTree(body.nodes, body.edges, rootIdOf(body, rootId))
    if (!tree.root) return ''
    const layout = layoutMindMap(tree, { mode: 'logic', width: 900, height: 620 })
    const svg = mindmapToSvg(layout, { theme, accent: '#bc5a7e' })
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  } catch {
    return ''
  }
}

function Panel({ side, doc, entry, body, active, options, nodeId, onNode, onSwitch, theme }) {
  const rows = useMemo(() => flattenDocOptions(body, entry?.rootId), [body, entry?.rootId])
  const url = useMemo(() => previewUrl(body, entry?.rootId, theme), [body, entry?.rootId, theme])
  return (
    <section className={`mm-split-panel ${active ? 'is-active' : ''}`} aria-label={`${doc?.name || '导图'} 对照面板`}>
      <header className="mm-split-head">
        <div className="mm-split-name">
          <span className="ui-mono">DOC {side}</span>
          <strong title={doc?.name}>{doc?.name || '未选择导图'}</strong>
          {active ? <span className="mm-split-badge">当前</span> : null}
        </div>
        <div className="mm-split-tools">
          {!active ? <button type="button" onClick={onSwitch} title="切换为当前导图">设为当前</button> : null}
        </div>
      </header>
      <div className="mm-split-preview">
        {url ? <img src={url} alt={`${doc?.name || '导图'} 预览`} draggable={false} /> : (
          <div className="mm-split-empty">{body ? '这份导图还没有节点。' : '正在读取导图…'}</div>
        )}
      </div>
      <div className="mm-split-node">
        <span>关联节点</span>
        <select value={nodeId} onChange={(event) => onNode(event.target.value)} aria-label={`${doc?.name || '导图'} 的关联节点`} disabled={!rows.length}>
          {rows.length === 0 ? <option value="">没有可选节点</option> : null}
          {rows.map((row) => (
            <option key={row.id} value={row.id}>{`${'　'.repeat(Math.min(5, row.depth))}${row.title}`}</option>
          ))}
        </select>
      </div>
    </section>
  )
}

export default function SplitView({ library, activeId, getDocBody, onSwitch, onCreate, onLink, onSingle, showToast }) {
  const docs = library.docs
  const [leftId, setLeftId] = useState(() => library.split.leftId || activeId || docs[0]?.id || '')
  const [rightId, setRightId] = useState(() => library.split.rightId || docs.find((doc) => doc.id !== (activeId || docs[0]?.id))?.id || '')
  const [leftNode, setLeftNode] = useState('')
  const [rightNode, setRightNode] = useState('')
  const [linkVersion, setLinkVersion] = useState(0)
  const [theme, setTheme] = useState(currentTheme)

  useEffect(() => {
    if (typeof MutationObserver !== 'function') return undefined
    const observer = new MutationObserver(() => setTheme(currentTheme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!docs.length) return
    if (!docs.some((doc) => doc.id === leftId)) setLeftId(docs[0].id)
    if (!docs.some((doc) => doc.id === rightId) || rightId === leftId) {
      setRightId(docs.find((doc) => doc.id !== leftId)?.id || leftId)
    }
  }, [docs, leftId, rightId])

  const leftDoc = docs.find((doc) => doc.id === leftId) || null
  const rightDoc = docs.find((doc) => doc.id === rightId) || null
  const leftBody = useMemo(() => (leftDoc ? getDocBody(leftDoc.id) : null), [leftDoc, getDocBody, linkVersion, library.activeId]) // eslint-disable-line react-hooks/exhaustive-deps
  const rightBody = useMemo(() => (rightDoc ? getDocBody(rightDoc.id) : null), [rightDoc, getDocBody, linkVersion, library.activeId]) // eslint-disable-line react-hooks/exhaustive-deps
  const leftRows = useMemo(() => flattenDocOptions(leftBody, leftDoc?.rootId), [leftBody, leftDoc?.rootId])
  const rightRows = useMemo(() => flattenDocOptions(rightBody, rightDoc?.rootId), [rightBody, rightDoc?.rootId])

  useEffect(() => {
    if (!leftRows.some((row) => row.id === leftNode)) setLeftNode(leftRows[0]?.id || '')
  }, [leftRows, leftNode])
  useEffect(() => {
    if (!rightRows.some((row) => row.id === rightNode)) setRightNode(rightRows[0]?.id || '')
  }, [rightRows, rightNode])

  const relatedLinks = useMemo(() => (library.links || []).filter((link) => (
    (link.from.docId === leftId && link.to.docId === rightId)
    || (link.from.docId === rightId && link.to.docId === leftId)
  )).slice(-8), [library.links, leftId, rightId])

  const canLink = Boolean(leftDoc && rightDoc && leftId !== rightId && leftNode && rightNode)

  const makeLink = () => {
    if (!canLink) return
    onLink?.({ leftDocId: leftId, rightDocId: rightId, leftNodeId: leftNode, rightNodeId: rightNode })
    setLinkVersion((value) => value + 1)
  }

  if (docs.length === 1) {
    const only = docs[0]
    return (
      <section className="mm-split">
        <header className="mm-split-bar">
          <div className="mm-split-title">
            <Columns2 size={15} />
            <div><strong>分屏对照</strong><span>并排查看两份导图。</span></div>
          </div>
          <button type="button" className="mm-split-new" onClick={() => onCreate?.()}><FilePlus2 size={13} /> 新建第二份导图</button>
        </header>
        <div className="mm-split-empty-state">
          <Columns2 size={26} />
          <h2>还需要一份导图</h2>
          <p>当前只有「{only?.name || '未命名导图'}」。再新建一份，就能并排对照并建立关联。</p>
          <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" onClick={() => onCreate?.()}><FilePlus2 size={13} /> 新建第二份导图</button>
        </div>
      </section>
    )
  }

  if (docs.length === 0) {
    return (
      <section className="mm-split">
        <div className="mm-split-empty-state">
          <Columns2 size={26} />
          <h2>还没有可对照的导图</h2>
          <p>先新建第一份导图，再回来分屏查看。</p>
          <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" onClick={() => onCreate?.()}><FilePlus2 size={13} /> 新建导图</button>
        </div>
      </section>
    )
  }

  return (
    <section className="mm-split">
      <header className="mm-split-bar">
        <div className="mm-split-title">
          <Columns2 size={15} />
          <div>
            <strong>分屏对照</strong>
            <span>两份导图并排查看；选中各自的分支后建立关联。</span>
          </div>
        </div>
        <div className="mm-split-bar-actions">
          <label className="mm-split-pick">
            <span>左</span>
            <select value={leftId} onChange={(event) => setLeftId(event.target.value)} aria-label="左侧导图">
              {docs.map((doc) => <option key={doc.id} value={doc.id}>{doc.name}</option>)}
            </select>
          </label>
          <ArrowRightLeft size={14} className="mm-split-arrow" aria-hidden="true" />
          <label className="mm-split-pick">
            <span>右</span>
            <select value={rightId} onChange={(event) => setRightId(event.target.value)} aria-label="右侧导图">
              {docs.filter((doc) => doc.id !== leftId).map((doc) => <option key={doc.id} value={doc.id}>{doc.name}</option>)}
              {docs.filter((doc) => doc.id !== leftId).length === 0 ? <option value={leftId}>{docs[0]?.name}</option> : null}
            </select>
          </label>
          <button type="button" className="mm-split-link" onClick={makeLink} disabled={!canLink} title={canLink ? '在两份导图的所选节点之间建立关联' : '先分别选择一份导图和一个节点'}>
            <Link2 size={13} /> 建立关联
          </button>
          {docs.length < 2 ? <button type="button" className="mm-split-new" onClick={() => onCreate?.()}><FilePlus2 size={13} /> 新建第二份</button> : null}
          <button type="button" className="mm-split-close" onClick={() => onSingle?.(activeId)} aria-label="退出分屏"><X size={14} /></button>
        </div>
      </header>

      <div className="mm-split-body">
        <Panel
          side="A" doc={leftDoc} entry={leftDoc} body={leftBody} active={leftId === activeId}
          options={leftRows} nodeId={leftNode} onNode={setLeftNode}
          onSwitch={() => onSwitch?.(leftId)} theme={theme}
        />
        <Panel
          side="B" doc={rightDoc} entry={rightDoc} body={rightBody} active={rightId === activeId}
          options={rightRows} nodeId={rightNode} onNode={setRightNode}
          onSwitch={() => onSwitch?.(rightId)} theme={theme}
        />
      </div>

      <footer className="mm-split-foot">
        <div className="mm-split-foot-title">
          <Link2 size={12} />
          <span>关联记录</span>
          <button type="button" onClick={() => setLinkVersion((value) => value + 1)} title="从本地重新读取两份导图"><RefreshCw size={12} /></button>
        </div>
        {relatedLinks.length ? (
          <ul className="mm-split-links">
            {relatedLinks.map((link) => {
              const from = link.from.docId === leftId ? link.from : link.to
              const to = link.from.docId === leftId ? link.to : link.from
              return (
                <li key={link.id}>
                  <span>{from.nodeTitle}</span>
                  <ArrowRightLeft size={11} aria-hidden="true" />
                  <span>{to.nodeTitle}</span>
                  <small>{to.docName}</small>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="mm-split-hint">选中两边各一个节点，点「建立关联」。关联会写进两份导图，也会留在这里的关联记录里。</p>
        )}
      </footer>
    </section>
  )
}