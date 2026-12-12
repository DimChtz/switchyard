import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Criterion, Project, Prefs, Task } from '@shared/types'
import type { Action, AppState } from '../store/types'
import { nextTaskKey } from './derive'

/**
 * Quick read-only agent runs from the app: drafting a task from one line, splitting a big one into
 * smaller ones - the agent reads the code (it can't change it) and answers in JSON - and Ask the repo.
 */

type Dispatch = (a: Action) => void
type GetState = () => AppState

/** The agent that answers for a project: its own (Claude Code or Codex), else Claude Code. */
export function quickKind(project: Pick<Project, 'agentKind'> | undefined, prefs: Pick<Prefs, 'defaultAgent'>): 'claude' | 'codex' {
  const k = project?.agentKind ?? prefs.defaultAgent
  return k === 'codex' ? 'codex' : 'claude'
}

let seq = 0
export const newRunId = (): string => `q${Date.now().toString(36)}${seq++}`

/** What a run is doing now ("Reading upload.ts"), as it goes. */
export function useQuickProgress(id: string | null): string | null {
  const [what, setWhat] = useState<string | null>(null)
  useEffect(() => {
    setWhat(null)
    if (!id) return
    return window.api.agents.onQuickProgress((rid, w) => rid === id && setWhat(w))
  }, [id])
  return what
}

/** The first JSON object in an answer (bare, or in a ```json block). */
export function parseJsonAnswer<T>(text: string): T | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  const body = fenced ? fenced[1] : text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(body.slice(start, end + 1)) as T
  } catch {
    return null
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : [])

// --- drafting a task ------------------------------------------------------------------------------

export interface Draft {
  title: string
  description: string
  criteria: string[]
  files: string[]
  size: 'S' | 'M' | 'L' | null
}

export function draftPrompt(line: string, project: Pick<Project, 'name'>): string {
  return [
    `You're helping write a task for a coding agent in the ${project.name} repository (this folder). The task, in one line:`,
    '',
    `"${line}"`,
    '',
    "Look at the code to understand what it involves (read only - don't change anything). Then reply with ONLY a JSON object, no other text:",
    '{',
    '  "title": "a short, specific title (imperative, under 70 characters)",',
    '  "description": "Markdown: what to do and why, in 3-8 short lines - name the parts of the code involved and anything to watch out for",',
    '  "criteria": ["2-5 acceptance criteria, each one checkable"],',
    '  "files": ["the files it will most likely touch, relative paths"],',
    '  "size": "S, M or L"',
    '}'
  ].join('\n')
}

export function parseDraft(text: string, fallbackTitle: string): Draft | null {
  const j = parseJsonAnswer<Record<string, unknown>>(text)
  if (!j) return null
  const size = typeof j.size === 'string' ? (j.size.trim().toUpperCase()[0] as Draft['size']) : null
  return {
    title: typeof j.title === 'string' && j.title.trim() ? j.title.trim() : fallbackTitle,
    description: typeof j.description === 'string' ? j.description.trim() : '',
    criteria: strings(j.criteria),
    files: strings(j.files),
    size: size === 'S' || size === 'M' || size === 'L' ? size : null
  }
}

/** The description a draft becomes: its text, then the files and the size. */
export function draftDescription(d: Draft): string {
  const parts = [d.description]
  if (d.files.length) parts.push(`**Likely files:** ${d.files.map((f) => `\`${f}\``).join(', ')}`)
  if (d.size) parts.push(`**Size:** ${d.size === 'S' ? 'small' : d.size === 'M' ? 'medium' : 'large'}`)
  return parts.filter(Boolean).join('\n\n')
}

const criteriaOf = (texts: string[]): Criterion[] => texts.map((text, i) => ({ id: `c${Date.now().toString(36)}${i}`, text, status: 'open' as const }))

// Tasks being written up now (their run, and what it's doing), for their cards and sheets.
const drafting = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0
const changed = (): void => {
  version++
  listeners.forEach((f) => f())
}

/** The run writing a task up (null: none is). */
export function useDrafting(taskId: string): string | null {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  return drafting.get(taskId) ?? null
}

export function cancelDraft(taskId: string): void {
  const id = drafting.get(taskId)
  if (id) window.api.agents.quickCancel(id)
}

/** Has an agent read the code and write the task up: its title, description, acceptance criteria (the task is there already). */
export async function draftTask(taskId: string, getState: GetState, dispatch: Dispatch): Promise<void> {
  // (Just added: there once the store has applied it.)
  for (let i = 0; i < 20 && !getState().tasks.some((t) => t.id === taskId); i++) await new Promise((r) => setTimeout(r, 25))
  const s = getState()
  const task = s.tasks.find((t) => t.id === taskId)
  const project = task ? s.projects.find((p) => p.id === task.projectId) : undefined
  if (!task || !project?.repoPath || drafting.has(taskId)) return
  const id = newRunId()
  drafting.set(taskId, id)
  changed()
  try {
    const line = [task.title, task.desc].filter(Boolean).join('\n\n')
    const r = await window.api.agents.quick({ id, kind: quickKind(project, s.prefs), cwd: project.repoPath, prompt: draftPrompt(line, project) })
    if (r.error) return dispatch({ type: 'TOAST', text: `${task.key}: couldn't write it up - ${r.error}`, tone: 'error' })
    const d = parseDraft(r.text, task.title)
    if (!d) return dispatch({ type: 'TOAST', text: `${task.key}: the agent's answer wasn't a task - try again, or write it yourself.`, tone: 'error' })
    if (d.title !== task.title) dispatch({ type: 'RENAME_TASK', taskId, title: d.title })
    const desc = draftDescription(d)
    if (desc) dispatch({ type: 'SET_TASK_DESC', id: taskId, desc })
    if (d.criteria.length) dispatch({ type: 'SET_CRITERIA', taskId, criteria: [...(task.criteria ?? []), ...criteriaOf(d.criteria)] })
    dispatch({ type: 'TOAST', text: `${task.key} is written up - have a look before starting it.`, tone: 'done', action: { label: 'Open', run: () => dispatch({ type: 'OPEN_TASK_SHEET', taskId }) } })
  } finally {
    drafting.delete(taskId)
    changed()
  }
}

