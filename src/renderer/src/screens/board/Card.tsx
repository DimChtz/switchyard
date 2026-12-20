import { useRenderCount } from '../../lib/perf'
import { useDeleting } from '../../lib/deleting'
import { DRAG_TASKS, clearSelection, dragLabel, selectRange, selection, toggleSelect, useIsSelected } from '../../lib/boardSelection'
import React, { useEffect, useRef, useState } from 'react'
import { shallowEqual, useAppSelector, useDispatch, useGetState } from '../../store/AppStore'
import { useHover } from '../../lib/useHover'
import { clock, statusColor, statusLabel, timeAgo, wakeAt, TEST_COLOR, TEST_LABEL } from '../../lib/status'
import { agentShort, busyAgents, queuedTasks } from '../../lib/derive'
import { useRealDiffStats } from '../../lib/realGit'
import { CONTEXT_WARN, contextShare, useAgentInsight } from '../../lib/agentInsight'
import { todoProgress } from '../workspace/terminal/AgentInsightView'
import type { PrDetails, Task } from '@shared/types'
import type { BadgeTone } from '@shared/plugins'
import { useTaskBadges } from '../../lib/plugins'
import { Button, Menu, PinIcon, TipNote, TipTitle, Tooltip, type MenuItem } from '../../components/ui'
import { taskMenuItems } from '../../lib/menus'
import { criteriaDone } from '../../lib/criteria'
import { shortcut } from '../../lib/shortcuts'
import { prefsFor } from '../../lib/projectPrefs'
import { isMulti, reposOf } from '../../lib/multiRepo'
import { isStarted } from '@shared/scratch'
import { cardShow, columnName, inColumnSince, isStale } from '../../lib/boardPrefs'
import { formatCost } from '@shared/usage'
import { conflictLabel, conflictsOf, useConflicts } from '../../lib/conflicts'
import { plainText } from '../../lib/noteText'
import { prSummary } from '@shared/pr'
import { ActivityStrip, ActivitySummary, useActivityShown } from '../../components/ActivityStrip'
import { DraftingLine } from '../../components/DraftingLine'
import { baseFor, parentFinished, parentOf, waitsFor } from '@shared/stack'

const NO_IDS: string[] = []

