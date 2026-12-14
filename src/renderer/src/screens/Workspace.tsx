import { every } from '../lib/ticker'
import { XIcon } from '../components/ui'
import { useRenderCount } from '../lib/perf'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore, useDispatch, shallowEqual, useAppSelector, useGetState } from '../store/AppStore'
import { clock, statusColor, statusLabel, timeAgo, wakeAt } from '../lib/status'
import { checksMessage, prSummary, reviewMessage } from '@shared/pr'
import { agentShort } from '../lib/derive'
import { WorkspaceBench } from './workspace/WorkspaceBench'
import { Button, IconButton, Menu, confirm, type MenuAnchor, type MenuItem } from '../components/ui'
import { taskMenuItems } from '../lib/menus'
import { attachRepo, commitMessageFor, discoverPr, finishGone, finishWithPr, mergeTask, openPullRequest, pushTask, recreateWorktree, reviewReady, taskDirty } from '../lib/taskActions'
import { finishTask } from '../lib/finishTask'
import { checkoutsOf, repoDir, reposOf } from '../lib/multiRepo'
import { useHover } from '../lib/useHover'
import type { Project, PullRequest, RemoteInfo, Task } from '@shared/types'
import { prefsFor } from '../lib/projectPrefs'
import { ConflictsLine } from '../components/Conflicts'
import { AlertAction, AlertLine } from '../components/AlertLine'
import { conflictsOf, useConflicts } from '../lib/conflicts'
import { baseOf } from '../lib/stack'
import { liveParent } from '@shared/stack'
import { errText } from '../lib/errors'
import { columnName } from '../lib/boardPrefs'
import { useHeadBranch } from '../lib/headBranch'
import { closeSplit, openToSide, setSplitRatio, setTaskSplit, TASK_DRAG_TYPE, useTaskSplit, workspacePanes } from '../lib/taskSplit'
import { dragWith } from './workspace/layout/EditorArea'
import { ContextRing } from './workspace/terminal/AgentInsightView'
import { showInWorkspace, wsOpen } from '../lib/wsStore'
import { openWeb } from '../lib/webTabs'
import { LayoutSwitch } from '../components/LayoutSwitch'
import { openPr } from './workspace/PrTab'
import { closeSatellite, openSatellite, usePoppedOut } from '../lib/satellites'

/**
 * The open task's workspace - or two tasks side by side (alt-click a task, or "Open to the side"), each
 * with its own header and layout, the divider between them dragged to resize. A click in one focuses it.
 */
