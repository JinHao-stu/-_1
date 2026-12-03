import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

// 站长的原话：如果卡是因为预算，就给我一个开关——满血 / 聊天（快问快答）/ 全能。
// 这个开关必须同时决定"要不要生成课程"和"要不要并行取证"，否则会出现
// 选了聊天模式、后台仍在扇出的自欺。
test('回答模式三选一，且同时决定课程与预算', () => {
  const source = read('app', 'src', 'lib', 'response-mode.js')
  for (const id of ['chat', 'full', 'smart']) assert.ok(source.includes(`id: '${id}'`), `缺少模式 ${id}`)
  assert.ok(/chat'[\s\S]{0,120}tier: 'fast'[\s\S]{0,40}lesson: 'off'/.test(source), '聊天模式：不生成课程、不并行取证')
  assert.ok(/full'[\s\S]{0,120}tier: 'fast'[\s\S]{0,40}lesson: 'full'/.test(source), '满血模式：完整课程但不扇出')
  assert.ok(/smart'[\s\S]{0,120}tier: 'deep'[\s\S]{0,40}lesson: 'auto'/.test(source), '全能模式：判意 + 并行取证')
  assert.ok(/writeScoped\(KEY, mode\.id\)/.test(source) && /writeBudgetTier\(mode\.tier\)/.test(source), '两个键必须一起写，避免不同步')
})

test('主聊天真的按模式走，而不是只改了个设置', () => {
  const chat = read('app', 'src', 'views', 'chat', 'ChatView.jsx')
  assert.ok(/responseModePlan\(\)/.test(chat), '发送时必须读模式')
  assert.ok(/modePlan\.lesson === 'off'\) wantsFullLesson = false/.test(chat), '聊天模式必须能把课程闸门关掉')
  assert.ok(/let wantsFullLesson/.test(chat), '闸门变量必须是可改的（以前是 const，模式根本改不动）')
  assert.ok(/modePlan\.lesson === 'full'/.test(chat), '满血模式必须能强制完整课程')
})

test('设置页把三种模式渲染出来，并写回同一份存储', () => {
  const settings = read('app', 'src', 'views', 'settings', 'SettingsView.jsx')
  assert.ok(/RESPONSE_MODES\.map/.test(settings), '三个选项要由同一份定义渲染，不能手抄三份')
  assert.ok(/writeResponseMode\(mode\.id\)/.test(settings), '点击要落盘')
  assert.ok(/role="radiogroup"/.test(settings), '单选用 radiogroup，读屏才知道是单选')
})