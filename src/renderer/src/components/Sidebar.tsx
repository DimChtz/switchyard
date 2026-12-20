import { runCommand } from '../lib/commands'
import { askFork } from './ForkTaskModal'
import { cantFork } from '../lib/agentSessions'
import React, { useEffect, useRef, useState } from 'react'
import type { AgentStatus, Project, Task } from '@shared/types'
import { shallowEqual, useAppSelector, useDispatch, useGetState } from '../store/AppStore'
import { useHover } from '../lib/useHover'
import { needsYou, statusColor, statusLabel, timeAgo } from '../lib/status'
import { liveTasks, tasksForProject, agentShort } from '../lib/derive'
import { IconButton, Menu, PinIcon, Tooltip, useContextMenu, type MenuAnchor, type MenuItem } from './ui'
import { folderItems, projectMenuItems, taskMenuItems } from '../lib/menus'
import { useDeleting } from '../lib/deleting'
import { anyFolded, foldOthers, toggleFold, unfoldAll, useFolded } from '../lib/sidebarFolds'
import { scratchId } from '@shared/scratch'
import { inParens, shortcut } from '../lib/shortcuts'
import { prefsFor } from '../lib/projectPrefs'
import { useInboxCount } from '../lib/inbox'
import { summaryUnseen, useActivity } from '../lib/activity'
import { dragSidebarEdge, setSidebarWidth, SIDEBAR_WIDTH, toggleSidebar, useSidebarMini, useSidebarWidth } from '../lib/sidebarMini'
import { useRealDiffStats } from '../lib/realGit'
import { useRenderCount } from '../lib/perf'
import { CONTEXT_WARN, contextShare, useAgentInsight } from '../lib/agentInsight'
import { todoProgress } from '../screens/workspace/terminal/AgentInsightView'
import { openToSide, TASK_DRAG_TYPE } from '../lib/taskSplit'
import { columnName } from '../lib/boardPrefs'
import { TaskHoverCard } from './TaskHoverCard'
import { TodoBar } from './TodoBar'
import { sinceOf, useStatusHistory } from '../lib/statusHistory'
import { useTicker } from '../lib/ticker'

const NAV_ICONS: Record<string, React.JSX.Element> = {
  projects: (
    <>
      <rect x="1.8" y="1.8" width="4.2" height="4.2" rx="1" />
      <rect x="8" y="1.8" width="4.2" height="4.2" rx="1" />
      <rect x="1.8" y="8" width="4.2" height="4.2" rx="1" />
      <rect x="8" y="8" width="4.2" height="4.2" rx="1" />
    </>
  ),
  agents: (
    <>
      <rect x="1.5" y="2.2" width="11" height="9.6" rx="1.4" />
      <path d="m4.2 5.6 1.8 1.4-1.8 1.4M7.4 9h2.4" />
    </>
  ),
  worktrees: (
    <>
      <circle cx="4" cy="3" r="1.3" />
      <circle cx="4" cy="11" r="1.3" />
      <circle cx="10.5" cy="4.6" r="1.3" />
      <path d="M4 4.3v5.4M10.5 5.9c0 2.4-2.2 2.9-4.4 3.3-.9.2-1.6.5-2 1" />
    </>
  ),
  usage: (
    <>
      <path d="M1.8 12.2h10.4" />
      <path d="M3.4 12.2V8.4M6.2 12.2V4.6M9 12.2V7M11.8 12.2V2.6" />
    </>
  ),
  inbox: (
    <>
      <path d="M1.8 8.2 3.4 2.6a.9.9 0 0 1 .9-.7h5.4a.9.9 0 0 1 .9.7l1.6 5.6v3a.8.8 0 0 1-.8.8H2.6a.8.8 0 0 1-.8-.8z" />
      <path d="M1.8 8.2h3l.8 1.4h2.8l.8-1.4h3" />
    </>
  ),
  team: (
    <>
      <path d="M2 3.2h6.6a.8.8 0 0 1 .8.8v3.4a.8.8 0 0 1-.8.8H5.2L3 10V8.2H2a.8.8 0 0 1-.8-.8V4a.8.8 0 0 1 .8-.8z" />
      <path d="M10.6 5.6h1.4a.8.8 0 0 1 .8.8v3.2a.8.8 0 0 1-.8.8h-.8v1.6L9.2 10.4H7" />
    </>
  ),
  prs: (
    <>
      <circle cx="3.6" cy="3.2" r="1.5" />
      <circle cx="3.6" cy="10.8" r="1.5" />
      <circle cx="10.4" cy="10.8" r="1.5" />
      <path d="M3.6 4.7v4.6M10.4 9.3V6.4a2 2 0 0 0-2-2H6.2" />
      <path d="M7.6 3.1 6.1 4.4l1.5 1.3" />
    </>
  ),
  processes: (
    <>
      <rect x="1.6" y="2" width="10.8" height="4" rx="1" />
      <rect x="1.6" y="8" width="10.8" height="4" rx="1" />
      <path d="M3.8 4h.01M3.8 10h.01M6.4 4h3.8M6.4 10h3.8" />
    </>
  ),
  map: (
    <>
      <rect x="1.6" y="1.6" width="10.8" height="10.8" rx="1.2" />
      <path d="M6.4 1.6v10.8M6.4 7.4h6M9.4 7.4v5" />
    </>
  ),
  summary: (
    <>
      <path d="M1.5 10.4h11M3.2 12.4h7.6" />
      <path d="M3.6 10.4a3.4 3.4 0 0 1 6.8 0" />
      <path d="M7 3.2v1.4M2.8 5.4l1 1M11.2 5.4l-1 1" />
    </>
  ),
  ask: (
    <>
      <circle cx="6.2" cy="6.2" r="4.4" />
      <path d="m9.4 9.4 3 3M5 5.1a1.3 1.3 0 0 1 2.5.5c0 .8-1.2 1-1.2 1.8M6.3 8.4v.05" />
    </>
  ),
  notes: (
    <>
      <path d="M3.5 1.5h7a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z" />
      <path d="M4.8 4.6h4.4M4.8 7h4.4M4.8 9.4h2.6" />
    </>
  )
}

