import { useEffect, useState, useSyncExternalStore } from 'react'
import { confirm } from '../../../components/ui'
import { errText } from '../../../lib/errors'
import { agentShort } from '../../../lib/derive'
import { costOf } from '@shared/usage'
import type { Checkpoint, Task } from '@shared/types'
import type { Action } from '../../../store/types'

/**
 * The task's timeline - a checkpoint of its files when the agent's session started and after each
 * turn - shared by the Timeline side bar (the list) and the tabs that show one turn.
 */

/** A turn's tab. */
export const turnTab = (id: string): string => `turn:${id}`

/** The checkpoint's name: "Turn 3", "Session started", "Rewound to turn 2". */
export function nameOf(c: Checkpoint, all: Checkpoint[]): string {
  if (c.kind === 'turn') return `Turn ${c.turn}`
  if (c.kind === 'start') return 'Session started'
  const to = all.find((x) => x.id === c.rewoundTo)
  if (to?.kind === 'rewind') return 'Undid a rewind'
  return `Rewound to ${to ? nameOf(to, all).replace(/^Turn/, 'turn').replace(/^Session started/, 'the start') : 'a checkpoint'}`
}

/** The task's checkpoints, oldest first (null while loading), kept up to date while `on`. */
export function useCheckpoints(taskId: string, on = true): Checkpoint[] | null {
  const [list, setList] = useState<Checkpoint[] | null>(null)
  useEffect(() => {
    if (!on) return
    let gone = false
    const load = (): void => {
      window.api.checkpoints
        .list(taskId)
        .then((l) => {
          remember(l)
          if (!gone) setList(l)
        })
        .catch(() => !gone && setList([]))
    }
    load()
    const off = window.api.checkpoints.onChanged((id) => id === taskId && load())
    return () => {
      gone = true
      off()
    }
  }, [taskId, on])
  return list
}

// --- the turns' names, for their tabs -----------------------------------------

const names = new Map<string, string>()
const nameListeners = new Set<() => void>()
let namesVersion = 0

function remember(list: Checkpoint[]): void {
  let changed = false
  for (const c of list) {
    const n = nameOf(c, list)
    if (names.get(c.id) !== n) {
      names.set(c.id, n)
      changed = true
    }
  }
  if (!changed) return
  namesVersion++
  nameListeners.forEach((f) => f())
}

/** A checkpoint's name by its id ("Turn 3"), once its task's timeline was read. */
export function useTurnNames(): (id: string) => string | undefined {
  useSyncExternalStore(
    (cb) => {
      nameListeners.add(cb)
      return () => nameListeners.delete(cb)
    },
    () => namesVersion
  )
  return (id) => names.get(id)
}

/** What a turn cost at API prices (null when its tokens aren't known). */
export function costOfCp(c: Checkpoint, prices: Parameters<typeof costOf>[2]): number | null {
  if (!c.tokens) return null
  let sum = 0
  for (const [model, t] of Object.entries(c.tokens)) sum += costOf(t, model, prices) ?? 0
  return sum
}

export const filesStat = (c: Checkpoint): { added: number; deleted: number } => ({
  added: c.files.reduce((n, f) => n + f.added, 0),
  deleted: c.files.reduce((n, f) => n + f.deleted, 0)
})

/** The checkpoint "Undo last turn" goes back to: the one before the newest, when the newest is a turn. */
export function beforeLastTurn(list: Checkpoint[] | null): { turn: Checkpoint; before: Checkpoint } | null {
  const last = list?.[list.length - 1]
  if (!list || last?.kind !== 'turn' || list.length < 2) return null
  return { turn: last, before: list[list.length - 2] }
}

// --- after a rewind: a message for the agent, to say so ---------------------

const tells = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

export function setTell(taskId: string, text: string | null): void {
  if (text === null) tells.delete(taskId)
  else tells.set(taskId, text)
  version++
  listeners.forEach((f) => f())
}

export function useTell(taskId: string): string | null {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  return tells.get(taskId) ?? null
}

// --- rewinding --------------------------------------------------------------

let rewinding = false

/** Puts the files back as they were at `c` (asked first); the new checkpoint's id, or null. */
export async function rewindTo(task: Task, c: Checkpoint, list: Checkpoint[], dispatch: (a: Action) => void): Promise<string | null> {
  if (rewinding) return null
  const agent = agentShort(task.agentKind) || 'the agent'
  const name = nameOf(c, list)
  const later = list.slice(list.indexOf(c) + 1).filter((x) => x.kind === 'turn')
  const ok = await confirm({
    title: c.kind === 'rewind' ? 'Undo the rewind?' : `Rewind the files to ${c.kind === 'start' ? 'the session’s start' : `after ${name.toLowerCase()}`}?`,
    body:
      c.kind === 'rewind'
        ? 'The files go back to how they were just before it.'
        : `${later.length ? `What ${agent} changed in ${later.length === 1 ? `turn ${later[0].turn}` : `turns ${later[0].turn}-${later[later.length - 1].turn}`} is undone` : 'The files go back'}. What’s there now is saved first, so you can undo this. Commits stay on the branch.`,
    confirmLabel: 'Rewind'
  })
  if (!ok) return null
  rewinding = true
  try {
    const r = await window.api.checkpoints.rewind(task.id, c.id)
    dispatch({
      type: 'TOAST',
      text: `${c.kind === 'rewind' ? 'Undid the rewind' : `Rewound to ${name.toLowerCase()}`} · ${r.restored} file${r.restored === 1 ? '' : 's'} restored${r.removed ? `, ${r.removed} removed` : ''}${r.headMoved.length ? ` · commits since stay on ${task.branch}` : ''}`,
      tone: 'done'
    })
    if (task.agentKind && c.kind !== 'rewind') setTell(task.id, `I rewound the files to how they were ${c.kind === 'start' ? 'when this session started' : `after ${name.toLowerCase()}`} - your changes since are gone. `)
    return r.checkpoint.id
  } catch (err) {
    dispatch({ type: 'TOAST', text: `Could not rewind: ${errText(err)}` })
    return null
  } finally {
    rewinding = false
  }
}
