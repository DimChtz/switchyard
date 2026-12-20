import { useEffect, useSyncExternalStore } from 'react'
import type { AgentStatus } from '@shared/types'
import { useAppSelector } from '../store/AppStore'

/**
 * When each task's agent worked, waited for you, or was stopped - recorded as its status changes (kept
 * for a day, in local storage), for the activity strips under the tasks: where the time went, and how
 * long agents waited on you.
 */

type St = AgentStatus | null
export type Change = [at: number, st: St]

const KEY = 'sy.statusHistory'
const KEEP_MS = 24 * 60 * 60 * 1000
const MAX = 400

let history: Record<string, Change[]> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
})()
const listeners = new Set<() => void>()
let version = 0
let saveTimer: ReturnType<typeof setTimeout> | null = null

function changed(): void {
  version++
  listeners.forEach((f) => f())
  saveTimer ??= setTimeout(() => {
    saveTimer = null
    try {
      localStorage.setItem(KEY, JSON.stringify(history))
    } catch {
      // (Only the strips.)
    }
  }, 1000)
}

/** A task's status now: recorded when it's a change. */
export function record(taskId: string, st: St, at = Date.now()): void {
  const list = history[taskId] ?? []
  const last = list[list.length - 1]
  if (last && last[1] === st) return
  const cutoff = at - KEEP_MS
  // (The change in force at the cutoff is kept, so the strip knows how the window starts.)
  let from = 0
  while (from + 1 < list.length && list[from + 1][0] < cutoff) from++
  history = { ...history, [taskId]: [...list.slice(from), [at, st] as Change].slice(-MAX) }
  changed()
}

export function forgetHistory(taskId: string): void {
  if (!history[taskId]) return
  const { [taskId]: _gone, ...rest } = history
  history = rest
  changed()
}

/** Mounted once (App): every task's status changes are recorded. */
export function useStatusRecorder(): void {
  const sts = useAppSelector((s) => s.tasks.map((t) => `${t.id}\u0001${t.st ?? ''}`).join('\u0002'))
  useEffect(() => {
    for (const pair of sts.split('\u0002')) {
      if (!pair) continue
      const [id, st] = pair.split('\u0001')
      record(id, (st || null) as St)
    }
  }, [sts])
}

export interface Segment {
  from: number
  to: number
  st: St
}

/** The task's statuses over [from, to], as segments (before its first record: stopped). */
export function segmentsOf(list: Change[] | undefined, from: number, to: number): Segment[] {
  const out: Segment[] = []
  if (!list?.length) return out
  for (let i = 0; i < list.length; i++) {
    const [at, st] = list[i]
    const end = list[i + 1]?.[0] ?? to
    const a = Math.max(at, from)
    const b = Math.min(end, to)
    if (b > a) out.push({ from: a, to: b, st })
  }
  return out
}

export function useStatusHistory(taskId: string): Change[] | undefined {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  return history[taskId]
}

const active = (st: St): boolean => st === 'working' || st === 'waiting' || st === 'failed'

/** What a window of segments adds up to: time worked, time waiting for you (and the longest wait). */
export function summarize(segs: Segment[]): { worked: number; waited: number; longestWait: Segment | null; any: boolean } {
  let worked = 0
  let waited = 0
  let longestWait: Segment | null = null
  for (const s of segs) {
    const d = s.to - s.from
    if (s.st === 'working') worked += d
    if (s.st === 'waiting' || s.st === 'failed') {
      waited += d
      if (!longestWait || d > longestWait.to - longestWait.from) longestWait = s
    }
  }
  return { worked, waited, longestWait, any: segs.some((s) => active(s.st)) }
}

/** "1h 12m" / "42m" / "<1m" */
export function span(ms: number): string {
  if (ms < 60_000) return '<1m'
  const m = Math.round(ms / 60_000)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}

/** Since when the task has been in `st` (its status now): null when that change wasn't recorded. */
export function sinceOf(list: Change[] | undefined, st: St): number | null {
  const last = list?.[list.length - 1]
  return last && last[1] === st ? last[0] : null
}