function NavIcon({ name, size = 14 }: { name: keyof typeof NAV_ICONS; size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={size > 14 ? 1.05 : 1.2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>
      {NAV_ICONS[name]}
    </svg>
  )
}

const ST_ORDER: Record<NonNullable<AgentStatus>, number> = { failed: 0, waiting: 1, working: 2, paused: 3, done: 4 }

/** The project's tasks in progress, and any others with an agent (in review), the ones needing you first. */
function agentTasks(tasks: Task[]): Task[] {
  // (A paused agent - or one stopped by a restart - is still in progress.)
  const rank = (t: Task): number => (t.st ? ST_ORDER[t.st] : ST_ORDER.paused)
  return tasks.filter((t) => t.col === 'progress' || (t.agentKind && t.st)).sort((a, b) => rank(a) - rank(b))
}

function ProjectRow({ projectId }: { projectId: string }): React.JSX.Element {
  // (Its tasks by id, and the worst one's status: the rows show the rest.)
  const dispatch = useDispatch()
  const getState = useGetState()
  const [hover, hoverProps] = useHover()
  const project = useAppSelector((s) => s.projects.find((p) => p.id === projectId))!
  const taskCount = useAppSelector((s) => tasksForProject(s, projectId).length)
  const liveIds = useAppSelector((s) => agentTasks(tasksForProject(s, projectId)).map((t) => t.id), shallowEqual)
  const worstSt = useAppSelector((s) => agentTasks(tasksForProject(s, projectId))[0]?.st ?? null)
  const active = useAppSelector((s) => s.view === 'board' && s.projectId === projectId)
  const folded = useFolded(projectId)
  // Folded: how many of its tasks need you, so none goes unseen.
  const needCount = useAppSelector((s) => (folded ? agentTasks(tasksForProject(s, projectId)).filter((t) => needsYou(t)).length : 0))
  const ctx = useContextMenu(() => {
    const state = getState()
    const others = state.projects.filter((p) => p.id !== projectId)
    const folds: MenuItem[] = [
      { label: folded ? 'Expand' : 'Collapse', onClick: () => toggleFold(projectId) },
      ...(others.length ? [{ label: 'Collapse the Others', desc: 'only this one’s tasks', onClick: () => foldOthers(projectId, state.projects.map((p) => p.id)) }] : []),
      ...(anyFolded() ? [{ label: 'Expand All', onClick: unfoldAll }] : [])
    ]
    const rest = projectMenuItems(project, state.tasks, dispatch, { muted: state.prefs.mutedProjects })
    return [...folds, ...rest.map((m, i) => (i === 0 ? { ...m, separatorBefore: true } : m))]
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {ctx.menu}
      <div
        onClick={() => dispatch({ type: 'NAV', view: 'board', projectId })}
        onContextMenu={ctx.onContextMenu}
        {...hoverProps}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          height: 28,
          padding: '0 10px 0 2px',
          borderRadius: 7,
          background: active ? 'color-mix(in srgb, var(--ov) 6%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent',
          color: active ? 'var(--t1)' : 'var(--t2)',
          fontSize: 13,
          cursor: 'pointer'
        }}
      >
        <FoldChevron folded={folded} name={project.name} onToggle={() => toggleFold(projectId)} />
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            background: liveIds.length ? statusColor(worstSt) : 'var(--bd-4)',
            flex: 'none'
          }}
        />
        <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {project.name}
        </span>
        {needCount ? (
          <span title={`${needCount} ${needCount === 1 ? 'task needs' : 'tasks need'} you`} style={{ font: '10.5px var(--font-mono)', color: 'var(--c-amber)', padding: '0 5px', borderRadius: 8, background: 'color-mix(in srgb, var(--c-amber) 14%, transparent)' }}>
            {needCount}
          </span>
        ) : null}
        <span style={{ font: "11px var(--font-mono)", color: 'var(--t4)' }}>{taskCount}</span>
      </div>
      {folded ? null : (
        <div
          style={{
            margin: '2px 0 6px 13px',
            borderLeft: '1px solid var(--bd-1)',
            paddingLeft: 6,
            display: 'flex',
            flexDirection: 'column',
            gap: 1
          }}
        >
          {project.repoPath ? <ScratchRow project={project} /> : null}
          {liveIds.map((id) => (
            <TaskRow key={id} taskId={id} />
          ))}
        </div>
      )}
    </div>
  )
}

/** A project's fold toggle: its tasks shown or hidden (the row itself opens its board). */
function FoldChevron({ folded, name, onToggle }: { folded: boolean; name: string; onToggle: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      role="button"
      tabIndex={0}
      aria-expanded={!folded}
      aria-label={`${folded ? 'Show' : 'Hide'} ${name}’s tasks`}
      title={folded ? 'Show its tasks' : 'Hide its tasks'}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        e.stopPropagation()
        onToggle()
      }}
      {...hoverProps}
      style={{ width: 18, height: 20, flex: 'none', borderRadius: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', color: hover ? 'var(--t1)' : 'var(--t4)', background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent' }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" style={{ transform: folded ? 'none' : 'rotate(90deg)', transition: 'transform .12s' }}>
        <path d="M3.5 2 6.5 5l-3 3" />
      </svg>
    </span>
  )
}

