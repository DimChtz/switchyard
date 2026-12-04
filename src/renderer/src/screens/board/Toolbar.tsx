import React, { useEffect, useRef, useState } from 'react'
import { useAppStore, useDispatch } from '../../store/AppStore'
import { AGENTS } from '@shared/constants'
import { Button, Menu, type MenuAnchor, type MenuItem } from '../../components/ui'
import { shortcut } from '../../lib/shortcuts'
import { BUILTIN_VIEWS, boardFilterOf, boardGroupOf, filterCount, viewOf, type BoardFilter, type BoardGroup, type BoardStatus, type BoardView } from '../../lib/boardFilter'

/** The board's search ("/" to it, Esc clears it). */
export function BoardSearch(): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const on = (): void => ref.current?.focus()
    window.addEventListener('switchyard:board-search', on)
    return () => window.removeEventListener('switchyard:board-search', on)
  }, [])
  const q = boardFilterOf(state).query
  return (
    <div style={{ width: 210, minWidth: 120, height: 28, display: 'flex', alignItems: 'center', gap: 7, padding: '0 6px 0 9px', background: 'var(--bg-input)', border: '1px solid var(--bd-3)', borderRadius: 7, boxSizing: 'border-box', flex: '0 1 210px' }}>
      <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" style={{ color: 'var(--t3)', flex: 'none' }}>
        <circle cx="6" cy="6" r="3.8" />
        <path d="m8.8 8.8 3.2 3.2" />
      </svg>
      <input
        ref={ref}
        value={q}
        onChange={(e) => dispatch({ type: 'SET_BOARD_FILTER', patch: { query: e.target.value } })}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') {
            if (q) dispatch({ type: 'SET_BOARD_FILTER', patch: { query: '' } })
            else e.currentTarget.blur()
          }
          if (e.key === 'Enter' || e.key === 'ArrowDown') e.currentTarget.blur()
        }}
        spellCheck={false}
        placeholder="Search tasks"
        style={{ flex: 1, minWidth: 0, background: 'transparent', border: 'none', outline: 'none', color: 'var(--t1)', font: '12.5px var(--font-ui)', padding: 0 }}
      />
      {shortcut('board-search') && !q ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t5)' }}>{shortcut('board-search')}</span> : null}
    </div>
  )
}

const SPEND: [number, string][] = [
  [0, 'Any'],
  [0.01, 'Has spend'],
  [1, '$1 or more'],
  [5, '$5 or more'],
  [20, '$20 or more']
]
const STATUS: [BoardStatus, string][] = [
  ['working', 'Working'],
  ['needs', 'Needs you'],
  ['queued', 'Queued'],
  ['idle', 'Not running']
]

/** Views (built in and saved), then the filters: agent, status, spend, open review comments. */
export function FilterButton({ costs, onSaveView }: { costs: Map<string, number>; onSaveView: () => void }): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  const f = boardFilterOf(state)
  const n = filterCount(f)
  const saved = state.board.views
  const view = viewOf(f, [...BUILTIN_VIEWS, ...saved])
  const set = (patch: Partial<BoardFilter>): void => dispatch({ type: 'SET_BOARD_FILTER', patch })
  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const clear = { agents: [], status: [], spend: 0, review: false }
  const viewItem = (v: BoardView): MenuItem => ({
    label: v.name,
    checked: view?.id === v.id,
    stayOpen: true,
    onClick: () => set(view?.id === v.id ? clear : { ...v.filter, query: f.query })
  })
  const isSaved = !!view && saved.some((v) => v.id === view.id)
  const items: MenuItem[] = [
    { label: 'Views', heading: true, onClick: () => {} },
    ...BUILTIN_VIEWS.map(viewItem),
    ...saved.map(viewItem),
    { label: 'Agent', heading: true, onClick: () => {} },
    ...[...AGENTS.map((a): [string, string] => [a.kind, a.name]), ['none', 'No agent'] as [string, string]].map(([k, l]) => ({ label: l, checked: f.agents.includes(k), stayOpen: true, onClick: () => set({ agents: toggle(f.agents, k) }) })),
    { label: 'Status', heading: true, onClick: () => {} },
    ...STATUS.map(([k, l]) => ({ label: l, checked: f.status.includes(k), stayOpen: true, onClick: () => set({ status: toggle(f.status, k) }) })),
    { label: 'Spend', heading: true, onClick: () => {} },
    ...SPEND.map(([v, l]) => ({ label: l, checked: f.spend === v, stayOpen: true, disabled: v > 0 && !costs.size, onClick: () => set({ spend: v }) })),
    { label: 'Review', heading: true, onClick: () => {} },
    { label: 'Open review comments', checked: f.review, stayOpen: true, onClick: () => set({ review: !f.review }) },
    isSaved
      ? { label: `Delete the view “${view!.name}”`, separatorBefore: true, danger: true, onClick: () => dispatch({ type: 'DELETE_BOARD_VIEW', id: view!.id }) }
      : { label: 'Save as a view…', separatorBefore: true, disabled: !n || !!view, onClick: onSaveView },
    { label: 'Clear filters', disabled: !n, onClick: () => set(clear) }
  ]
  return (
    <>
      <Button
        onClick={(e) => {
          const el = e.currentTarget as HTMLElement
          setMenu((m) => (m ? null : { el }))
        }}
        title="Show only some tasks - a view, or filters of your own"
      >
        {view ? view.name : 'Filter'}
        {n && !view ? <span style={{ font: '600 10.5px/15px var(--font-mono)', padding: '0 5px', borderRadius: 4, color: 'var(--bg-chrome)', background: 'var(--c-blue)', marginLeft: 6 }}>{n}</span> : null}
      </Button>
      {menu ? <Menu anchor={menu} width={230} items={items} onClose={() => setMenu(null)} /> : null}
    </>
  )
}

const GROUPS: [BoardGroup, string][] = [
  ['none', 'No lanes'],
  ['agent', 'Agent'],
  ['repo', 'Repository']
]

/** Swimlanes: the cards by agent, or by repository. */
export function GroupButton({ multi }: { multi: boolean }): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  const group = boardGroupOf(state)
  return (
    <>
      <Button
        onClick={(e) => {
          const el = e.currentTarget as HTMLElement
          setMenu((m) => (m ? null : { el }))
        }}
        title="Swimlanes: a row of columns for each agent, or each repository"
      >
        {group === 'none' ? 'Lanes' : `Lanes: ${GROUPS.find(([g]) => g === group)![1]}`}
      </Button>
      {menu ? (
        <Menu
          anchor={menu}
          width={200}
          items={GROUPS.map(([g, label]) => ({
            label,
            checked: group === g,
            sub: g === 'repo' && !multi ? 'one repo' : undefined,
            onClick: () => dispatch({ type: 'SET_BOARD_GROUP', group: g })
          }))}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  )
}

/** Naming the filters as a view: in place of the search while it's asked. */
export function ViewName({ onDone }: { onDone: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const [name, setName] = useState('')
  return (
    <input
      autoFocus
      value={name}
      onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter' && name.trim()) {
          dispatch({ type: 'SAVE_BOARD_VIEW', name })
          onDone()
        }
        if (e.key === 'Escape') onDone()
      }}
      onBlur={onDone}
      placeholder="Name the view, then ↵"
      style={{ width: 210, height: 28, boxSizing: 'border-box', flex: 'none', background: 'var(--bg-panel-3)', border: '1px solid color-mix(in srgb, var(--c-blue) 60%, transparent)', borderRadius: 7, padding: '0 9px', color: 'var(--t1)', font: '12.5px var(--font-ui)', outline: 'none' }}
    />
  )
}
