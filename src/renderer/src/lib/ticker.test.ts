import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { every, runningClocks } from './ticker'

describe('shared clocks', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('runs one interval per period, however many use it', () => {
    const a = vi.fn()
    const b = vi.fn()
    const stopA = every(5000, a)
    const stopB = every(5000, b)
    expect(runningClocks()).toBe(1)
    vi.advanceTimersByTime(10_000)
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(2)
    stopA()
    stopB()
  })

  it('stops the interval when the last user stops', () => {
    const a = vi.fn()
    const stop = every(7000, a)
    expect(runningClocks()).toBe(1)
    stop()
    expect(runningClocks()).toBe(0)
    vi.advanceTimersByTime(20_000)
    expect(a).not.toHaveBeenCalled()
  })

  it('keeps separate periods apart', () => {
    const fast = vi.fn()
    const slow = vi.fn()
    const s1 = every(1000, fast)
    const s2 = every(3000, slow)
    vi.advanceTimersByTime(3000)
    expect(fast).toHaveBeenCalledTimes(3)
    expect(slow).toHaveBeenCalledTimes(1)
    s1()
    s2()
  })
})
