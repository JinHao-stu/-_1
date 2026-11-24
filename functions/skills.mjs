function nowISO() {
  return new Date().toISOString()
}

function list(doc) {
  if (Array.isArray(doc)) return doc
  return doc && Array.isArray(doc.skills) ? doc.skills : []
}

export function publicSkills(doc) {
  return list(doc).slice(0, 50)
}

export function createSkill(doc, input) {
  const now = nowISO()
  const item = {
    id: input.id || `skill_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: String(input.name || '未命名技能').trim().slice(0, 60),
    description: String(input.description || '').trim().slice(0, 200),
    instructions: String(input.instructions || '').trim().slice(0, 8000),
    enabled: input.enabled !== false,
    source: String(input.source || '').trim().slice(0, 40),
    repo: String(input.repo || '').trim().slice(0, 200),
    url: String(input.url || '').trim().slice(0, 300),
    license: String(input.license || '').trim().slice(0, 80),
    kind: String(input.kind || '').trim().slice(0, 40),
    createdAt: now,
    updatedAt: now,
  }
  const arr = list(doc)
  arr.unshift(item)
  if (Array.isArray(doc)) doc.splice(0, doc.length, ...arr.slice(0, 50))
  else {
    doc.skills = arr.slice(0, 50)
  }
  return item
}

export function updateSkill(doc, id, patch) {
  const arr = list(doc)
  const item = arr.find((s) => s.id === id)
  if (!item) throw Object.assign(new Error('技能不存在'), { statusCode: 404 })
  if (patch.name != null) item.name = String(patch.name).slice(0, 60)
  if (patch.description != null) item.description = String(patch.description).slice(0, 200)
  if (patch.instructions != null) item.instructions = String(patch.instructions).slice(0, 8000)
  if (patch.enabled != null) item.enabled = Boolean(patch.enabled)
  item.updatedAt = nowISO()
  return item
}

export function removeSkill(doc, id) {
  const arr = list(doc)
  const next = arr.filter((s) => s.id !== id)
  const deleted = next.length !== arr.length
  if (Array.isArray(doc)) doc.splice(0, doc.length, ...next)
  else doc.skills = next
  return { deleted }
}
