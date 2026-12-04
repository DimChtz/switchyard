import { useEffect, useSyncExternalStore } from 'react'

/**
 * Shared timers: everything that refreshes every N ms shares one interval per N, and none run while
 * the window is hidden (minimized, or behind other windows' full screen) - coming back counts as a tick,
 * so what's shown catches up at once.
 */

interface Clock {
  n: number
  timer: ReturnType<typeof setInterval> | null
  users: number
  listeners: Set<() => void>
}

const clocks = new Map<number, Clock>()
const hidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden'

function clock(ms: number): Clock {
  let c = clocks.get(ms)
  if (!c) clocks.set(ms, (c = { n: 0, timer: null, users: 0, listeners: new Set() }))
  return c
}

function tick(c: Clock): void {
  c.n++
  c.listeners.forEach((f) => f())
}

function sync(ms: number, c: Clock): void {
  const run = c.users > 0 && !hidden()
  if (run && !c.timer) c.timer = setInterval(() => tick(c), ms)
  else if (!run && c.timer) {
    clearInterval(c.timer)
    c.timer = null
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    for (const [ms, c] of clocks) {
      sync(ms, c)
      if (!hidden() && c.users > 0) tick(c)
    }
  })
}

/** Starts using the `ms` clock (while `on`); returns the stop. */
export function useClock(ms: number, on = true): void {
  useEffect(() => {
    if (!on) return
    const c = clock(ms)
    c.users++
    sync(ms, c)
    return () => {
      c.users--
      sync(ms, c)
    }
  }, [ms, on])
}

/** The `ms` clock's count - re-renders on each tick while `on` (the count is shared: equal for everyone). */
export function useTicker(ms: number, on = true): number {
  useClock(ms, on)
  const c = clock(ms)
  return useSyncExternalStore(
    (cb) => {
      c.listeners.add(cb)
      return () => c.listeners.delete(cb)
    },
    () => (on ? c.n : 0)
  )
}

/** Runs `fn` on each tick of the `ms` clock while `on` (not when the window is hidden). */
export function useEvery(ms: number, fn: () => void, on = true): void {
  const n = useTicker(ms, on)
  useEffect(() => {
    if (on && n > 0) fn()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n])
}

/** For tests: how many intervals are running. */
export function runningClocks(): number {
  return [...clocks.values()].filter((c) => c.timer).length
}

/**
 * setInterval on the shared clocks (outside a hook's render - inside effects): `fn` runs every `ms`
 * while the window shows, once more when it comes back. Returns the stop.
 */
export function every(ms: number, fn: () => void): () => void {
  const c = clock(ms)
  c.users++
  c.listeners.add(fn)
  sync(ms, c)
  return () => {
    c.listeners.delete(fn)
    c.users--
    sync(ms, c)
  }
}