export function Workspace(): React.JSX.Element | null {
  useRenderCount('ws · Workspace')
  // (Only its tasks: another task's activity doesn't re-render the workspace.)
  const dispatch = useDispatch()
  const getState = useGetState()
  const stored = useTaskSplit()
  const taskId = useAppSelector((s) => s.taskId)
  const { ids, split } = useAppSelector(
    (s) => workspacePanes(stored, s.taskId, s.tasks),
    (a, b) => shallowEqual(a.ids, b.ids) && a.split?.ratio === b.split?.ratio && a.split?.last === b.split?.last
  )
  const paneTasks = useAppSelector((s) => ids.map((id) => s.tasks.find((t) => t.id === id)), shallowEqual)
  const projects = useAppSelector((s) => s.projects)
  const row = useRef<HTMLDivElement>(null)
  // A task dragged from the sidebar: the half it would open in.
  const [dropSide, setDropSide] = useState<0 | 1 | null>(null)
  useEffect(() => {
    const end = (): void => setDropSide(null)
    window.addEventListener('dragend', end)
    window.addEventListener('drop', end)
    return () => {
      window.removeEventListener('dragend', end)
      window.removeEventListener('drop', end)
    }
  }, [])
  // What's shown is what's remembered (an opened task took the place of the one focused last).
  useEffect(() => {
    if (split) setTaskSplit(() => split)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [split?.ids[0], split?.ids[1], split?.last])
  const panes = paneTasks
    .filter((t): t is Task => !!t)
    .map((task) => ({ task, project: projects.find((p) => p.id === task.projectId) }))
    .filter((p): p is { task: Task; project: Project } => !!p.project)
  if (!panes.length) return null
  const two = panes.length === 2 && !!split
  const onResize = (e: React.MouseEvent): void => {
    e.preventDefault()
    const r = row.current?.getBoundingClientRect()
    if (!r) return
    dragWith('col-resize', (ev) => setSplitRatio((ev.clientX - r.left) / r.width))
  }
  // (Keyed by task, side by side in one list: a pane keeps its terminals when the other opens or closes.)
  const children: React.ReactNode[] = []
  panes.forEach(({ task, project }, i) => {
    if (i === 1) children.push(<PaneDivider key="divider" onDown={onResize} onReset={() => setSplitRatio(0.5)} />)
    const focused = task.id === taskId
    children.push(
      <div
        key={task.id}
        onMouseDownCapture={() => (!focused ? dispatch({ type: 'OPEN_TASK', taskId: task.id }) : undefined)}
        style={{
          flex: two ? `${i === 0 ? split!.ratio : 1 - split!.ratio} 1 0` : '1 1 0',
          minWidth: two ? 380 : 0,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          // Two tasks: each its own rounded box (as two tabs), the focused one ringed as a focused tab is.
          ...(two
            ? {
                borderRadius: 10,
                overflow: 'hidden',
                background: 'var(--bg-app)',
                border: '1px solid var(--bd-2)',
                boxShadow: focused ? '0 0 0 1px color-mix(in srgb, var(--c-blue) 45%, transparent)' : 'none',
                borderColor: focused ? 'color-mix(in srgb, var(--c-blue) 45%, transparent)' : 'var(--bd-2)',
                transition: 'border-color .12s, box-shadow .12s'
              }
            : {})
        }}
      >
        <PoppedOrBody
          key={task.id}
          task={task}
          project={project}
          pane={
            two
              ? {
                  focused,
                  onClose: () => {
                    const other = panes[1 - i].task.id
                    closeSplit()
                    if (focused) dispatch({ type: 'OPEN_TASK', taskId: other })
                  }
                }
              : undefined
          }
        />
      </div>
    )
  })
  return (
    <div
      ref={row}
      // (Captured: the terminals and editors under it would take the drop otherwise.)
      onDragOverCapture={(e) => {
        if (!e.dataTransfer.types.includes(TASK_DRAG_TYPE)) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
        const r = e.currentTarget.getBoundingClientRect()
        const side: 0 | 1 = e.clientX < r.left + r.width / 2 ? 0 : 1
        if (side !== dropSide) setDropSide(side)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropSide(null)
      }}
      onDropCapture={(e) => {
        const id = e.dataTransfer.getData(TASK_DRAG_TYPE)
        if (!id) return
        e.preventDefault()
        e.stopPropagation()
        const side = dropSide ?? 1
        setDropSide(null)
        if (!ids.includes(id)) openToSide(getState(), id, dispatch, side)
        else if (id !== taskId) dispatch({ type: 'OPEN_TASK', taskId: id })
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}
    >
      {children}
      {dropSide !== null ? (
        <div
          style={{
            position: 'absolute',
            top: 6,
            bottom: 6,
            left: dropSide === 0 ? 6 : '50%',
            right: dropSide === 1 ? 6 : '50%',
            zIndex: 30,
            pointerEvents: 'none',
            borderRadius: 10,
            background: 'color-mix(in srgb, var(--c-blue) 12%, transparent)',
            border: '1px solid color-mix(in srgb, var(--c-blue) 55%, transparent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'left .1s ease, right .1s ease'
          }}
        >
          <span style={{ background: 'var(--bg-menu)', border: '1px solid var(--bd-4)', borderRadius: 8, padding: '5px 11px', font: '12.5px var(--font-ui)', color: 'var(--t1)' }}>Open {dropSide === 0 ? 'on the left' : 'on the right'}</span>
        </div>
      ) : null}
    </div>
  )
}

/** Between two tasks: drag to resize, double-click to even out. */
function PaneDivider({ onDown, onReset }: { onDown: (e: React.MouseEvent) => void; onReset: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div onMouseDown={onDown} onDoubleClick={onReset} title="Drag to resize · double-click to even out" {...hoverProps} style={{ width: 8, flex: 'none', cursor: 'col-resize', display: 'flex', justifyContent: 'center', padding: '24px 0' }}>
      <div style={{ width: 3, borderRadius: 2, background: hover ? 'color-mix(in srgb, var(--c-blue) 60%, transparent)' : 'transparent', transition: 'background .12s' }} />
    </div>
  )
}

/** Shown beside another task: whether it's the focused one, and closing it (the other stays). */
interface PaneInfo {
  focused: boolean
  onClose: () => void
}

/** A task in a window of its own shows there: here, a way to it (or to bring it back). */
function PoppedOrBody({ task, project, pane }: { task: Task; project: Project; pane?: PaneInfo }): React.JSX.Element {
  const popped = usePoppedOut(task.id)
  if (!popped) return <WorkspaceBody task={task} project={project} pane={pane} />
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, textAlign: 'center', padding: 24 }}>
      <div style={{ font: '500 14px var(--font-ui)', color: 'var(--t1)' }}>
        {task.key} is open in its own window
      </div>
      <div style={{ font: '13px var(--font-ui)', color: 'var(--t3)', maxWidth: 420 }}>Its agent, terminals and files are there - on another screen, perhaps.</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <Button size="lg" onClick={() => openSatellite({ kind: 'task', taskId: task.id, title: `${task.key} · ${task.title}` })}>
          Show that window
        </Button>
        <Button size="lg" variant="primary" onClick={() => closeSatellite({ kind: 'task', taskId: task.id })}>
          Bring it back here
        </Button>
      </div>
    </div>
  )
}

