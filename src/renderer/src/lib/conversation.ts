import { useEffect, useSyncExternalStore } from 'react'
import type { Conversation, Task } from '@shared/types'
import { useTicker } from './ticker'

// A task's agent's conversation (Claude Code and Codex, from their session logs), read only while a
// conversation view shows it: on the agent's activity, and every 1.5s while it works.

const entries = new Map<string, { key: string; conv: Conversation | null }>()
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

function request(t: Task, key: string): void {
  const had = entries.get(t.id)
  if (had?.key === key) return
  entries.set(t.id, { key, conv: had?.conv ?? null })
  window.api.agents
    .conversation(t.id)
    .then((conv) => {
      const cur = entries.get(t.id)
      if (cur?.key !== key) return
      cur.conv = conv
      version++
      listeners.forEach((f) => f())
    })
    .catch(() => {})
}

/** The task's agent's conversation (null until read, or when its log isn't found). */
export function useConversation(task: Task, on = true): Conversation | null {
  useSyncExternalStore(subscribe, () => version)
  const live = on && hasConversation(task)
  const tick = useTicker(1500, live && task.st === 'working')
  const key = live ? `${task.session?.transcript ?? ''}|${task.st}|${task.lastActivityAt ?? 0}|${task.st === 'working' ? tick : ''}` : ''
  useEffect(() => {
    if (live) request(task, key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return live ? (entries.get(task.id)?.conv ?? null) : null
}
