import { useEffect, useSyncExternalStore } from 'react'
import type { ConvItem, Conversation, Task } from '@shared/types'
import { useTicker } from './ticker'

// A task's agent's conversation (Claude Code and Codex, from their session logs), read only while a
// conversation view shows it: on the agent's activity, and every 1.5s while it works.

const entries = new Map<string, { key: string; log: string; gen: number; conv: Conversation | null; loaded: boolean; busy: boolean; again: boolean }>()
const listeners = new Set<() => void>()
let version = 0

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** Agents whose conversation Switchyard can show. */
export function hasConversation(t: Pick<Task, 'agentKind' | 'worktreePath'> | undefined): boolean {
  return !!t && (t.agentKind === 'claude' || t.agentKind === 'codex') && !!t.worktreePath
}

/**
 * The new read, with the entries that didn't change kept as the objects they were: what's drawn from
 * them (an answer's Markdown) isn't drawn again every 1.5s while it works.
 */
export function keepSame(prev: Conversation | null, next: Conversation | null): Conversation | null {
  if (!prev || !next) return next
  const had = new Map(prev.items.map((i) => [i.id, i]))
  let same = prev.items.length === next.items.length && prev.total === next.total
  const items = next.items.map((i, k) => {
    const old = had.get(i.id)
    const keep = old && sameItem(old, i) ? old : i
    if (keep !== prev.items[k]) same = false
    return keep
  })
  return same ? prev : { ...next, items }
}

/** The same entry, field by field (the nested ones - questions, to-dos, a subagent's steps - as JSON). */
function sameItem(a: ConvItem, b: ConvItem): boolean {
  const x = a as unknown as Record<string, unknown>
  const y = b as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(x), ...Object.keys(y)])
  for (const k of keys) {
    const u = x[k]
    const v = y[k]
    if (u === v) continue
    if (u && v && typeof u === 'object' && typeof v === 'object' && JSON.stringify(u) === JSON.stringify(v)) continue
    return false
  }
  return true
}

/**
 * Reads it again: one read at a time - asked again while one runs, one more follows it. (Every read is
 * kept: one is never thrown away because something changed while it ran - while it works, something
 * always has, and its answer would never show.) A new log (another session) starts over.
 */
function request(t: Task, key: string): void {
  const log = t.session?.transcript ?? ''
  let e = entries.get(t.id)
  if (e?.key === key) return
  if (!e) entries.set(t.id, (e = { key, log, gen: 0, conv: null, loaded: false, busy: false, again: false }))
  e.key = key
  if (e.log !== log) {
    // Another session's log: a read of the last one still under way doesn't count. (What it shows
    // stays until the new one is read - not a blank view in between.)
    e.log = log
    e.gen++
  }
  if (e.busy) {
    e.again = true
    return
  }
  const entry = e
  const read = (): void => {
    entry.busy = true
    entry.again = false
    const gen = entry.gen
    window.api.agents
      .conversation(t.id)
      .then((conv) => {
        if (gen !== entry.gen) return
        const next = keepSame(entry.conv, conv)
        if (next === entry.conv && entry.loaded) return
        entry.conv = next
        entry.loaded = true
        version++
        listeners.forEach((f) => f())
      })
      .catch(() => {})
      .finally(() => {
        entry.busy = false
        if (entry.again) read()
      })
  }
  read()
}

/** The task's agent's conversation (null until read, or when its log isn't found). */
export function useConversation(task: Task, on = true): Conversation | null {
  return useConversationState(task, on).conv
}

/** The conversation, and whether it was read yet (read, but null: its log isn't there - not yet, or not at all). */
export function useConversationState(task: Task, on = true): { conv: Conversation | null; loaded: boolean } {
  useSyncExternalStore(subscribe, () => version)
  const live = on && hasConversation(task)
  // Every 1.5s while it works - and every 4s otherwise: its log can get its last answer after it says
  // it's done (and you can type into its terminal). An unchanged log costs a stat.
  const fast = useTicker(1500, live && task.st === 'working')
  const slow = useTicker(4000, live && task.st !== 'working')
  const key = live ? `${task.session?.transcript ?? ''}|${task.st}|${task.lastActivityAt ?? 0}|${task.st === 'working' ? `f${fast}` : `s${slow}`}` : ''
  useEffect(() => {
    if (live) request(task, key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const e = live ? entries.get(task.id) : undefined
  return { conv: e?.conv ?? null, loaded: !!e?.loaded }
}

/** The entries before the first one shown (index `from` among all, oldest 0): `count` of them. */
export function readEarlier(taskId: string, from: number, count: number): Promise<ConvItem[]> {
  return window.api.agents.conversationEarlier(taskId, from, count).catch(() => [])
}