export function WorkspaceBody({ task, project, pane }: { task: Task; project: Project; pane?: PaneInfo }): React.JSX.Element {
  useRenderCount('ws · WorkspaceBody')
  // (The slice it shows - other tasks' activity doesn't re-render it; the task list is read when needed.)
  const dispatch = useDispatch()
  const getState = useGetState()
  const state = useAppSelector((s) => ({ projects: s.projects, prefs: s.prefs, zen: s.zen, start: s.start, palette: s.palette, filePreview: s.filePreview, taskId: s.taskId }), shallowEqual)
  const [busy, setBusy] = useState<string | null>(null)
  const [remote, setRemote] = useState<RemoteInfo | null>(null)
  const [unpushed, setUnpushed] = useState(0)
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  // Repositories: the task's (home first), and the ones it can take in too.
  const [repoMenu, setRepoMenu] = useState<MenuAnchor | null>(null)
  const repoProjects = reposOf(task)
    .map((id) => state.projects.find((p) => p.id === id))
    .filter((p): p is Project => !!p)
  // (Not for one in the project's own checkout: there's no branch to have in the others.)
  const attachable = task.inPlace ? [] : state.projects.filter((p) => p.repoPath && !repoProjects.some((r) => r.id === p.id))
  const [renaming, setRenaming] = useState<string | null>(null)
  const base = baseOf(task, project)
  const hasWorktree = !!(task.worktreePath && task.branch)
  const headBranch = useHeadBranch(task.inPlace ? project.repoPath : null, task.lastActivityAt)

  useEffect(() => {
    window.api.git.remoteInfo(project.repoPath).then(setRemote)
  }, [project.repoPath])

  // No pull request known yet: one its agent (or you, on github.com) opened for the branch - looked for
  // on opening, and every minute while it's open (an agent may open one any time).
  useEffect(() => {
    if (task.pr || !task.worktreePath || !task.branch || task.col === 'done') return
    const look = (): void => void discoverPr(task, dispatch)
    look()
    const t = every(60_000, look)
    return () => t()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, !!task.pr, task.worktreePath, task.branch, task.col])

  // The open pull request's state (merged or closed on GitHub) and what
  // hasn't been pushed to it yet.
  useEffect(() => {
    if (!task.pr || !task.worktreePath || !task.branch) return
    let cancelled = false
    const check = async (): Promise<void> => {
      const [pr, n] = await Promise.all([
        window.api.git.prStatus(task.worktreePath!, task.pr!.url),
        window.api.git.unpushed(task.worktreePath!, task.branch!, base)
      ])
      if (cancelled) return
      setUnpushed(n)
      if (pr && pr.state !== task.pr!.state) dispatch({ type: 'SET_TASK_PR', taskId: task.id, pr: { url: pr.url, number: pr.number, state: pr.state } })
    }
    check()
    const t = every(60_000, check)
    return () => {
      cancelled = true
      t()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.pr?.url, task.pr?.state, task.worktreePath, task.branch, task.lastActivityAt, busy, base])

  // The other repositories' pull requests: merged or closed on GitHub too.
  const repoPrKey = Object.entries(task.repoPrs ?? {})
    .map(([id, p]) => `${id}:${p.url}:${p.state}`)
    .join('|')
  useEffect(() => {
    const prs = Object.entries(task.repoPrs ?? {})
    if (!prs.length) return
    let cancelled = false
    const check = async (): Promise<void> => {
      for (const [repoId, pr] of prs) {
        const c = checkoutsOf(task, state.projects).find((x) => x.project.id === repoId)
        if (!c?.path) continue
        const now = await window.api.git.prStatus(c.path, pr.url).catch(() => null)
        if (!cancelled && now && now.state !== pr.state) dispatch({ type: 'SET_TASK_REPO_PR', taskId: task.id, repoId, pr: { url: now.url, number: now.number, state: now.state } })
      }
    }
    check()
    const t = every(60_000, check)
    return () => {
      cancelled = true
      t()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoPrKey, task.lastActivityAt])

  const run = useCallback(
    async (action: 'merge' | 'pr' | 'push'): Promise<void> => {
      if (busy || !task.worktreePath) return
      // Only commits get merged, pushed or put in a pull request - leftover
      // changes are committed first, once that's been confirmed.
      const dirty = await taskDirty(task, state.projects)
      const commitFirst = dirty > 0
      if (commitFirst) {
        const what = action === 'merge' ? `merged into ${base}` : action === 'pr' ? 'pushed and put in a pull request' : 'pushed'
        const ok = await confirm({
          title: `Commit ${dirty} change${dirty > 1 ? 's' : ''} first?`,
          body: `Only commits are ${what}. The uncommitted changes are committed as “${commitMessageFor(task)}”.`,
          confirmLabel: action === 'merge' ? 'Commit & merge' : action === 'pr' ? 'Commit & open PR' : 'Commit & push'
        })
        if (!ok) return
      }
      setBusy(action)
      try {
        if (action === 'merge') await mergeTask(task, project, prefsFor(state, project.id), dispatch, commitFirst, state.projects)
        else if (action === 'pr') await openPullRequest(task, project, dispatch, commitFirst, state.projects)
        else await pushTask(task, dispatch, commitFirst, state.projects)
      } finally {
        setBusy(null)
      }
    },
    [busy, task, project, state, dispatch, base]
  )

  const primary = useCallback((): void => {
    // The scratchpad doesn't move anywhere.
    if (task.scratch) return
    // Its pull request was merged on GitHub (in Review or still In Progress): it closes out.
    if (hasWorktree && task.pr?.state === 'MERGED' && (task.col === 'progress' || task.col === 'review')) {
      setBusy('finish')
      finishWithPr(task, project, dispatch, state.projects).finally(() => setBusy(null))
      return
    }
    if (task.col === 'progress') {
      reviewReady(task).then((ok) => ok && dispatch({ type: 'PRIMARY_ACTION', taskId: task.id }))
      return
    }
    if (task.col === 'review') {
      // In the project's own checkout: done is just done (nothing to merge).
      if (task.inPlace) {
        setBusy('finish')
        finishTask(task, project, prefsFor(state, project.id), dispatch, state.projects).finally(() => setBusy(null))
        return
      }
      if (!hasWorktree) return dispatch({ type: 'TOAST', text: 'This task has no worktree to merge.' })
      if (!task.pr) {
        run('merge')
        return
      }
      // A pull request: it's merged on GitHub (asked first), never here as well.
      setBusy('finish')
      finishTask(task, project, prefsFor(state, project.id), dispatch, state.projects).finally(() => setBusy(null))
      return
    }
    if (task.col === 'backlog' || task.col === 'ready') dispatch({ type: 'PRIMARY_ACTION', taskId: task.id })
  }, [task, project, dispatch, hasWorktree, run, state])

  const paneFocused = pane?.focused
  // Beside another task: a compact header (it's half as wide).
  const compact = !!pane
  // ⇧⌘R Move to Review, ⇧⌘M Merge & finish - as the button hints say.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || state.start || state.palette || state.filePreview) return
      // (Beside another task: only the focused one's keys.)
      if (paneFocused === false) return
      const k = e.key.toLowerCase()
      // (Not once its PR is merged: the button finishes the task then, and these keys don't say that.)
      if (task.pr?.state !== 'MERGED' && ((k === 'r' && task.col === 'progress') || (k === 'm' && task.col === 'review'))) {
        e.preventDefault()
        primary()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [primary, task.col, task.pr?.state, state.start, state.palette, state.filePreview, paneFocused])

  const merged = task.pr?.state === 'MERGED'
  const primaryLabel = task.scratch
    ? null
    : busy === 'merge'
        ? 'Merging…'
        : busy === 'finish'
          ? 'Finishing…'
          : merged && hasWorktree && (task.col === 'progress' || task.col === 'review')
            ? 'Finish · PR merged'
            : task.col === 'progress'
              ? 'Move to Review'
              : task.col === 'review'
                ? task.inPlace
                  ? 'Finish'
                  : task.pr?.state === 'OPEN'
                  ? 'Merge PR & finish'
                  : 'Merge & finish'
                : task.col === 'done'
                  ? null
                  : 'Start with agent'
  const primaryKey = busy || merged ? undefined : task.col === 'progress' ? '⇧⌘R' : task.col === 'review' ? '⇧⌘M' : undefined

  // Pull request: for a pushed-able task branch on a remote.
  const canPr = !!remote && hasWorktree && (task.col === 'review' || task.col === 'progress')
  const prLabel = busy === 'pr' ? 'Opening PR…' : 'Open PR'

  // The header's breadcrumbs: a project (or a column of it) - its board with this task picked out, or a jump to another task there.
  const crumbItems = (p: Project, col: Task['col'] | null): MenuItem[] => {
    const others = getState().tasks
      .filter((t) => t.projectId === p.id && !t.archivedAt && !t.scratch && t.id !== task.id && (col ? t.col === col : t.col === 'progress' || t.col === 'review'))
      .sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))
      .slice(0, 15)
    const board: MenuItem = {
      label: col ? `Show ${columnName(prefsFor(state, p.id), col)} on the board` : `Open ${p.name}'s board`,
      onClick: () => {
        dispatch({ type: 'NAV', view: 'board', projectId: p.id })
        if (p.id === task.projectId) dispatch({ type: 'SET_BOARD_FOCUS', id: task.id })
      }
    }
    const jump = (t: Task, first: boolean): MenuItem => ({
      label: t.title,
      sub: t.key,
      dot: t.st ? statusColor(t.st) : 'var(--bd-5)',
      separatorBefore: first,
      onClick: () => dispatch({ type: 'OPEN_TASK', taskId: t.id })
    })
    const scratch: MenuItem[] = !col && p.repoPath ? [{ label: 'Scratchpad', separatorBefore: !others.length, onClick: () => dispatch({ type: 'OPEN_SCRATCH', projectId: p.id }) }] : []
    return [board, ...others.map((t, i) => jump(t, i === 0)), ...scratch]
  }

  // What moves the task on (its stage, its branch, its agent) - first in the ⋯ menu.
  const handleItems: MenuItem[] = [
    ...(primaryLabel ? [{ label: primaryLabel, shortcut: primaryKey, disabled: !!busy, onClick: primary }] : []),
    ...(task.pr
      ? task.pr.state === 'OPEN' && unpushed > 0
        ? [{ label: busy === 'push' ? 'Pushing…' : `Push ${unpushed} commit${unpushed === 1 ? '' : 's'} to the PR`, disabled: !!busy, onClick: () => run('push') }]
        : []
      : canPr && remote?.github
        ? [{ label: prLabel, sub: `into ${base}`, disabled: !!busy, onClick: () => run('pr') }]
        : canPr
          ? [{ label: busy === 'push' ? 'Pushing…' : `Push ${task.branch}`, disabled: !!busy, onClick: () => run('push') }]
          : []),
    ...(task.st === 'working'
      ? [{ label: 'Pause agent', onClick: () => dispatch({ type: 'PAUSE_TASK', taskId: task.id }) }]
      : task.st === 'paused'
        ? [{ label: 'Resume agent', onClick: () => dispatch({ type: 'RESUME_TASK', taskId: task.id }) }]
        : [])
  ]
  const restItems = taskMenuItems(task, project, prefsFor(state, task.projectId), dispatch, {
    projects: state.projects,
    inWorkspace: true,
    rename: () => setRenaming(task.title),
    editDesc: () => dispatch({ type: 'OPEN_TASK_SHEET', taskId: task.id })
  })
  const menuItems: MenuItem[] = handleItems.length && restItems.length ? [...handleItems, { ...restItems[0], separatorBefore: true }, ...restItems.slice(1)] : [...handleItems, ...restItems]

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {/* Zen mode keeps only the editor groups. */}
      <div
        style={{
          height: 36,
          flex: 'none',
          display: state.zen ? 'none' : 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 10px 0 16px',
          borderBottom: '1px solid var(--bd-1)',
          minWidth: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '0 1 auto', whiteSpace: 'nowrap', overflow: 'hidden' }}>
          {/* Beside another task: just its key before the title (the project and column are a click on the key away). */}
          {compact ? (
            <Crumb label={task.scratch ? project.name : task.key} title={`${project.name} · ${columnName(prefsFor(state, project.id), task.col)} - its board, or another task there`} items={() => crumbItems(project, null)} />
          ) : null}
          {/* Alone: the title bar already says which project and task this is, so only its stage stays here. */}
          {task.scratch || compact ? null : (
            <Crumb
              chip
              label={columnName(prefsFor(state, project.id), task.col)}
              title="This task's column - show it on the board, or open another task in it"
              items={() => crumbItems(project, task.col)}
            />
          )}
          {task.scratch ? (
            <span title="Terminals, agents and files in the project's own folder - outside any task" style={{ font: '500 13px var(--font-ui)', whiteSpace: 'nowrap' }}>
              Scratchpad
            </span>
          ) : renaming !== null ? (
            <RenameInput
              value={renaming}
              onChange={setRenaming}
              onDone={(save) => {
                if (save) dispatch({ type: 'RENAME_TASK', taskId: task.id, title: renaming })
                setRenaming(null)
              }}
            />
          ) : (
            <span
              onDoubleClick={() => setRenaming(task.title)}
              title={`${task.title} - double-click to rename`}
              style={{ font: '500 13px var(--font-ui)', cursor: 'text', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 40, flex: '0 1 auto' }}
            >
              {task.title}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 6, flex: 'none' }}>
          {repoProjects.length > 1
            ? repoProjects.map((p) => (
                <span
                  key={p.id}
                  title={p.id === project.id ? `${p.name} · home repo` : `${p.name} · attached - same branch, ./${repoDir(p)} in the task folder`}
                  style={{ height: 20, padding: '0 7px', borderRadius: 6, display: 'flex', alignItems: 'center', font: '11.5px var(--font-mono)', color: 'var(--t2)', background: 'var(--bg-panel)', border: '1px solid var(--bd-3)', boxSizing: 'border-box', whiteSpace: 'nowrap' }}
                >
                  {p.name}
                </span>
              ))
            : null}
          {attachable.length && !compact ? (
            <DashedChip
              title="Attach another repo to this task"
              onClick={(e) => {
                const el = e.currentTarget
                setRepoMenu((m) => (m ? null : { el }))
              }}
            >
              + repo
            </DashedChip>
          ) : null}
          <IconButton
            title="Task actions"
            onClick={(e) => {
              const el = e.currentTarget
              setMenu((m) => (m ? null : { el }))
            }}
          >
            ⋯
          </IconButton>
        </div>
        <div style={{ flex: 1, minWidth: 8 }} />
        {task.scratch ? null : <LayoutSwitch taskId={task.id} />}
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, font: '11.5px var(--font-mono)', color: 'var(--t3)', whiteSpace: 'nowrap', minWidth: 0, flex: compact ? 'none' : '0 100 auto', overflow: 'hidden' }}>
          {/* (The branch is on the status bar's left, as VS Code's.) */}
          {!task.branch && task.inPlace ? (
            <span title={`In ${task.worktreePath ?? project.repoPath} - on whatever is checked out there; no branch or worktree of its own`} style={{ color: 'var(--t2)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              ⌂ project folder{headBranch ? ` · ${headBranch}` : ''}
            </span>
          ) : null}
          {/* Side by side, each half says how its agent is doing; alone, the title bar's dot and the status bar say it. */}
          {compact ? (
            <>
              <span title={task.agentKind ? `${agentShort(task.agentKind)} · ${statusLabel(task) || 'stopped'}` : 'No agent'} style={{ display: 'flex', alignItems: 'center', flex: 'none' }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: task.agentKind ? statusColor(task.st) : 'var(--t4)' }} />
              </span>
              <ContextRing task={task} />
            </>
          ) : null}
        </span>
        {pane ? (
          <IconButton title="Close this side (the other task stays)" onClick={pane.onClose}>
            <XIcon />
          </IconButton>
        ) : null}
      </div>

      {state.zen ? null : <TaskAlerts task={task} />}

      <WorkspaceBench task={task} project={project} panels={!pane || pane.focused} />
      {menu ? <Menu anchor={menu} items={menuItems} onClose={() => setMenu(null)} /> : null}
      {repoMenu ? (
        <Menu
          anchor={repoMenu}
          width={340}
          intro={
            <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>Attach a repo to {task.key}</span>
              <span>
                {task.branch
                  ? `Adds ${task.branch} in that repo as a worktree next to this one, in the task's folder. ${task.agentKind ? agentShort(task.agentKind) : 'The agent'} sees it as a sibling folder in the same session; the card shows on both boards.`
                  : 'It gets a worktree on the same branch when the task starts, and the card shows on both boards.'}
              </span>
            </span>
          }
          items={attachable.map((p) => ({ label: p.name, sub: [p.lang, p.defaultBranch].filter(Boolean).join(' · '), onClick: () => attachRepo(task, p, state.projects, prefsFor(state, task.projectId), dispatch) }))}
          onClose={() => setRepoMenu(null)}
        />
      ) : null}
    </div>
  )
}

