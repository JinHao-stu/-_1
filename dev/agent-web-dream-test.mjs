import test from 'node:test'
import assert from 'node:assert/strict'
import {
  webSearch, webRead, wikiLookup, needsWebLookup, buildWebContextBlock, assertWebUrl,
} from '../functions/web-tools.mjs'
import { discoverSkills, clearSkillDiscoveryCache } from '../functions/skill-discovery.mjs'
import { pickDreamPairs, runDream, normalizeDreamHypotheses } from '../functions/dream.mjs'
import {
  parseToolCall, runAgentTurn, parseSuggestionLines, shouldSuggestTeam, settleAgentOutput,
} from '../functions/agent-runtime.mjs'

const DDG_HTML = `
<div class="result results_links web-result">
  <div class="links_main result__body">
    <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fpaper">Spaced repetition paper</a></h2>
    <a class="result__snippet" href="https://example.org/paper">Snippet <b>A</b> about spaced repetition.</a>
  </div>
</div>`

const BING_HTML = `
<ol id="b_results">
  <li class="b_algo"><h2><a href="https://example.net/b">Result B</a></h2><p>Snippet B about memory.</p></li>
</ol>`

const SO_HTML = `
<div class="res-list">
  <h3><a href="https://example.org/paper">间隔复习 研究</a></h3>
  <p class="res-desc">关于间隔复习的公开研究摘要。</p>
</div>`

const BAIDU_HTML = `
<div class="result c-container" mu="https://baike.baidu.com/item/间隔复习">
  <h3 class="t"><a href="http://www.baidu.com/link?url=abc">间隔复习_百度百科</a></h3>
  <div class="c-abstract">间隔复习是一种记忆方法。</div>
</div>`

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

test('web search uses 360 as the primary channel', async () => {
  const fetchImpl = async (url) => {
    assert.match(String(url), /so\.com\/s/)
    return new Response(SO_HTML, { status: 200, headers: { 'content-type': 'text/html' } })
  }
  const data = await webSearch('间隔复习', { fetchImpl, limit: 3 })
  assert.equal(data.ok, true)
  assert.equal(data.engine, 'so')
  assert.equal(data.results.length, 1)
  assert.equal(data.results[0].url, 'https://example.org/paper')
  assert.equal(data.results[0].domain, 'example.org')
})

test('web search falls back to Baidu and resolves real result URLs', async () => {
  const fetchImpl = async (url) => {
    const value = String(url)
    if (value.includes('so.com/s')) return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })
    if (value.includes('bing.com')) return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })
    if (value.includes('baidu.com/s')) return new Response(BAIDU_HTML, { status: 200, headers: { 'content-type': 'text/html' } })
    if (value.includes('baidu.com/link')) return new Response('', { status: 302, headers: { location: 'https://baike.baidu.com/item/间隔复习' } })
    throw new Error('unexpected fetch')
  }
  const data = await webSearch('间隔复习', { fetchImpl })
  assert.equal(data.ok, true)
  assert.equal(data.engine, 'baidu')
  assert.equal(data.results[0].url, 'https://baike.baidu.com/item/间隔复习')
  assert.equal(data.results[0].domain, 'baike.baidu.com')
  assert.match(data.results[0].snippet, /记忆方法/)
})

test('web search keeps DuckDuckGo as the last resort', async () => {
  const fetchImpl = async (url) => {
    const value = String(url)
    if (value.includes('duckduckgo')) return new Response(DDG_HTML, { status: 200, headers: { 'content-type': 'text/html' } })
    return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })
  }
  const data = await webSearch('spaced repetition', { fetchImpl })
  assert.equal(data.ok, true)
  assert.equal(data.engine, 'duckduckgo')
  assert.equal(data.results[0].url, 'https://example.org/paper')
})

