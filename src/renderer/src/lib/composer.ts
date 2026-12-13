import { useEffect, useSyncExternalStore } from 'react'
import type { EffortLevel, Task } from '@shared/types'
import type { Action } from '../store/types'
import { shallowEqual, useAppSelector, useDispatch } from '../store/AppStore'
import { agentSessionId } from './agentControl'
import { useTicker } from './ticker'
import { noteSlash } from './termScreen'
import { noteSent } from './sentNow'

/**
 * The message box under a task's agent: what you're writing (kept per task, across switching away),
 * the things dragged onto it (files, a task, a piece of code - chips that go with the message), what
 * you sent before (↑), and the messages waiting for the agent's turn to end ("send when it's idle").
 */

/** Something that goes with a message: shown as a chip, written into the message as `text`. */
export interface Chip {
  id: string
  kind: 'file' | 'image' | 'task' | 'snippet' | 'ref'
  /** On the chip. */
  label: string
  /** In the message. */
  text: string
}

export interface Draft {
  text: string
  chips: Chip[]
  /** Ask it to plan first and wait for a go-ahead (stays on for the task's next messages). */
  plan?: boolean
}

export interface Queued {
  id: string
  text: string
  at: number
}

const drafts = new Map<string, Draft>()
const queues = new Map<string, Queued[]>()
const listeners = new Set<() => void>()
let version = 0
let seq = 0

function changed(): void {
  version++
  listeners.forEach((f) => f())
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

const EMPTY: Draft = { text: '', chips: [] }
const NONE: Queued[] = []

export function draftOf(taskId: string): Draft {
  return drafts.get(taskId) ?? EMPTY
}

export function setDraft(taskId: string, fn: (d: Draft) => Draft): void {
  drafts.set(taskId, fn(draftOf(taskId)))
  changed()
}

/** Adds things to a task's message (a drop onto its agent, "send to the agent" elsewhere); the box takes focus. */
export function addChips(taskId: string, chips: Omit<Chip, 'id'>[]): void {
  if (!chips.length) return
  setDraft(taskId, (d) => ({ ...d, chips: [...d.chips, ...chips.filter((c) => !d.chips.some((x) => x.text === c.text)).map((c) => ({ ...c, id: `c${++seq}` }))] }))
  focusComposer(taskId)
}

export function focusComposer(taskId: string): void {
  setTimeout(() => document.querySelector<HTMLTextAreaElement>(`[data-composer="${CSS.escape(taskId)}"]`)?.focus(), 0)
}

export function useDraft(taskId: string): Draft {
  useSyncExternalStore(subscribe, () => version)
  return draftOf(taskId)
}

export function useQueue(taskId: string): Queued[] {
  useSyncExternalStore(subscribe, () => version)
  return queues.get(taskId) ?? NONE
}

/** The message as it's sent: its text, then what's attached. */
export function messageOf(d: Draft): string {
  const refs = d.chips.filter((c) => c.kind !== 'image').map((c) => c.text)
  const images = d.chips.filter((c) => c.kind === 'image').map((c) => c.text)
  const ask = d.plan ? 'Plan this first: tell me what you will change and why, and wait for my go-ahead before you edit any files.' : ''
  return [d.text.trim(), ...refs, ask, images.length ? `Images (open and look at them): ${images.join(', ')}` : ''].filter(Boolean).join('\n\n')
}

export function enqueue(taskId: string, text: string): void {
  queues.set(taskId, [...(queues.get(taskId) ?? []), { id: `q${++seq}`, text, at: Date.now() }])
  changed()
}

export function editQueued(taskId: string, id: string, text: string | null): void {
  const q = (queues.get(taskId) ?? []).flatMap((x) => (x.id !== id ? [x] : text === null || !text.trim() ? [] : [{ ...x, text }]))
  queues.set(taskId, q)
  changed()
}

// --- history (↑ / ↓) ------------------------------------------------------------------------------

const HISTORY_KEY = 'sy.composerHistory'
const HISTORY_MAX = 100

export function history(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function remember(text: string): void {
  const h = [text, ...history().filter((x) => x !== text)].slice(0, HISTORY_MAX)
  localStorage.setItem(HISTORY_KEY, JSON.stringify(h))
}

// --- sending --------------------------------------------------------------------------------------

/** Its turn is over (and it isn't asking for an approval a message would answer by mistake). */
export const isIdle = (t: Pick<Task, 'st' | 'askKind'>): boolean => t.st !== 'working' && !(t.st === 'waiting' && t.askKind === 'permission')

/** Sends a message now - or queues it until the agent's turn ends. True: sent now. */
export function sendOrQueue(task: Task, text: string, dispatch: (a: Action) => void, force = false): boolean {
  if (!text.trim()) return false
  remember(text)
  if (text.trimStart().startsWith('/')) noteSlash(task.id)
  if (!force && !isIdle(task)) {
    enqueue(task.id, text)
    return false
  }
  dispatch({ type: 'MESSAGE_AGENT', taskId: task.id, text, toast: '' })
  noteSent(task.id, text)
  // (/effort typed by hand: the pill follows.)
  const effort = /^\/effort\s+(low|medium|high|xhigh|max|auto)\s*$/i.exec(text.trim())?.[1]?.toLowerCase()
  if (effort) dispatch({ type: 'SET_TASK_EFFORT', taskId: task.id, effort: effort === 'auto' ? null : (effort as EffortLevel) })
  return true
}

/** Tasks just sent a queued message: the next waits until it has started working on it (or 30s went by). */
const sentAt = new Map<string, number>()

/** Mounted once (App): queued messages go to their agent once its turn ends - one at a time, a turn each. */
export function useComposerQueue(): void {
  const dispatch = useDispatch()
  useSyncExternalStore(subscribe, () => version)
  const ids = [...queues.entries()].filter(([, q]) => q.length).map(([id]) => id)
  const tasks = useAppSelector((s) => s.tasks.filter((t) => ids.includes(t.id)), shallowEqual)
  // (Looked at again now and then while any wait - the 30s after a send runs out on its own.)
  const tick = useTicker(5000, ids.length > 0)
  useEffect(() => {
    for (const t of tasks) {
      if (t.st === 'working') sentAt.delete(t.id)
      const q = queues.get(t.id)
      if (!q?.length || !isIdle(t)) continue
      const sent = sentAt.get(t.id)
      if (sent && Date.now() - sent < 30_000) continue
      // (A task done or its agent gone: they wait - you see them, and can send or drop them.)
      if (t.col === 'done' || t.st === 'paused' || t.st === 'failed') continue
      const [next, ...rest] = q
      queues.set(t.id, rest)
      sentAt.set(t.id, Date.now())
      changed()
      window.api.pty.exists(agentSessionId(t.id)).then((running) => {
        if (running) noteSent(t.id, next.text)
        if (running) dispatch({ type: 'MESSAGE_AGENT', taskId: t.id, text: next.text, toast: rest.length ? `Sent your queued message - ${rest.length} more waiting.` : 'Sent your queued message.' })
        else {
          queues.set(t.id, [next, ...(queues.get(t.id) ?? [])])
          changed()
        }
      })
    }
  }, [tasks, dispatch, tick])
}