/** The dashed "+ repo" chip. */
function DashedChip({ title, onClick, children }: { title: string; onClick: (e: React.MouseEvent<HTMLSpanElement>) => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      onClick={onClick}
      title={title}
      {...hoverProps}
      style={{
        height: 20,
        padding: '0 7px',
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        font: '11.5px var(--font-ui)',
        color: hover ? 'var(--t1)' : 'var(--t3)',
        border: `1px dashed ${hover ? 'var(--bd-6)' : 'var(--bd-4)'}`,
        boxSizing: 'border-box',
        cursor: 'pointer',
        whiteSpace: 'nowrap'
      }}
    >
      {children}
    </span>
  )
}

function prColor(state: PullRequest['state']): string {
  return state === 'MERGED' ? 'var(--c-green)' : state === 'CLOSED' ? 'var(--c-red)' : 'var(--c-blue)'
}

export /** A part of the header's path (a project, a column): click it for a menu of where to go. */
function Crumb({ label, title, items, chip }: { label: string; title: string; items: () => MenuItem[]; chip?: boolean }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const on = hover || !!anchor
  return (
    <>
      <span
        {...hoverProps}
        title={title}
        onClick={(e) => setAnchor({ el: e.currentTarget })}
        style={
          chip
            ? {
                font: '500 11px var(--font-ui)',
                color: on ? 'var(--t1)' : 'var(--t2)',
                flex: 'none',
                cursor: 'pointer',
                height: 20,
                padding: '0 8px',
                display: 'flex',
                alignItems: 'center',
                boxSizing: 'border-box',
                borderRadius: 10,
                border: '1px solid var(--bd-3)',
                background: `color-mix(in srgb, var(--ov) ${on ? 9 : 4}%, transparent)`
              }
            : {
                fontSize: 13,
                color: on ? 'var(--t1)' : 'var(--t3)',
                flex: 'none',
                cursor: 'pointer',
                padding: '2px 5px',
                margin: '0 -5px',
                borderRadius: 6,
                background: on ? 'color-mix(in srgb, var(--ov) 6%, transparent)' : 'transparent'
              }
        }
      >
        {label}
      </span>
      {anchor ? <Menu anchor={anchor} items={items()} onClose={() => setAnchor(null)} /> : null}
    </>
  )
}

