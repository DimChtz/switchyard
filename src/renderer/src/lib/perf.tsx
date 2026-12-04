import React, { Profiler, useEffect, useState } from 'react'

/**
 * Development-only measuring: how often the app's areas render and how long that takes (React's
 * Profiler), how often the components shown many times render (useRenderCount), and - from the preload -
 * the calls to the main process. `__syPerf()` in the DevTools console prints it all; Ctrl+Alt+Shift+P
 * shows a live overlay. In a packaged build none of it runs.
 */

const DEV = import.meta.env.DEV
const areas = new Map<string, { n: number; ms: number }>()
const counts = new Map<string, number>()
let since = performance.now()

function onRender(id: string, _phase: string, actual: number): void {
  const a = areas.get(id) ?? { n: 0, ms: 0 }
  a.n++
  a.ms += actual
  areas.set(id, a)
}

/** An area of the app whose renders are counted and timed (in development). */
export function PerfArea({ id, children }: { id: string; children: React.ReactNode }): React.JSX.Element {
  if (!DEV) return <>{children}</>
  return (
    <Profiler id={id} onRender={onRender}>
      {children}
    </Profiler>
  )
}

/** Counts this component's renders under `name` (in development) - for what's shown many times. */
export function useRenderCount(name: string): void {
  if (DEV) counts.set(name, (counts.get(name) ?? 0) + 1)
}

export interface PerfReport {
  seconds: number
  areas: { id: string; renders: number; ms: number }[]
  components: { name: string; renders: number }[]
  ipc: { channel: string; n: number; ms: number; max: number }[]
}

export function perfReport(): PerfReport {
  const round = (n: number): number => Math.round(n * 10) / 10
  return {
    seconds: round((performance.now() - since) / 1000),
    areas: [...areas].map(([id, a]) => ({ id, renders: a.n, ms: round(a.ms) })).sort((x, y) => y.ms - x.ms),
    components: [...counts].map(([name, renders]) => ({ name, renders })).sort((x, y) => y.renders - x.renders),
    ipc: (window.api.perf?.ipcStats() ?? []).slice(0, 15).map((s) => ({ ...s, ms: round(s.ms), max: round(s.max) }))
  }
}

export function resetPerf(): void {
  areas.clear()
  counts.clear()
  window.api.perf?.resetIpc()
  since = performance.now()
}

if (DEV && typeof window !== 'undefined') {
  const w = window as unknown as { __syPerf: () => PerfReport; __syPerfReset: () => void }
  w.__syPerf = () => {
    const r = perfReport()
    console.log(`[perf] last ${r.seconds}s`)
    console.table(r.areas)
    console.table(r.components)
    console.table(r.ipc)
    return r
  }
  w.__syPerfReset = resetPerf
}

/** The live overlay (development; Ctrl+Alt+Shift+P). */
export function PerfOverlay(): React.JSX.Element | null {
  const [on, setOn] = useState(false)
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!DEV) return
    const key = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.altKey && e.shiftKey && e.code === 'KeyP') {
        e.preventDefault()
        setOn((v) => !v)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [on])
  if (!DEV || !on) return null
  const r = perfReport()
  const cell: React.CSSProperties = { padding: '1px 6px', whiteSpace: 'nowrap' }
  return (
    <div style={{ position: 'fixed', right: 12, bottom: 36, zIndex: 3000, width: 380, maxHeight: '60vh', overflow: 'auto', background: 'var(--bg-menu)', border: '1px solid var(--bd-4)', borderRadius: 10, boxShadow: '0 12px 32px color-mix(in srgb, var(--sh) 50%, transparent)', font: '11px var(--font-mono)', color: 'var(--t2)', padding: 10 }}>
      <div style={{ display: 'flex', marginBottom: 6, color: 'var(--t1)' }}>
        <span style={{ flex: 1 }}>Renders · last {r.seconds}s</span>
        <span onClick={resetPerf} style={{ color: 'var(--c-blue)', cursor: 'pointer' }}>
          reset
        </span>
      </div>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <tbody>
          {r.areas.map((a) => (
            <tr key={a.id}>
              <td style={cell}>{a.id}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{a.renders}×</td>
              <td style={{ ...cell, textAlign: 'right' }}>{a.ms}ms</td>
            </tr>
          ))}
          {r.components.map((c) => (
            <tr key={c.name} style={{ color: 'var(--t3)' }}>
              <td style={cell}>· {c.name}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{c.renders}×</td>
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ margin: '8px 0 4px', color: 'var(--t1)' }}>Main-process calls</div>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <tbody>
          {r.ipc.map((c) => (
            <tr key={c.channel}>
              <td style={{ ...cell, maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.channel}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{c.n}×</td>
              <td style={{ ...cell, textAlign: 'right' }}>max {c.max}ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
