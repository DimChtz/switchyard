import React, { useEffect, useMemo, useState } from 'react'
import { plural } from '../lib/summary'
import { useAppStore } from '../store/AppStore'
import type { BoardColumn, RemoteInfo, Task } from '@shared/types'
import { Button } from '../components/ui'
import { shortcut } from '../lib/shortcuts'
import { prefsFor } from '../lib/projectPrefs'
import { inProject, isMulti } from '../lib/multiRepo'
import { inColumnSince, sortColumn, visibleColumns } from '../lib/boardPrefs'
import { boardFilterOf, boardGroupOf, isFiltering, lanesOf, matchesFilter, pinnedFirst, setBoardOrder } from '../lib/boardFilter'
import { useUsage } from '../lib/usage'
import { sumUsage } from '@shared/usage'
import { OutsideStrip } from '../components/OutsideWork'
import { BaseStrip } from '../components/BaseStrip'
import { TrustStrip } from '../components/TrustStrip'
import { EmptyState } from '../components/EmptyState'
import { ColumnCell, ColumnHead, LaneHead, SlimHead } from './board/Columns'
import { BoardSearch, FilterButton, GroupButton, ViewName } from './board/Toolbar'
import { SelectionBar } from './board/SelectionBar'
import { openRepeat, useRepeats } from '../lib/repeats'

/** A column's narrowest (px): cards stay readable - the board scrolls sideways when the window is small. */
const COLUMN_MIN = 210
/** An empty Parked column: a strip to drop onto, not a whole column of the board. */
const SLIM_COLUMN = 44

