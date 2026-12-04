import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AgentInsight, Task } from '@shared/types'
import { useTicker } from './ticker'
import { shallowEqual, useAppSelector } from '../store/AppStore'

// The tasks' agent insight (to-dos, plan, context window, artifacts - Claude Code and Codex), read
// once and shared by every place showing it: read again on the agent's activity, and every 10s while
// it works.

const AGENTS = new Set(['claude', 'codex'])
const entries = new Map<string, { key: string; insight: AgentInsight | null }>()
const listeners = new Set<() => void>()
let version = 0

function changed(): void {
  version++
  listeners.forEach((f) => f())
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** Agents whose logs Switchyard reads. */
export function hasInsight(t: Pick<Task, 'agentKind' | 'worktreePath'>): boolean {
  return !!t.agentKind && AGENTS.has(t.agentKind) && !!t.worktreePath
}

/** When the insight is read again: on a new transcript, state or activity - and the 10s tick while it works. (The same for every reader, so one read serves them all.) */
function keyOf(t: Task, tick: number): string {
  return `${t.session?.transcript ?? ''}|${t.st}|${Math.floor((t.lastActivityAt ?? 0) / 3000)}|${t.st === 'working' ? tick : ''}`
}

function request(t: Task, key: string): void {
  const had = entries.get(t.id)
  if (had?.key === key) return
  entries.set(t.id, { key, insight: had?.insight ?? null })
  window.api.agents
    .insight(t.id)
    .then((insight) => {
      const cur = entries.get(t.id)
      if (cur?.key !== key) return
      cur.insight = insight
      changed()
    })
    .catch(() => {})
}

/** The task's agent's insight (null until read, or for agents without readable logs). */
export function useAgentInsight(task: Task | undefined): AgentInsight | null {
  useSyncExternalStore(subscribe, () => version)
  const on = !!task && hasInsight(task)
  const tick = useTicker(10_000, on && task!.st === 'working')
  const key = on ? keyOf(task!, tick) : ''
  useEffect(() => {
    if (on) request(task!, key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return on ? (entries.get(task!.id)?.insight ?? null) : null
}

/** An agent that's running (its context can still fill up). */
const alive = (t: Task): boolean => hasInsight(t) && t.col !== 'done' && (t.st === 'working' || t.st === 'waiting')

/** Mounted once (App): every running agent's insight is read, shown anywhere or not - for the context warnings. */
export function useContextWatch(): void {
  const tasks = useAppSelector((s) => s.tasks.filter(alive), shallowEqual)
  const tick = useTicker(10_000, tasks.some((t) => t.st === 'working'))
  useEffect(() => {
    for (const t of tasks) request(t, keyOf(t, tick))
  }, [tasks, tick])
}

/** From this share of its context window on, a task's agent is warned about (it compacts soon after, losing detail). */
export const CONTEXT_WARN = 0.85

/** How full the agent's context window is (0-1), when known. */
export function contextShare(i: AgentInsight | null | undefined): number | null {
  const c = i?.context
  return c?.window ? Math.min(1, c.used / c.window) : null
}

export interface ContextAlert {
  taskId: string
  share: number
  used: number
  window: number
  /** Its conversation (a new one - after a handoff, or compacted into one - is a new warning). */
  session: string
}

function alerts(): ContextAlert[] {
  const out: ContextAlert[] = []
  for (const [taskId, e] of entries) {
    const share = contextShare(e.insight)
    if (share === null || share < CONTEXT_WARN) continue
    out.push({ taskId, share, used: e.insight!.context!.used, window: e.insight!.context!.window!, session: e.key.split('|')[0] })
  }
  return out
}

/** The running agents whose context is nearly full (the Inbox, the cards). */
export function useContextAlerts(): ContextAlert[] {
  const v = useSyncExternalStore(subscribe, () => version)
  return useMemo(alerts, [v])
}

/** "42k" / "1.2M" */
export function tokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
}