test('web read is limited to the fixed HTTPS whitelist', async () => {
  await assert.rejects(
    async () => assertWebUrl('http://zh.wikipedia.org/wiki/A'),
    (error) => error.code === 'INVALID_SCHEME',
  )
  await assert.rejects(
    async () => assertWebUrl('https://127.0.0.1/'),
    (error) => error.code === 'HOST_NOT_ALLOWED',
  )
  const blocked = await webRead('https://evil.example/secret', { fetchImpl: async () => new Response('no') })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'HOST_NOT_ALLOWED')
})

test('web read rejects redirects to non-whitelisted hosts and extracts text', async () => {
  const redirecting = await webRead('https://zh.wikipedia.org/wiki/A', {
    fetchImpl: async () => new Response('', { status: 302, headers: { location: 'https://evil.example/x' } }),
  })
  assert.equal(redirecting.ok, false)
  assert.equal(redirecting.code, 'HOST_NOT_ALLOWED')

  const page = await webRead('https://zh.wikipedia.org/wiki/A', {
    fetchImpl: async () => new Response('<html><head><title>测试页</title></head><body><p>正文内容</p><script>bad()</script></body></html>', {
      status: 200, headers: { 'content-type': 'text/html' },
    }),
  })
  assert.equal(page.ok, true)
  assert.equal(page.title, '测试页')
  assert.match(page.text, /正文内容/)
  assert.doesNotMatch(page.text, /bad\(\)/)
})

test('wiki lookup uses search results and reads the encyclopedia entry', async () => {
  const fetchImpl = async (url) => {
    const value = String(url)
    if (value.includes('bing.com/search')) {
      return new Response('<li class="b_algo"><h2><a href="https://baike.baidu.com/item/梯度下降">梯度下降_百度百科</a></h2><p>一种优化算法。</p></li>', {
        status: 200, headers: { 'content-type': 'text/html' },
      })
    }
    if (value.includes('baike.baidu.com')) {
      return new Response('<html><head><title>梯度下降</title></head><body><p>一种一阶优化方法。</p></body></html>', {
        status: 200, headers: { 'content-type': 'text/html' },
      })
    }
    throw new Error(`unexpected ${value}`)
  }
  const data = await wikiLookup('梯度下降', { fetchImpl })
  assert.equal(data.ok, true)
  assert.match(data.title, /梯度下降/)
  assert.match(data.summary, /优化方法/)
  assert.match(data.url, /baike\.baidu\.com/)
  assert.equal(data.source, 'baike.baidu.com')
})

test('needsWebLookup only fires for external facts', () => {
  assert.equal(needsWebLookup('推荐一款 2026 年的笔记软件'), true)
  assert.equal(needsWebLookup('查一下最近的大模型新闻'), true)
  assert.equal(needsWebLookup('我的笔记里有哪些关于梯度的内容'), false)
  assert.equal(needsWebLookup('搜索笔记：梯度'), false)
  assert.match(buildWebContextBlock({ ok: true, engine: 'duckduckgo', at: '2026-01-01T00:00:00Z', results: [{ title: 'A', url: 'https://a.org', domain: 'a.org', snippet: 's' }] }), /https:\/\/a\.org/)
})

test('tool protocol accepts web tools but rejects unknown tools', () => {
  assert.deepEqual(parseToolCall('TOOL_CALL: web_search | 深度学习 最新'), { tool: 'web_search', query: '深度学习 最新' })
  assert.deepEqual(parseToolCall('TOOL_CALL: web_read | https://zh.wikipedia.org/wiki/A'), { tool: 'web_read', query: 'https://zh.wikipedia.org/wiki/A' })
  assert.deepEqual(parseToolCall('TOOL_CALL: wiki | 贝叶斯定理'), { tool: 'wiki', query: '贝叶斯定理' })
  assert.deepEqual(parseToolCall('TOOL_CALL: search_knowledge | p 值'), { tool: 'search_knowledge', query: 'p 值' })
  assert.equal(parseToolCall('TOOL_CALL: delete_everything | now'), null)
})

