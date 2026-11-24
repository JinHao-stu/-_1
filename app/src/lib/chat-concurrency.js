export function createThreadCoordinator() {
  let epoch = 0
  let generation = 0
  const capture = () => ({ epoch, generation })
  return {
    capture,
    beginRun: () => ({ epoch, generation: ++generation }),
    beginThread: () => ({ epoch: ++epoch, generation: ++generation }),
    isCurrent: (token) => Boolean(token && token.epoch === epoch && token.generation === generation),
  }
}

export function createMessageStore(setMessages, threads) {
  const ref = { current: [] }
  const commit = (update, token = threads.capture()) => {
    if (!threads.isCurrent(token)) return ref.current
    const next = typeof update === 'function' ? update(ref.current) : update
    if (next === ref.current) return ref.current
    ref.current = next
    setMessages(next)
    return next
  }
  return {
    ref,
    commit,
    update: (id, update, token) => commit((current) => {
      if (!current.some((message) => message.id === id)) return current
      return current.map((message) => message.id === id
        ? (typeof update === 'function' ? update(message) : { ...message, ...update })
        : message)
    }, token),
  }
}

export function createConversationSaveQueue(save, remove) {
  const tails = new Map()
  const enqueue = (id, operation) => {
    const previous = tails.get(id) || Promise.resolve()
    const result = previous.catch(() => {}).then(operation)
    const tail = result.catch(() => {})
    tails.set(id, tail)
    void tail.then(() => {
      if (tails.get(id) === tail) tails.delete(id)
    })
    return result
  }
  return {
    save: (record) => {
      if (!record?.id) throw new Error('对话数据无效')
      return enqueue(record.id, () => save(record))
    },
    remove: (id) => enqueue(id, () => remove(id)),
  }
}
