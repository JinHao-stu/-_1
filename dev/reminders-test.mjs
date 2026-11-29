import assert from 'node:assert/strict'
import test from 'node:test'
import { formatReminder, parseReminder } from '../app/src/lib/reminders.js'

const now = new Date('2026-11-29T10:00:00+08:00').getTime()

test('parses relative minutes and hours', () => {
  assert.equal(parseReminder('30 分钟后提醒我喝水', now).at, now + 30 * 60_000)
  assert.equal(parseReminder('2小时后 收衣服', now).at, now + 2 * 60 * 60_000)
})

test('parses today clock and rolls past times to tomorrow', () => {
  const late = parseReminder('20:30 背单词', now)
  assert.equal(new Date(late.at).getHours(), 20)
  assert.equal(new Date(late.at).getMinutes(), 30)
  assert.equal(late.text, '背单词')

  const past = parseReminder('8 点提醒我交作业', now)
  const diff = past.at - now
  assert.ok(diff > 20 * 60 * 60_000 && diff < 24 * 60 * 60_000)
  assert.equal(past.text, '交作业')
})

test('parses tomorrow with explicit hour', () => {
  const item = parseReminder('明天 9 点开会', now)
  assert.equal(new Date(item.at).getDate(), 30)
  assert.equal(new Date(item.at).getHours(), 9)
  assert.equal(item.text, '开会')
})

test('afternoon and evening shift the hour', () => {
  const item = parseReminder('晚上 9 点提醒我跑步', now)
  assert.equal(new Date(item.at).getHours(), 21)
})

test('returns null without a time or without text', () => {
  assert.equal(parseReminder('记得复习', now), null)
  assert.equal(parseReminder('20:30', now), null)
  assert.equal(parseReminder('', now), null)
})

test('formats reminders for today and other days', () => {
  const today = { at: new Date('2026-11-29T20:30:00+08:00').getTime() }
  const other = { at: new Date('2026-12-02T09:05:00+08:00').getTime() }
  assert.equal(formatReminder(today, now), '今天 20:30')
  assert.equal(formatReminder(other, now), '12 月 2 日 09:05')
})