/** The project's scratchpad: terminals, agents and files in its own folder, outside any task. */
function ScratchRow({ project }: { project: Project }): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const [hover, hoverProps] = useHover()
  const task = useAppSelector((s) => s.tasks.find((t) => t.id === scratchId(project.id)))
  const active = useAppSelector((s) => s.view === 'workspace' && s.taskId === scratchId(project.id))
  const live = !!task?.agentKind && (task.st === 'working' || task.st === 'waiting' || task.st === 'failed')
  const ctx = useContextMenu(() => {
    const state = getState()
    return task ? taskMenuItems(task, project, prefsFor(state, project.id), dispatch, { projects: state.projects }) : folderItems(project.repoPath, dispatch)
  })
  return (
    <div
      onClick={() => dispatch({ type: 'OPEN_SCRATCH', projectId: project.id })}
      onContextMenu={ctx.onContextMenu}
      title={`Terminals, agents and files in ${project.repoPath} - outside any task`}
      {...hoverProps}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        height: 26,
        padding: '0 8px',
        borderRadius: 7,
        background: active ? 'color-mix(in srgb, var(--ov) 6%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent',
        color: active ? 'var(--t1)' : 'var(--t3)',
        fontSize: 12.5,
        cursor: 'pointer'
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: 1.5, border: `1px solid ${live ? statusColor(task!.st) : 'var(--bd-5)'}`, background: live ? statusColor(task!.st) : 'transparent', flex: 'none', boxSizing: 'border-box' }} />
      <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Scratchpad</span>
      {task?.agentKind ? <span style={{ font: '10.5px var(--font-mono)', color: live ? statusColor(task.st) : 'var(--t4)' }}>{agentShort(task.agentKind)}</span> : null}
      {ctx.menu}
    </div>
  )
}

/**
 * A task in the sidebar - under its project, or in Pinned (with its key in place of the agent). Two
 * lines, as Claude's recents: the title, then what's going on - its agent's state, its pull request,
 * its changes.
 */
