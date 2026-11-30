import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'

const { matchIntent, runIntentKey } = await import('../app/src/lib/intents.js')
const { buildFailedAssistantMessage } = await import('../app/src/lib/chat-output.js')
const { isAllowedMediaUrl } = await import('../functions/video-meta.mjs')

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')

test('全局 AI 能识别“删除专家团 名字”并带出团队名', () => {
  const intent = matchIntent('删除专家团 Ledger测试团')
  assert.equal(intent?.target, 'teams')
  assert.equal(intent?.payload?.deleteTeamName, 'Ledger测试团')
  const action = runIntentKey('delete_team', 'Ledger测试团')
  assert.equal(action?.payload?.deleteTeamName, 'Ledger测试团')
})

test('失败消息必须结束 streaming，避免界面永远“生成中”', () => {
  const failed = buildFailedAssistantMessage({ id: 'm1', parsed: { text: '半截' }, error: '网络失败' })
  assert.equal(failed.streaming, false)
  assert.equal(failed.content, '半截')
})

test('B 站媒体地址白名单只接受 https 的 bilibili 媒体域', () => {
  assert.equal(isAllowedMediaUrl('https://upos-sz-mirror08c.bilivideo.com/a.mp4'), true)
  assert.equal(isAllowedMediaUrl('http://upos-sz-mirror08c.bilivideo.com/a.mp4'), false)
  assert.equal(isAllowedMediaUrl('https://evil.example.com/a.mp4'), false)
  assert.equal(isAllowedMediaUrl('https://bilivideo.com.evil.com/a.mp4'), false)
})

test('聊天链路保留队列、停止内容、重生成替换、多专家与现场游戏入口', () => {
  const chat = read('../app/src/views/chat/ChatView.jsx')
  const composer = read('../app/src/views/chat/Composer.jsx')
  assert.match(composer, /composer-queue/)
  assert.match(composer, /onSendQueued/)
  assert.match(chat, /setQueued\(\(current\) => current\.filter/)
  assert.match(chat, /已停止生成 · 已保留当前内容/)
  assert.match(chat, /const stop = \(\) => \{[\s\S]*updateMessage\(live\.assistantId/)
  assert.match(chat, /streaming: false/)
  assert.match(chat, /replaceId: lastAssistant\.id/)
  assert.match(chat, /collabPlan/)
  assert.match(chat, /customGame/)
  assert.match(chat, /sanitizeGameHtml/)
  assert.match(chat, /wantsCollab/)
  assert.match(chat, /msg\.ui\.map\(/)
})

test('课程画像不再硬编码“怕数字”，且视频建议会解析真实 id', () => {
  const lesson = read('../functions/lesson.mjs')
  assert.doesNotMatch(lesson, /怕数字、想要直观、容易走神/)
  assert.match(lesson, /videoIdFromUrl/)
  const prompt = read('../functions/lesson-prompt.mjs')
  assert.doesNotMatch(prompt, /怕数字、想要直观的普通学生/)
})

test('知栖落盘接口在本地与云端都存在', () => {
  const local = read('../server/index.js')
  const cloud = read('../functions/routes.mjs')
  assert.match(local, /\/api\/palace\/state/)
  assert.match(cloud, /path === '\/api\/palace\/state'/)
  assert.match(cloud, /DOC_KEYS\.palace/)
})