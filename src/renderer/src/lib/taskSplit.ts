import { useSyncExternalStore } from 'react'
import type { AppState, Action } from '../store/types'

/**
 * Two tasks side by side in the workspace (as VS Code's editor groups): which two, left then right, and
 * the left one's share of the width. The focused one is the open task (state.taskId); opening another
 * task replaces the one that was focused last. Remembered on this machine.
 */
export interface TaskSplit {
  ids: [string, string]
  ratio: number
  /** The side focused last (the one an opened task replaces). */
  last: 0 | 1
}

const KEY = 'sy.taskSplit'
const listeners = new Set<() => void>()
let split: TaskSplit | null = ((): TaskSplit | null => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as TaskSplit | null
    return v && Array.isArray(v.ids) && v.ids.length === 2 ? { ids: v.ids, ratio: clamp(v.ratio ?? 0.5), last: v.last === 0 ? 0 : 1 } : null
  } catch {
    return null
  }
})()

function clamp(r: number): number {
  return Math.min(0.8, Math.max(0.2, r))
}

function save(next: TaskSplit | null): void {
  if (JSON.stringify(next) === JSON.stringify(split)) return
  split = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // (Not remembered, then.)
  }
  listeners.forEach((f) => f())
}

export function setTaskSplit(fn: (s: TaskSplit | null) => TaskSplit | null): void {
  save(fn(split))
}

export function useTaskSplit(): TaskSplit | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => split
  )
}

export function setSplitRatio(r: number): void {
  setTaskSplit((s) => (s ? { ...s, ratio: clamp(r) } : s))
}

/**
 * The tasks the workspace shows: the open one alone, or the pair it's in. An open task outside the pair
 * takes the place of the one focused last.
 */
export function workspacePanes(s: TaskSplit | null, taskId: string | null, tasks: AppState['tasks']): { ids: string[]; split: TaskSplit | null } {
  if (!taskId) return { ids: [], split: null }
  if (!s) return { ids: [taskId], split: null }
  const live = (id: string): boolean => tasks.some((t) => t.id === id && !t.archivedAt)
  const ids: [string, string] = [s.ids[0], s.ids[1]]
  if (!ids.includes(taskId)) ids[s.last] = taskId
  if (ids[0] === ids[1] || !live(ids[0]) || !live(ids[1])) return { ids: [taskId], split: null }
  return { ids, split: { ...s, ids, last: ids[0] === taskId ? 0 : 1 } }
}

/** Opens a task beside the open one (alt-click, "Open to the side"); false when there's no task open to be beside. */
export function openToSide(state: AppState, taskId: string, dispatch: (a: Action) => void): boolean {
  const cur = state.view === 'workspace' ? state.taskId : null
  if (!cur || cur === taskId) return false
  setTaskSplit((s) => {
    // Already a pair with the open task: the other side gets it.
    if (s && s.ids.includes(cur)) {
      const ids: [string, string] = [...s.ids] as [string, string]
      ids[s.ids[0] === cur ? 1 : 0] = taskId
      return { ...s, ids, last: s.ids[0] === cur ? 1 : 0 }
    }
    return { ids: [cur, taskId], ratio: s?.ratio ?? 0.5, last: 1 }
  })
  dispatch({ type: 'OPEN_TASK', taskId })
  return true
}

/** Back to one task: the one kept (the other side's closed). */
export function closeSplit(): void {
  save(null)
}