const TaskRow = React.memo(function TaskRow({ taskId }: { taskId: string }): React.JSX.Element {
  useRenderCount('Sidebar · TaskRow')
  // (Its own task and whether it's open - another task's activity doesn't re-render it.)
  const dispatch = useDispatch()
  const getState = useGetState()
  const [hover, hoverProps] = useHover()
  const task = useAppSelector((s) => s.tasks.find((t) => t.id === taskId))!
  const projects = useAppSelector((s) => s.projects)
  const projectName = useAppSelector((s) => s.projects.find((p) => p.id === task.projectId)?.name ?? '')
  const column = useAppSelector((s) => columnName(prefsFor(s, task.projectId), task.col))
  const barsOn = useAppSelector((s) => s.prefs.activityStrips !== false)
  const forkedFrom = useAppSelector((s) => (task.forkedFrom ? (s.tasks.find((t) => t.id === task.forkedFrom)?.key ?? null) : null))
  const stats = useRealDiffStats([task], projects)[task.id]
  const insight = useAgentInsight(task)
  const todo = todoProgress(insight)
  const full = contextShare(insight)
  const active = useAppSelector((s) => s.view === 'workspace' && s.taskId === taskId)
  const deleting = useDeleting(taskId)
  const ctx = useContextMenu(() => {
    const state = getState()
    const beside = state.view === 'workspace' && state.taskId && state.taskId !== taskId ? () => void openToSide(getState(), taskId, dispatch) : undefined
    return taskMenuItems(task, state.projects.find((p) => p.id === task.projectId), prefsFor(state, task.projectId), dispatch, { projects: state.projects, beside })
  })
  const label = task.st === 'done' ? 'done' : task.agentKind ? statusLabel(task) || 'stopped' : ''
  const waiting = needsYou(task)
  // How long it's been waiting for you (moves along once a minute).
  const since = sinceOf(useStatusHistory(taskId), task.st)
  useTicker(60_000, waiting && since !== null)
  const waited = waiting && since !== null && Date.now() - since >= 60_000 ? timeAgo(since) : null
  // Two lines under the title: its agent (state, to-dos, context), then its work (pull request, changes).
  const agentMeta: React.ReactNode[] = []
  if (deleting)
    agentMeta.push(
      <span key="x" style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--c-red)' }}>
        <span className="sy-breathe" style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--c-red)' }} />
        {deleting}
      </span>
    )
  else {
    // Its key first: the title has the row's full width.
    agentMeta.push(
      <span key="k" style={{ display: 'flex', alignItems: 'center', gap: 4, font: '10.5px var(--font-mono)', color: 'var(--t4)' }}>
        {task.pinnedAt ? <PinIcon size={9} title="Pinned - right-click to unpin" /> : null}
        {task.key}
      </span>
    )
    if (task.agentKind) agentMeta.push(<span key="a" style={{ color: waiting ? 'var(--c-amber)' : task.st === 'working' ? 'var(--c-green)' : 'var(--t4)' }}>{agentShort(task.agentKind)}{label ? ` · ${label}` : ''}{waited ? ` · ${waited}` : ''}</span>)
    else if (task.st === 'done') agentMeta.push(<span key="a" style={{ color: statusColor(task.st) }}>done</span>)
  }
  if (todo && task.col !== 'done') agentMeta.push(<span key="t" style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{todo.done}/{todo.total}</span>)
  if (full !== null && full >= CONTEXT_WARN && task.col !== 'done' && (task.st === 'working' || task.st === 'waiting')) agentMeta.push(<span key="c" style={{ color: 'var(--c-red)', fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>ctx {Math.round(full * 100)}%</span>)
  const workMeta: React.ReactNode[] = []
  if (task.pr) workMeta.push(<span key="p" style={{ color: prColor(task.pr.state) }}>PR{task.pr.number ? ` #${task.pr.number}` : ''}</span>)
  if (stats && (stats.added || stats.deleted)) {
    workMeta.push(
      <span key="d" style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
        <span style={{ color: 'var(--c-green)' }}>+{stats.added}</span> <span style={{ color: 'var(--c-red)' }}>−{stats.deleted}</span>
      </span>
    )
  }
  const card = <TaskHoverCard task={task} project={projectName} column={column} stats={stats} insight={insight} forkedFrom={forkedFrom} />
  return (
    <Tooltip content={card} side maxWidth={360}>
    <div
      onClick={(e) => {
        // Alt-click: next to the task that's open (as VS Code's "open to the side").
        if (deleting) return
        if (e.altKey && !task.scratch && openToSide(getState(), taskId, dispatch)) return
        if (task.scratch) dispatch({ type: 'OPEN_SCRATCH', projectId: task.projectId })
        else dispatch({ type: 'OPEN_TASK', taskId })
      }}
      onContextMenu={deleting ? (e) => e.preventDefault() : ctx.onContextMenu}
      aria-busy={deleting ? true : undefined}
      title={deleting ? `Deleting ${task.key} - ${deleting.replace(/…$/, '').toLowerCase()}` : undefined}
      // Dragged onto the workspace: it opens beside the open task.
      draggable={!task.scratch}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'copy'
        e.dataTransfer.setData(TASK_DRAG_TYPE, taskId)
      }}
      {...hoverProps}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        padding: '5px 8px',
        borderRadius: 7,
        background: active ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent',
        color: active ? 'var(--t1)' : 'var(--t2)',
        cursor: deleting ? 'progress' : 'pointer',
        opacity: deleting ? 0.55 : 1,
        transition: 'opacity .2s'
      }}
    >
      <span style={{ width: 6, height: 6, marginTop: 6, borderRadius: '50%', background: statusColor(task.st), flex: 'none', boxShadow: waiting ? '0 0 0 3px color-mix(in srgb, var(--c-amber) 22%, transparent)' : 'none' }} />
      <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, flex: 1 }}>
        {/* The title on up to two lines, the row's full width. */}
        <span style={{ minWidth: 0, fontSize: 12.5, lineHeight: '17px', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' } as React.CSSProperties}>{task.title}</span>
        <MetaLine items={agentMeta} />
        <MetaLine items={workMeta} />
        {barsOn && insight?.todos?.length && task.col !== 'done' ? (
          <span style={{ display: 'block', marginTop: 4, marginBottom: 1 }}>
            <TodoBar todos={insight.todos} working={task.st === 'working'} height={2} />
          </span>
        ) : null}
      </span>
      {ctx.menu}
    </div>
    </Tooltip>
  )
})

/** A line of a task row's facts, dot-separated. */
function MetaLine({ items }: { items: React.ReactNode[] }): React.JSX.Element | null {
  if (!items.length) return null
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6, font: '11px var(--font-ui)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', minWidth: 0 }}>
      {items.map((m, i) => (
        <React.Fragment key={i}>
          {i ? <span style={{ color: 'var(--t5)' }}>·</span> : null}
          {m}
        </React.Fragment>
      ))}
    </span>
  )
}

function prColor(state: string | null | undefined): string {
  // (As the workspace header's.)
  return state === 'MERGED' ? 'var(--c-green)' : state === 'CLOSED' ? 'var(--c-red)' : 'var(--c-blue)'
}

type NavItem = { icon: keyof typeof NAV_ICONS; label: string; key: string; active: boolean; badge?: number; dot?: string; onClick: () => void }

function useNav(): NavItem[] {
  const dispatch = useDispatch()
  const needsCount = useAppSelector((s) => liveTasks(s).filter(needsYou).length)
  // What waits on you, everywhere (the Inbox).
  const inboxCount = useInboxCount()
  const activity = useActivity()
  const prefs = useAppSelector((s) => s.prefs)
  const v = useAppSelector((s) => s.view)
  const nav = (icon: NavItem['icon'], label: string, view: typeof v, more: Partial<NavItem> = {}): NavItem => ({
    icon,
    label,
    key: shortcut(`nav-${icon === 'projects' ? 'dashboard' : icon}`),
    active: v === view,
    onClick: () => dispatch({ type: 'NAV', view }),
    ...more
  })
  return [
    nav('projects', 'Projects', 'dashboard'),
    nav('agents', 'Agents', 'agents', { badge: needsCount || undefined }),
    nav('worktrees', 'Worktrees', 'worktrees'),
    nav('prs', 'Pull requests', 'prs'),
    nav('notes', 'Notes', 'notes', { onClick: () => dispatch({ type: 'OPEN_NOTE', id: null }) }),
    nav('usage', 'Usage', 'usage'),
    nav('team', 'Team', 'team'),
    nav('inbox', 'Inbox', 'inbox', { badge: inboxCount || undefined }),
    nav('summary', 'Summary', 'summary', { dot: summaryUnseen(activity, prefs, Date.now()) ? 'Today’s summary is ready' : undefined }),
    nav('map', 'Map', 'map'),
    nav('processes', 'Processes', 'processes'),
    nav('ask', 'Ask the repo', 'ask')
  ]
}

