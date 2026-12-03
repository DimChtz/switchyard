import { describe, expect, it, vi } from 'vitest'
import { closeSplit, openToSide, setTaskSplit, workspacePanes, type TaskSplit } from './taskSplit'
import type { AppState } from '../store/types'

const tasks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'z', archivedAt: 1 }] as unknown as AppState['tasks']
const pair = (ids: [string, string], last: 0 | 1 = 1): TaskSplit => ({ ids, ratio: 0.5, last })

describe('workspacePanes', () => {
  it('shows the open task alone without a pair', () => {
    expect(workspacePanes(null, 'a', tasks)).toEqual({ ids: ['a'], split: null })
  })

  it('shows the pair the open task is in, focusing its side', () => {
    expect(workspacePanes(pair(['a', 'b'], 1), 'a', tasks)).toEqual({ ids: ['a', 'b'], split: pair(['a', 'b'], 0) })
  })

  it('puts a task opened from outside the pair in place of the one focused last', () => {
    expect(workspacePanes(pair(['a', 'b'], 0), 'c', tasks).ids).toEqual(['c', 'b'])
    expect(workspacePanes(pair(['a', 'b'], 1), 'c', tasks).ids).toEqual(['a', 'c'])
  })

  it('falls back to one task when the other is gone or archived', () => {
    expect(workspacePanes(pair(['a', 'z']), 'a', tasks)).toEqual({ ids: ['a'], split: null })
    expect(workspacePanes(pair(['a', 'gone']), 'a', tasks)).toEqual({ ids: ['a'], split: null })
  })
})

describe('openToSide', () => {
  const state = (taskId: string | null, view = 'workspace'): AppState => ({ view, taskId, tasks }) as unknown as AppState
  // (The pair as remembered, read through the store's own setter.)
  const current = (): TaskSplit | null => {
    let s: TaskSplit | null = null
    setTaskSplit((v) => (s = v))
    return s
  }

  it('opens beside the open task, on the other side by default, and focuses it', () => {
    closeSplit()
    const dispatch = vi.fn()
    expect(openToSide(state('a'), 'b', dispatch)).toBe(true)
    expect(current()?.ids).toEqual(['a', 'b'])
    expect(dispatch).toHaveBeenCalledWith({ type: 'OPEN_TASK', taskId: 'b' })
  })

  it('opens on the side it was dropped on', () => {
    closeSplit()
    openToSide(state('a'), 'b', vi.fn(), 0)
    expect(current()?.ids).toEqual(['b', 'a'])
  })

  it('replaces the other side of a pair the open task is in', () => {
    closeSplit()
    openToSide(state('a'), 'b', vi.fn())
    openToSide(state('a'), 'c', vi.fn())
    expect(current()?.ids).toEqual(['a', 'c'])
  })

  it('does nothing without a task open, or for the open task itself', () => {
    closeSplit()
    expect(openToSide(state(null), 'b', vi.fn())).toBe(false)
    expect(openToSide(state('a', 'board'), 'b', vi.fn())).toBe(false)
    expect(openToSide(state('a'), 'a', vi.fn())).toBe(false)
    expect(current()).toBeNull()
  })
})
