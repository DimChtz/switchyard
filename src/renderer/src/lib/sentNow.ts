import { useSyncExternalStore } from 'react'
import type { ConvItem } from '@shared/types'

/**
 * What you just sent a task's agent, shown in its conversation at once - before its log has it (its log
 * can take a while: a slash command is only written with your next message). Each goes once the log has it.
 */

export interface Sent {
  id: string
  text: string
  at: number
}

const sent = new Map<string, Sent[]>()
const listeners = new Set<() => void>()
let version = 0
let seq = 0
const EMPTY: Sent[] = []

function changed(): void {
  version++
  listeners.forEach((f) => f())
}

/** A message (or slash command) went to the task's agent just now. */
export function noteSent(taskId: string, text: string): void {
  const t = text.trim()
  if (!t) return
  const now = Date.now()
  // (An hour on, it's let go whatever happened.)
  const kept = (sent.get(taskId) ?? []).filter((s) => now - s.at < 3_600_000)
  sent.set(taskId, [...kept, { id: `s${++seq}`, text: t, at: now }])
  changed()
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** Whether the log has it now: the same text, said since it was sent (give or take the clocks). */
export function inLog(s: Sent, items: ConvItem[]): boolean {
  const want = norm(s.text)
  return items.some((i) => (i.kind === 'user' || i.kind === 'command') && i.at >= s.at - 5000 && (norm(i.text) === want || (i.kind === 'user' && norm(i.text).startsWith(want.slice(0, 60)))))
}

/** What was sent to the task's agent that its log doesn't have yet. */
export function useSent(taskId: string, items: ConvItem[] | null): Sent[] {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  const all = sent.get(taskId) ?? EMPTY
  if (!items || !all.length) return EMPTY
  const left = all.filter((s) => !inLog(s, items))
  // (Those the log has: let go - quietly, no re-render needed.)
  if (left.length !== all.length) sent.set(taskId, left)
  return left
}
