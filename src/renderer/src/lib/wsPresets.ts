import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useAppSelector } from '../store/AppStore'
import { requestWorkspace } from './workspaceBus'
import { clean, groupsOf, type Layout, type LayoutNode, type TabId, type ViewId } from './wsLayout'
import { getBars, getLayout, setBars, setLayout } from './wsStore'

/**
 * Workspace layouts for what you're doing with a task: Build (the agent big, the Preview beside it),
 * Review (the changes big, the agent narrow), Debug (the agent over terminals). Each task remembers the
 * one it's in, and what you changed in each - switching back brings your arrangement, not the preset's.
 */

export type Preset = 'build' | 'review' | 'debug'
export const PRESETS: { id: Preset; label: string; tip: string }[] = [
  { id: 'build', label: 'Build', tip: 'The agent big, the Preview beside it' },
  { id: 'review', label: 'Review', tip: 'The changes big, the agent narrow - Changes in the side bar' },
  { id: 'debug', label: 'Debug', tip: 'The agent over terminals - the Explorer in the side bar' }
]

interface Slot {
  layout: Layout
  open: { L: ViewId | null; R: ViewId | null }
}
interface TaskPresets {
  current: Preset | null
  slots: Partial<Record<Preset, Slot>>
}

const KEY = 'sy.ws.presets'
const AUTO_KEY = 'sy.ws.autoReview'
let all: Record<string, TaskPresets> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
})()
const listeners = new Set<() => void>()
let version = 0

function changed(): void {
  version++
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // (Only the arrangement.)
  }
  listeners.forEach((f) => f())
}

export function presetOf(taskId: string): Preset | null {
  return all[taskId]?.current ?? null
}

export function usePreset(taskId: string): Preset | null {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  return presetOf(taskId)
}

/** Moving a task to Review switches its workspace to the Review layout (unless turned off). */
export function autoReview(): boolean {
  return localStorage.getItem(AUTO_KEY) !== 'off'
}
export function setAutoReview(on: boolean): void {
  localStorage.setItem(AUTO_KEY, on ? 'on' : 'off')
  changed()
}

/** What a preset is built from: what the task has open, and can show. */
export interface PresetContext {
  /** The first changed file (Review shows its diff). */
  firstDiff: string | null
  /** Its terminals' tabs ("shell:…"). */
  shells: TabId[]
  /** Its tests have run (their output is a tab). */
  tests: boolean
  /** A new terminal for Debug, when it has none (its tab id). */
  newShell: () => TabId
}

/** A preset's arrangement, made fresh. */
export function buildPreset(p: Preset, ctx: PresetContext): Slot {
  let n = 1
  const g = (tabs: TabId[], a?: TabId): LayoutNode => ({ g: `g${n++}`, tabs, a: a ?? tabs[0] ?? null })
  let root: LayoutNode
  let open: Slot['open']
  if (p === 'build') {
    root = { d: 'row', c: [g(['agent', ...ctx.shells], 'agent'), g(['preview'])], z: [0.58, 0.42] }
    open = { L: 'task', R: null }
  } else if (p === 'review') {
    root = { d: 'row', c: [g(ctx.firstDiff ? [`diff:${ctx.firstDiff}`] : ['timeline']), g(['agent'])], z: [0.64, 0.36] }
    open = { L: 'changes', R: null }
  } else {
    const terms = ctx.shells.length ? ctx.shells : [ctx.newShell()]
    root = { d: 'col', c: [g(['agent']), g([...terms, ...(ctx.tests ? ['tests'] : [])])], z: [0.55, 0.45] }
    open = { L: 'explorer', R: null }
  }
  const layout = clean({ root, focus: 'g1', max: null, n })
  return { layout, open }
}

/**
 * Switches a task's workspace to a preset: what you have now is kept as the current preset's (so coming
 * back to it brings your changes); the preset's own arrangement - as you left it, or made fresh.
 */
export function applyPreset(taskId: string, p: Preset, ctx: PresetContext, fresh = false): void {
  const t = (all[taskId] ??= { current: null, slots: {} })
  const bars = getBars()
  if (t.current) t.slots[t.current] = { layout: getLayout(taskId), open: { ...bars.open } }
  let slot = fresh ? undefined : t.slots[p]
  // (Terminals that have gone since: their tabs go, the rest stays.)
  if (slot) {
    const alive = new Set(ctx.shells)
    const L = structuredClone(slot.layout)
    for (const gr of groupsOf(L.root)) gr.tabs = gr.tabs.filter((id) => !id.startsWith('shell:') || alive.has(id))
    slot = { ...slot, layout: clean(L) }
    if (!groupsOf(slot.layout.root).some((gr) => gr.tabs.length)) slot = undefined
  }
  slot ??= buildPreset(p, ctx)
  t.current = p
  t.slots[p] = slot
  setLayout(taskId, () => slot!.layout)
  // (Its side panel on whichever side you keep that view.)
  setBars((b) => {
    const open = { ...b.open }
    for (const side of ['L', 'R'] as const) {
      const v = slot!.open[side]
      const at = v ? b.views.find((x) => x[0] === v)?.[1] : null
      if (v && at) open[at] = v
      else if (!v && side === 'R') open.R = null
    }
    return { ...b, open }
  })
  changed()
}

/** A task that's gone: its presets go too. */
export function forgetPresets(taskId: string): void {
  if (!all[taskId]) return
  const { [taskId]: _gone, ...rest } = all
  all = rest
  changed()
}

/** Mounted once (App): a task moved to Review gets the Review layout (the next time its workspace shows, if it isn't open). */
export function useAutoReviewLayout(): void {
  const cols = useAppSelector((s) => s.tasks.map((t) => `${t.id}:${t.col}`).join('|'))
  const prev = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    const now = new Map(cols.split('|').filter(Boolean).map((x) => x.split(':') as [string, string]))
    const before = prev.current
    prev.current = now
    if (!before || !autoReview()) return
    for (const [id, col] of now) if (col === 'review' && before.get(id) && before.get(id) !== 'review') requestWorkspace('layout', id, { preset: 'review' })
  }, [cols])
}
