import { useSyncExternalStore } from 'react'

// The main sidebar collapsed to its icon rail (⌘B), remembered on this machine.
const KEY = 'sy.sbMini'
const listeners = new Set<() => void>()
let mini = ((): boolean => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
})()

export function toggleSidebar(): void {
  mini = !mini
  try {
    localStorage.setItem(KEY, mini ? '1' : '0')
  } catch {
    // (Not remembered, then.)
  }
  listeners.forEach((f) => f())
}

export function useSidebarMini(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => mini
  )
}

// Its width (drag its edge), remembered on this machine too.
const WIDTH_KEY = 'sy.sbWidth'
export const SIDEBAR_WIDTH = 248
export const SIDEBAR_MIN = 200
export const SIDEBAR_MAX = 480
let width = ((): number => {
  try {
    const n = Number(localStorage.getItem(WIDTH_KEY))
    return n >= SIDEBAR_MIN && n <= SIDEBAR_MAX ? n : SIDEBAR_WIDTH
  } catch {
    return SIDEBAR_WIDTH
  }
})()

export function setSidebarWidth(w: number, save = true): void {
  width = Math.round(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, w)))
  if (save) {
    try {
      localStorage.setItem(WIDTH_KEY, String(width))
    } catch {
      // (Not remembered, then.)
    }
  }
  listeners.forEach((f) => f())
}

export function useSidebarWidth(): number {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => width
  )
}

/**
 * Dragging its edge: wider or narrower as the mouse goes (kept between SIDEBAR_MIN and SIDEBAR_MAX) -
 * and dragged well past its narrowest, it folds to its icon rail (as ⌘B). Saved when let go.
 */
export function dragSidebarEdge(e: { clientX: number; preventDefault: () => void }): void {
  e.preventDefault()
  const x0 = e.clientX
  const w0 = width
  let folded = false
  const move = (ev: MouseEvent): void => {
    const raw = w0 + ev.clientX - x0
    if (raw < SIDEBAR_MIN - 80) {
      if (!folded) {
        folded = true
        toggleSidebar()
      }
      return
    }
    setSidebarWidth(raw, false)
  }
  const up = (): void => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    if (!folded) setSidebarWidth(width)
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}
