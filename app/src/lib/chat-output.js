export function buildFailedAssistantMessage({ id, parsed, reasoning = '', trace = [], error, createdAt }) {
  return {
    id,
    role: 'assistant',
    content: parsed?.text || '',
    streaming: false,
    cards: parsed?.cards || [],
    labs: parsed?.labs || [],
    plan: parsed?.plan || null,
    reasoning,
    trace,
    error,
    createdAt,
  }
}
