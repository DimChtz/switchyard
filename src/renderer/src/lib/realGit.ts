import { useEffect, useState, useSyncExternalStore } from 'react'
import type { DiffStat, Project, Task } from '@shared/types'
import type { WorktreeRow } from './derive'
import { checkoutsOf, inProject } from './multiRepo'
import { baseOf } from './stack'

export function useRealWorktrees(projects: Project[], tasks: Task[], refreshKey: number): { data: WorktreeRow[]; loading: boolean } {
  const [data, setData] = useState<WorktreeRow[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const gitProjects = projects.filter((p) => p.repoPath)
    if (gitProjects.length === 0) {
      setData([])
      return
    }

    let cancelled = false
    setLoading(true)

    Promise.all(
      gitProjects.map(async (project) => {
        try {
          const [info, worktrees] = await Promise.all([
            window.api.git.repoInfo(project.repoPath),
            window.api.git.listWorktrees(project.repoPath)
          ])
          const nonMain = worktrees.filter((w) => !w.isMain)
          const withStatus = await Promise.all(
            nonMain.map(async (w) => {
              // A task in several repositories has a worktree of this one too.
              const task = tasks.find((t) => inProject(t, project.id) && t.branch === w.branch && t.col !== 'done')
              // (A task building on another compares with that one's branch.)
              const base = task?.buildsOn ? baseOf(task, project) : (project.defaultBranch ?? info.defaultBranch)
              const status = await window.api.git.worktreeStatus(w.path, base).catch(() => ({
                ahead: 0,
                behind: 0,
                dirty: 0,
                lastCommitAt: 0
              }))
              const result: WorktreeRow = {
                id: `${project.id}:${w.path}`,
                projectId: project.id,
                branch: w.branch || w.headSha.slice(0, 7),
                path: w.path,
                taskId: task?.id ?? null,
                ahead: status.ahead,
                behind: status.behind,
                dirty: status.dirty,
                lastActivityAt: task?.lastActivityAt ?? (status.lastCommitAt || Date.now()),
                lastCommitAt: status.lastCommitAt,
                base
              }
              return result
            })
          )
          return withStatus
        } catch {
          return [] as WorktreeRow[]
        }
      })
    ).then((groups) => {
      if (!cancelled) {
        setData(groups.flat())
        setLoading(false)
      }
    })

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, refreshKey])

  return { data, loading }
}

// The tasks' added/deleted/changed-file counts, read once and shared: every sidebar row, board card
// and Task view of a task reads the same entry, so a task is diffed once per change however many
// places show it (and at most a few git diffs run at a time).

/** How many `git diff` reads may run at once. */
const MAX_RUNNING = 4
/** While an agent is working its counts are read again this often (and on its activity, at most every 10s). */
const WORKING_EVERY = 30_000

interface StatEntry {
  /** What the counts were read for (its checkouts, bases, activity, the working tick). */
  key: string
  stat?: DiffStat
}
const stats = new Map<string, StatEntry>()
const statListeners = new Set<() => void>()
let statVersion = 0
const queue: (() => Promise<void>)[] = []
let running = 0

function statsChanged(): void {
  statVersion++
  statListeners.forEach((f) => f())
}

function pump(): void {
  while (running < MAX_RUNNING && queue.length) {
    const job = queue.shift()!
    running++
    job().finally(() => {
      running--
      pump()
    })
  }
}

/** The task's checkouts with their bases - what its counts are of. */
function checkoutKey(t: Task, projects: Project[]): string {
  return checkoutsOf(t, projects)
    .filter((c) => c.path)
    .map((c) => `${c.path}@${baseOf(t, c.project)}`)
    .join(',')
}

/** What a task's counts depend on: its checkouts and bases, its latest activity (10s steps), and - working - the tick. */
export function diffStatKey(t: Task, projects: Project[], tick: number): string {
  return `${checkoutKey(t, projects)}|${Math.floor((t.lastActivityAt ?? 0) / 10_000)}|${t.st === 'working' ? tick : ''}`
}

/** Reads a task's counts unless they were read (or are being read) for the same key. */
export function requestDiffStat(t: Task, projects: Project[], key: string): void {
  const e = stats.get(t.id)
  if (e?.key === key) return
  // (The old counts stay shown until the new ones are in.)
  stats.set(t.id, { key, stat: e?.stat })
  const checkouts = checkoutsOf(t, projects).filter((c) => c.path)
  queue.push(async () => {
    if (stats.get(t.id)?.key !== key) return // asked again since: that read counts
    try {
      // A task in several repositories: the totals of all of them.
      const all = await Promise.all(checkouts.map((c) => window.api.git.diffStat(c.path!, baseOf(t, c.project))))
      const cur = stats.get(t.id)
      if (!all.length || cur?.key !== key) return
      cur.stat = all.reduce((a, b) => ({ files: a.files + b.files, added: a.added + b.added, deleted: a.deleted + b.deleted }))
      statsChanged()
    } catch {
      // (Keeps the counts it had.)
    }
  })
  pump()
}

export function diffStatOf(taskId: string): DiffStat | undefined {
  return stats.get(taskId)?.stat
}

// One timer for everyone: it ticks while any shown task's agent is working.
let tick = 0
let tickTimer: ReturnType<typeof setInterval> | null = null
let workingViewers = 0
function watchWorking(on: boolean): () => void {
  if (!on) return () => {}
  if (workingViewers++ === 0)
    tickTimer = setInterval(() => {
      tick++
      statsChanged()
    }, WORKING_EVERY)
  return () => {
    if (--workingViewers === 0 && tickTimer) {
      clearInterval(tickTimer)
      tickTimer = null
    }
  }
}

/**
 * Real added/deleted/changed-file counts for the active tasks backed by a real repo and worktree, keyed
 * by task id - read again as their agents work, and shared with every other place showing them.
 */
export function useRealDiffStats(tasks: Task[], projects: Project[]): Record<string, DiffStat> {
  useSyncExternalStore(
    (cb) => {
      statListeners.add(cb)
      return () => statListeners.delete(cb)
    },
    () => statVersion
  )
  const real = tasks.filter((t) => t.worktreePath && t.col !== 'done' && projects.find((p) => p.id === t.projectId)?.repoPath)
  const working = real.some((t) => t.st === 'working')
  useEffect(() => watchWorking(working), [working])
  const keys = real.map((t) => [t, diffStatKey(t, projects, tick)] as const)
  const sig = keys.map(([t, k]) => `${t.id}=${k}`).join('|')
  useEffect(() => {
    for (const [t, k] of keys) requestDiffStat(t, projects, k)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  const out: Record<string, DiffStat> = {}
  for (const t of real) {
    const st = diffStatOf(t.id)
    if (st) out[t.id] = st
  }
  return out
}
