import React, { useEffect, useState } from 'react'
import { useAppStore } from '../../store/AppStore'
import { Button, Chevron, Menu, confirm, type MenuAnchor, type MenuItem } from '../../components/ui'
import { clearSelection, selectAll, useSelection } from '../../lib/boardSelection'
import { columnName, visibleColumns } from '../../lib/boardPrefs'
import { prefsFor } from '../../lib/projectPrefs'
import { killTaskSessions } from '../../lib/agentControl'
import { plural } from '../../lib/summary'
import type { BoardColumn, Task } from '@shared/types'

function typing(): boolean {
  const el = document.activeElement as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}

/**
 * The cards picked on the board (Ctrl/⌘+click, Shift+click, Ctrl/⌘+A), acted on together: start them,
 * move them, pin them, archive or delete them. A bar at the bottom while any are picked.
 */
export function SelectionBar({ projectId }: { projectId: string }): React.JSX.Element | null {
  const { state, dispatch } = useAppStore()
  const sel = useSelection()
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; items: MenuItem[] } | null>(null)
  const tasks = state.tasks.filter((t) => sel.has(t.id))
  const bp = prefsFor(state, projectId)

  // Escape lets them go, Ctrl/⌘+A takes every card shown; leaving the board lets them go too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (typing()) return
      if (e.key === 'Escape' && sel.size) {
        clearSelection()
        e.preventDefault()
        e.stopPropagation()
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        selectAll([...document.querySelectorAll<HTMLElement>('[data-card-id]')].map((el) => el.dataset.cardId ?? '').filter(Boolean))
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [sel.size])
  useEffect(() => () => clearSelection(), [])

  if (!tasks.length) return null

  const startable = tasks.filter((t) => (t.col === 'backlog' || t.col === 'ready') && !t.queued && !t.worktreePath)
  const done = tasks.filter((t) => t.col === 'done')
  const allPinned = tasks.every((t) => t.pinnedAt)
  const show = (e: React.MouseEvent<HTMLElement>, items: MenuItem[]): void => setMenu({ anchor: { el: e.currentTarget, align: 'start' }, items })

  const moveTo = (col: BoardColumn): void => {
    const before = new Map(tasks.map((t) => [t.id, t.col]))
    for (const t of tasks) if (t.col !== col) dispatch({ type: 'MOVE_TASK', id: t.id, col })
    // (What couldn't go: Done needs a merge for a task with a worktree; Review needs an agent.)
    const stuck = tasks.filter((t) => t.col !== col && ((col === 'done' && t.worktreePath) || (col === 'review' && !t.agentKind)))
    const moved = tasks.filter((t) => before.get(t.id) !== col).length - stuck.length
    dispatch({
      type: 'TOAST',
      text: `${plural(moved, 'task')} moved to ${columnName(bp, col)}${stuck.length ? ` · ${plural(stuck.length, 'task')} stayed (${col === 'done' ? 'its work needs merging first - open it to finish' : 'no agent yet'})` : ''}.`
    })
  }
  const moveItems = (): MenuItem[] =>
    visibleColumns(bp)
      .filter((c) => c !== 'progress')
      .map((c) => ({ label: columnName(bp, c), onClick: () => moveTo(c) }))

  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: `Delete ${plural(tasks.length, 'task')}?`,
      body: 'Their agents stop. Worktrees and branches are kept (Worktrees lists them) - Undo brings the tasks back.',
      confirmLabel: 'Delete',
      danger: true
    })
    if (!ok) return
    const gone: Task[] = [...tasks]
    for (const t of gone) {
      await killTaskSessions(t.id)
      dispatch({ type: 'DELETE_TASK', taskId: t.id, toast: '' })
    }
    clearSelection()
    dispatch({ type: 'TOAST', text: `Deleted ${plural(gone.length, 'task')}.`, action: { label: 'Undo', run: () => gone.forEach((task) => dispatch({ type: 'RESTORE_TASK', task })) } })
  }

  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 18, display: 'flex', justifyContent: 'center', pointerEvents: 'none', zIndex: 20 }}>
      <div
        style={{
          pointerEvents: 'auto',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '6px 6px 6px 14px',
          borderRadius: 12,
          background: 'var(--bg-menu)',
          border: '1px solid var(--bd-4)',
          boxShadow: '0 14px 40px color-mix(in srgb, var(--sh) 45%, transparent), 0 2px 6px color-mix(in srgb, var(--sh) 18%, transparent)'
        }}
      >
        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)', marginRight: 6, whiteSpace: 'nowrap' }}>{plural(tasks.length, 'task')} selected</span>
        <Button
          size="sm"
          variant="primary"
          disabled={!startable.length}
          title={startable.length ? 'Each with its default agent, branch and first message (queued when too many work at once)' : 'Only tasks in Backlog or Ready that haven’t started'}
          onClick={() => {
            dispatch({ type: 'QUEUE_TASKS', taskIds: startable.map((t) => t.id) })
            clearSelection()
          }}
        >
          Start{startable.length && startable.length < tasks.length ? ` ${startable.length}` : ''}
        </Button>
        <Button size="sm" onClick={(e) => show(e, moveItems())}>
          Move to
          <Chevron size={9} style={{ opacity: 0.7 }} />
        </Button>
        <Button size="sm" onClick={() => tasks.forEach((t) => dispatch({ type: 'PIN_TASK', taskId: t.id, pinned: !allPinned }))}>
          {allPinned ? 'Unpin' : 'Pin'}
        </Button>
        <Button
          size="sm"
          disabled={!done.length}
          title={done.length ? 'Done tasks leave the board, into the archive' : 'Only Done tasks can be archived'}
          onClick={() => {
            dispatch({ type: 'ARCHIVE_TASKS', taskIds: done.map((t) => t.id) })
            clearSelection()
          }}
        >
          Archive{done.length && done.length < tasks.length ? ` ${done.length}` : ''}
        </Button>
        <Button size="sm" tone="danger" onClick={() => void remove()}>
          Delete…
        </Button>
        <span style={{ width: 1, height: 18, background: 'var(--bd-3)', margin: '0 2px' }} />
        <Button size="sm" variant="ghost" hint="esc" onClick={clearSelection}>
          Clear
        </Button>
      </div>
      {menu ? <Menu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}