function RenameInput({ value, onChange, onDone }: { value: string; onChange: (v: string) => void; onDone: (save: boolean) => void }): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.select(), [])
  return (
    <input
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => onDone(true)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') onDone(true)
        if (e.key === 'Escape') onDone(false)
      }}
      style={{
        font: '500 13px var(--font-ui)',
        color: 'var(--t1)',
        background: 'var(--bg-panel-3)',
        border: '1px solid color-mix(in srgb, var(--c-blue) 60%, transparent)',
        borderRadius: 6,
        padding: '3px 6px',
        outline: 'none',
        minWidth: 240
      }}
    />
  )
}

/**
 * What needs attention about the task, under its header - one line each,
 * with what to do about it: clashing with another task, asleep at a usage
 * limit. Nothing to say: no strip.
 */
function TaskAlerts({ task }: { task: Task }): React.JSX.Element | null {
  const dispatch = useDispatch()
  const conflicts = conflictsOf(useConflicts(), task.id)
  const lines: React.ReactNode[] = []
  const [gone, recheckGone] = useWorktreeGone(task)
  if (gone) lines.push(<GoneLine key="gone" task={task} onRecreated={recheckGone} />)
  if (conflicts.length) lines.push(<ConflictsLine key="conflicts" task={task} />)
  if (task.sleeping) {
    const s = task.sleeping
    lines.push(
      <AlertLine key="limit" color="var(--c-blue)" icon="◷" title={s.reason}>
        Usage limit · {s.until ? `sleeps until ${clock(s.until)}` : `tries again at ${clock(wakeAt(s))}`}
        <AlertAction onClick={() => dispatch({ type: 'WAKE_TASK', taskId: task.id })}>wake now</AlertAction>
        <AlertAction onClick={() => dispatch({ type: 'CANCEL_SLEEP', taskId: task.id })}>don’t wake</AlertAction>
      </AlertLine>
    )
  }
  const [behind, recheck] = useParentAhead(task)
  if (behind) lines.push(<StackLine key="stack" task={task} behind={behind} onUpdated={recheck} />)
  if (task.pr) lines.push(<PrLine key="pr" task={task} />)
  if (!lines.length) return null
  return <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', borderBottom: '1px solid var(--bd-1)', background: 'var(--bg-panel)' }}>{lines}</div>
}