function useUser(): { user: string | null; codeHome: string } {
  const projectCount = useAppSelector((s) => s.projects.length)
  const cloneDirPref = useAppSelector((s) => s.prefs.cloneDir)
  const [user, setUser] = useState<string | null>(null)
  const [cloneDir, setCloneDir] = useState('')
  useEffect(() => {
    window.api.repos.userName().then(setUser)
  }, [])
  // Where projects live (the clone folder follows them), shown home-relative.
  useEffect(() => {
    window.api.repos.cloneDir().then(setCloneDir)
  }, [projectCount, cloneDirPref])
  const home = window.api.sys.homeDir
  return { user, codeHome: cloneDir.toLowerCase().startsWith(home.toLowerCase()) ? '~' + cloneDir.slice(home.length).replace(/\\/g, '/') : cloneDir }
}

const SIDEBAR_ICON = (
  <svg width="16" height="16" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.1">
    <rect x="1.5" y="2" width="11" height="10" rx="1.5" />
    <path d="M5 2v10" />
  </svg>
)

const GEAR_ICON = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </svg>
)

/**
 * The left edge: VS Code's activity bar (the views, settings at the bottom) and, beside it, the task
 * sidebar - new task, pinned tasks, the projects with their agents' tasks (as Claude's recents).
 * ⌘B hides the task sidebar, leaving the bar (with the projects on it).
 */
function SidebarImpl(): React.JSX.Element {
  const mini = useSidebarMini()
  return (
    <>
      <ActivityBar showProjects={mini} />
      {mini ? null : <TaskSidebar />}
    </>
  )
}

function TaskSidebar(): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const project = useAppSelector((s) => s.projects.find((p) => p.id === s.projectId) ?? s.projects[0])
  // As File → New task: on the current project's board (or the first project's).
  const newTask = (): void => {
    if (!project) return dispatch({ type: 'OPEN_ADD_PROJECT' })
    const state = getState()
    if (state.view !== 'board' || state.projectId !== project.id) dispatch({ type: 'NAV', view: 'board', projectId: project.id })
    dispatch({ type: 'BEGIN_ADD_TASK' })
  }
  const width = useSidebarWidth()

  return (
    <div
      style={{
        width,
        flex: 'none',
        position: 'relative',
        background: 'var(--bg-chrome)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        color: 'var(--t2)'
      }}
    >
      <div style={{ height: 35, flex: 'none', display: 'flex', alignItems: 'center', padding: '0 6px 0 16px' }}>
        <span style={{ flex: 1, font: '600 11px var(--font-ui)', letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--t3)' }}>Tasks</span>
        <RailButton w={26} h={26} title={`Hide sidebar${inParens('toggle-sidebar')}`} onClick={toggleSidebar}>
          {SIDEBAR_ICON}
        </RailButton>
      </div>
      <div style={{ padding: '2px 10px 10px', flex: 'none' }}>
        <NewTaskButton onClick={newTask} disabled={!project} label={project ? `New task in ${project.name}` : 'Add a project'} />
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 8px 10px', display: 'flex', flexDirection: 'column' }}>
        <PinnedList />
        <ProjectsHeading padding="10px 10px 4px" />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <ProjectList />
        </div>
      </div>
      <SidebarEdge />
    </div>
  )
}

/** Its right edge: drag to resize (far enough in, it folds to the rail); double-click for its usual width. */
function SidebarEdge(): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    if (!dragging) return
    const up = (): void => setDragging(false)
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [dragging])
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      title="Drag to resize · double-click to reset"
      onMouseDown={(e) => {
        if (e.button !== 0) return
        setDragging(true)
        dragSidebarEdge(e)
      }}
      onDoubleClick={() => setSidebarWidth(SIDEBAR_WIDTH)}
      {...hoverProps}
      style={{ position: 'absolute', top: 0, bottom: 0, right: -3, width: 6, cursor: 'col-resize', zIndex: 5, display: 'flex', justifyContent: 'center' }}
    >
      <span style={{ width: 2, height: '100%', background: hover || dragging ? 'color-mix(in srgb, var(--c-blue) 55%, transparent)' : 'transparent', transition: 'background .12s .08s' }} />
    </div>
  )
}

/** The sidebar's first action, as Claude's "New chat". */
function NewTaskButton({ onClick, disabled, label }: { onClick: () => void; disabled: boolean; label: string }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const key = shortcut('new-task')
  return (
    <div
      onClick={onClick}
      title={label}
      {...hoverProps}
      style={{
        height: 32,
        display: 'flex',
        alignItems: 'center',
        gap: 9,
        padding: '0 10px',
        borderRadius: 8,
        border: '1px solid var(--bd-2)',
        background: hover ? 'color-mix(in srgb, var(--ov) 6%, transparent)' : 'color-mix(in srgb, var(--ov) 3%, transparent)',
        color: 'var(--t1)',
        font: '500 13px var(--font-ui)',
        cursor: 'pointer',
        opacity: disabled ? 0.85 : 1
      }}
    >
      <span style={{ width: 18, height: 18, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--t1)', color: 'var(--bg-chrome)', flex: 'none' }}>
        <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M5 1.5v7M1.5 5h7" />
        </svg>
      </span>
      <span style={{ flex: 1 }}>{disabled ? 'Add a project' : 'New task'}</span>
      {key && !disabled ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)' }}>{key}</span> : null}
    </div>
  )
}

/** Pinned tasks, from every project, in the order they were pinned (right-click a task → Pin). */
function PinnedList(): React.JSX.Element | null {
  const pinned = useAppSelector(
    (s) =>
      s.tasks
        .filter((t) => t.pinnedAt && !t.archivedAt)
        .sort((a, b) => a.pinnedAt! - b.pinnedAt!)
        .map((t) => t.id),
    shallowEqual
  )
  if (!pinned.length) return null
  return (
    <>
      <SectionLabel padding="10px 10px 4px">Pinned</SectionLabel>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, flex: 'none' }}>
        {pinned.map((id) => (
          <TaskRow key={id} taskId={id} />
        ))}
      </div>
    </>
  )
}

