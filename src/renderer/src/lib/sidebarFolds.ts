import { useSyncExternalStore } from 'react'

/** The projects folded in the sidebar (their tasks hidden), kept in local storage. */

const KEY = 'sy.sbFolded'

let folded: Set<string> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
  } catch {
    return new Set<string>()
  }
})()
const listeners = new Set<() => void>()

function set(next: Set<string>): void {
  folded = next
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]))
  } catch {
    // (Only the sidebar.)
  }
  listeners.forEach((f) => f())
}

export function toggleFold(projectId: string): void {
  const next = new Set(folded)
  if (!next.delete(projectId)) next.add(projectId)
  set(next)
}

/** Only this project open: every other one folded. */
export function foldOthers(projectId: string, all: string[]): void {
  set(new Set(all.filter((id) => id !== projectId)))
}

export function unfoldAll(): void {
  if (folded.size) set(new Set())
}

export function useFolded(projectId: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => folded.has(projectId)
  )
}

export const anyFolded = (): boolean => folded.size > 0
