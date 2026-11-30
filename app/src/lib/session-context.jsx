/**
 * 会话主干的 React 层：全站只有一个 activeSession。
 * 所有页面通过 useSession() 读写，不再各自维护一套“当前学到哪”。
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { getOwnerScope, onOwnerScopeChange } from './owner-scope.js'
import {
  activeSession, addArtifact, advanceSession, endSession, ensureSession, nextActionFor,
  readSpine, recordEvidence, startSession, updateSession, writeSpine,
} from './session-spine.js'

const SessionCtx = createContext(null)

export function SessionProvider({ children }) {
  const [spine, setSpine] = useState(() => readSpine())
  const ref = useRef(spine)
  const ownerRef = useRef(getOwnerScope())

  const commit = useCallback((next) => {
    ref.current = next
    writeSpine(next, ownerRef.current)
    setSpine(next)
    return next
  }, [])

  useEffect(() => onOwnerScopeChange((owner) => {
    ownerRef.current = owner
    const next = readSpine(owner)
    ref.current = next
    setSpine(next)
  }), [])

  const session = activeSession(spine)

  const ensure = useCallback((seed = {}) => {
    const result = ensureSession(ref.current, seed)
    commit(result.spine)
    return result.session
  }, [commit])

  const start = useCallback((seed = {}) => {
    const result = startSession(ref.current, seed)
    commit(result.spine)
    return result.session
  }, [commit])

  const patch = useCallback((patchValue = {}, id = ref.current.activeId) => {
    const result = updateSession(ref.current, id, patchValue)
    commit(result.spine)
    return result.session
  }, [commit])

  const advance = useCallback((stage, patchValue = {}, id = ref.current.activeId) => {
    const current = activeSession(ref.current) || {}
    const merged = { ...current, ...patchValue }
    const result = advanceSession(ref.current, id, stage, {
      ...patchValue,
      nextAction: patchValue.nextAction ?? nextActionFor(stage, merged),
    })
    commit(result.spine)
    return result.session
  }, [commit])

  const artifact = useCallback((item, id = ref.current.activeId) => {
    const result = addArtifact(ref.current, id, item)
    commit(result.spine)
    return result.session
  }, [commit])

  const evidence = useCallback((item, id = ref.current.activeId) => {
    const result = recordEvidence(ref.current, id, item)
    commit(result.spine)
    return result.session
  }, [commit])

  const finish = useCallback((id = ref.current.activeId) => {
    const result = endSession(ref.current, id)
    commit(result.spine)
    return result.session
  }, [commit])

  const activate = useCallback((id) => {
    const next = { ...ref.current, activeId: String(id || '') }
    commit(next)
  }, [commit])

  const next = session?.nextAction || (session ? nextActionFor(session.stage, session) : null)

  const value = useMemo(() => ({
    spine, session, next,
    ensure, start, patch, advance, artifact, evidence, finish, activate,
  }), [spine, session, next, ensure, start, patch, advance, artifact, evidence, finish, activate])

  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>
}

export function useSession() {
  const value = useContext(SessionCtx)
  if (!value) {
    return {
      spine: { sessions: [], activeId: '' }, session: null, next: null,
      ensure: () => null, start: () => null, patch: () => null, advance: () => null,
      artifact: () => null, evidence: () => null, finish: () => null, activate: () => null,
    }
  }
  return value
}