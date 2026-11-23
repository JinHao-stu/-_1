'use strict'

const { readJSON, writeJSON } = require('./store')

const FILE = 'skills.json'

function load() {
  const data = readJSON(FILE, [])
  return Array.isArray(data) ? data : []
}

function save(list) {
  writeJSON(FILE, list.slice(0, 50))
}

function create(input) {
  const now = new Date().toISOString()
  const item = {
    id: input.id || `skill_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: String(input.name || '未命名技能').trim().slice(0, 60),
    description: String(input.description || '').trim().slice(0, 200),
    instructions: String(input.instructions || '').trim().slice(0, 8000),
    enabled: input.enabled !== false,
    createdAt: now,
    updatedAt: now,
  }
  const list = load()
  list.unshift(item)
  save(list)
  return item
}

function update(id, patch) {
  const list = load()
  const item = list.find((s) => s.id === id)
  if (!item) throw new Error('技能不存在')
  if (patch.name != null) item.name = String(patch.name).slice(0, 60)
  if (patch.description != null) item.description = String(patch.description).slice(0, 200)
  if (patch.instructions != null) item.instructions = String(patch.instructions).slice(0, 8000)
  if (patch.enabled != null) item.enabled = Boolean(patch.enabled)
  item.updatedAt = new Date().toISOString()
  save(list)
  return item
}

function remove(id) {
  const list = load()
  const next = list.filter((s) => s.id !== id)
  save(next)
  return { deleted: next.length !== list.length }
}

module.exports = { load, create, update, remove }