/** The task's worktree folder was deleted outside Switchyard (checked on opening, and when the window comes back to front). */
function useWorktreeGone(task: Task): [boolean, () => void] {
  const [gone, setGone] = useState(false)
  const [n, setN] = useState(0)
  const path = task.worktreePath
  useEffect(() => {
    setGone(false)
    if (!path || task.col === 'done') return
    let cancelled = false
    const check = (): void => {
      window.api.git
        .isCheckout(path)
        .then((ok) => !cancelled && setGone(!ok))
        .catch(() => {})
    }
    check()
    window.addEventListener('focus', check)
    return () => {
      cancelled = true
      window.removeEventListener('focus', check)
    }
  }, [path, task.col, n])
  return [gone, () => setN((x) => x + 1)]
}

/** No worktree any more: its work can't go on here - finish the task, or check the branch out again. */
function GoneLine({ task, onRecreated }: { task: Task; onRecreated: () => void }): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const [busy, setBusy] = useState(false)
  const project = state.projects.find((p) => p.id === task.projectId)
  const act = (work: (p: Project) => Promise<boolean>): void => {
    if (busy || !project) return
    setBusy(true)
    work(project).finally(() => setBusy(false))
  }
  return (
    <AlertLine color="var(--c-red)" icon="⚠" title={task.worktreePath ?? undefined}>
      This task&apos;s worktree folder isn&apos;t there any more{task.pr?.state === 'MERGED' ? ` · PR #${task.pr.number ?? ''} is merged` : ''}
      <AlertAction onClick={() => act((p) => finishGone(task, p, state.prefs, dispatch, state.projects))}>{busy ? 'working…' : 'finish task'}</AlertAction>
      {task.pr?.state === 'MERGED' ? null : <AlertAction onClick={() => act((p) => recreateWorktree(task, p, dispatch).then((ok) => (ok && onRecreated(), ok)))}>recreate worktree</AlertAction>}
    </AlertLine>
  )
}