function SectionLabel({ padding, children, action }: { padding: string; children: React.ReactNode; action?: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', padding, minHeight: 22, font: '500 12px var(--font-ui)', color: 'var(--t4)', flex: 'none' }}>
      <span style={{ flex: 1 }}>{children}</span>
      {action}
    </div>
  )
}

function ProjectsHeading({ padding }: { padding: string }): React.JSX.Element {
  const dispatch = useDispatch()
  return (
    <SectionLabel padding={padding} action={<AddProjectButton onClick={() => dispatch({ type: 'OPEN_ADD_PROJECT' })} />}>
      Projects
    </SectionLabel>
  )
}

function ProjectList(): React.JSX.Element {
  const dispatch = useDispatch()
  const projectIds = useAppSelector((s) => s.projects.map((p) => p.id), shallowEqual)
  return (
    <>
      {projectIds.map((id) => (
        <ProjectRow key={id} projectId={id} />
      ))}
      {projectIds.length === 0 ? (
        <span onClick={() => dispatch({ type: 'OPEN_ADD_PROJECT' })} style={{ padding: '4px 10px', font: '12.5px/1.5 var(--font-ui)', color: 'var(--t4)', cursor: 'pointer' }}>
          None yet - <span style={{ color: 'var(--c-blue)' }}>add a repository</span>
        </span>
      ) : null}
    </>
  )
}

function Avatar({ user, size = 26 }: { user: string | null; size?: number }): React.JSX.Element {
  return (
    <span style={{ width: size, height: size, flex: 'none', borderRadius: '50%', background: 'var(--bd-3)', color: 'var(--t1)', font: `600 ${size > 24 ? 11 : 10}px/${size}px var(--font-ui)`, textAlign: 'center' }}>
      {initials(user)}
    </span>
  )
}

/** A square icon button (the collapse button, the projects on the bar). */
function RailButton({
  w = 34,
  h = 30,
  title,
  active,
  onClick,
  style,
  children
}: {
  w?: number
  h?: number
  title: string
  active?: boolean
  onClick: () => void
  style?: React.CSSProperties
  children: React.ReactNode
}): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      onClick={onClick}
      title={title}
      {...hoverProps}
      style={{
        width: w,
        height: h,
        flex: 'none',
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        cursor: 'pointer',
        background: hover ? 'color-mix(in srgb, var(--ov) 6%, transparent)' : active ? 'color-mix(in srgb, var(--ov) 7%, transparent)' : 'transparent',
        color: hover || active ? 'var(--t1)' : 'var(--t3)',
        ...style
      }}
    >
      {children}
    </span>
  )
}

/** One of the activity bar's views: a 48px square, the open one marked on its left edge (as VS Code's). */
function ActivityItem({ n }: { n: NavItem }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div
      onClick={n.onClick}
      title={`${n.label}${n.key ? ` (${n.key})` : ''}`}
      aria-label={n.label}
      {...hoverProps}
      style={{
        width: 48,
        height: 42,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        cursor: 'pointer',
        color: n.active || hover ? 'var(--t1)' : 'var(--t3)'
      }}
    >
      {/* The open view: a rounded highlight (hover: a fainter one). */}
      <span
        style={{
          position: 'absolute',
          inset: '3px 6px',
          borderRadius: 9,
          background: n.active ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent'
        }}
      />
      <span style={{ position: 'relative', display: 'flex' }}>
        <NavIcon name={n.icon} size={20} />
      </span>
      {n.badge ? (
        <span
          style={{
            position: 'absolute',
            bottom: 5,
            right: 6,
            minWidth: 15,
            height: 15,
            boxSizing: 'border-box',
            padding: '0 4px',
            borderRadius: 8,
            background: 'var(--c-amber)',
            color: 'var(--bg-chrome)',
            font: '600 9.5px/15px var(--font-mono)',
            textAlign: 'center'
          }}
        >
          {n.badge > 99 ? '99+' : n.badge}
        </span>
      ) : n.dot ? (
        <span title={n.dot} style={{ position: 'absolute', bottom: 10, right: 11, width: 7, height: 7, borderRadius: '50%', background: 'var(--c-blue)', boxShadow: '0 0 0 2px var(--bg-chrome)' }} />
      ) : null}
    </div>
  )
}

/**
 * VS Code's activity bar: the app's views, settings at the bottom. With the task sidebar hidden it
 * also holds the projects (hovering them shows them, and their agents' tasks, beside it).
 */
