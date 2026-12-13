import React, { useRef, useState } from 'react'
import { plural } from '../../lib/summary'
import { useGetState, useAppStore } from '../../store/AppStore'
import { draftTask } from '../../lib/quickAgent'
import { nextTaskKey } from '../../lib/derive'
import { useHover } from '../../lib/useHover'
import { COLUMN_LABEL } from '@shared/constants'
import type { BoardColumn, Prefs, Project, Task } from '@shared/types'
import { confirm, useContextMenu } from '../../components/ui'
import { reviewReady } from '../../lib/taskActions'
import { finishTask } from '../../lib/finishTask'
import { keyLabel } from '../../lib/keys'
import { shortcut } from '../../lib/shortcuts'
import { prefsFor } from '../../lib/projectPrefs'
import { isStarted } from '@shared/scratch'
import { columnName, wipLimit } from '../../lib/boardPrefs'
import { statusOf, type BoardStatus, type Lane } from '../../lib/boardFilter'
import { Card } from './Card'
import { DRAG_TASKS, clearSelection } from '../../lib/boardSelection'

/** A column's title, its count, and its action ("queue all", "archive"). */
export function ColumnHead({ col, all, shown, filtering }: { col: BoardColumn; all: Task[]; shown: Task[]; filtering: boolean }): React.JSX.Element {
  const { state, dispatch } = useAppStore()

  const clearDone = (): void => {
    const ids = state.tasks.filter((t) => t.projectId === state.projectId && t.col === 'done' && !t.archivedAt).map((t) => t.id)
    dispatch({ type: 'CLEAR_DONE', projectId: state.projectId!, count: ids.length })
    dispatch({
      type: 'TOAST',
      text: `Archived ${ids.length} finished task${ids.length === 1 ? '' : 's'} - Archive in the Done column finds them.`,
      action: { label: 'Undo', run: () => dispatch({ type: 'UNARCHIVE_TASKS', taskIds: ids }) }
    })
  }
  const archived = col === 'done' ? state.tasks.filter((t) => t.projectId === state.projectId && t.archivedAt).length : 0
  const openArchive = (): void => dispatch({ type: 'OPEN_ARCHIVE', projectId: state.projectId })

  // The column's own actions take all its tasks, filtered out or not.
  const queueable = all.filter((t) => !t.queued && !t.worktreePath)
  const ctx = useContextMenu(() =>
    col === 'backlog'
      ? [{ label: 'New task', shortcut: shortcut('new-task'), onClick: () => dispatch({ type: 'BEGIN_ADD_TASK' }) }]
      : col === 'ready'
        ? [
            {
              label: state.prefs.maxAgents ? `Queue all ${queueable.length}` : `Start all ${queueable.length} in background`,
              disabled: !queueable.length,
              onClick: () => dispatch({ type: 'QUEUE_TASKS', taskIds: queueable.map((t) => t.id) })
            }
          ]
        : col === 'done'
          ? [
              { label: `Archive ${all.length} finished`, disabled: !all.length, onClick: clearDone },
              { label: `Open the archive${archived ? ` (${archived})` : ''}`, onClick: openArchive }
            ]
          : [{ label: 'Project settings', shortcut: shortcut('project-settings'), onClick: () => dispatch({ type: 'OPEN_SETTINGS', section: `project:${state.projectId}` }) }]
  )

  const hint =
    col === 'progress'
      ? 'drop to start'
      : col === 'done'
        ? prefsFor(state, state.projectId).pruneAfterMerge
          ? 'merges + prunes'
          : 'merges'
        : plural(shown.filter((t) => t.agentKind).length, 'agent')

  // Settings → Board: its name, its card limit, Done's length.
  const bp = prefsFor(state, state.projectId)
  const limit = wipLimit(bp, col)
  const limitColor = !limit ? 'var(--t4)' : all.length > limit ? 'var(--c-red)' : all.length === limit ? 'var(--c-amber)' : 'var(--t4)'
  const cut = col === 'done' && bp.doneShown > 0 && all.length > bp.doneShown

  return (
    <div onContextMenu={ctx.onContextMenu} style={{ display: 'flex', alignItems: 'center', gap: 8, height: 24, padding: '0 4px', flex: 'none', minWidth: 0 }}>
      {ctx.menu}
      <span title={columnName(bp, col) !== COLUMN_LABEL[col] ? `${COLUMN_LABEL[col]} (renamed in Settings → Board)` : undefined} style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
        {columnName(bp, col)}
      </span>
      <span title={limit ? `At most ${limit} here (Settings → Board)${bp.wipBlock ? ' - moves past it are refused' : ''}` : cut ? `The latest ${bp.doneShown} of ${all.length} show (Settings → Board)` : undefined} style={{ font: "12px var(--font-mono)", color: limitColor, whiteSpace: 'nowrap' }}>
        {filtering ? `${shown.length}/${all.length}` : all.length}
        {limit ? `/${limit}` : ''}
        {cut ? ` · latest ${bp.doneShown}` : ''}
      </span>
      <span style={{ flex: 1 }} />
      {col === 'ready' && queueable.length ? (
        <span
          onClick={() => dispatch({ type: 'QUEUE_TASKS', taskIds: queueable.map((t) => t.id) })}
          title="Start them one after another, as agent slots free up (Settings → Agents)"
          style={{ font: "11px var(--font-mono)", color: 'var(--t3)', cursor: 'pointer', whiteSpace: 'nowrap' }}
        >
          queue all
        </span>
      ) : col === 'done' && (all.length > 0 || archived > 0) ? (
        <span style={{ display: 'flex', gap: 10, font: "11px var(--font-mono)", color: 'var(--t4)' }}>
          {all.length ? (
            <span onClick={clearDone} title="Move the finished tasks to the archive" style={{ cursor: 'pointer' }}>
              archive
            </span>
          ) : null}
          {archived ? (
            <span onClick={openArchive} title="Finished tasks you archived - search them, bring them back" style={{ cursor: 'pointer' }}>
              {archived} archived
            </span>
          ) : null}
        </span>
      ) : (
        <span style={{ font: "11px var(--font-mono)", color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hint}</span>
      )}
    </div>
  )
}

/**
 * Where a column's cards are, and where cards are dropped into it: the
 * whole column (with its head) on a plain board, a lane's part of it with lanes.
 */
export function ColumnCell({
  col,
  tasks,
  costs,
  head,
  adding,
  lanes,
  slim
}: {
  col: BoardColumn
  tasks: Task[]
  costs: Map<string, number>
  head?: React.ReactNode
  /** Empty Parked: a narrow strip that takes a dropped card. */
  slim?: boolean
  /** The new-task input goes here. */
  adding?: boolean
  /** In a lane: no scrolling of its own (the board scrolls), and a floor to drop onto. */
  lanes?: boolean
}): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const [dragOver, setDragOver] = useState(false)
  // Where a dragged card would land: in front of this card, or at the end ('end').
  const [dropAt, setDropAt] = useState<string | null>(null)
  const bp = prefsFor(state, state.projectId)
  // Ordered by hand (Settings → Board): a drop line shows where a card lands.
  const manual = bp.columnSort === 'manual'
  const listRef = useRef<HTMLDivElement>(null)
  const placeAt = (y: number): string => {
    const cards = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-card-id]') ?? [])]
    const next = cards.find((c) => {
      const r = c.getBoundingClientRect()
      return y < r.top + r.height / 2
    })
    return next?.dataset.cardId ?? 'end'
  }

  // Dropping a started task on Done really finishes it: merged (or through
  // its pull request). Leftover changes need a decision first.
  const finishFromBoard = async (task: Task, project: Project): Promise<void> => {
    await finishTask(task, project, prefsFor(state, project.id), dispatch, state.projects)
  }

  /** Several cards dropped here: each the way one would go - and one question, one toast. */
  const dropMany = async (tasks: Task[], before: string | null): Promise<void> => {
    clearSelection()
    const name = columnName(bp, col)
    const here = tasks.filter((t) => t.col === col)
    const moving = tasks.filter((t) => t.col !== col)
    // Within the column: in their order, in front of where they were dropped.
    if (here.length && manual) for (const t of here) if (t.id !== before) dispatch({ type: 'MOVE_TASK', id: t.id, col, before })
    if (!moving.length) return
    if (col === 'progress') {
      const startable = moving.filter((t) => !isStarted(t) && !t.worktreePath)
      if (startable.length) dispatch({ type: 'QUEUE_TASKS', taskIds: startable.map((t) => t.id) })
      for (const t of moving.filter((t) => isStarted(t))) dispatch({ type: 'MOVE_TASK', id: t.id, col, before })
      return
    }
    if (col === 'done') {
      if (bp.confirmDone && !(await confirm({ title: `Move ${plural(moving.length, 'task')} to ${name}?`, body: 'Tasks with work in a worktree are merged (or go through their pull request) one after another.', confirmLabel: `Move to ${name}` }))) return
      for (const t of moving) {
        const project = state.projects.find((p) => p.id === t.projectId)
        if (t.worktreePath) {
          if (project) await finishFromBoard(t, project)
        } else dispatch({ type: 'MOVE_TASK', id: t.id, col, before })
      }
      return
    }
    let moved = 0
    for (const t of moving) {
      if (col === 'review' && !(await reviewReady(t))) continue
      dispatch({ type: 'MOVE_TASK', id: t.id, col, before })
      moved++
    }
    dispatch({ type: 'TOAST', text: `${plural(moved, 'task')} moved to ${name}${moved < moving.length ? ` · ${moving.length - moved} stayed` : ''}.` })
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
        const at = placeAt(e.clientY)
        if (at !== dropAt) setDropAt(at)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setDragOver(false)
        setDropAt(null)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        setDropAt(null)
        const at = placeAt(e.clientY)
        const before = at === 'end' ? null : at
        // Several picked cards, dragged together.
        const many = e.dataTransfer.getData(DRAG_TASKS)
        if (many) {
          let ids: string[]
          try {
            ids = JSON.parse(many)
          } catch {
            ids = []
          }
          const tasks = ids.map((x) => state.tasks.find((t) => t.id === x)).filter((t): t is Task => !!t)
          if (tasks.length) void dropMany(tasks, before)
          return
        }
        const id = e.dataTransfer.getData('text/plain')
        const task = state.tasks.find((t) => t.id === id)
        if (!task) return
        // Within its column: a new place, nothing else (a column sorted by something keeps its order).
        if (task.col === col) {
          if (!manual) dispatch({ type: 'TOAST', text: `${columnName(bp, col)} is sorted by ${SORT_LABEL[bp.columnSort]} - set "As dragged" in Settings → Board to order it by hand.` })
          else if (before !== id) dispatch({ type: 'MOVE_TASK', id, col, before })
          return
        }
        if (col === 'progress' && !isStarted(task)) {
          // Settings → Board: the Start dialog, or straight away with the defaults (as "Start in background").
          if (bp.dropToProgress === 'start' && !task.worktreePath) dispatch({ type: 'QUEUE_TASKS', taskIds: [id] })
          else dispatch({ type: 'OPEN_START_MODAL', taskId: id })
        } else if (col === 'done' && task.col !== 'done') {
          // Settings → Board: asked first.
          const sure = bp.confirmDone ? confirm({ title: `Move ${task.key} to ${columnName(bp, 'done')}?`, body: task.title, confirmLabel: `Move to ${columnName(bp, 'done')}` }) : Promise.resolve(true)
          const project = state.projects.find((p) => p.id === task.projectId)
          sure.then((ok) => {
            if (!ok) return
            if (task.worktreePath) {
              if (project) finishFromBoard(task, project)
            } else dispatch({ type: 'MOVE_TASK', id, col, before })
          })
        } else if (col === 'review' && task.col !== 'review') {
          reviewReady(task).then((ok) => ok && dispatch({ type: 'MOVE_TASK', id, col, before }))
        } else {
          dispatch({ type: 'MOVE_TASK', id, col, before })
        }
      }}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        minWidth: 0,
        minHeight: lanes ? 44 : 0,
        borderRadius: 12,
        // Each column a soft rounded tray holding its cards (the board's nested boxes).
        padding: lanes ? 4 : 6,
        background: dragOver ? 'color-mix(in srgb, var(--c-blue) 6%, transparent)' : lanes ? 'transparent' : 'color-mix(in srgb, var(--ov) 2.5%, transparent)',
        boxShadow: dragOver ? 'inset 0 0 0 1px color-mix(in srgb, var(--c-blue) 40%, transparent)' : 'inset 0 0 0 1px transparent'
      }}
    >
      {slim ? (head ? <SlimHead col={col} /> : null) : head}
      <div ref={listRef} style={{ display: 'flex', flexDirection: 'column', gap: 8, overflow: lanes ? 'visible' : 'auto', minHeight: 0, flex: 1 }}>
        {adding ? <AddTaskInput /> : null}
        {tasks.map((t) => (
          <React.Fragment key={t.id}>
            {manual && dropAt === t.id ? <DropLine /> : null}
            <Card task={t} focused={state.boardFocus === t.id} cost={costs.get(t.id) ?? 0} />
          </React.Fragment>
        ))}
        {manual && dropAt === 'end' && tasks.length ? <DropLine /> : null}
      </div>
    </div>
  )
}

