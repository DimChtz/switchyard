import type { RepeatRule } from './types'

/**
 * When a repeating task comes round: every day, every weekday (Monday to Friday), every week on a day,
 * or every month on a date - at a time of day, in this computer's time zone.
 */

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function at(date: Date, time: string): number {
  const [h, m] = time.split(':').map((x) => Number(x) || 0)
  const d = new Date(date)
  d.setHours(h, m, 0, 0)
  return d.getTime()
}

function onDay(rule: Pick<RepeatRule, 'every' | 'day'>, d: Date): boolean {
  switch (rule.every) {
    case 'day':
      return true
    case 'weekday':
      return d.getDay() >= 1 && d.getDay() <= 5
    case 'week':
      return d.getDay() === rule.day
    case 'month':
      return d.getDate() === rule.day
  }
}

/** The latest time it was due at or before `now` (in the last 40 days), or null. */
export function lastSlot(rule: Pick<RepeatRule, 'every' | 'day' | 'time'>, now: number): number | null {
  const d = new Date(now)
  for (let i = 0; i <= 40; i++) {
    if (onDay(rule, d)) {
      const t = at(d, rule.time)
      if (t <= now) return t
    }
    d.setDate(d.getDate() - 1)
  }
  return null
}

/** The next time it's due after `now` (in the next 40 days), or null. */
export function nextSlot(rule: Pick<RepeatRule, 'every' | 'day' | 'time'>, now: number): number | null {
  const d = new Date(now)
  for (let i = 0; i <= 40; i++) {
    if (onDay(rule, d)) {
      const t = at(d, rule.time)
      if (t > now) return t
    }
    d.setDate(d.getDate() + 1)
  }
  return null
}

/**
 * Whether it's due now: a time it was due has passed since it last ran (or was made). Times missed
 * while Switchyard was closed come to one run, not one each.
 */
export function isDue(rule: RepeatRule, now: number): boolean {
  if (rule.paused) return false
  const slot = lastSlot(rule, now)
  return slot !== null && slot > Math.max(rule.lastRun ?? 0, rule.createdAt)
}

/** "Every weekday at 09:00", "Every week on Monday at 08:30", "Every month on the 1st at 07:00". */
export function describeRepeat(rule: Pick<RepeatRule, 'every' | 'day' | 'time'>): string {
  switch (rule.every) {
    case 'day':
      return `Every day at ${rule.time}`
    case 'weekday':
      return `Every weekday at ${rule.time}`
    case 'week':
      return `Every ${WEEKDAYS[rule.day] ?? 'Monday'} at ${rule.time}`
    case 'month':
      return `Every month on the ${ordinal(rule.day)} at ${rule.time}`
  }
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${s}`
}