// When each task's review comments last went to its agent (this run): only newer ones go next time.
const reviewSent = new Map<string, number>()

/**
 * The pull request loop: its CI checks and reviews as GitHub has them
 * (read every two minutes, and when the workspace opens) - and failing
 * checks or review comments go to the agent with one click.
 */
function PrLine({ task }: { task: Task }): React.JSX.Element | null {
  const dispatch = useDispatch()
  const [loading, setLoading] = useState(false)
  const d = task.prDetails
  const refresh = useCallback((): void => {
    if (!task.pr || !task.worktreePath) return
    setLoading(true)
    window.api.git
      .prDetails(task.worktreePath, task.pr.url)
      .then((details) => details && dispatch({ type: 'SET_PR_DETAILS', taskId: task.id, details }))
      .finally(() => setLoading(false))
  }, [task.pr, task.worktreePath, task.id, dispatch])
  const open = !!task.pr && task.pr.state !== 'MERGED' && task.pr.state !== 'CLOSED'
  useEffect(() => {
    if (open) refresh()
  }, [task.pr?.url]) // eslint-disable-line react-hooks/exhaustive-deps
  const projects = useAppSelector((s) => s.projects)
  if (!task.pr) return null
  const pr = task.pr
  const others = Object.entries(task.repoPrs ?? {})
  const links = (
    <>
      <PrLink url={pr.url} taskId={task.id} label={`PR${pr.number ? ` #${pr.number}` : ''}`} />
      {others.map(([repoId, p]) => (
        <React.Fragment key={repoId}>
          <span style={{ color: 'var(--t5)' }}>·</span>
          <PrLink url={p.url} taskId={task.id} label={`${projects.find((x) => x.id === repoId)?.name ?? repoId}${p.number ? ` #${p.number}` : ''}`} />
          {p.state && p.state !== 'OPEN' ? <span style={{ color: prColor(p.state) }}>{p.state.toLowerCase()}</span> : null}
        </React.Fragment>
      ))}
    </>
  )
  // Merged or closed - or not read yet: just where it is.
  if (!open || !d) {
    return (
      <AlertLine color={prColor(pr.state)} icon="⇅" title={pr.url}>
        {links}
        <span style={{ color: 'var(--t5)' }}>·</span>
        <span>{open ? (loading ? 'checking…' : 'open') : (pr.state ?? '').toLowerCase()}</span>
      </AlertLine>
    )
  }
  const sum = prSummary(d)
  const color = sum.tone === 'fail' ? 'var(--c-red)' : sum.tone === 'pending' ? 'var(--c-amber)' : sum.tone === 'pass' ? 'var(--c-green)' : 'var(--t3)'
  const checks = checksMessage(d)
  const since = reviewSent.get(task.id) ?? 0
  const review = reviewMessage(d, since)
  const fresh = d.comments.filter((c) => c.at > since).length
  const agent = agentShort(task.agentKind) || 'the agent'
  return (
    <AlertLine color={color} icon="⇅" title={`Pull request #${d.number} - checked ${timeAgo(d.at)}`}>
      {links}
      <span style={{ color: 'var(--t5)' }}>·</span>
      <span>
        {sum.text}
        {d.comments.length ? ` · ${d.comments.length} comment${d.comments.length > 1 ? 's' : ''}` : ''}
      </span>
      {checks && task.agentKind ? (
        <AlertAction onClick={() => dispatch({ type: 'MESSAGE_AGENT', taskId: task.id, text: checks, toast: `Sent the failing checks to ${agent}.` })}>send failures to {agent}</AlertAction>
      ) : null}
      {review && task.agentKind ? (
        <AlertAction
          onClick={() => {
            reviewSent.set(task.id, Math.max(...d.comments.map((c) => c.at)))
            dispatch({ type: 'MESSAGE_AGENT', taskId: task.id, text: review, toast: `Sent ${fresh} review comment${fresh === 1 ? '' : 's'} to ${agent}.` })
          }}
        >
          send {fresh} comment{fresh === 1 ? '' : 's'} to {agent}
        </AlertAction>
      ) : null}
      <AlertAction onClick={() => openWeb(`${d.url}/checks`, task.id)}>checks ↗</AlertAction>
      <AlertAction onClick={() => !loading && refresh()}>{loading ? 'checking…' : 'refresh'}</AlertAction>
    </AlertLine>
  )
}

/** A pull request's number as a link: a browser tab here (Shift: your browser). */
function PrLink({ url, taskId, label }: { url: string; taskId: string; label: string }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onClick={(e) => (e.shiftKey ? window.api.sys.openExternal(url) : openPr(url, taskId))}
      title={`${url} - its details in a tab here (Shift: GitHub, in your browser)`}
      style={{ font: '500 12px var(--font-ui)', color: 'var(--c-blue)', cursor: 'pointer', textDecoration: hover ? 'underline' : 'none', textUnderlineOffset: 3, flex: 'none' }}
    >
      {label} ↗
    </span>
  )
}

/** How many commits the task it builds on has that its branch hasn't (checked now and then). */
function useParentAhead(task: Task): [number, () => void] {
  const { state } = useAppStore()
  const project = state.projects.find((p) => p.id === task.projectId)
  const parent = project ? liveParent(task, project.id, state.tasks) : undefined
  const [n, setN] = useState(0)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!parent?.branch || !task.worktreePath || !project) return setN(0)
    let live = true
    const check = (): void => {
      window.api.git
        .worktreeStatus(task.worktreePath!, parent.branch!)
        .then((s) => live && setN(s.behind))
        .catch(() => live && setN(0))
    }
    check()
    const t = every(30_000, check)
    return () => {
      live = false
      t()
    }
  }, [task.worktreePath, task.lastActivityAt, parent?.branch, parent?.lastActivityAt, project, round])
  return [n, () => setRound((r) => r + 1)]
}

