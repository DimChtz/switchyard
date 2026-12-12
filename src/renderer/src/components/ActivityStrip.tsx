import React from 'react'
import { segmentsOf, span, summarize, useStatusHistory, type Segment } from '../lib/statusHistory'
import { statusColor } from '../lib/status'
import { useTicker } from '../lib/ticker'
import { useAppSelector } from '../store/AppStore'

export const STRIP_HOURS = 4

const colorOf = (st: Segment['st']): string => (st === 'working' || st === 'waiting' || st === 'failed' ? statusColor(st) : 'transparent')
const clockOf = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** A task's last few hours as a thin bar: green while its agent worked, amber while it waited for you, red failed. */
export function ActivityStrip({ taskId, height = 3, hours = STRIP_HOURS, always = false }: { taskId: string; height?: number; hours?: number; always?: boolean }): React.JSX.Element | null {
  const on = useAppSelector((s) => s.prefs.activityStrips !== false)
  const list = useStatusHistory(taskId)
  // (Moves along once a minute.)
  const tick = useTicker(60_000, on && !!list?.length)
  if (!on && !always) return null
  void tick
  const to = Date.now()
  const from = to - hours * 3600_000
  const segs = segmentsOf(list, from, to)
  if (!summarize(segs).any && !always) return null
  const w = to - from
  return (
    <span style={{ position: 'relative', display: 'block', height, borderRadius: height, background: 'color-mix(in srgb, var(--ov) 6%, transparent)', overflow: 'hidden', flex: 'none' }}>
      {segs.map((s, i) =>
        colorOf(s.st) === 'transparent' ? null : (
          <span key={i} style={{ position: 'absolute', top: 0, bottom: 0, left: `${((s.from - from) / w) * 100}%`, width: `max(1.5px, ${((s.to - s.from) / w) * 100}%)`, background: colorOf(s.st), opacity: s.st === 'working' ? 0.85 : 1 }} />
        )
      )}
    </span>
  )
}

/** The strip's numbers, for a tooltip or the hover card: worked, waited for you, the longest wait. */
export function ActivitySummary({ taskId, hours = STRIP_HOURS }: { taskId: string; hours?: number }): React.JSX.Element | null {
  const list = useStatusHistory(taskId)
  const to = Date.now()
  const segs = segmentsOf(list, to - hours * 3600_000, to)
  const sum = summarize(segs)
  if (!sum.any) return null
  return (
    <span style={{ color: 'var(--t2)' }}>
      worked <span style={{ color: 'var(--c-green)' }}>{span(sum.worked)}</span>
      {sum.waited ? (
        <>
          {' '}
          · waited for you <span style={{ color: 'var(--c-amber)' }}>{span(sum.waited)}</span>
          {sum.longestWait && sum.longestWait.to - sum.longestWait.from >= 60_000 ? <span style={{ color: 'var(--t3)' }}> (longest {span(sum.longestWait.to - sum.longestWait.from)} at {clockOf(sum.longestWait.from)})</span> : null}
        </>
      ) : null}
      <span style={{ color: 'var(--t4)' }}> · last {hours}h</span>
    </span>
  )
}

/** Whether the task's strip shows (on, and its agent did something in the window) - for the space around it. */
export function useActivityShown(taskId: string, hours = STRIP_HOURS): boolean {
  const on = useAppSelector((s) => s.prefs.activityStrips !== false)
  const list = useStatusHistory(taskId)
  const tick = useTicker(60_000, on && !!list?.length)
  void tick
  if (!on) return false
  const to = Date.now()
  return summarize(segmentsOf(list, to - hours * 3600_000, to)).any
}
