import { useSyncExternalStore } from 'react'

/**
 * Tasks being deleted, and what the deletion is doing this moment ("Stopping its agent…", "Removing
 * its worktree…"): deleting one takes a while (its terminals stop, git removes its worktree), and
 * until it's gone its card and its row say so - dimmed, out of reach - instead of looking untouched.
 */

const steps = new Map<string, string>()
const listeners = new Set<() => void>()

function changed(): void {
  listeners.forEach((f) => f())
}

/** The task is being deleted: what it's doing now (null: not any more - gone, or it failed). */
export function setDeleting(taskId: string, step: string | null): void {
  if (step === null) steps.delete(taskId)
  else steps.set(taskId, step)
  changed()
}

/** What deleting the task is doing this moment (null: it isn't being deleted). */
export function useDeleting(taskId: string): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => steps.get(taskId) ?? null
  )
}