// --- splitting a task -----------------------------------------------------------------------------

export interface Part {
  title: string
  description: string
  criteria: string[]
  /** It needs the one before it (its branch starts from that one's). */
  afterPrevious: boolean
}

export function splitPrompt(task: Pick<Task, 'title' | 'desc' | 'criteria'>, project: Pick<Project, 'name'>): string {
  return [
    `This task, in the ${project.name} repository (this folder), is too big for one go:`,
    '',
    `Title: ${task.title}`,
    task.desc ? `Description:\n${task.desc}` : '',
    task.criteria?.length ? `Acceptance criteria:\n${task.criteria.map((c) => `- ${c.text}`).join('\n')}` : '',
    '',
    "Look at the code (read only - don't change anything) and split it into 2-6 smaller tasks, in the order to do them. Each should be a reviewable change on its own. Mark a task afterPrevious when it can't start before the one before it is done.",
    'Reply with ONLY a JSON object, no other text:',
    '{ "tasks": [ { "title": "short, imperative", "description": "Markdown, 2-5 lines", "criteria": ["checkable"], "afterPrevious": true } ] }'
  ]
    .filter((l) => l !== '')
    .join('\n')
}

export function parseSplit(text: string): Part[] | null {
  const j = parseJsonAnswer<{ tasks?: unknown }>(text)
  if (!j || !Array.isArray(j.tasks)) return null
  const parts = (j.tasks as Record<string, unknown>[])
    .filter((t) => t && typeof t.title === 'string' && t.title.trim())
    .map((t, i) => ({ title: String(t.title).trim(), description: typeof t.description === 'string' ? t.description.trim() : '', criteria: strings(t.criteria), afterPrevious: i > 0 && t.afterPrevious !== false }))
  return parts.length ? parts : null
}

/** The parts as tasks (in its column, in order - the first on top; each that needs the one before builds on it). Their ids. */
export function createParts(from: Task, parts: Part[], getState: GetState, dispatch: Dispatch): string[] {
  const s = getState()
  const project = s.projects.find((x) => x.id === from.projectId)
  if (!project) return []
  // Their keys in order first (SYD-8, SYD-9…) - then made last to first, as a new card goes on top.
  const keys: string[] = []
  const taken = [...s.tasks]
  for (let i = 0; i < parts.length; i++) {
    const key = nextTaskKey(taken, project, s.keyHigh)
    keys.push(key)
    taken.push({ id: key, key, projectId: project.id } as Task)
  }
  const col = from.col === 'ready' ? 'ready' : 'backlog'
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]
    const buildsOn = p.afterPrevious && i > 0 ? keys[i - 1] : (from.buildsOn ?? null)
    dispatch({ type: 'AGENT_ADD_TASK', key: keys[i], projectId: project.id, title: p.title, desc: p.description, col, buildsOn })
    if (p.criteria.length) dispatch({ type: 'SET_CRITERIA', taskId: keys[i], criteria: criteriaOf(p.criteria) })
  }
  return keys
}

// The store's state, for menus that only get dispatch (set once by the app).
let stateNow: GetState | null = null
export function setQuickState(get: GetState): void {
  stateNow = get
}
export const quickState: GetState = () => {
  if (!stateNow) throw new Error('quickState is not set')
  return stateNow()
}
