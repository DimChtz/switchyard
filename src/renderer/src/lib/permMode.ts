import { useEffect, useState } from 'react'
import type { PermMode, Task } from '@shared/types'
import type { Action } from '../store/types'
import { agentSessionId } from './agentControl'

/**
 * Claude Code's permission mode - Manual (asks before edits and commands), Accept edits, Plan, Auto -
 * as its status line shows it ("⏵⏵ accept edits on"), and changed the way Claude Code changes it:
 * Shift+Tab, one mode on at a time, until the one asked for shows. Not running: it starts in it.
 */

export const PERM_MODES: { mode: PermMode; label: string; desc: string }[] = [
  { mode: 'default', label: 'Manual', desc: 'asks before it edits files or runs commands' },
  { mode: 'acceptEdits', label: 'Accept edits', desc: 'edits files without asking; asks for commands' },
  { mode: 'plan', label: 'Plan', desc: 'reads and plans - changes nothing until you approve' },
  { mode: 'auto', label: 'Auto', desc: 'decides what is safe to do on its own (where your plan has it)' }
]

export function permLabel(mode: PermMode | null | undefined): string {
  if (mode === 'bypassPermissions') return 'Bypass permissions'
  if (mode === 'dontAsk') return 'Don’t ask'
  return PERM_MODES.find((m) => m.mode === mode)?.label ?? 'Manual'
}

// What its status line says in each mode.
const MARKERS: [string, PermMode][] = [
  ['accept edits on', 'acceptEdits'],
  ['plan mode on', 'plan'],
  ['auto mode on', 'auto'],
  ['bypass permissions on', 'bypassPermissions'],
  ["don't ask on", 'dontAsk'],
  ['manual mode on', 'default']
]

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g

/** The mode the last of its status lines in this output shows (null: none shown). */
export function modeIn(output: string): PermMode | null {
  const text = output.replace(ANSI, '').toLowerCase().replace(/’/g, "'")
  let best: { at: number; mode: PermMode } | null = null
  for (const [marker, mode] of MARKERS) {
    const at = text.lastIndexOf(marker)
    if (at >= 0 && (!best || at > best.at)) best = { at, mode }
  }
  return best?.mode ?? null
}

/** The mode its agent is in now: as its terminal shows it, else as it was started. */
export function usePermMode(task: Task): PermMode {
  const [seen, setSeen] = useState<PermMode | null>(null)
  const id = agentSessionId(task.id)
  useEffect(() => {
    let live = true
    setSeen(null)
    window.api.pty
      .getBuffer(id)
      .then((b) => live && setSeen(modeIn(b.slice(-20000))))
      .catch(() => {})
    // (It changes when Shift+Tab is pressed - here or in its terminal.)
    const off = window.api.pty.onData((pid, data) => {
      if (pid !== id) return
      const m = modeIn(data)
      if (m) setSeen(m)
    })
    return () => {
      live = false
      off()
    }
  }, [id])
  return seen ?? task.permMode ?? (task.planFirst ? 'plan' : 'default')
}

const SHIFT_TAB = '\x1b[Z'

/**
 * Puts its agent in `target`: when it runs, Shift+Tab until its status line shows it (a status line
 * showing none is Manual); when it doesn't, it starts in it next time. Says so when the mode isn't
 * offered (Auto needs a plan that has it).
 */
export async function setPermMode(task: Task, target: PermMode, from: PermMode, dispatch: (a: Action) => void): Promise<void> {
  dispatch({ type: 'SET_TASK_PERM_MODE', taskId: task.id, mode: target })
  const id = agentSessionId(task.id)
  if (target === from) return
  if (!(await window.api.pty.exists(id).catch(() => false))) {
    dispatch({ type: 'TOAST', text: `${task.key} starts in ${permLabel(target)} mode next time.` })
    return
  }
  let out = ''
  const off = window.api.pty.onData((pid, data) => {
    if (pid === id) out += data
  })
  try {
    const seen: PermMode[] = [from]
    let last = from
    for (let i = 0; i < 6; i++) {
      out = ''
      window.api.pty.write(id, SHIFT_TAB)
      await new Promise((r) => setTimeout(r, 450))
      const now = modeIn(out) ?? 'default'
      last = now
      if (now === target) return
      // Round to where it began: that mode isn't in its cycle.
      if (seen.includes(now) && now === from) break
      seen.push(now)
    }
    // (The task remembers the mode it's really in.)
    dispatch({ type: 'SET_TASK_PERM_MODE', taskId: task.id, mode: last })
    dispatch({
      type: 'TOAST',
      text: target === 'auto' ? 'Claude Code doesn’t offer Auto mode here - your plan or settings don’t have it.' : `Claude Code didn’t switch to ${permLabel(target)} - try Shift+Tab in its terminal.`
    })
  } finally {
    off()
  }
}
