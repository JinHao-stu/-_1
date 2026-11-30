/**
 * 侧栏 AI 的消息构造：prior 已包含当前用户消息。
 * 这里只做过滤/映射，绝不再追加一次 question——否则模型会看到两遍同一个问题。
 */
export function buildSideAiMessages(prior) {
  return (Array.isArray(prior) ? prior : [])
    .filter((message) => message && message.content && (message.role === 'user' || message.role === 'assistant'))
    .map((message) => ({ role: message.role, content: String(message.content) }))
}