/** An empty Parked column's name, written down its strip (drop a card on it to park it). */
export function SlimHead({ col }: { col: BoardColumn }): React.JSX.Element {
  const { state } = useAppStore()
  const bp = prefsFor(state, state.projectId)
  return (
    <span
      title={`${columnName(bp, col)} - drop a card here to set it aside: its agent pauses, other tasks don't see it (a card's menu: Park)`}
      style={{ writingMode: 'vertical-rl', alignSelf: 'center', padding: '6px 0', font: '500 12px var(--font-ui)', color: 'var(--t4)', whiteSpace: 'nowrap', userSelect: 'none' }}
    >
      {columnName(bp, col)}
    </span>
  )
}

const SORT_LABEL: Record<Prefs['columnSort'], string> = { manual: 'hand', newest: 'newest first', activity: 'latest activity', needs: 'what needs you' }

/** Where a dragged card lands. (Negative margins: the column's gap doesn't grow while dragging.) */
function DropLine(): React.JSX.Element {
  return <div style={{ height: 2, margin: '-5px 2px -5px', borderRadius: 1, background: 'var(--c-blue)', flex: 'none' }} />
}

/** A lane's title row: fold it, and what its cards are doing. */
export function LaneHead({ lane, folded, onToggle }: { lane: Lane; folded: boolean; onToggle: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const count = (s: BoardStatus): number => lane.tasks.filter((t) => t.col !== 'done' && statusOf(t) === s).length
  const parts = ([
    ['working', count('working'), 'var(--c-green)'],
    ['need you', count('needs'), 'var(--c-amber)'],
    ['queued', count('queued'), 'var(--c-blue)']
  ] as [string, number, string][]).filter(([, n]) => n)
  return (
    <div
      onClick={onToggle}
      {...hoverProps}
      title={folded ? 'Show this lane' : 'Fold this lane'}
      style={{ display: 'flex', alignItems: 'center', gap: 8, height: 28, padding: '0 8px', margin: '0 4px', cursor: 'pointer', borderRadius: 7, background: hover ? 'var(--bg-hover)' : 'transparent', userSelect: 'none' }}
    >
      <span style={{ width: 10, color: 'var(--t4)', font: '10px var(--font-mono)', transform: folded ? 'none' : 'rotate(90deg)', transition: 'transform .12s' }}>▶</span>
      <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{lane.label}</span>
      <span style={{ font: '12px var(--font-mono)', color: 'var(--t4)' }}>{lane.tasks.length}</span>
      {parts.map(([label, n, color]) => (
        <span key={label} style={{ font: '11.5px var(--font-mono)', color }}>
          {n} {label}
        </span>
      ))}
      <span style={{ flex: 1, height: 1, background: 'var(--bd-1)', marginLeft: 6 }} />
    </div>
  )
}

function AddTaskInput(): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const getState = useGetState()
  const after = state.tasks.find((t) => t.id === state.newTaskAfter)
  // The line as a task, then an agent reads the code and writes it up (description, criteria).
  const writeUp = (): void => {
    const s = getState()
    const project = s.projects.find((p) => p.id === s.projectId)
    if (!s.newTaskTitle.trim() || !project) return
    // (Its key, as the board gives it - the store applies the add on its next render.)
    const key = nextTaskKey(s.tasks, project, s.keyHigh)
    dispatch({ type: 'COMMIT_ADD_TASK' })
    void draftTask(key, getState, dispatch)
  }
  return (
    <div style={{ position: 'relative', flex: 'none' }}>
      <input
        autoFocus
        value={state.newTaskTitle}
        onChange={(e) => dispatch({ type: 'SET_NEW_TASK_TITLE', title: e.target.value })}
        onKeyDown={(e) => {
          // Keep ↵/esc from also reaching the global board shortcuts - ↵ there
          // would open the Start modal for the card this just created.
          e.stopPropagation()
          // (The Enter isn't typed on into the description that opens.)
          if (e.key === 'Enter') e.preventDefault()
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return writeUp()
          if (e.key === 'Enter') dispatch({ type: 'COMMIT_ADD_TASK', describe: e.shiftKey })
          if (e.key === 'Escape') dispatch({ type: 'CANCEL_ADD_TASK' })
        }}
        onBlur={() => dispatch({ type: 'COMMIT_ADD_TASK' })}
        placeholder={`${after ? `Building on ${after.key} · ` : ''}Task title · ↵ add · ${keyLabel('⇧↵')} describe`}
        style={{
          width: '100%',
          height: 38,
          boxSizing: 'border-box',
          background: 'var(--bg-panel-3)',
          border: '1px solid color-mix(in srgb, var(--c-blue) 60%, transparent)',
          borderRadius: 8,
          padding: '0 104px 0 12px',
          color: 'var(--t1)',
          fontSize: 13,
          outline: 'none'
        }}
      />
      <span
        // (Not taking the focus: the input would commit on blur first.)
        onMouseDown={(e) => {
          e.preventDefault()
          writeUp()
        }}
        title={`Add it, and have the agent read the code and write it up - a description, acceptance criteria, the files it touches (${keyLabel('⌘↵')})`}
        style={{
          position: 'absolute',
          right: 6,
          top: 6,
          height: 26,
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          padding: '0 9px',
          borderRadius: 6,
          cursor: state.newTaskTitle.trim() ? 'pointer' : 'default',
          font: '500 11.5px var(--font-ui)',
          color: state.newTaskTitle.trim() ? 'var(--c-blue)' : 'var(--t5)',
          background: state.newTaskTitle.trim() ? 'color-mix(in srgb, var(--c-blue) 12%, transparent)' : 'transparent'
        }}
      >
        ✦ Write it up
      </span>
    </div>
  )
}
