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

// 把逐 token 的增量合帧成固定节奏的渲染。
// 之前 onDelta 每来一个 token 就 setMessages 一次，长回答（几千 token）等于几千次
// 整页重渲染 + 全文 Markdown/KaTeX 重解析，主线程被占满，看起来就是"上游一直在返回，
// 但下面的回答卡住不动"。这里压到约 10 帧/秒：人眼仍然连续，主线程空出来了。
export function createStreamBatcher(apply, intervalMs = 90) {
  let timer = null
  let dirty = false
  const tick = () => {
    timer = null
    if (!dirty) return
    dirty = false
    apply()
  }
  return {
    push() {
      dirty = true
      if (timer) return
      timer = setTimeout(tick, intervalMs)
    },
    flush() {
      if (timer) { clearTimeout(timer); timer = null }
      if (!dirty) return
      dirty = false
      apply()
    },
    stop() {
      if (timer) { clearTimeout(timer); timer = null }
      dirty = false
    },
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
