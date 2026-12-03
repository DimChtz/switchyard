import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiffStat, Project, Task } from '@shared/types'
import { diffStatKey, diffStatOf, requestDiffStat } from './realGit'

const project = { id: 'p', name: 'p', repoPath: '/repo', defaultBranch: 'main' } as Project
const task = (id: string, more: Partial<Task> = {}): Task => ({ id, projectId: 'p', worktreePath: `/wt/${id}`, col: 'progress', st: 'working', lastActivityAt: 0, ...more }) as Task

/** A diffStat whose answers come when the test lets them. */
function gitStub(): { calls: string[]; resolveAll: () => Promise<void> } {
  const calls: string[] = []
  const waiting: (() => void)[] = []
  const diffStat = vi.fn((path: string): Promise<DiffStat> => {
    calls.push(path)
    return new Promise((r) => waiting.push(() => r({ files: 1, added: 3, deleted: 1 })))
  })
  ;(globalThis as unknown as { window: unknown }).window = { api: { git: { diffStat } } }
  return {
    calls,
    resolveAll: async () => {
      // Answers let new reads start (the queue), and those answer too.
      for (let i = 0; i < 10 && waiting.length; i++) {
        waiting.splice(0).forEach((f) => f())
        await new Promise((r) => setTimeout(r, 0))
      }
    }
  }
}

describe('shared diff stats', () => {
  let git: ReturnType<typeof gitStub>
  beforeEach(() => {
    git = gitStub()
  })

  it('reads a task once for the same key, however many places ask', async () => {
    const t = task('a1')
    const key = diffStatKey(t, [project], 0)
    requestDiffStat(t, [project], key)
    requestDiffStat(t, [project], key)
    requestDiffStat(t, [project], key)
    await git.resolveAll()
    expect(git.calls).toEqual(['/wt/a1'])
    expect(diffStatOf('a1')).toEqual({ files: 1, added: 3, deleted: 1 })
  })

  it('reads again when the key changes (activity, the working tick), keeping the old counts meanwhile', async () => {
    const t = task('a2')
    requestDiffStat(t, [project], diffStatKey(t, [project], 0))
    await git.resolveAll()
    requestDiffStat(t, [project], diffStatKey(t, [project], 1))
    expect(diffStatOf('a2')).toEqual({ files: 1, added: 3, deleted: 1 })
    await git.resolveAll()
    expect(git.calls).toEqual(['/wt/a2', '/wt/a2'])
  })

  it('ticks only for a working agent; activity moves the key in 10s steps', () => {
    expect(diffStatKey(task('x', { st: 'paused' }), [project], 0)).toBe(diffStatKey(task('x', { st: 'paused' }), [project], 5))
    expect(diffStatKey(task('x'), [project], 0)).not.toBe(diffStatKey(task('x'), [project], 1))
    expect(diffStatKey(task('x', { lastActivityAt: 1_000 }), [project], 0)).toBe(diffStatKey(task('x', { lastActivityAt: 9_000 }), [project], 0))
    expect(diffStatKey(task('x', { lastActivityAt: 1_000 }), [project], 0)).not.toBe(diffStatKey(task('x', { lastActivityAt: 11_000 }), [project], 0))
  })

  it('runs at most four reads at once', async () => {
    const ts = Array.from({ length: 7 }, (_, i) => task(`q${i}`))
    for (const t of ts) requestDiffStat(t, [project], diffStatKey(t, [project], 0))
    expect(git.calls).toHaveLength(4)
    await git.resolveAll()
    expect(git.calls).toHaveLength(7)
  })

  it('skips a queued read that was asked again since (only the newest runs)', async () => {
    const busy = Array.from({ length: 4 }, (_, i) => task(`b${i}`))
    for (const t of busy) requestDiffStat(t, [project], diffStatKey(t, [project], 0))
    const t = task('s1')
    requestDiffStat(t, [project], 'old')
    requestDiffStat(t, [project], 'new')
    await git.resolveAll()
    expect(git.calls.filter((c) => c === '/wt/s1')).toHaveLength(1)
  })
})
