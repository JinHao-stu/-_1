import { useEffect, useState } from 'react'

// 只影响本机显示 / 请求提示的轻量偏好。存放在 localStorage，
// 通过自定义事件同步到已挂载的对话界面（设置页修改后立即生效）。
export const CHAT_STYLE_KEY = 'coisle.chatStyle'
export const REASONING_EFFORT_KEY = 'coisle.reasoningEffort'
export const CHAT_PREFS_EVENT = 'coisle:chat-prefs'

export const CHAT_STYLES = [
  { value: 'flat', label: '平铺', hint: '助手回复不套卡片，更接近 Claude' },
  { value: 'bubble', label: '气泡', hint: '用户与助手都用气泡卡片区分' },
]

export const REASONING_EFFORTS = [
  { value: 'low', label: '低', hint: '更快，适合日常问答' },
  { value: 'medium', label: '中', hint: '平衡速度与推理' },
  { value: 'high', label: '高', hint: '复杂推导与多步任务' },
]

const read = (key, fallback) => {
  try {
    const value = localStorage.getItem(key)
    return value || fallback
  } catch {
    return fallback
  }
}

export const readChatStyle = () => {
  const value = read(CHAT_STYLE_KEY, 'flat')
  return value === 'bubble' ? 'bubble' : 'flat'
}

export const readReasoningEffort = () => {
  const value = read(REASONING_EFFORT_KEY, 'medium')
  return ['low', 'medium', 'high'].includes(value) ? value : 'medium'
}

const write = (key, value) => {
  try { localStorage.setItem(key, value) } catch { /* ignore */ }
  try {
    window.dispatchEvent(new CustomEvent(CHAT_PREFS_EVENT, { detail: { key, value } }))
  } catch { /* ignore */ }
}

export const writeChatStyle = (value) => write(CHAT_STYLE_KEY, value === 'bubble' ? 'bubble' : 'flat')
export const writeReasoningEffort = (value) => write(REASONING_EFFORT_KEY, ['low', 'medium', 'high'].includes(value) ? value : 'medium')

function usePref(key, fallback, normalise) {
  const [value, setValue] = useState(() => normalise(read(key, fallback)))
  useEffect(() => {
    const sync = () => setValue(normalise(read(key, fallback)))
    const onStorage = (event) => { if (!event.key || event.key === key) sync() }
    window.addEventListener(CHAT_PREFS_EVENT, sync)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHAT_PREFS_EVENT, sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [key, fallback, normalise])
  return value
}

const normaliseStyle = (value) => (value === 'bubble' ? 'bubble' : 'flat')
const normaliseEffort = (value) => (['low', 'medium', 'high'].includes(value) ? value : 'medium')

export function useChatStyle() {
  return usePref(CHAT_STYLE_KEY, 'flat', normaliseStyle)
}

export function useReasoningEffort() {
  return usePref(REASONING_EFFORT_KEY, 'medium', normaliseEffort)
}

export const effortLabel = (value) => REASONING_EFFORTS.find((item) => item.value === value)?.label || '中'