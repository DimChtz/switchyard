import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SatelliteSpec } from '@shared/types'
import type { Action, AppState } from './types'
import { initialState, reducer } from './reducer'
import { StoreContext, type Bus } from './AppStore'
import { FOCUS_ACTIONS, LOCAL_ACTIONS } from '../lib/satellites'

/**
 * The store in a window beside the main one: the main window's shared state (sent as it changes), with
 * this window's own place (the task it shows) on top. Actions go to the main window to be done -
 * except the ones about this window alone (a toast, the palette); they're applied here at once too,
 * so what you did shows before the main window's answer comes back.
 */
export function SatelliteStoreProvider({ spec, children }: { spec: SatelliteSpec; children: React.ReactNode }): React.JSX.Element | null {
  const [state, setState] = useState<AppState>(() => ({ ...initialState(), view: spec.taskId ? 'workspace' : 'dashboard', taskId: spec.taskId ?? null }))
  const [ready, setReady] = useState(false)
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    const take = (shared: unknown): void => {
      if (!shared || typeof shared !== 'object') return
      setState((s) => ({ ...s, ...(shared as Partial<AppState>) }))
      setReady(true)
    }
    const off = window.api.sys.satellite.onState(take)
    window.api.sys.satellite.hello().then(take)
    return off
  }, [])

  const listeners = useRef(new Set<() => void>())
  const bus = useRef<Bus | null>(null)
  if (!bus.current)
    bus.current = {
      get: () => stateRef.current,
      subscribe: (cb) => {
        listeners.current.add(cb)
        return () => listeners.current.delete(cb)
      },
      dispatch: (action: Action) => {
        // (Its own task, asked for again: it's showing.)
        if (action.type === 'OPEN_TASK' && action.taskId === spec.taskId) return
        const focus = FOCUS_ACTIONS.has(action.type)
        if (!focus) setState((s) => reducer(s, action))
        if (!LOCAL_ACTIONS.has(action.type)) window.api.sys.satellite.dispatch(action, focus)
      }
    }
  useLayoutEffect(() => {
    listeners.current.forEach((f) => f())
  }, [state])

  if (!ready) return null
  return <StoreContext.Provider value={bus.current}>{children}</StoreContext.Provider>
}
