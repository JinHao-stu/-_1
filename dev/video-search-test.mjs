import assert from 'node:assert/strict'
import test from 'node:test'
import { VIDEO_SEARCH_RULES, searchVideos, videoSearchPageUrl } from '../functions/video-search.mjs'

const group = (data) => ({ code: 0, data: { result: [{ result_type: 'video', data }] } })

const fetchJson = (payload) => async () => ({ ok: true, status: 200, json: async () => payload })

test('真实 bvid 被保留，标题里的强调标签被清掉', async () => {
  const result = await searchVideos('矩阵 特征值', {
    limit: 3,
    fetchImpl: fetchJson(group([
      { bvid: 'BV1Js4y1372V', aid: 953265240, title: '求<em class="x">矩阵</em>的特征值例题', author: '猫儿来袭', duration: '9:12', pubdate: 1683267423, pic: 'https://i0.hdslb.com/bfs/foo.jpg' },
    ])),
  })
  assert.equal(result.ok, true)
  assert.equal(result.results[0].title, '求矩阵的特征值例题')
  assert.equal(result.results[0].publishedAt, '2023-05-05')
  assert.equal(result.results[0].cover, 'https://i0.hdslb.com/bfs/foo.jpg')
})

test('形状不合的 id 一律丢弃，绝不返回假播放器', async () => {
  const result = await searchVideos('线性代数 复习', {
    fetchImpl: fetchJson(group([
      { bvid: 'FAKE-1', title: '编造的' },
      { bvid: 'BV1', title: '太短' },
      { bvid: '', title: '没有 id' },
      { bvid: 'BV1c2421P7g8', title: '合法的一条' },
    ])),
  })
  assert.equal(result.results.length, 1)
  assert.equal(result.results[0].bvid, 'BV1c2421P7g8')
})

test('风控空壳（只有 v_voucher）走降级并给出搜索页，不编造结果', async () => {
  const result = await searchVideos('贝叶斯 入门', {
    fetchImpl: fetchJson({ code: 0, data: { v_voucher: 'voucher_abc' } }),
  })
  assert.equal(result.ok, false)
  assert.equal(result.degraded, true)
  assert.match(result.reason, /风控/)
  assert.match(videoSearchPageUrl('贝叶斯 入门'), /^https:\/\/search\.bilibili\.com\/all\?keyword=/)
})

test('非零 code、HTTP 错误与网络异常都安全降级', async () => {
  const coded = await searchVideos('傅里叶 变换', { fetchImpl: fetchJson({ code: -412, message: 'risk' }) })
  assert.equal(coded.degraded, true)
  const http = await searchVideos('傅里叶 变换', { fetchImpl: async () => ({ ok: false, status: 509, json: async () => ({}) }) })
  assert.equal(http.degraded, true)
  assert.match(http.reason, /HTTP 509/)
  const thrown = await searchVideos('傅里叶 变换', { fetchImpl: async () => { throw new Error('fetch failed') } })
  assert.equal(thrown.degraded, true)
  assert.match(thrown.reason, /fetch failed/)
})

test('检索词过短根本不发请求；结果数有上限', async () => {
  let called = 0
  const short = await searchVideos('a', { fetchImpl: async () => { called += 1; return { ok: true, json: async () => ({}) } } })
  assert.equal(short.degraded, true)
  assert.equal(called, 0)

  const many = Array.from({ length: 30 }, (_, index) => ({ bvid: `BV1c2421P7g${index % 10}`, title: `视频 ${index}` }))
  const capped = await searchVideos('矩阵 运算', { limit: 999, fetchImpl: fetchJson(group(many)) })
  assert.ok(capped.results.length <= 20, `结果数 ${capped.results.length} 超过上限`)
})

test('坏数据形状不抛异常', async () => {
  for (const payload of [null, {}, { code: 0, data: null }, { code: 0, data: { result: 'nope' } }, { code: 0, data: { result: [{ result_type: 'video', data: [null, 1, 'x'] }] } }]) {
    const result = await searchVideos('概率 分布', { fetchImpl: fetchJson(payload) })
    assert.ok(Array.isArray(result.results))
    assert.equal(result.ok, false)
  }
})

test('同词短时内命中缓存，不再打上游', async () => {
  let calls = 0
  const fetchImpl = async (...args) => {
    calls += 1
    const response = await fetchJson(group([{ bvid: 'BV1c2421P7g8', title: '矩阵入门' }]))(...args)
    return response
  }
  const first = await searchVideos('缓存测试 一二三', { fetchImpl })
  const second = await searchVideos('缓存测试 一二三', { fetchImpl })
  assert.equal(first.ok, true)
  assert.equal(second.cached, true)
  assert.equal(calls, 1)
})

test('模型规则写清了「没查到就说没查到」', () => {
  assert.match(VIDEO_SEARCH_RULES, /禁止编造视频 id/)
  assert.match(VIDEO_SEARCH_RULES, /真实 bvid/)
  assert.match(VIDEO_SEARCH_RULES, /最多两个视频块/)
})