function ActivityBar({ showProjects }: { showProjects: boolean }): React.JSX.Element {
  const dispatch = useDispatch()
  const projectIds = useAppSelector((s) => s.projects.map((p) => p.id), shallowEqual)
  const view = useAppSelector((s) => s.view)
  const nav = useNav()
  const [gearHover, gearHoverProps] = useHover()
  const [pop, setPop] = useState<{ left: number; top: number } | null>(null)
  const projectsRef = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  const popIn = (): void => {
    window.clearTimeout(closeTimer.current)
    const r = projectsRef.current?.getBoundingClientRect()
    if (r && !pop) setPop({ left: r.right - 6, top: r.top - 6 })
  }
  const popOut = (): void => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setPop(null), 180)
  }

  return (
    <div
      style={{
        width: 48,
        flex: 'none',
        background: 'var(--bg-chrome)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        minHeight: 0,
        color: 'var(--t2)',
        position: 'relative',
        zIndex: 12
      }}
    >
      <div style={{ flex: 1, minHeight: 0, width: '100%', overflowY: 'auto', overflowX: 'hidden', scrollbarWidth: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        {nav.map((n) => (
          <ActivityItem key={n.icon} n={n} />
        ))}
        {showProjects ? (
          <>
            {projectIds.length ? <div style={{ width: 24, height: 1, flex: 'none', background: 'var(--bd-2)', margin: '8px 0' }} /> : null}
            <div ref={projectsRef} onMouseEnter={projectIds.length ? popIn : undefined} onMouseLeave={popOut} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, width: '100%' }}>
              {projectIds.map((id) => (
                <MiniProject key={id} projectId={id} />
              ))}
            </div>
          </>
        ) : null}
      </div>
      {pop && showProjects && projectIds.length > 0 ? (
        <div onMouseEnter={popIn} onMouseLeave={popOut} style={{ position: 'fixed', left: pop.left, top: pop.top, paddingLeft: 6, zIndex: 900 }}>
          <div
            style={{
              width: 260,
              maxHeight: `min(520px, calc(100vh - ${pop.top + 12}px))`,
              overflow: 'auto',
              boxSizing: 'border-box',
              background: 'var(--bg-menu)',
              border: '1px solid var(--bd-4)',
              borderRadius: 8,
              boxShadow: '0 16px 40px color-mix(in srgb, var(--sh) 55%, transparent)',
              padding: 6,
              display: 'flex',
              flexDirection: 'column',
              gap: 1
            }}
          >
            <ProjectsHeading padding="4px 10px 6px" />
            <ProjectList />
          </div>
        </div>
      ) : null}
      {showProjects ? (
        <div
          onClick={toggleSidebar}
          title={`Show sidebar${inParens('toggle-sidebar')}`}
          style={{ width: 48, height: 40, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--t3)' }}
        >
          {SIDEBAR_ICON}
        </div>
      ) : null}
      <CreateButton />
      <ProfileButton />
      <div
        onClick={() => dispatch({ type: 'OPEN_SETTINGS', section: 'general' })}
        title={`Settings${inParens('preferences')}`}
        aria-label="Settings"
        {...gearHoverProps}
        style={{
          width: 48,
          height: 46,
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          color: view === 'settings' || gearHover ? 'var(--t1)' : 'var(--t3)',
          position: 'relative'
        }}
      >
        <span style={{ position: 'absolute', inset: '4px 6px', borderRadius: 9, background: view === 'settings' ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : gearHover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent' }} />
        <span style={{ position: 'relative', display: 'flex' }}>{GEAR_ICON}</span>
      </div>
    </div>
  )
}

/** A button at the bottom of the activity bar, as the gear (square highlight, a menu above it). */
function BarButton({ title, open, onClick, children, btnRef }: { title: string; open: boolean; onClick: () => void; children: React.ReactNode; btnRef: React.RefObject<HTMLDivElement> }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div
      ref={btnRef}
      onClick={onClick}
      title={open ? undefined : title}
      aria-label={title}
      {...hoverProps}
      style={{ width: 48, height: 42, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: open || hover ? 'var(--t1)' : 'var(--t3)', position: 'relative' }}
    >
      <span style={{ position: 'absolute', inset: '3px 6px', borderRadius: 9, background: open ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent' }} />
      <span style={{ position: 'relative', display: 'flex' }}>{children}</span>
    </div>
  )
}

/** "+": everything that can be made - a task, a project, a note… (as File's first items), in one place. */
function CreateButton(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const { open, toggle, close } = useBarMenu()
  const getState = useGetState()
  const items = (): MenuItem[] => {
    const s = getState()
    const project = s.projects.find((p) => p.id === s.projectId) ?? s.projects[0]
    const task = s.view === 'workspace' ? s.tasks.find((t) => t.id === s.taskId) : undefined
    const k = (id: string): string | undefined => shortcut(id) || undefined
    return [
      { label: project ? `New task in ${project.name}` : 'New task', glyph: '◆', glyphColor: 'var(--c-blue)', shortcut: k('new-task'), disabled: !project, onClick: () => runCommand('new-task') },
      { label: 'Quick capture…', glyph: '✦', glyphColor: 'var(--c-amber)', disabled: !s.projects.length, onClick: () => runCommand('quick-capture') },
      { label: 'New note', glyph: '¶', glyphColor: 'var(--t2)', shortcut: k('new-note'), onClick: () => runCommand('new-note') },
      { label: 'New project…', glyph: '▣', glyphColor: 'var(--c-green)', shortcut: k('new-project'), separatorBefore: true, onClick: () => runCommand('new-project') },
      { label: 'Bring in outside work…', glyph: '⇣', glyphColor: 'var(--t2)', disabled: !project, onClick: () => runCommand('outside-work') },
      ...(project?.repoPath ? [{ label: 'Open scratchpad', glyph: '›', glyphColor: 'var(--t3)', onClick: () => runCommand('open-scratch') }] : []),
      ...(task
        ? [
            { label: 'New terminal', glyph: '›', glyphColor: 'var(--t2)', separatorBefore: true, onClick: () => runCommand('ws-new-terminal') },
            { label: 'New browser tab', glyph: '◍', glyphColor: 'var(--c-blue)', onClick: () => runCommand('ws-browser') },
            ...(!task.scratch && !cantFork(task) ? [{ label: `Fork ${task.key}…`, glyph: '⑂', glyphColor: 'var(--t2)', onClick: () => askFork(task.id) }] : [])
          ]
        : [])
    ]
  }
  return (
    <>
      <BarButton title="Create…" open={open} onClick={toggle} btnRef={ref}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M9 3.5v11M3.5 9h11" />
        </svg>
      </BarButton>
      {open && ref.current ? <Menu anchor={sideOf(ref.current)} items={items()} minWidth={230} onClose={close} /> : null}
    </>
  )
}

/** A bar button's menu: open/closed - a click on the button that just closed it (by pressing outside it) doesn't reopen it. */
function useBarMenu(): { open: boolean; toggle: () => void; close: () => void } {
  const [open, setOpen] = useState(false)
  const closedAt = useRef(0)
  return {
    open,
    toggle: () => {
      if (Date.now() - closedAt.current > 250) setOpen((v) => !v)
    },
    close: () => {
      closedAt.current = Date.now()
      setOpen(false)
    }
  }
}

/** Beside a bottom button of the bar, rising from its bottom edge. */
function sideOf(el: HTMLElement): MenuAnchor {
  const r = el.getBoundingClientRect()
  return { x: r.right + 2, y: r.bottom - 4 }
}

/** You: who git says you are and where projects live - and the pages about you (usage, agents…). Not Settings (the gear's). */
function ProfileButton(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const { open, toggle, close } = useBarMenu()
  const dispatch = useDispatch()
  const { user, codeHome } = useUser()
  const items: MenuItem[] = [
    { label: 'Usage & spending', glyph: '▤', glyphColor: 'var(--c-green)', onClick: () => runCommand('nav-usage') },
    { label: 'Agents', glyph: '◆', glyphColor: 'var(--c-blue)', onClick: () => runCommand('nav-agents') },
    { label: 'Daily summary', glyph: '☼', glyphColor: 'var(--c-amber)', onClick: () => runCommand('nav-summary') },
    { label: 'Open projects folder', glyph: '▢', glyphColor: 'var(--t2)', separatorBefore: true, onClick: () => window.api.repos.cloneDir().then((d) => window.api.sys.reveal(d)).catch(() => {}) },
    { label: 'Floating agents window', glyph: '▤', glyphColor: 'var(--t2)', shortcut: shortcut('mini-window') || undefined, onClick: () => runCommand('mini-window') },
    { label: 'Keyboard shortcuts', glyph: '⌨', glyphColor: 'var(--t2)', onClick: () => runCommand('keyboard-shortcuts') },
    { label: 'Check for updates…', glyph: '↻', glyphColor: 'var(--t2)', onClick: () => runCommand('check-updates') },
    { label: 'Git identity…', glyph: '@', glyphColor: 'var(--t3)', onClick: () => dispatch({ type: 'OPEN_SETTINGS', section: 'general' }) }
  ]
  const intro = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 2px 6px' }}>
      <Avatar user={user} size={30} />
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.3 }}>
        <span style={{ font: '600 13px var(--font-ui)', color: 'var(--t1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user ?? 'You'}</span>
        <span title={codeHome} style={{ font: '11px var(--font-mono)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          projects in {codeHome}
        </span>
      </span>
    </div>
  )
  return (
    <>
      <BarButton title={user ? `${user} - your usage, agents and folders` : 'You'} open={open} onClick={toggle} btnRef={ref}>
        <Avatar user={user} size={24} />
      </BarButton>
      {open && ref.current ? <Menu anchor={sideOf(ref.current)} items={items} width={250} intro={intro} onClose={close} /> : null}
    </>
  )
}

function MiniProject({ projectId }: { projectId: string }): React.JSX.Element {
  const dispatch = useDispatch()
  const project = useAppSelector((s) => s.projects.find((p) => p.id === projectId))!
  const worstSt = useAppSelector((s) => agentTasks(tasksForProject(s, projectId))[0]?.st)
  const active = useAppSelector((s) => s.projectId === projectId)
  const ini = project.name
    .split(/[-_ .]+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
  return (
    <RailButton
      title={project.name}
      active={active}
      onClick={() => dispatch({ type: 'NAV', view: 'board', projectId })}
      style={{ font: "600 11px var(--font-mono)", textTransform: 'uppercase' }}
    >
      {ini}
      <span style={{ position: 'absolute', bottom: 4, right: 5, width: 6, height: 6, borderRadius: '50%', background: worstSt !== undefined ? statusColor(worstSt) : 'var(--bd-4)', boxShadow: '0 0 0 2px var(--bg-chrome)' }} />
    </RailButton>
  )
}

function initials(name: string | null): string {
  if (!name) return '·'
  const parts = name.split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

function AddProjectButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  return (
    <IconButton size={18} title={`New project${inParens('new-project')}`} onClick={onClick} style={{ fontSize: 15, color: 'var(--t3)' }}>
      +
    </IconButton>
  )
}

/** (Memoized: it re-renders for what it reads of the store, not with the app around it.) */
export const Sidebar = React.memo(SidebarImpl)
