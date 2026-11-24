import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' } }
const require = createRequire(new URL('../app/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { createServer: createViteServer } = await import('../app/node_modules/vite/dist/node/index.js')
const vite = await createViteServer({
  root: fileURLToPath(new URL('../app', import.meta.url)),
  configFile: false,
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true, watch: null },
})
let panel
try {
  panel = await vite.ssrLoadModule('/src/views/chat/ResearchPanel.jsx')
} finally {
  await vite.close()
}

test('research source tabs render linked tabpanels with roving tab stops', () => {
  assert.equal(typeof panel.ResearchSourceTabs, 'function')
  if (typeof panel.ResearchSourceTabs !== 'function') return
  const html = renderToStaticMarkup(React.createElement(panel.ResearchSourceTabs, {
    value: 'openalex',
    onChange() {},
    counts: { crossref: 1, openalex: 2, semantic_scholar: 0, arxiv: 0 },
    statusMap: {},
    panelId: 'research-results',
  }, React.createElement('p', null, 'Filtered results')))
  assert.match(html, /role="tablist"/)
  assert.match(html, /aria-label="按来源筛选"/)
  assert.equal((html.match(/role="tab"/g) || []).length, 5)
  assert.equal((html.match(/aria-controls="research-results"/g) || []).length, 5)
  assert.equal((html.match(/aria-selected="true"/g) || []).length, 1)
  assert.equal((html.match(/aria-selected="false"/g) || []).length, 4)
  assert.match(html, /id="research-results-tab-openalex"[^>]*aria-selected="true"[^>]*tabindex="0"/)
  assert.match(html, /id="research-results"/)
  assert.match(html, /role="tabpanel"/)
  assert.match(html, /aria-labelledby="research-results-tab-openalex"/)
  assert.match(html, /Filtered results/)
})

test('research tab keyboard navigation wraps, selects, and moves focus without treating other keys as navigation', () => {
  assert.equal(typeof panel.handleResearchTabKeyDown, 'function')
  if (typeof panel.handleResearchTabKeyDown !== 'function') return
  const cases = [
    ['all', 'ArrowRight', 'crossref', 1],
    ['all', 'ArrowLeft', 'arxiv', 4],
    ['arxiv', 'ArrowRight', 'all', 0],
    ['openalex', 'Home', 'all', 0],
    ['crossref', 'End', 'arxiv', 4],
  ]
  for (const [active, key, expectedValue, expectedIndex] of cases) {
    const focused = []
    const tabs = Array.from({ length: 5 }, (_, index) => ({ focus: () => focused.push(index) }))
    let prevented = false
    let selected = ''
    panel.handleResearchTabKeyDown({
      key,
      currentTarget: { parentElement: { querySelectorAll: () => tabs } },
      preventDefault: () => { prevented = true },
    }, active, (value) => { selected = value })
    assert.equal(prevented, true)
    assert.equal(selected, expectedValue)
    assert.deepEqual(focused, [expectedIndex])
  }
  let prevented = false
  let selected = false
  panel.handleResearchTabKeyDown({
    key: 'Enter',
    currentTarget: { parentElement: { querySelectorAll: () => [] } },
    preventDefault: () => { prevented = true },
  }, 'all', () => { selected = true })
  assert.equal(prevented, false)
  assert.equal(selected, false)
})
