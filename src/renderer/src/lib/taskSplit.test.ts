import { describe, expect, it } from 'vitest'
import { workspacePanes, type TaskSplit } from './taskSplit'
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