test('runAgentTurn executes web_search and returns sources', async () => {
  let calls = 0
  const seen = []
  const callProvider = async () => {
    calls += 1
    return calls === 1
      ? 'TOOL_CALL: web_search | 间隔复习 最新'
      : '最终答案：见 https://example.org/paper'
  }
  const turn = await runAgentTurn({ model: 'mock' }, {
    callProvider,
    system: 'sys',
    messages: [{ role: 'user', content: '查一下间隔复习的新研究' }],
    searchWeb: async (query) => {
      seen.push(query)
      return { hits: 1, summary: '结果 1', sources: [{ title: 'Paper A', url: 'https://example.org/paper', domain: 'example.org' }] }
    },
    maxToolRounds: 2,
  })
  assert.deepEqual(seen, ['间隔复习 最新'])
  assert.equal(turn.text, '最终答案：见 https://example.org/paper')
  assert.equal(turn.toolCalls[0].tool, 'web_search')
  assert.equal(turn.toolCalls[0].hits, 1)
  assert.equal(turn.sources[0].url, 'https://example.org/paper')
  assert.equal(calls, 2)
})

test('suggestion protocol strips ACTION lines and keeps one suggestion', () => {
  const parsed = parseSuggestionLines('先看这个例子。\n\nACTION: start_quiz | 检验是否真的理解了关键一步')
  assert.equal(parsed.text, '先看这个例子。')
  assert.equal(parsed.suggestions.length, 1)
  assert.equal(parsed.suggestions[0].action, 'start_quiz')
  assert.match(parsed.suggestions[0].reason, /关键一步/)

  const jsonForm = parseSuggestionLines('ACTION: {"action":"escalate_team","reason":"多视角"}')
  assert.equal(jsonForm.suggestions[0].action, 'escalate_team')

  const unknown = parseSuggestionLines('ACTION: launch_missiles | now')
  assert.match(unknown.text, /launch_missiles/)
  assert.equal(unknown.suggestions.length, 0)
})

test('shouldSuggestTeam detects parallel subquestions and multi-perspective work', () => {
  assert.equal(shouldSuggestTeam('请分别评估 A 是否可靠？B 的成本是多少？C 有没有替代方案？'), true)
  assert.equal(shouldSuggestTeam('帮我用多视角检查这个研究设计'), true)
  assert.equal(shouldSuggestTeam('文献之间对这个结论有分歧，需要对抗核验'), true)
  assert.equal(shouldSuggestTeam('今天天气怎么样'), false)
})

test('settleAgentOutput returns suggestions without consuming run_team', () => {
  const teams = [{ id: 't1', name: 'Test', goal: '', members: [{ id: 'm1', name: 'A', role: 'r' }] }]
  const settled = settleAgentOutput('讲解完成。\nACTION: start_mindmap | 结构很适合画出来', teams)
  assert.equal(settled.decision, null)
  assert.equal(settled.suggestions[0].action, 'start_mindmap')
  assert.equal(settled.text, '讲解完成。')
})

test('GitHub skill discovery returns installable candidates and caches results', async () => {
  clearSkillDiscoveryCache()
  const seen = []
  const fetchImpl = async (url) => {
    const value = String(url)
    seen.push(value)
    if (value.includes('/search/repositories')) {
      return jsonResponse({
        items: [{
          full_name: 'owner/repo', name: 'repo', description: 'A study skill', html_url: 'https://github.com/owner/repo',
          stargazers_count: 42, license: { spdx_id: 'MIT' }, topics: ['study'], updated_at: '2026-01-01T00:00:00Z',
        }],
      })
    }
    if (value.endsWith('/readme')) return new Response('# Repo\n\nUsage steps: read docs.', { status: 200 })
    throw new Error(`unexpected ${value}`)
  }
  const data = await discoverSkills('study skill', { fetchImpl })
  assert.equal(data.ok, true)
  assert.equal(data.candidates.length, 1)
  assert.equal(data.candidates[0].stars, 42)
  assert.equal(data.candidates[0].install.source, 'github')
  assert.equal(data.candidates[0].install.repo, 'owner/repo')
  assert.match(data.candidates[0].install.instructions, /Usage steps/)

  const cached = await discoverSkills('study skill', { fetchImpl: async () => { throw new Error('should not fetch') } })
  assert.equal(cached.cached, true)
  assert.equal(cached.candidates.length, 1)
})