export function Board(): React.JSX.Element | null {
  const { state, dispatch } = useAppStore()
  const project = state.projects.find((p) => p.id === state.projectId) ?? state.projects[0]
  const [remote, setRemote] = useState<RemoteInfo | null>(null)
  const [naming, setNaming] = useState(false)
  useEffect(() => {
    setRemote(null)
    if (project) window.api.git.remoteInfo(project.repoPath).then(setRemote)
    // Only a different repository changes the remote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.repoPath])
  // What the filters need to know: each task's spend, and which have review comments open.
  const usage = useUsage()
  const costs = useMemo(() => new Map([...sumUsage(usage, { by: 'task', prices: state.prefs.modelPrices })].map(([id, s]) => [id, s.cost])), [usage, state.prefs.modelPrices])
  const f = boardFilterOf(state)
  const [openReview, setOpenReview] = useState<Set<string>>(new Set())
  useEffect(() => {
    const load = (): void => {
      window.api.store
        .getComments()
        .then((cs) => setOpenReview(new Set(cs.filter((c) => !c.resolved).map((c) => c.taskId))))
        .catch(() => {})
    }
    load()
    return window.api.store.onCommentsChanged(load)
  }, [state.view, state.projectId, f.review])
  // (The scratchpad isn't a card: it's in the sidebar.)
  const all = project ? pinnedFirst(state.tasks.filter((t) => inProject(t, project.id) && !t.archivedAt && !t.scratch)) : []
  const filtering = isFiltering(f)
  const shown = filtering ? all.filter((t) => matchesFilter(t, f, { cost: costs.get(t.id) ?? 0, openReview: openReview.has(t.id) })) : all
  const group = boardGroupOf(state)
  const folded = project ? (state.board.collapsed[project.id] ?? []) : []
  const projectName = (id: string): string => state.projects.find((p) => p.id === id)?.name ?? id
  const lanes = project ? lanesOf(shown, group, { projectId: project.id, projectName }) : []
  // The keyboard's moves go over what shows, lane by lane.
  const ordered = filtering || group !== 'none' ? lanes.filter((l) => !folded.includes(l.key)).flatMap((l) => l.tasks.map((t) => t.id)) : null
  const orderKey = ordered ? ordered.join(',') : null
  useEffect(() => {
    setBoardOrder(orderKey === null ? null : orderKey ? orderKey.split(',') : [])
    return () => setBoardOrder(null)
  }, [orderKey])
  if (!project) return null
  const live = all.filter((t) => t.st === 'working' || t.st === 'waiting' || t.st === 'failed')
  // Settings → Board (the project's own, if it has them): which columns, their order, Done's length.
  const bp = prefsFor(state, project.id)
  const cols = visibleColumns(bp)
  const byCol = (tasks: Task[], col: BoardColumn): Task[] => tasks.filter((t) => t.col === col)
  const cards = (tasks: Task[], col: BoardColumn): Task[] => {
    const list = sortColumn(byCol(tasks, col), bp.columnSort)
    // Done: its latest few (the rest are still counted, and in the archive's search once archived).
    return col === 'done' && bp.doneShown > 0 ? [...list].sort((a, b) => inColumnSince(b) - inColumnSince(a)).slice(0, bp.doneShown) : list
  }
  const addCol: BoardColumn = cols.includes(bp.newTaskColumn) ? bp.newTaskColumn : cols.includes('backlog') ? 'backlog' : 'ready'
  // Columns never narrower than a card can be read at: a small window scrolls the board sideways instead.
  const slim = (col: BoardColumn): boolean => col === 'parked' && !byCol(all, 'parked').length
  const grid: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: cols.map((c) => (slim(c) ? `${SLIM_COLUMN}px` : `minmax(${COLUMN_MIN}px,1fr)`)).join(' '),
    gap: 10,
    minWidth: cols.reduce((n, c) => n + (slim(c) ? SLIM_COLUMN : COLUMN_MIN), 0) + (cols.length - 1) * 10
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      {/* Title row (the project, what's on it, its actions), then the board's toolbar. */}
      <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '18px 20px 10px', minWidth: 0 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: '0 1 auto' }}>
          <span style={{ font: '600 20px var(--font-ui)', letterSpacing: '-0.015em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{project.name}</span>
          <span style={{ font: '12.5px var(--font-ui)', color: 'var(--t3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {project.repo} · {project.defaultBranch ?? 'main'} · {live.length} active · {plural(all.length, 'task')}
          </span>
        </div>
        <div style={{ flex: 1 }} />
        <RepeatButton projectId={project.id} />
        {remote?.github ? <Button onClick={() => dispatch({ type: 'OPEN_ISSUES', projectId: project.id })}>Issues</Button> : null}
        <Button hint={shortcut('project-settings')} onClick={() => dispatch({ type: 'OPEN_SETTINGS', section: `project:${project.id}` })}>
          Settings
        </Button>
        <Button variant="primary" hint={shortcut('new-task')} onClick={() => dispatch({ type: 'BEGIN_ADD_TASK' })}>
          New task
        </Button>
      </div>
      <div style={{ height: 40, flex: 'none', display: 'flex', alignItems: 'center', gap: 8, padding: '0 20px', borderBottom: '1px solid var(--bd-1)', minWidth: 0 }}>
        {naming ? <ViewName onDone={() => setNaming(false)} /> : <BoardSearch />}
        <FilterButton costs={costs} onSaveView={() => setNaming(true)} />
        <GroupButton multi={all.some(isMulti)} />
        {filtering ? (
          <span style={{ font: '12px var(--font-ui)', color: 'var(--t3)', whiteSpace: 'nowrap' }}>
            {shown.length} of {all.length}{' '}
            <span onClick={() => dispatch({ type: 'SET_BOARD_FILTER', patch: null })} style={{ color: 'var(--c-blue)', cursor: 'pointer' }}>
              clear
            </span>
          </span>
        ) : null}
        <div style={{ flex: 1 }} />
        <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t5)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 100 auto' }}>{['HJKL move', shortcut('start-task') && `${shortcut('start-task')} start`, '↵ open', 'drag cards'].filter(Boolean).join(' · ')}</span>
      </div>
      <TrustStrip project={project} />
      <BaseStrip project={project} />
      <OutsideStrip project={project} />
      {!all.length && !state.addingTask ? (
        <EmptyState
          title={`${project.name}'s board is empty`}
          scene="board"
          actions={
            <>
              <Button variant="primary" size="sm" hint={shortcut('new-task')} onClick={() => dispatch({ type: 'BEGIN_ADD_TASK' })}>
                New task
              </Button>
              {remote?.github ? (
                <Button size="sm" onClick={() => dispatch({ type: 'OPEN_ISSUES', projectId: project.id })}>
                  Import GitHub issues
                </Button>
              ) : null}
            </>
          }
          hint="From a terminal: switchyard new &quot;Fix the login&quot; (Settings → General → Install command)"
          style={{ margin: '14px 16px 0' }}
        >
          A task is a piece of work for an agent. Starting one gives it its own branch and worktree, so several agents can work at once without touching each other&apos;s files - or yours.
        </EmptyState>
      ) : null}
      {group === 'none' ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflowX: 'auto', overflowY: 'hidden' }}>
          <div style={{ ...grid, flex: 1, minHeight: 0, padding: '14px 16px', boxSizing: 'border-box', minWidth: (grid.minWidth as number) + 32 }}>
            {cols.map((col) => (
              <ColumnCell
                key={col}
                col={col}
                tasks={cards(shown, col)}
                costs={costs}
                adding={col === addCol && state.addingTask}
                slim={slim(col)}
                head={<ColumnHead col={col} all={byCol(all, col)} shown={byCol(shown, col)} filtering={filtering} />}
              />
            ))}
          </div>
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 16px 14px' }}>
          <div style={{ ...grid, position: 'sticky', top: 0, zIndex: 1, background: 'var(--bg-app)', padding: '14px 4px 6px' }}>
            {cols.map((col) => (slim(col) ? <SlimHead key={col} col={col} /> : <ColumnHead key={col} col={col} all={byCol(all, col)} shown={byCol(shown, col)} filtering={filtering} />))}
          </div>
          {!lanes.length && filtering ? (
            <div style={{ padding: '28px 8px', font: '12.5px var(--font-ui)', color: 'var(--t4)', textAlign: 'center' }}>
              No task matches the search and filters.{' '}
              <span onClick={() => dispatch({ type: 'SET_BOARD_FILTER', patch: null })} style={{ color: 'var(--c-blue)', cursor: 'pointer' }}>
                Clear them
              </span>
            </div>
          ) : null}
          {(lanes.length ? lanes : [{ key: '', label: '', tasks: [] }]).map((lane, i) => {
            const isFolded = folded.includes(lane.key)
            return (
              <div key={lane.key} style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: i ? 10 : 2 }}>
                {lane.label ? <LaneHead lane={lane} folded={isFolded} onToggle={() => dispatch({ type: 'TOGGLE_BOARD_LANE', key: lane.key })} /> : null}
                {isFolded ? null : (
                  <div style={grid}>
                    {cols.map((col) => (
                      <ColumnCell key={col} col={col} tasks={cards(lane.tasks, col)} costs={costs} adding={i === 0 && col === addCol && state.addingTask} lanes slim={slim(col)} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      <SelectionBar projectId={project.id} />
    </div>
  )
}

/** The board's Repeating button: the project's repeating tasks (how many, when there are). */
function RepeatButton({ projectId }: { projectId: string }): React.JSX.Element {
  const n = useRepeats(projectId).filter((r) => !r.paused).length
  return (
    <Button onClick={() => openRepeat({ kind: 'list', projectId })} title="Tasks that come back on a schedule">
      Repeating{n ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', marginLeft: 2 }}>{n}</span> : null}
    </Button>
  )
}