/**
 * The task it builds on has moved on: bring its commits in (rebase or
 * merge, per Settings) - or ask the agent to, when it's working or they
 * clash.
 */
function StackLine({ task, behind, onUpdated }: { task: Task; behind: number; onUpdated: () => void }): React.JSX.Element | null {
  const { state, dispatch } = useAppStore()
  const [busy, setBusy] = useState(false)
  const [clash, setClash] = useState<string[] | null>(null)
  const project = state.projects.find((p) => p.id === task.projectId)
  const parent = project ? liveParent(task, project.id, state.tasks) : undefined
  if (!parent?.branch || !project || !task.worktreePath) return null
  const agent = agentShort(task.agentKind) || 'the agent'
  const merge = prefsFor(state, project.id).syncMode === 'merge'
  const how = merge ? `merge ${parent.branch} into your branch` : `rebase your branch onto ${parent.branch}`
  const running = task.st === 'working' || task.st === 'waiting'
  const ask = (): void =>
    dispatch({
      type: 'MESSAGE_AGENT',
      taskId: task.id,
      text: `${parent.key} (branch ${parent.branch}), which this task builds on, has ${behind} new commit${behind === 1 ? '' : 's'}. Please ${how}${clash?.length ? `, resolve the conflicts in ${clash.join(', ')}` : ' and resolve any conflicts'}, and commit.`,
      toast: `Asked ${agent} to bring in ${parent.key}'s commits.`
    })
  const update = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.api.git.rebase(task.worktreePath!, parent.branch!)
      setClash(null)
      const done = `${merge ? 'Merged' : 'Rebased onto'} ${parent.key}'s latest - ${behind} commit${behind === 1 ? '' : 's'}`
      // Files may have changed under the agent: it's told.
      if (running)
        dispatch({
          type: 'MESSAGE_AGENT',
          taskId: task.id,
          text: `I brought ${parent.key}'s ${behind} new commit${behind === 1 ? '' : 's'} into your branch (${merge ? 'merged' : 'rebased'}). Re-read the files you're working on before you change them.`,
          toast: `${done}; told ${agent}.`
        })
      else dispatch({ type: 'TOAST', text: `${done}.` })
      onUpdated()
    } catch (err) {
      const msg = errText(err)
      if (msg.startsWith('CONFLICT:')) setClash(msg.slice('CONFLICT:'.length).split('\n').filter(Boolean))
      else dispatch({ type: 'TOAST', text: `Could not update from ${parent.key}: ${msg}` })
    } finally {
      setBusy(false)
    }
  }
  // The same again, but stopping at the conflicts: they're resolved in Changes.
  const resolveHere = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.api.git.rebase(task.worktreePath!, parent.branch!, true)
      setClash(null)
      onUpdated()
    } catch (err) {
      const msg = errText(err)
      if (msg.startsWith('CONFLICT:')) {
        setClash(null)
        const first = msg.slice('CONFLICT:'.length).split('\n').filter(Boolean)[0]
        showInWorkspace(task.id, 'changes')
        if (first) wsOpen(task.id, `conflict:${first}`)
      } else dispatch({ type: 'TOAST', text: `Could not update from ${parent.key}: ${msg}` })
    } finally {
      setBusy(false)
    }
  }
  return (
    <AlertLine color="var(--c-blue)" icon="↳" title={`${task.key} builds on ${parent.key} · ${parent.title}`}>
      {clash ? `${parent.key}'s new commits clash with this branch in ${clash.slice(0, 3).join(', ')}${clash.length > 3 ? ` +${clash.length - 3}` : ''} - nothing changed` : `${parent.key} has ${behind} new commit${behind === 1 ? '' : 's'} this branch doesn't`}
      {!clash && task.st !== 'working' ? <AlertAction onClick={() => !busy && update()}>{busy ? 'updating…' : 'update'}</AlertAction> : null}
      {clash && task.st !== 'working' ? <AlertAction onClick={() => !busy && resolveHere()}>{busy ? 'starting…' : 'resolve here'}</AlertAction> : null}
      {task.agentKind ? <AlertAction onClick={ask}>ask {agent} to {clash ? 'resolve it' : 'do it'}</AlertAction> : null}
    </AlertLine>
  )
}
