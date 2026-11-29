import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Download, FileCode2, FolderTree, Import, Maximize2, Minus, Plus, RefreshCw, Sparkles,
} from 'lucide-react'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import { mindmapToMermaid } from '../../lib/mindmap.js'

function download(name, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

// 官方 mermaid 语法示例；每一类都能直接渲染，避免用户面对空白源码不知道写什么。
const DIAGRAMS = [
  {
    id: 'flowchart',
    label: '流程图',
    hint: 'graph / flowchart',
    code: `flowchart LR
  A[市场结构] --> B[完全竞争]
  A --> C[垄断竞争]
  A --> D[完全垄断]
  B --> E[价格与产量决策]
  C --> E
  D --> E
  E --> F[福利与政策]
  classDef accent fill:#eef4fa,stroke:#5b8def,stroke-width:1.5px,color:#1d2733
  class A,E accent`,
  },
  {
    id: 'sequence',
    label: '时序图',
    hint: 'sequenceDiagram',
    code: `sequenceDiagram
  autonumber
  participant 学生
  participant 导图
  participant AI
  学生->>导图: 选中一个主题
  导图->>AI: 发送上下文与现有分支
  AI-->>导图: 返回结构化子树
  导图-->>学生: 自动布局、避免重叠
  学生->>导图: 拖动节点微调`,
  },
  {
    id: 'class',
    label: '类图',
    hint: 'classDiagram',
    code: `classDiagram
  class 节点 {
    +String id
    +String title
    +String body
    +addChild()
    +move(x, y)
  }
  class 边 {
    +String from
    +String to
    +String label
  }
  class 导图 {
    +String rootId
    +layout()
    +exportMarkdown()
  }
  导图 "1" o-- "*" 节点
  节点 "1" --> "*" 边`,
  },
  {
    id: 'state',
    label: '状态图',
    hint: 'stateDiagram-v2',
    code: `stateDiagram-v2
  [*] --> 待办
  待办 --> 进行中: 开始
  进行中 --> 阻塞: 缺资料
  阻塞 --> 进行中: 补齐
  进行中 --> 待复核: 提交
  待复核 --> 完成: 通过
  待复核 --> 进行中: 打回
  完成 --> [*]`,
  },
  {
    id: 'er',
    label: 'ER 图',
    hint: 'erDiagram',
    code: `erDiagram
  学生 ||--o{ 选课 : 选修
  课程 ||--o{ 选课 : 被选
  学生 {
    string 学号
    string 姓名
    string 专业
  }
  课程 {
    string 课程号
    string 名称
    int 学分
  }
  选课 {
    string 学号
    string 课程号
    float 成绩
  }`,
  },
  {
    id: 'gantt',
    label: '甘特图',
    hint: 'gantt',
    code: `gantt
  title 课程项目排期
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 调研
  需求访谈       :a1, 2026-01-05, 5d
  资料整理       :a2, after a1, 4d
  section 原型
  结构设计       :b1, after a2, 3d
  交互原型       :b2, after b1, 5d
  section 交付
  联调与测试     :c1, after b2, 4d
  演示与复盘     :c2, after c1, 3d`,
  },
  {
    id: 'mindmap',
    label: '思维导图',
    hint: 'mindmap',
    code: `mindmap
  root((学习地图))
    输入
      阅读
      课程
      论文
    加工
      笔记
      卡片
      导图
    输出
      讲给别人
      写总结
      做项目`,
  },
  {
    id: 'pie',
    label: '饼图',
    hint: 'pie',
    code: `pie title 复习时间分配
  "概念理解" : 35
  "练习与错题" : 30
  "整理卡片" : 20
  "回顾导图" : 15`,
  },
  {
    id: 'gitgraph',
    label: 'Git 图',
    hint: 'gitGraph',
    code: `gitGraph
  commit id: "初始版本"
  branch 导图分支
  checkout 导图分支
  commit id: "加入大纲"
  commit id: "补充卡片"
  checkout main
  merge 导图分支
  commit id: "发布"`,
  },
  {
    id: 'timeline',
    label: '时间线',
    hint: 'timeline',
    code: `timeline
  title 从输入到输出
  第 1 周 : 选主题 : 建导图
  第 2 周 : 读材料 : 记卡片
  第 3 周 : 写初稿 : 自测
  第 4 周 : 复盘 : 讲给别人`,
  },
  {
    id: 'quadrant',
    label: '象限图',
    hint: 'quadrantChart',
    code: `quadrantChart
  title 学习任务优先级
  x-axis 低投入 --> 高投入
  y-axis 低价值 --> 高价值
  quadrant-1 优先做
  quadrant-2 值得投入
  quadrant-3 先放一放
  quadrant-4 有空再做
  整理错题: [0.75, 0.86]
  精读论文: [0.82, 0.7]
  刷短视频: [0.2, 0.15]
  抄写笔记: [0.4, 0.3]`,
  },
  {
    id: 'xychart',
    label: '折线柱图',
    hint: 'xychart-beta',
    code: `xychart-beta
  title 每周复习次数
  x-axis [第1周, 第2周, 第3周, 第4周]
  y-axis "次数" 0 --> 20
  bar [6, 9, 12, 15]
  line [6, 9, 12, 15]`,
  },
  {
    id: 'kanban',
    label: '看板',
    hint: 'kanban',
    code: `kanban
  待读
    [反脆弱]
    [思考，快与慢]
  在读
    [学习之道]
  完成
    [如何阅读一本书]`,
  },
  {
    id: 'block',
    label: '块图',
    hint: 'block-beta',
    code: `block-beta
  columns 2
  输入["输入：阅读 / 课程"] 加工["加工：卡片 / 导图"]
  输出["输出：讲给别人"] 复盘["复盘：自测 / 错题"]`,
  },
  {
    id: 'journey',
    label: '旅程图',
    hint: 'journey',
    code: `journey
  title 一次复习的体验
  section 开始
    打开导图: 5: 学生
    找到重点: 4: 学生
  section 复习
    看卡片: 3: 学生
    做自测: 2: 学生
  section 收尾
    记下易错点: 4: 学生
    安排下次: 5: 学生`,
  },
  {
    id: 'sankey',
    label: '桑基图',
    hint: 'sankey-beta',
    code: `sankey-beta

Reading,Notes,6
Reading,Forgetting,3
Notes,Flashcards,4
Notes,Mindmap,2
Flashcards,LongTerm,3
Mindmap,LongTerm,1`,
  },
  {
    id: 'packet',
    label: '报文图',
    hint: 'packet-beta',
    code: `packet-beta
title TCP 握手
0-15: "源端口"
16-31: "目标端口"
32-63: "序列号"
64-95: "确认号"
96-99: "数据偏移"
100-105: "保留"
106-111: "标志位"`,
  },
  {
    id: 'architecture',
    label: '架构图',
    hint: 'architecture-beta',
    code: `architecture-beta
  group api(cloud)[API]
  service db(database)[数据库] in api
  service server(server)[服务器] in api
  service disk1(disk)[存储] in api
  db:L -- R:server
  server:L -- R:disk1`,
  },
  {
    id: 'radar',
    label: '雷达图',
    hint: 'radar-beta',
    code: `radar-beta
  title 学习能力画像
  axis a["概念"], b["计算"], c["迁移"], d["表达"], e["复习"]
  curve self["现在"]{4,3,2,4,3}
  curve goal["目标"]{5,4,4,5,5}
  max 5`,
  },
  {
    id: 'treemap',
    label: '矩形树图',
    hint: 'treemap-beta',
    code: `treemap-beta
"课程"
    "微积分": 40
    "统计": 30
    "编程": 20
    "写作": 10`,
  },
  {
    id: 'requirement',
    label: '需求图',
    hint: 'requirementDiagram',
    code: `requirementDiagram
  requirement Reviewable {
    id: 1
    text: every card must be actively recallable
    risk: high
    verifymethod: test
  }
  element FlashcardSystem {
    type: software
  }
  FlashcardSystem - satisfies -> Reviewable`,
  },
]

const COISLE_THEME = {
  background: '#ffffff',
  primaryColor: '#eef4fa',
  primaryTextColor: '#1d2733',
  primaryBorderColor: '#5b8def',
  lineColor: '#8aa0b8',
  secondaryColor: '#f7f9fb',
  tertiaryColor: '#fbfcfe',
  noteBkgColor: '#fff8e9',
  noteTextColor: '#3b3325',
  noteBorderColor: '#d8bc7c',
  fontFamily: '"Inter", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  fontSize: '14px',
}

const COISLE_THEME_DARK = {
  ...COISLE_THEME,
  background: '#151a20',
  primaryColor: '#27313d',
  primaryTextColor: '#e6edf5',
  primaryBorderColor: '#7ca6f5',
  lineColor: '#6f8398',
  secondaryColor: '#202833',
  tertiaryColor: '#1b222b',
  noteBkgColor: '#3b3325',
  noteTextColor: '#f0e4c8',
  noteBorderColor: '#9d8248',
}

const lineOfError = (error) => {
  const hash = error?.hash || {}
  const loc = hash.loc || error?.hash?.loc || {}
  return Number(loc.line || loc.first_line || hash.line || 0) || 0
}

export default function MermaidStudio({ tree, readOnly, busy, onImportSource, onRequestFile, showToast }) {
  const [source, setSource] = useState(() => DIAGRAMS[0].code)
  const [diagramId, setDiagramId] = useState('flowchart')
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  const [rendering, setRendering] = useState(false)
  const [theme, setTheme] = useState(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'))
  const [zoom, setZoom] = useState(1)
  const [previewKey, setPreviewKey] = useState(0)
  const renderSeq = useRef(0)
  const generated = useMemo(() => mindmapToMermaid(tree), [tree])
  const dirty = source !== generated

  useEffect(() => {
    if (typeof MutationObserver !== 'function') return undefined
    const observer = new MutationObserver(() => {
      setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    const seq = renderSeq.current + 1
    renderSeq.current = seq
    setRendering(true)
    const timer = setTimeout(async () => {
      try {
        const mermaid = (await import('mermaid')).default
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          themeVariables: theme === 'dark' ? COISLE_THEME_DARK : COISLE_THEME,
          fontFamily: COISLE_THEME.fontFamily,
          flowchart: { curve: 'basis', padding: 18, nodeSpacing: 42, rankSpacing: 56, htmlLabels: true, useMaxWidth: true },
          sequence: { actorMargin: 60, messageMargin: 38, useMaxWidth: true },
          gantt: { barHeight: 26, barGap: 6, topPadding: 48, useMaxWidth: true },
          er: { layoutDirection: 'TB', minEntityWidth: 100, entityPadding: 18 },
          mindmap: { padding: 18, useMaxWidth: true },
        })
        const id = `coisle-mermaid-${seq}-${Date.now().toString(36)}`
        const result = await mermaid.render(id, String(source || '').trim())
        if (cancelled || renderSeq.current !== seq) return
        setSvg(result.svg)
        setError('')
      } catch (err) {
        if (cancelled || renderSeq.current !== seq) return
        const line = lineOfError(err)
        const message = String(err?.message || err || 'Mermaid 语法错误').replace(/\s+/g, ' ').slice(0, 260)
        setSvg('')
        setError(`${line ? `第 ${line} 行附近：` : ''}${message}`)
      } finally {
        if (!cancelled && renderSeq.current === seq) setRendering(false)
      }
    }, 260)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [source, theme, previewKey])

  const chooseDiagram = (diagram) => {
    setDiagramId(diagram.id)
    setSource(diagram.code)
    setZoom(1)
    setPreviewKey((value) => value + 1)
  }

  const fillFromTree = () => {
    setDiagramId('mindmap')
    setSource(generated)
    setPreviewKey((value) => value + 1)
    showToast?.('已用当前导图填充 Mermaid 源码', 'success')
  }

  const importIt = () => {
    if (!source.trim()) { showToast?.('先写一点 Mermaid 源码，或点「从导图填入」', 'warn'); return }
    onImportSource?.(source)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source)
      showToast?.('Mermaid 源码已复制', 'success')
    } catch {
      showToast?.('浏览器没有允许剪贴板，请手动选中复制', 'warn')
    }
  }

  const downloadSvg = () => {
    if (!svg) { showToast?.('当前没有可导出的渲染结果', 'warn'); return }
    download(`${diagramId}.svg`, svg, 'image/svg+xml;charset=utf-8')
  }

  const active = DIAGRAMS.find((item) => item.id === diagramId)

  return (
    <div className="mms">
      <div className="mms-bar">
        <div className="mms-title">
          <FileCode2 size={15} />
          <div>
            <strong>Mermaid 工作台</strong>
            <span>官方 mermaid 11 · {DIAGRAMS.length} 种图 · 左侧源码 / 右侧实时渲染 · COISLE 色板</span>
          </div>
        </div>
        <div className="mms-actions">
          <Btn size="sm" variant="ghost" onClick={fillFromTree} icon={<RefreshCw size={12} />}>从导图填入</Btn>
          <Btn size="sm" variant="ghost" onClick={copy} icon={<FileCode2 size={12} />}>复制</Btn>
          <Btn size="sm" variant="ghost" onClick={downloadSvg} icon={<Download size={12} />}>SVG</Btn>
          <Btn size="sm" variant="ghost" onClick={() => download('mindmap.mmd', source, 'text/plain;charset=utf-8')} icon={<Download size={12} />}>MMD</Btn>
          <Btn size="sm" variant="primary" onClick={importIt} disabled={busy || readOnly} icon={busy ? <Spinner size={12} /> : <Import size={12} />}>
            {busy ? '导入中…' : '导入为新分支'}
          </Btn>
        </div>
      </div>

      <div className="mms-types" role="tablist" aria-label="Mermaid 图类型">
        {DIAGRAMS.map((diagram) => (
          <button
            key={diagram.id}
            type="button"
            role="tab"
            aria-selected={diagram.id === diagramId}
            className={diagram.id === diagramId ? 'is-on' : ''}
            onClick={() => chooseDiagram(diagram)}
            title={diagram.hint}
          >{diagram.label}</button>
        ))}
        <span className="mms-types-gap" />
        <button type="button" className="mms-type-ghost" onClick={() => setPreviewKey((value) => value + 1)} title="重新渲染">
          <Sparkles size={12} /> 刷新
        </button>
      </div>

      <div className="mms-body">
        <section className="mms-pane mms-source">
          <div className="mms-pane-head">
            <span className="ui-mono">{active?.hint || 'MERMAID'}</span>
            {dirty ? <span className="mms-dirty">已基于导图之外编辑</span> : <span className="mms-synced">与导图一致</span>}
          </div>
          <textarea
            className="mms-textarea"
            value={source}
            spellCheck={false}
            onChange={(event) => setSource(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
            aria-label="Mermaid 源码"
            placeholder={'flowchart LR\n  A[开始] --> B[结束]'}
          />
          <div className="mms-file-row">
            <span className="ui-muted">也可以导入文件：</span>
            <button type="button" className="mms-file" onClick={() => onRequestFile?.('xmind')} disabled={busy}>
              <FolderTree size={12} /> .xmind
            </button>
            <button type="button" className="mms-file" onClick={() => onRequestFile?.('freemind')} disabled={busy}>
              <FolderTree size={12} /> .mm
            </button>
            <span className="ui-spacer" />
            <button type="button" className="mms-file" onClick={() => { setSource(generated); setDiagramId('mindmap') }}>导出的 mindmap 语法</button>
          </div>
        </section>

        <section className="mms-pane mms-preview">
          <div className="mms-pane-head">
            <span className="ui-mono">LIVE PREVIEW</span>
            <div className="mms-zoom" role="group" aria-label="缩放预览">
              <IconBtn label="缩小" onClick={() => setZoom((value) => Math.max(0.4, value - 0.15))}><Minus size={12} /></IconBtn>
              <button type="button" className="mms-zoom-value" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
              <IconBtn label="放大" onClick={() => setZoom((value) => Math.min(2.4, value + 0.15))}><Plus size={12} /></IconBtn>
              <IconBtn label="适配" onClick={() => setZoom(1)}><Maximize2 size={12} /></IconBtn>
            </div>
          </div>
          <div className="mms-preview-body">
            {rendering ? <div className="mms-rendering" role="status"><Spinner size={14} /> 渲染中…</div> : null}
            {error ? (
              <div className="mms-error" role="alert">
                <strong>Mermaid 渲染失败</strong>
                <span>{error}</span>
                <div className="mms-error-tip">检查括号、箭头方向、section 缩进与节点 id；修改后会自动重新渲染。</div>
              </div>
            ) : null}
            {svg && !error ? (
              <div
                className="mms-diagram"
                style={{ transform: `scale(${zoom})` }}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            ) : null}
            {!svg && !error && !rendering ? <div className="ui-muted mms-empty">写一段 Mermaid 源码，右侧会实时显示。</div> : null}
          </div>
        </section>
      </div>
    </div>
  )
}