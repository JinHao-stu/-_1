import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchImportLink, parseVideoLink } from '../functions/outbound-url.mjs'

const publicLookup = async () => [{ address: '93.184.216.34' }]
const jsonResponse = (value) => new Response(JSON.stringify(value), {
  status: 200,
  headers: { 'content-type': 'application/json; charset=utf-8' },
})
const htmlResponse = (value) => new Response(value, {
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' },
})

test('parseVideoLink recognizes Bilibili, short links and YouTube variants', () => {
  assert.deepEqual(parseVideoLink('https://www.bilibili.com/video/BV1xx411c7mD?p=2').videoId, 'BV1xx411c7mD')
  assert.equal(parseVideoLink('https://b23.tv/abcd').platform, 'bilibili')
  assert.equal(parseVideoLink('https://youtu.be/abcdefghijk').videoId, 'abcdefghijk')
  assert.equal(parseVideoLink('https://www.youtube.com/shorts/abcdefghijk').platform, 'youtube')
  assert.equal(parseVideoLink('https://example.com/watch?v=abcdefghijk'), null)
})

test('Bilibili import reads title, pages and public subtitles through the proxy', async () => {
  const fetched = []
  const { source, media } = await fetchImportLink('https://www.bilibili.com/video/BV1xx411c7mD', {
    lookup: publicLookup,
    fetchImpl: async (url) => {
      fetched.push(String(url))
      const target = new URL(url)
      if (target.hostname === 'api.bilibili.com' && target.pathname === '/x/web-interface/view') {
        return jsonResponse({
          code: 0,
          data: {
            bvid: 'BV1xx411c7mD',
            title: '线性代数第一讲',
            desc: '向量空间与基',
            duration: 640,
            owner: { name: '某老师' },
            pic: 'http://i0.hdslb.com/cover.jpg',
            cid: 123,
            pages: [
              { page: 1, part: '向量空间', duration: 300, cid: 123 },
              { page: 2, part: '基与维数', duration: 340, cid: 456 },
            ],
          },
        })
      }
      if (target.hostname === 'api.bilibili.com' && target.pathname === '/x/player/v2') {
        return jsonResponse({
          code: 0,
          data: { subtitle: { subtitles: [{ lan: 'zh-CN', lan_doc: '中文', subtitle_url: '//aisubtitle.hdslb.com/sub/1.json' }] } },
        })
      }
      if (target.hostname === 'aisubtitle.hdslb.com') {
        return jsonResponse({ body: [{ from: 10, to: 12, content: '今天讲向量空间。' }, { from: 150, to: 155, content: '基的定义。' }] })
      }
      throw new Error(`unexpected fetch ${url}`)
    },
  })
  assert.equal(source.title, '线性代数第一讲')
  assert.equal(source.finalUrl, 'https://www.bilibili.com/video/BV1xx411c7mD')
  assert.equal(media.platform, 'bilibili')
  assert.equal(media.pages.length, 2)
  assert.equal(media.durationSeconds, 640)
  assert.equal(media.transcriptAvailable, true)
  assert.deepEqual(media.transcriptLines, [
    { start: 10, text: '今天讲向量空间。' },
    { start: 150, text: '基的定义。' },
  ])
  assert.match(source.text, /\[0:10\] 今天讲向量空间/)
  assert.equal(fetched.some((url) => url.includes('api.bilibili.com/x/web-interface/view')), true)
  assert.equal(fetched.some((url) => url.includes('api.bilibili.com/x/player/v2')), true)
})

test('Bilibili without subtitles degrades explicitly instead of inventing timeline', async () => {
  const { media, source } = await fetchImportLink('https://www.bilibili.com/video/BV1xx411c7mD', {
    lookup: publicLookup,
    fetchImpl: async (url) => {
      const target = new URL(url)
      if (target.pathname === '/x/web-interface/view') {
        return jsonResponse({
          code: 0,
          data: { bvid: 'BV1xx411c7mD', title: '没有字幕的视频', desc: '', duration: 60, cid: 1, pages: [{ page: 1, part: '正片', duration: 60, cid: 1 }] },
        })
      }
      return jsonResponse({ code: 0, data: { subtitle: { subtitles: [] } } })
    },
  })
  assert.equal(media.transcriptAvailable, false)
  assert.match(media.transcriptNotice, /没有可公开读取的字幕|无字幕|粘贴字幕/)
  assert.match(source.text, /字幕：未获取/)
})

test('subtitle URLs outside Bilibili/HDSLB hosts are never fetched', async () => {
  const fetched = []
  const { media } = await fetchImportLink('https://www.bilibili.com/video/BV1xx411c7mD', {
    lookup: publicLookup,
    fetchImpl: async (url) => {
      fetched.push(String(url))
      const target = new URL(url)
      if (target.pathname === '/x/web-interface/view') {
        return jsonResponse({ code: 0, data: { bvid: 'BV1xx411c7mD', title: '标题', duration: 60, cid: 1, pages: [{ page: 1, cid: 1 }] } })
      }
      if (target.pathname === '/x/player/v2') {
        return jsonResponse({ code: 0, data: { subtitle: { subtitles: [{ lan: 'zh-CN', subtitle_url: 'https://evil.example/sub.json' }] } } })
      }
      throw new Error(`must not fetch ${url}`)
    },
  })
  assert.equal(media.transcriptAvailable, false)
  assert.equal(fetched.some((url) => url.includes('evil.example')), false)
})

test('YouTube import uses oEmbed plus watch-page description, and admits subtitles are unavailable', async () => {
  const { source, media } = await fetchImportLink('https://youtu.be/abcdefghijk', {
    lookup: publicLookup,
    fetchImpl: async (url) => {
      const target = new URL(url)
      if (target.pathname === '/oembed') {
        return jsonResponse({ title: '公开课：线性代数', author_name: '讲师甲', thumbnail_url: 'https://i.ytimg.com/vi/abcdefghijk/hq.jpg' })
      }
      if (target.hostname === 'www.youtube.com' && target.pathname === '/watch') {
        return htmlResponse('<html><script>var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":"这是课程简介。","lengthSeconds":"123"}}</script></html>')
      }
      throw new Error(`unexpected fetch ${url}`)
    },
  })
  assert.equal(source.title, '公开课：线性代数')
  assert.equal(media.platform, 'youtube')
  assert.equal(media.author, '讲师甲')
  assert.equal(media.durationSeconds, 123)
  assert.equal(media.description, '这是课程简介。')
  assert.equal(media.transcriptAvailable, false)
  assert.match(media.transcriptNotice, /YouTube 字幕|粘贴字幕/)
})

test('ordinary web pages still use the bounded reader and reject private addresses', async () => {
  const { source, media } = await fetchImportLink('https://example.com/course', {
    lookup: publicLookup,
    fetchImpl: async () => htmlResponse('<html><head><title>课程大纲</title><meta property="og:description" content="第三章"></head><body><p>作业：第三章习题</p></body></html>'),
  })
  assert.equal(media, null)
  assert.equal(source.title, '课程大纲')
  assert.match(source.text, /第三章习题/)

  await assert.rejects(
    fetchImportLink('http://127.0.0.1/private', { lookup: publicLookup }),
    /私网|保留地址/,
  )
})