import { useSyncExternalStore } from 'react'
import type { SatelliteSpec } from '@shared/types'
import type { Action, AppState } from '../store/types'

/**
 * Windows beside the main one - a task (or its Preview, or a browser tab) on another screen, and the
 * small always-on-top agents window. The main window keeps the state: they get its shared part, and
 * send their actions back to it.
 */

/** Where this page runs: the main window (null), or the satellite it is. */
export const thisSatellite: SatelliteSpec | null = (() => {
  const m = /^#sat=(.+)$/.exec(location.hash)
  if (!m) return null
  try {
    return JSON.parse(decodeURIComponent(m[1])) as SatelliteSpec
  } catch {
    return null
  }
})()

/** The part of the state a satellite shows (the rest - where you are, what's open - is each window's own). */
export function sharedState(s: AppState): Partial<AppState> {
  return { projects: s.projects, tasks: s.tasks, prefs: s.prefs, keybindings: s.keybindings, notes: s.notes, base: s.base, keyHigh: s.keyHigh, board: s.board }
}

// --- the main window's side ---------------------------------------------------------------------

const open = new Map<string, SatelliteSpec>()
const listeners = new Set<() => void>()
let version = 0
const keyOf = (s: SatelliteSpec): string => (s.kind === 'mini' ? 'mini' : s.kind === 'task' ? `task:${s.taskId}` : `${s.kind}:${s.taskId}:${s.tabId ?? ''}`)

function changed(): void {
  version++
  listeners.forEach((f) => f())
}

let watching = false
function watch(): void {
  if (watching || thisSatellite) return
  watching = true
  window.api.sys.satellite.onClosed((spec) => {
    open.delete(keyOf(spec))
    changed()
  })
}

export function openSatellite(spec: SatelliteSpec): void {
  watch()
  open.set(keyOf(spec), spec)
  changed()
  window.api.sys.satellite.open(spec)
}

export function closeSatellite(spec: SatelliteSpec): void {
  window.api.sys.satellite.close(spec)
}

/** How many are open (the main window publishes its state only while one is). */
export function useSatellitesOpen(): number {
  watch()
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  return open.size
}

/** Whether a task is in a window of its own. */
export function usePoppedOut(taskId: string | null | undefined): boolean {
  useSatellitesOpen()
  return !!taskId && open.has(`task:${taskId}`)
}

export function isMiniOpen(): boolean {
  return open.has('mini')
}

// --- a satellite's side -------------------------------------------------------------------------

/** Kept in the satellite (where it is, what's open in it); everything else is the main window's to do. */
export const LOCAL_ACTIONS = new Set<Action['type']>([
  'TOAST',
  'DISMISS_TOAST',
  'TOGGLE_PALETTE',
  'OPEN_PALETTE',
  'CLOSE_PALETTE',
  'SET_PALETTE_MODE',
  'SET_PALETTE_SCOPE',
  'SET_PALETTE_QUERY',
  'SET_PALETTE_INDEX',
  'OPEN_FILE_SEARCH',
  'OPEN_FILE_PREVIEW',
  'CLOSE_FILE_PREVIEW',
  'SET_ZEN'
])

/** Done in the main window, which comes to the front for them (it shows where they lead). */
export const FOCUS_ACTIONS = new Set<Action['type']>([
  'NAV',
  'OPEN_TASK',
  'OPEN_SCRATCH',
  'OPEN_START_MODAL',
  'OPEN_SETTINGS',
  'OPEN_TASK_SHEET',
  'OPEN_ADD_PROJECT',
  'OPEN_ISSUES',
  'OPEN_OUTSIDE',
  'OPEN_ARCHIVE',
  'OPEN_NOTE',
  'BEGIN_ADD_TASK',
  'GO'
])

// --- popping out ----------------------------------------------------------------------------------

/** A task into a window of its own (the main window goes to its board meanwhile). */
export function popOutTask(task: { id: string; key: string; title: string; projectId: string }, dispatch: (a: Action) => void): void {
  openSatellite({ kind: 'task', taskId: task.id, title: `${task.key} · ${task.title}` })
  dispatch({ type: 'NAV', view: 'board', projectId: task.projectId })
}

/** The floating agents window: opened, or closed when it's open. */
export function toggleMini(): void {
  if (open.has('mini')) closeSatellite({ kind: 'mini' })
  else openSatellite({ kind: 'mini', title: 'Agents' })
}
