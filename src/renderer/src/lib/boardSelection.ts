import { useSyncExternalStore } from 'react'

/**
 * Cards picked on the board, to act on together: Ctrl/⌘+click adds or drops one, Shift+click takes the
 * cards between, Ctrl/⌘+A all of them; Escape or a plain click lets go. Not saved - it's for the moment.
 */
let selected: ReadonlySet<string> = new Set()
let anchor: string | null = null
const subs = new Set<() => void>()

function set(next: Set<string>, at: string | null = anchor): void {
  selected = next
  anchor = at
  subs.forEach((f) => f())
}

function subscribe(f: () => void): () => void {
  subs.add(f)
  return () => {
    subs.delete(f)
  }
}

export function useSelection(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => selected)
}

export function useIsSelected(id: string): boolean {
  return useSyncExternalStore(subscribe, () => selected.has(id))
}

export function selection(): ReadonlySet<string> {
  return selected
}

/** Ctrl/⌘+click: in or out. The card that had the focus counts as picked already. */
export function toggleSelect(id: string, focused: string | null): void {
  const next = new Set(selected)
  if (!next.size && focused && focused !== id) next.add(focused)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  set(next, id)
}

/** Shift+click: every card from the last one picked (or the focused one) to this, in the order shown. */
export function selectRange(id: string, focused: string | null, order: string[]): void {
  const from = anchor ?? focused
  const a = from ? order.indexOf(from) : -1
  const b = order.indexOf(id)
  if (a < 0 || b < 0) return toggleSelect(id, focused)
  const next = new Set(selected)
  for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x)
  set(next, from)
}

export function selectAll(ids: string[]): void {
  set(new Set(ids), ids[0] ?? null)
}

export function clearSelection(): void {
  if (selected.size || anchor) set(new Set(), null)
}

/** What a drag of several picked cards carries: their ids, as JSON. */
export const DRAG_TASKS = 'application/x-switchyard-tasks'

/** A small "3 tasks" label under the pointer while they're dragged. */
export function dragLabel(dt: DataTransfer, text: string): void {
  const el = document.createElement('div')
  el.textContent = text
  el.style.cssText =
    'position:fixed;top:-100px;left:-100px;padding:6px 12px;border-radius:8px;background:var(--bg-menu);border:1px solid var(--c-blue);color:var(--t1);font:600 12px var(--font-ui);white-space:nowrap'
  document.body.appendChild(el)
  dt.setDragImage(el, 12, 12)
  setTimeout(() => el.remove(), 0)
}
