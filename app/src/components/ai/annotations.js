import { useEffect, useState } from 'react'

// 划词批注只保存在本机 localStorage，不写入任何笔记正文，也不会发送给模型。
export const ANNOTATIONS_KEY = 'coisle.annotations'
export const ANNOTATIONS_EVENT = 'coisle:annotations'

const MAX_ITEMS = 200

const uid = () => `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

export function listAnnotations() {
  try {
    const raw = JSON.parse(localStorage.getItem(ANNOTATIONS_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((item) => item && typeof item.text === 'string' && item.text.trim())
      .map((item) => ({
        id: String(item.id || uid()),
        text: String(item.text).slice(0, 1200),
        note: String(item.note || '').slice(0, 600),
        source: String(item.source || '').slice(0, 160),
        createdAt: item.createdAt || new Date().toISOString(),
      }))
  } catch {
    return []
  }
}

function persist(items) {
  try { localStorage.setItem(ANNOTATIONS_KEY, JSON.stringify(items.slice(0, MAX_ITEMS))) } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent(ANNOTATIONS_EVENT)) } catch { /* ignore */ }
}

export function addAnnotation({ text, note = '', source = '' }) {
  const clean = String(text || '').trim()
  if (!clean) return null
  const item = {
    id: uid(),
    text: clean.slice(0, 1200),
    note: String(note || '').slice(0, 600),
    source: String(source || '').slice(0, 160),
    createdAt: new Date().toISOString(),
  }
  persist([item, ...listAnnotations()])
  return item
}

export function removeAnnotation(id) {
  persist(listAnnotations().filter((item) => item.id !== id))
}

export function updateAnnotation(id, patch = {}) {
  persist(listAnnotations().map((item) => (item.id === id
    ? {
        ...item,
        text: String(patch.text ?? item.text).slice(0, 1200),
        note: String(patch.note ?? item.note).slice(0, 600),
        source: String(patch.source ?? item.source).slice(0, 160),
      }
    : item)))
}

export function clearAnnotations() {
  persist([])
}

export function useAnnotations() {
  const [items, setItems] = useState(listAnnotations)
  useEffect(() => {
    const sync = () => setItems(listAnnotations())
    const onStorage = (event) => { if (!event.key || event.key === ANNOTATIONS_KEY) sync() }
    window.addEventListener(ANNOTATIONS_EVENT, sync)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(ANNOTATIONS_EVENT, sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return items
}