import { ensureCards, reviewCard } from './cards.mjs'
import { applyCardReviewMastery, normalizePlan } from './plan.mjs'

function reviewRequestId(value) {
  const supplied = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)
  return supplied || `cr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function reviewCardDocument(cardsInput, planInput, payload = {}, now = new Date()) {
  const cards = structuredClone(ensureCards(cardsInput))
  const requestId = reviewRequestId(payload.requestId)
  const existing = cards.reviews.find((review) => review.requestId === requestId)
  if (existing) {
    return {
      cards,
      plan: normalizePlan(planInput, now),
      card: cards.cards.find((card) => card.id === existing.cardId),
      recorded: false,
      duplicate: true,
    }
  }

  const card = reviewCard(cards, String(payload.id || ''), payload.grade, requestId, now)
  let plan = normalizePlan(planInput, now)
  let recorded = false
  if (!plan.cardReviewIds.includes(requestId)) {
    const result = applyCardReviewMastery(plan, card, payload.grade, payload.conceptId, now)
    plan = { ...result.plan, cardReviewIds: [...plan.cardReviewIds, requestId].slice(-500) }
    recorded = result.recorded
  }
  return { cards, plan, card, recorded, duplicate: false }
}
