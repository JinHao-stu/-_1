export function createSaveQueue(save, { onError = () => {}, onBusyChange = () => {} } = {}) {
  let pending = null
  let running = null

  const flush = () => {
    if (running) return running
    if (!pending) return Promise.resolve()
    running = (async () => {
      onBusyChange(true)
      try {
        while (pending) {
          const next = pending
          pending = null
          try {
            await save(next)
          } catch (error) {
            pending = next
            onError(error)
            break
          }
        }
      } finally {
        onBusyChange(false)
        running = null
      }
    })()
    return running
  }

  return {
    push(value) { pending = value },
    flush,
    hasPending: () => Boolean(pending || running),
    takePending: () => {
      const next = pending
      pending = null
      return next
    },
  }
}
