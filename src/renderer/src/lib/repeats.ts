import { useEffect, useSyncExternalStore } from 'react'
import { isDue } from '@shared/repeat'
import type { RepeatRule } from '@shared/types'
import { useDispatch, useGetState } from '../store/AppStore'
import { nextTaskKey } from './derive'

/**
 * Repeating tasks: their rules (kept by Switchyard, not in the repository), and the clock that makes
 * each one's task when it's due - in Ready, or started with the project's agent.
 */

let rules: RepeatRule[] = []
let loaded = false
const subs = new Set<() => void>()

function emit(): void {
  subs.forEach((f) => f())
}

export async function loadRepeats(): Promise<void> {
  rules = await window.api.store.getRepeats().catch(() => [])
  loaded = true
  emit()
}

function save(next: RepeatRule[]): void {
  rules = next
  emit()
  void window.api.store.setRepeats(next)
}

export function useRepeats(projectId?: string): RepeatRule[] {
  const all = useSyncExternalStore(
    (f) => {
      subs.add(f)
      if (!loaded) void loadRepeats()
      return () => {
        subs.delete(f)
      }
    },
    () => rules
  )
  return projectId ? all.filter((r) => r.projectId === projectId) : all
}

export function saveRepeat(rule: RepeatRule): void {
  save(rules.some((r) => r.id === rule.id) ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule])
}

export function deleteRepeat(id: string): void {
  save(rules.filter((r) => r.id !== id))
}

export function newRepeatId(): string {
  return `rp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

/** What opens the repeating-task dialogs: one rule (new, from a task, or to edit), or a project's list. */
export type RepeatOpen = { kind: 'edit'; rule: RepeatRule } | { kind: 'list'; projectId: string }

export function openRepeat(o: RepeatOpen): void {
  window.dispatchEvent(new CustomEvent<RepeatOpen>('switchyard:repeat', { detail: o }))
}

/** A new rule for a project (or from a task's title and description), daily at 09:00 until changed. */
export function draftRepeat(projectId: string, from?: { title: string; desc?: string }): RepeatRule {
  return { id: newRepeatId(), projectId, title: from?.title ?? '', desc: from?.desc ?? '', every: 'weekday', day: 1, time: '09:00', start: false, createdAt: Date.now(), lastRun: null }
}

const shortDate = (t: number): string => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/**
 * The clock (the main window only): once a minute, each rule that's due makes its task - "Update
 * dependencies · Dec 14" - and, when so set, starts it. Also runs it now ("Run now").
 */
export function useRepeatScheduler(): void {
  const dispatch = useDispatch()
  const getState = useGetState()
  useEffect(() => {
    let stopped = false
    const tick = async (): Promise<void> => {
      if (!loaded) await loadRepeats()
      if (stopped) return
      const now = Date.now()
      for (const rule of rules.filter((r) => isDue(r, now))) runRepeat(rule, getState, dispatch, now)
    }
    const first = setTimeout(() => void tick(), 4000)
    const timer = setInterval(() => void tick(), 60_000)
    const onRun = (e: Event): void => {
      const rule = rules.find((r) => r.id === (e as CustomEvent<string>).detail)
      if (rule) runRepeat(rule, getState, dispatch, Date.now(), true)
    }
    window.addEventListener('switchyard:repeat-run', onRun)
    return () => {
      stopped = true
      clearTimeout(first)
      clearInterval(timer)
      window.removeEventListener('switchyard:repeat-run', onRun)
    }
  }, [dispatch, getState])
}

/** "Run now": makes its task at once (the schedule goes on as before). */
export function runRepeatNow(id: string): void {
  window.dispatchEvent(new CustomEvent<string>('switchyard:repeat-run', { detail: id }))
}

function runRepeat(rule: RepeatRule, getState: ReturnType<typeof useGetState>, dispatch: ReturnType<typeof useDispatch>, now: number, byHand = false): void {
  const s = getState()
  const project = s.projects.find((p) => p.id === rule.projectId)
  // (Its project was removed: the rule goes too.)
  if (!project) return deleteRepeat(rule.id)
  if (!byHand) saveRepeat({ ...rule, lastRun: now })
  const key = nextTaskKey(s.tasks, project, s.keyHigh)
  dispatch({
    type: 'AGENT_ADD_TASK',
    key,
    projectId: project.id,
    title: `${rule.title} · ${shortDate(now)}`,
    desc: rule.desc,
    col: 'ready',
    repeatOf: rule.id,
    toast: `Repeating task: ${key} ${rule.title}${rule.start ? ' - starting' : ' - in Ready'}`
  })
  if (rule.start) dispatch({ type: 'QUEUE_TASKS', taskIds: [key] })
}