test('GitHub rate limits surface as readable errors', async () => {
  clearSkillDiscoveryCache()
  await assert.rejects(
    () => discoverSkills('rare query', { fetchImpl: async () => new Response('{}', { status: 403 }) }),
    (error) => error.code === 'GITHUB_RATE_LIMITED' && /限流/.test(error.message),
  )
})

test('dream pairing is deterministic, cross-folder and far apart', () => {
  const notes = [
    { path: '数学/A.md', title: 'A', folder: '数学', links: [{ target: 'B' }] },
    { path: '数学/B.md', title: 'B', folder: '数学', links: [{ target: 'C' }] },
    { path: '物理/C.md', title: 'C', folder: '物理', links: [{ target: 'D' }] },
    { path: '生物/D.md', title: 'D', folder: '生物', links: [] },
    { path: '历史/E.md', title: 'E', folder: '历史', links: [] },
    { path: '艺术/F.md', title: 'F', folder: '艺术', links: [] },
  ]
  const first = pickDreamPairs(notes, { seed: 'seed-1', count: 3 })
  const second = pickDreamPairs(notes, { seed: 'seed-1', count: 3 })
  assert.deepEqual(first.map((pair) => pair.key), second.map((pair) => pair.key))
  assert.equal(first.length, 3)
  for (const pair of first) {
    assert.notEqual(pair.a.folder, pair.b.folder)
    assert.ok(pair.distance === null || pair.distance >= 3)
  }
})

test('dream falls back to deterministic templates without a model', async () => {
  const notes = [
    { path: '数学/A.md', title: '假设检验', folder: '数学', links: [{ target: 'p 值' }] },
    { path: '统计/p 值.md', title: 'p 值', folder: '统计', links: [{ target: '两类错误' }] },
    { path: '统计/两类错误.md', title: '两类错误', folder: '统计', links: [] },
    { path: '学习/间隔复习.md', title: '间隔复习', folder: '学习', links: [{ target: '费曼技巧' }] },
    { path: '学习/费曼技巧.md', title: '费曼技巧', folder: '学习', links: [] },
    { path: '科研/证据分级.md', title: '证据分级', folder: '科研', links: [] },
  ]
  const result = await runDream({ notes, seed: 'dream-test' })
  assert.equal(result.hypotheses.length, 3)
  assert.equal(result.fallback, true)
  for (const item of result.hypotheses) {
    assert.ok(item.text)
    assert.ok(item.experiment)
    assert.ok(item.query)
    assert.equal(item.sources.length, 2)
  }
})

test('dream normalizes model JSON and binds sources by pair index', async () => {
  const notes = [
    { path: '数学/A.md', title: 'A', folder: '数学', links: [] },
    { path: '生物/B.md', title: 'B', folder: '生物', links: [] },
    { path: '历史/C.md', title: 'C', folder: '历史', links: [] },
  ]
  const result = await runDream({
    notes,
    seed: 'model-test',
    callModel: async () => JSON.stringify({
      hypotheses: [
        { pairIndex: 0, title: '交叉假设', text: '把 A 的机制用到 B。', experiment: '做一次对照', query: '"A" "B"', confidence: 'medium' },
        { pairIndex: 99, title: '越界索引', text: '索引越界应被夹到最后一组。', experiment: '检索', query: 'q' },
        { title: '', text: '' },
      ],
    }),
  })
  assert.equal(result.fallback, false)
  assert.equal(result.hypotheses.length, 2)
  assert.equal(result.hypotheses[0].sources.length, 2)
  assert.equal(result.hypotheses[1].pairIndex, result.pairs.length - 1)

  assert.deepEqual(normalizeDreamHypotheses({ hypotheses: [{ text: '' }] }, result.pairs), [])
})