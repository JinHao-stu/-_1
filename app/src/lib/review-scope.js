export function selectReviewCards(cards, topic, { interleave = false } = {}) {
  const scope = String(topic || '').trim()
  const scoped = !scope
    ? cards
    : cards.filter((card) => (card.tags || []).includes(scope) || String(card.notePath || '').includes(scope))
  return interleave ? interleaveCards(scoped) : scoped
}

/** Round-robin across decks so adjacent cards rarely share the same topic. */
export function interleaveCards(cards) {
  const groups = new Map()
  for (const card of cards || []) {
    const key = String((card.tags || [])[0] || card.notePath || card.deck || '未分组')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(card)
  }
  if (groups.size <= 1) return cards || []
  const buckets = [...groups.values()]
  const out = []
  const max = Math.max(...buckets.map((bucket) => bucket.length))
  for (let index = 0; index < max; index += 1) {
    for (const bucket of buckets) {
      if (bucket[index]) out.push(bucket[index])
    }
  }
  return out
}