/** A card on the board (memoized: it re-renders when its task, focus or cost changes - or what it reads of the store). */
export const Card = React.memo(function Card({ task, focused, cost }: { task: Task; focused: boolean; cost: number }): React.JSX.Element {
  const stripShown = useActivityShown(task.id)
  useRenderCount('Board · Card')
  // (What it shows of the store, slice by slice: another task's activity doesn't re-render it.)
  const dispatch = useDispatch()
  const getState = useGetState()
  const projects = useAppSelector((s) => s.projects)
  const boardProject = useAppSelector((s) => s.projectId)
  const [hover, hoverProps] = useHover()
  const realStats = useRealDiffStats([task], projects)[task.id]
  // Its agent's to-do list (Claude Code, Codex): how far along it is.
  const insight = useAgentInsight(task)
  const todo = todoProgress(insight)
  const full = contextShare(insight)
  // Another running task changes the same files (or its base moved under it).
  const conflicts = conflictsOf(useConflicts(), task.id)
  const clash = useAppSelector((s) => conflictLabel(conflicts, s.tasks, baseFor(task, s.projects.find((p) => p.id === task.projectId) ?? { id: task.projectId }, s.tasks)), shallowEqual)
  const active = task.agentKind && task.st !== null && task.st !== 'done'
  // Settings → Board: how much a card shows, and when it's gone stale.
  const bp = useAppSelector((s) => prefsFor(s, task.projectId))
  const maxAgents = useAppSelector((s) => s.prefs.maxAgents)
  const show = cardShow(bp)
  const compact = bp.cardDensity === 'compact'
  const stale = isStale(task, bp.boardStaleDays)
  const since = timeAgo(inColumnSince(task))

  const picked = useIsSelected(task.id)
  const ring = picked ? 'var(--c-blue)' : focused ? 'color-mix(in srgb, var(--c-blue) 70%, transparent)' : hover ? 'var(--bd-5)' : stale ? 'color-mix(in srgb, var(--c-amber) 45%, transparent)' : 'var(--bd-2)'
  const bg = picked ? 'color-mix(in srgb, var(--c-blue) 9%, var(--bg-panel))' : focused ? 'var(--bg-panel-2)' : 'var(--bg-panel)'

  const parent = useAppSelector((s) => parentOf(task, s.tasks))
  const parentDone = useAppSelector((s) => (parent ? parentFinished(task, s.tasks) : true))
  const queue = useAppSelector((s) => (task.queued ? queuedTasks(s.tasks).map((t) => t.id) : NO_IDS), shallowEqual)
  const busy = useAppSelector((s) => (task.queued && s.prefs.maxAgents ? busyAgents(s.tasks) : 0))
  const queuePos = task.queued ? queue.indexOf(task.id) + 1 : 0
  const deleting = useDeleting(task.id)
  const note = deleting
    ? { text: deleting, color: 'var(--c-red)', bg: 'color-mix(in srgb, var(--c-red) 8%, transparent)' }
    : task.col === 'done'
      ? null
      : task.sleeping
        ? {
            text: task.sleeping.until ? `Usage limit · sleeps until ${clock(task.sleeping.until)}` : `Usage limit · tries again at ${clock(wakeAt(task.sleeping))}`,
            color: 'var(--c-blue)',
            bg: 'color-mix(in srgb, var(--c-blue) 8%, transparent)'
          }
      : task.queued
        ? {
            text: parent && !parentDone
              ? `Queued · ${agentShort(task.queued.agentKind)} starts when ${parent.key} is in Review`
              : `Queued ${queuePos} of ${queue.length} · ${agentShort(task.queued.agentKind)}${
                  maxAgents ? ` · ${busy}/${maxAgents} working` : ''
                }`,
            color: 'var(--c-blue)',
            bg: 'color-mix(in srgb, var(--c-blue) 8%, transparent)'
          }
      : task.st === 'waiting'
        ? {
            text:
              task.askKind === 'permission'
                ? `Asks: ${task.ask ?? 'approval needed'}`
                : task.ask
                  ? `Asks: ${task.ask}`
                  : task.activity
                    ? `Finished its turn: ${task.activity}`
                    : 'Finished its turn - your move',
            color: 'var(--c-amber)',
            bg: 'color-mix(in srgb, var(--c-amber) 8%, transparent)'
          }
        : task.st === 'failed'
          ? { text: `${task.ask ?? 'Exited with an error'} · ${timeAgo(task.lastActivityAt)} ago`, color: 'var(--c-red)', bg: 'color-mix(in srgb, var(--c-red) 8%, transparent)' }
          : task.st === 'paused'
            ? { text: 'Paused · worktree kept', color: 'var(--t2)', bg: 'color-mix(in srgb, var(--ov) 4%, transparent)' }
            : null

  const showStart = (task.col === 'backlog' || task.col === 'ready') && focused
  const showOpen = !!task.worktreePath && task.col !== 'done' && focused

  // Description: its start, as plain text, until an agent picks the task up
  // (then the card shows what the agent is doing). It's written in the task
  // sheet. Done cards show the merge note in the same slot.
  const started = !!(task.st && isStarted(task) && task.col !== 'done')
  const editable = !started && task.col !== 'done'
  const teaser = task.col === 'done' ? (task.doneNote ?? '') : started ? '' : plainText(task.desc ?? '')
  const addHint = editable && focused && !teaser
  // (A compact card: no description - it's in the task sheet.)
  const showDesc = !compact && (!!teaser || addHint)
  const [descHover, descHoverProps] = useHover()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const openSheet = (): void => dispatch({ type: 'OPEN_TASK_SHEET', taskId: task.id })

  // (Built when it opens, from the state then.)
  const menuItems = (): MenuItem[] => {
    const state = getState()
    return taskMenuItems(task, state.projects.find((p) => p.id === task.projectId), prefsFor(state, task.projectId), dispatch, {
      projects: state.projects,
      rename: () => setRenaming(task.title),
      editDesc: openSheet
    })
  }

  // A click on the description opens the sheet - unless it's the first of a double-click (which opens the task).
  const sheetTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(sheetTimer.current), [])
  const clickDesc = (e: React.MouseEvent): void => {
    if (!editable || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.stopPropagation()
    dispatch({ type: 'SET_BOARD_FOCUS', id: task.id })
    clearTimeout(sheetTimer.current)
    if (e.detail === 1) sheetTimer.current = setTimeout(openSheet, 260)
  }

  return (
    <div
      draggable={renaming === null}
      data-card-id={task.id}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', task.id)
        // A picked card takes the others picked with it (in the order the board shows them).
        const picked = selection()
        if (picked.size > 1 && picked.has(task.id)) {
          const ids = [...document.querySelectorAll<HTMLElement>('[data-card-id]')].map((el) => el.dataset.cardId ?? '').filter((id) => picked.has(id))
          e.dataTransfer.setData(DRAG_TASKS, JSON.stringify(ids))
          dragLabel(e.dataTransfer, `${ids.length} tasks`)
        }
      }}
      onClick={(e) => {
        // Ctrl/⌘+click picks it (with others), Shift+click the cards between; a plain click lets them go.
        if (e.ctrlKey || e.metaKey) return toggleSelect(task.id, getState().boardFocus)
        if (e.shiftKey) {
          const s = getState()
          const order = [...document.querySelectorAll<HTMLElement>('[data-card-id]')].map((el) => el.dataset.cardId ?? '').filter((id) => s.tasks.find((t) => t.id === id)?.col === task.col)
          return selectRange(task.id, s.boardFocus, order)
        }
        clearSelection()
        dispatch({ type: 'SET_BOARD_FOCUS', id: task.id })
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        dispatch({ type: 'SET_BOARD_FOCUS', id: task.id })
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      onDoubleClick={() => {
        // Its first click may have been on the description: that's not opening the sheet.
        clearTimeout(sheetTimer.current)
        if (task.worktreePath) dispatch({ type: 'OPEN_TASK', taskId: task.id })
        else if (task.col === 'backlog' || task.col === 'ready') dispatch({ type: 'OPEN_START_MODAL', taskId: task.id })
      }}
      {...hoverProps}
      style={{
        background: bg,
        border: `1px solid ${ring}`,
        borderRadius: 8,
        padding: '11px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        cursor: 'pointer',
        flex: 'none',
        // Being deleted: dimmed and out of reach until it's gone.
        opacity: deleting ? 0.55 : 1,
        pointerEvents: deleting ? 'none' : undefined,
        transition: 'opacity .2s'
      }}
      aria-busy={deleting ? true : undefined}
    >
      {/* What it is (its key, issue, pull request) and how it stands, above its title - which gets the card's whole width. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0, height: 18 }}>
          <span style={{ font: "11px var(--font-mono)", color: 'var(--t4)', whiteSpace: 'nowrap' }}>{task.key}</span>
          {task.issue ? (
            <span
              onClick={(e) => {
                e.stopPropagation()
                window.api.sys.openExternal(task.issue!.url)
              }}
              title={`GitHub issue #${task.issue.number}`}
              style={{ font: "11px var(--font-mono)", color: 'var(--c-blue)', cursor: 'pointer' }}
            >
              #{task.issue.number}
            </span>
          ) : null}
          {show.pr && task.prDetails && task.pr?.state === 'OPEN' ? <PrChip task={task} /> : null}
          <span style={{ flex: 1 }} />
          {(show.age && !compact) || stale ? (
            <span title={`In ${columnName(bp, task.col)} for ${since}${stale ? ` - stale (Settings → Board: after ${bp.boardStaleDays} day${bp.boardStaleDays === 1 ? '' : 's'})` : ''}`} style={{ font: '11px var(--font-mono)', color: stale ? 'var(--c-amber)' : 'var(--t4)', whiteSpace: 'nowrap' }}>
              {stale ? '◷ ' : ''}
              {since}
            </span>
          ) : null}
          {show.cost && cost > 0 ? (
            <span title="Agent spend on this task, at API prices (Usage)" style={{ font: '11px var(--font-mono)', color: 'var(--t3)' }}>
              {formatCost(cost)}
            </span>
          ) : null}
          {task.criteria?.length ? (
            <span
              title="Acceptance criteria verified"
              style={{ font: '11px var(--font-mono)', color: criteriaDone(task).passed === task.criteria.length ? 'var(--c-green)' : criteriaDone(task).failed ? 'var(--c-red)' : 'var(--t3)' }}
            >
              ✓{criteriaDone(task).passed}/{task.criteria.length}
            </span>
          ) : null}
        </div>
        <div style={{ display: 'flex', minWidth: 0 }}>
          {renaming !== null ? (
            <input
              autoFocus
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => {
                dispatch({ type: 'RENAME_TASK', taskId: task.id, title: renaming })
                setRenaming(null)
              }}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') setRenaming(null)
              }}
              style={{ flex: 1, minWidth: 0, font: '500 13px/1.35 var(--font-ui)', color: 'var(--t1)', background: 'var(--bg-panel-3)', border: '1px solid color-mix(in srgb, var(--c-blue) 60%, transparent)', borderRadius: 6, padding: '2px 5px', outline: 'none' }}
            />
          ) : (
            <span style={{ font: "500 13px/1.35 var(--font-ui)", color: 'var(--t1)', flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              {task.pinnedAt ? <PinMark onUnpin={() => dispatch({ type: 'PIN_TASK', taskId: task.id, pinned: false })} /> : null}
              {task.title}
            </span>
          )}
        </div>
      </div>
      <PluginBadges taskId={task.id} />
      <DraftingLine taskId={task.id} />
      {parent && task.col !== 'done' ? <BuildsOn task={task} parent={parent} /> : null}
      {isMulti(task) ? (
        <div title="One task, one branch, a worktree in each repo" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: -3 }}>
          {reposOf(task).map((id) => {
            const here = id === boardProject
            return (
              <span
                key={id}
                style={{
                  height: 18,
                  padding: '0 6px',
                  borderRadius: 4,
                  display: 'flex',
                  alignItems: 'center',
                  font: "10.5px var(--font-mono)",
                  color: here ? 'var(--t1)' : 'var(--t-icon)',
                  background: 'var(--bd-row)',
                  border: `1px solid ${here ? 'var(--bd-5)' : 'var(--bd-2)'}`,
                  boxSizing: 'border-box'
                }}
              >
                {projects.find((p) => p.id === id)?.name ?? id}
              </span>
            )
          })}
        </div>
      ) : null}
      {showDesc ? (
        <div
          onClick={clickDesc}
          title={editable ? 'Open the task to edit it' : undefined}
          {...descHoverProps}
          style={{
            font: '12px/1.45 var(--font-ui)',
            color: addHint ? 'var(--t4)' : 'var(--t-dim)',
            textWrap: 'pretty',
            overflowWrap: 'anywhere',
            // Its start: the whole of it is in the task sheet.
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            margin: '-3px -6px',
            padding: '3px 6px',
            borderRadius: 6,
            cursor: 'pointer',
            background: descHover && editable ? 'var(--bg-hover)' : 'transparent'
          }}
        >
          {teaser || '+ Add description'}
        </div>
      ) : null}
      {active ? (
        <div style={{ marginLeft: 3, borderLeft: '1px solid var(--bd-4)', paddingLeft: 10, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, font: '12px var(--font-ui)' }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor(task.st) }} />
            <span style={{ color: 'var(--t1)' }}>{agentShort(task.agentKind)}</span>
            <span style={{ color: statusColor(task.st) }}>{statusLabel(task)}</span>
          </div>
          {/* What a detailed card shows (Settings → Board); a compact one only the agent and its status. */}
          {!compact && show.branch && (task.branch || task.inPlace) ? (
            <div
              style={{
                font: "11.5px var(--font-mono)",
                color: 'var(--t2)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {task.branch ?? '⌂ project folder'}
            </div>
          ) : null}
          {!compact && show.activity && task.st === 'working' && task.activity ? (
            <div style={{ font: '12px var(--font-ui)', color: 'var(--t3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={task.activity}>
              {task.activity}
            </div>
          ) : null}
          {!compact && todo && task.col !== 'done' ? (
            <div title={todo.current ? `Now: ${todo.current}` : `${todo.done} of ${todo.total} steps done`} style={{ display: 'flex', alignItems: 'center', gap: 8, font: '11.5px var(--font-ui)', color: 'var(--t3)', minWidth: 0 }}>
              <div style={{ width: 44, height: 3, borderRadius: 2, background: 'var(--bd-2)', overflow: 'hidden', flex: 'none' }}>
                <div style={{ width: `${(todo.done / todo.total) * 100}%`, height: '100%', background: 'var(--c-green)' }} />
              </div>
              <span style={{ fontFamily: 'var(--font-mono)', flex: 'none' }}>
                {todo.done}/{todo.total}
              </span>
              {todo.current ? <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{todo.current}</span> : null}
            </div>
          ) : null}
          {!compact && full !== null && full >= CONTEXT_WARN && task.col !== 'done' && (task.st === 'working' || task.st === 'waiting') ? (
            <div title="Its context window is nearly full - it compacts soon and loses detail. The Inbox offers a fresh session from a handoff." style={{ font: '11.5px var(--font-ui)', color: 'var(--c-red)' }}>
              Context {Math.round(full * 100)}% full
            </div>
          ) : null}
          {!compact && (show.diff || task.lastTest) ? (
            <div style={{ display: 'flex', gap: 8, font: "11.5px var(--font-mono)", color: 'var(--t3)' }}>
              {show.diff ? (
                <>
                  <span>{realStats ? realStats.files : '…'} files</span>
                  <span style={{ color: 'var(--c-green)' }}>+{realStats ? realStats.added : 0}</span>
                  <span style={{ color: 'var(--c-red)' }}>-{realStats ? realStats.deleted : 0}</span>
                </>
              ) : null}
              <span style={{ flex: 1 }} />
              {task.lastTest ? <span style={{ color: TEST_COLOR[task.lastTest.status] }}>{TEST_LABEL[task.lastTest.status]}</span> : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {clash && task.col !== 'done' ? (
        <div
          title={clash.hard ? 'Its changes won’t merge cleanly - open the task to see where' : 'Another running task changes the same files - the edits still merge'}
          style={{ display: 'flex', alignItems: 'center', gap: 6, font: '11.5px var(--font-mono)', color: clash.hard ? 'var(--c-red)' : 'var(--c-amber)' }}
        >
          <span>{clash.hard ? '⚠' : '⇄'}</span>
          {clash.text}
        </div>
      ) : null}
      {note ? (
        <div
          style={{
            font: '12px/1.4 var(--font-ui)',
            color: note.color,
            background: note.bg,
            borderRadius: 6,
            padding: '6px 8px',
            textWrap: 'pretty'
          }}
        >
          {note.text}
        </div>
      ) : null}
      {showStart ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Button
            variant="primary"
            size="xs"
            hint={shortcut('start-task')}
            onClick={(e) => {
              e.stopPropagation()
              dispatch({ type: 'OPEN_START_MODAL', taskId: task.id })
            }}
          >
            Start with agent
          </Button>
          <span
            style={{
              font: "11px var(--font-mono)",
              color: 'var(--t4)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0
            }}
          >
            or drag → In Progress
          </span>
        </div>
      ) : null}
      {showOpen ? (
        <div style={{ display: 'flex', gap: 12, font: "11.5px var(--font-mono)", color: 'var(--c-blue)' }}>
          <span
            onClick={(e) => {
              e.stopPropagation()
              dispatch({ type: 'OPEN_TASK', taskId: task.id })
            }}
          >
            ↵ open workspace
          </span>
        </div>
      ) : null}
      {stripShown ? (
        <Tooltip content={<ActivitySummary taskId={task.id} />} maxWidth={360}>
          <span style={{ display: 'block', margin: '-3px 0 -2px' }}>
            <ActivityStrip taskId={task.id} height={3} />
          </span>
        </Tooltip>
      ) : null}
      {menu ? <Menu anchor={menu} items={menuItems()} onClose={() => setMenu(null)} /> : null}
    </div>
  )
})

const BADGE_COLOR: Record<BadgeTone, string> = {
  info: 'var(--c-blue)',
  success: 'var(--c-green)',
  warn: 'var(--c-amber)',
  danger: 'var(--c-red)',
  muted: 'var(--t3)'
}

/** What plugins say about the task (Settings → Plugins). */
function PluginBadges({ taskId }: { taskId: string }): React.JSX.Element | null {
  const badges = useTaskBadges(taskId)
  if (!badges.length) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: -3 }}>
      {badges.map(({ plugin, badge }, i) => {
        const c = BADGE_COLOR[badge.tone ?? 'info']
        return (
          <span
            key={i}
            title={badge.tooltip ? `${badge.tooltip}\n(${plugin})` : plugin}
            style={{
              font: '10.5px var(--font-mono)',
              color: c,
              border: `1px solid color-mix(in srgb, ${c} 35%, transparent)`,
              background: `color-mix(in srgb, ${c} 9%, transparent)`,
              borderRadius: 6,
              padding: '0 5px',
              lineHeight: '16px',
              whiteSpace: 'nowrap'
            }}
          >
            {badge.text}
          </span>
        )
      })}
    </div>
  )
}

/** A pinned card's pin, before its title: clicking it unpins. */
function PinMark({ onUnpin }: { onUnpin: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      title="Pinned to the top - click to unpin"
      onClick={(e) => {
        e.stopPropagation()
        onUnpin()
      }}
      {...hoverProps}
      style={{ display: 'inline-flex', verticalAlign: '-1px', marginRight: 6, color: hover ? 'var(--t1)' : 'var(--c-amber)', cursor: 'pointer' }}
    >
      <PinIcon color="currentColor" />
    </span>
  )
}

/** The card's pull request, as GitHub has it: checks failing / running / passing, review. */
function PrChip({ task }: { task: Task }): React.JSX.Element {
  const d = task.prDetails!
  const s = prSummary(d)
  const color = s.tone === 'fail' ? 'var(--c-red)' : s.tone === 'pending' ? 'var(--c-amber)' : s.tone === 'pass' ? 'var(--c-green)' : 'var(--t3)'
  const mark = s.tone === 'fail' ? '✕' : s.tone === 'pending' ? '●' : s.tone === 'pass' ? '✓' : ''
  return (
    <Tooltip content={<PrTip d={d} />} maxWidth={320}>
      <span
        onClick={(e) => {
          e.stopPropagation()
          window.api.sys.openExternal(`${d.url}/checks`)
        }}
        style={{ font: '11px var(--font-mono)', color, cursor: 'pointer', whiteSpace: 'nowrap' }}
      >
        #{d.number} {mark}
      </span>
    </Tooltip>
  )
}

const CHECK_LOOK: Record<string, [string, string]> = {
  fail: ['✕', 'var(--c-red)'],
  pending: ['●', 'var(--c-amber)'],
  pass: ['✓', 'var(--c-green)'],
  skipped: ['–', 'var(--t4)']
}

/** The chip's tooltip: each check, the review, and how many comments. */
function PrTip({ d }: { d: PrDetails }): React.JSX.Element {
  const s = prSummary(d)
  // Failing first, then running, then the rest.
  const order = { fail: 0, pending: 1, pass: 2, skipped: 3 }
  const checks = d.checks.slice().sort((a, b) => order[a.state] - order[b.state])
  const review = d.reviewDecision === 'CHANGES_REQUESTED' ? ['changes requested', 'var(--c-red)'] : d.reviewDecision === 'APPROVED' ? ['approved', 'var(--c-green)'] : d.reviewDecision === 'REVIEW_REQUIRED' ? ['review required', 'var(--t2)'] : null
  return (
    <div style={{ whiteSpace: 'normal' }}>
      <TipTitle>
        Pull request #{d.number} · {s.text}
      </TipTitle>
      {checks.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {checks.slice(0, 8).map((c, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
              <span style={{ color: CHECK_LOOK[c.state][1], width: 10, flex: 'none', textAlign: 'center' }}>{CHECK_LOOK[c.state][0]}</span>
              <span style={{ color: 'var(--t2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
            </div>
          ))}
          {checks.length > 8 ? <div style={{ color: 'var(--t4)', marginLeft: 18 }}>+{checks.length - 8} more</div> : null}
        </div>
      ) : null}
      {review || d.comments.length ? (
        <div style={{ marginTop: checks.length ? 6 : 0, color: 'var(--t3)' }}>
          {review ? <span style={{ color: review[1] }}>{review[0]}</span> : null}
          {review && d.comments.length ? ' · ' : ''}
          {d.comments.length ? `${d.comments.length} comment${d.comments.length > 1 ? 's' : ''}` : ''}
        </div>
      ) : null}
      <TipNote>Click to open the checks on GitHub · checked {timeAgo(d.at)} ago</TipNote>
    </div>
  )
}

/** "↳ on SYT-9": the task this one builds on - a click finds its card. */
function BuildsOn({ task, parent }: { task: Task; parent: Task }): React.JSX.Element {
  const dispatch = useDispatch()
  const [hover, hoverProps] = useHover()
  const waiting = useAppSelector((s) => !!waitsFor(task, s.tasks))
  const merged = parent.col === 'done'
  return (
    <div
      title={
        merged
          ? `${parent.key} is merged - ${task.key} now compares with the default branch`
          : waiting
            ? `${task.key} starts from ${parent.key}'s branch, once ${parent.key} has one`
            : `${task.key}'s branch starts from ${parent.branch ?? parent.key}, and compares with it until ${parent.key} is merged`
      }
      style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: -3, font: '11.5px var(--font-mono)', color: waiting ? 'var(--c-amber)' : 'var(--t3)', minWidth: 0 }}
    >
      <span style={{ flex: 'none' }}>↳</span>
      <span style={{ flex: 'none' }}>{waiting ? 'after' : merged ? 'built on' : 'on'}</span>
      <span
        onClick={(e) => {
          e.stopPropagation()
          dispatch({ type: 'SET_BOARD_FOCUS', id: parent.id })
        }}
        {...hoverProps}
        style={{ color: 'var(--c-blue)', cursor: 'pointer', textDecoration: hover ? 'underline' : 'none', textUnderlineOffset: 3, flex: 'none' }}
      >
        {parent.key}
      </span>
      <span style={{ fontFamily: 'var(--font-ui)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{parent.title}</span>
    </div>
  )
}
