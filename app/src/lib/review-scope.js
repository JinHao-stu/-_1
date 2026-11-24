export function selectReviewCards(cards, topic) {
  const scope = String(topic || '').trim()
  if (!scope) return cards
  return cards.filter((card) => (card.tags || []).includes(scope) || String(card.notePath || '').includes(scope))
}
