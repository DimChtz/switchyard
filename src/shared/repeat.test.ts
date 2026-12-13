import { describe, expect, it } from 'vitest'
import { describeRepeat, isDue, lastSlot, nextSlot } from './repeat'
import type { RepeatRule } from './types'

// Wednesday 10 June 2026, 10:30 (local time).
const WED = new Date(2026, 5, 10, 10, 30).getTime()
const t = (d: number, h: number, m = 0): number => new Date(2026, 5, d, h, m).getTime()
const rule = (patch: Partial<RepeatRule>): RepeatRule => ({ id: 'r', projectId: 'p', title: 'x', desc: '', every: 'day', day: 1, time: '09:00', start: false, createdAt: t(1, 0), lastRun: null, ...patch })

describe('repeating tasks', () => {
  it('finds the last and next time - by day, weekday, week and month', () => {
    expect(lastSlot(rule({}), WED)).toBe(t(10, 9))
    expect(nextSlot(rule({}), WED)).toBe(t(11, 9))
    expect(nextSlot(rule({ every: 'weekday' }), t(12, 10))).toBe(t(15, 9)) // Friday → Monday
    expect(lastSlot(rule({ every: 'week', day: 1 }), WED)).toBe(t(8, 9)) // last Monday
    expect(nextSlot(rule({ every: 'week', day: 1 }), WED)).toBe(t(15, 9))
    expect(nextSlot(rule({ every: 'month', day: 1 }), WED)).toBe(new Date(2026, 6, 1, 9).getTime())
  })

  it('is due once a time has passed since it last ran - missed ones come to one run', () => {
    expect(isDue(rule({ lastRun: t(9, 9) }), WED)).toBe(true)
    expect(isDue(rule({ lastRun: t(10, 9) }), WED)).toBe(false)
    expect(isDue(rule({ lastRun: t(1, 9) }), WED)).toBe(true)
    // Not for a time before it was made, nor while paused.
    expect(isDue(rule({ createdAt: t(10, 10) }), WED)).toBe(false)
    expect(isDue(rule({ lastRun: t(9, 9), paused: true }), WED)).toBe(false)
  })

  it('says when, in words', () => {
    expect(describeRepeat(rule({ every: 'weekday' }))).toBe('Every weekday at 09:00')
    expect(describeRepeat(rule({ every: 'week', day: 1, time: '08:30' }))).toBe('Every Monday at 08:30')
    expect(describeRepeat(rule({ every: 'month', day: 2 }))).toBe('Every month on the 2nd at 09:00')
  })
})
