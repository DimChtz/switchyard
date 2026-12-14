import React, { useRef, useState } from 'react'
import { shallowEqual, useAppSelector, useDispatch, useGetState } from '../store/AppStore'
import type { AppState } from '../store/types'
import type { Place } from '../store/history'
import { canGo } from '../store/history'
import { Menu, type MenuAnchor, type MenuItem } from './ui'
import { inParens, shortcut } from '../lib/shortcuts'
import { needsYou, statusColor, statusLabel } from '../lib/status'
import { useHover } from '../lib/useHover'
import { scratchId } from '@shared/scratch'

/**
 * The title bar's middle: one capsule for where you are and where you can go. Back and forward (right-click
 * either: the places themselves), where you are as a path whose every step is a switcher - the project
 * (any other project), then the task or the screen (the project's other tasks, its board) - and search.
 * Beside it, when agents wait on you, how many: a click goes to the next one.
 */

export const VIEW_TITLE: Record<string, string> = {
  dashboard: 'Projects',
  board: 'Board',
  agents: 'Agents',
  worktrees: 'Worktrees',
  workspace: 'Workspace',
  settings: 'Settings',
  notes: 'Notes',
  usage: 'Usage',
  team: 'Team',
  inbox: 'Inbox',
  summary: 'Summary',
  map: 'Map',
  prs: 'Pull requests',
  processes: 'Processes',
  ask: 'Ask the repo'
}

/** A place, in words: a task's title, a project's board, a screen. */
function placeLabel(s: AppState, p: Place): { label: string; sub: string } {
  if (p.view === 'workspace') {
    const t = s.tasks.find((x) => x.id === p.taskId)
    const project = s.projects.find((x) => x.id === t?.projectId)
    return { label: t ? (t.scratch ? `${project?.name ?? ''} scratchpad` : t.title) : 'A task', sub: t?.scratch ? '' : (t?.key ?? '') }
  }
  if (p.view === 'board') return { label: `${s.projects.find((x) => x.id === p.projectId)?.name ?? 'A project'}`, sub: 'board' }
  return { label: VIEW_TITLE[p.view] ?? p.view, sub: '' }
}

/** "switchyard" → "SW", "my-app" → "MA". */
export function monogram(name: string): string {
  const words = name.split(/[-_ .]+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase()
}

export function TitleNav({ run }: { run: (id: string) => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const canBack = useAppSelector((s) => canGo(s, -1))
  const canForward = useAppSelector((s) => canGo(s, 1))
  // Where it is: the project (on its board or in one of its tasks), and the task or screen.
  const where = useAppSelector(
    (s) => {
      const task = s.view === 'workspace' && s.taskId ? s.tasks.find((t) => t.id === s.taskId) : undefined
      const projectId = task?.projectId ?? (s.view === 'board' ? s.projectId : null)
      const project = projectId ? s.projects.find((p) => p.id === projectId) : undefined
      return {
        view: s.view,
        projectId: project?.id ?? null,
        projectName: project?.name ?? null,
        taskId: task?.id ?? null,
        taskKey: task && !task.scratch ? task.key : null,
        taskTitle: task ? (task.scratch ? 'Scratchpad' : task.title) : null,
        st: task?.st ?? null,
        stLabel: task ? statusLabel(task) : ''
      }
    },
    shallowEqual
  )
  const needs = useAppSelector((s) => s.tasks.filter((t) => !t.archivedAt && needsYou(t)).length)
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; items: MenuItem[]; width?: number } | null>(null)
  const open = (el: HTMLElement, items: MenuItem[], width?: number): void => setMenu({ anchor: { el, align: 'start' }, items, width })

  // Right-click back or forward: the places themselves, the nearest first.
  const historyMenu = (el: HTMLElement, dir: -1 | 1): void => {
    const s = getState()
    const list = (dir < 0 ? s.nav.back : s.nav.forward).slice().reverse().slice(0, 14)
    if (!list.length) return
    open(
      el,
      list.map((p, i) => {
        const { label, sub } = placeLabel(s, p)
        return { label, sub, glyph: dir < 0 ? '‹' : '›', onClick: () => Array.from({ length: i + 1 }, () => dispatch({ type: 'GO', dir })) }
      }),
      300
    )
  }

  // The project step: every project (how many of its agents work, or wait on you), all of them, a new one.
  const projectMenu = (el: HTMLElement): void => {
    const s = getState()
    open(
      el,
      [
        { label: 'Projects', heading: true, onClick: () => {} },
        ...s.projects.map((p) => {
          const live = s.tasks.filter((t) => t.projectId === p.id && !t.archivedAt && !t.scratch)
          const waiting = live.filter(needsYou).length
          const working = live.filter((t) => t.st === 'working').length
          return {
            label: p.name,
            checked: p.id === where.projectId,
            dot: waiting ? 'var(--c-amber)' : working ? 'var(--c-green)' : undefined,
            sub: waiting ? `${waiting} need${waiting === 1 ? 's' : ''} you` : working ? `${working} working` : undefined,
            onClick: () => dispatch({ type: 'NAV', view: 'board', projectId: p.id })
          }
        }),
        { label: 'All projects', glyph: '▦', separatorBefore: true, onClick: () => dispatch({ type: 'NAV', view: 'dashboard' }) },
        { label: 'New project…', glyph: '+', shortcut: shortcut('new-project') ?? undefined, onClick: () => run('new-project') }
      ],
      290
    )
  }

  // The second step: the project's tasks under way (those waiting on you first), its board, its scratchpad.
  const placeMenu = (el: HTMLElement): void => {
    const s = getState()
    const pid = where.projectId
    if (!pid) {
      // (A screen of its own: the others.)
      const screens: [string, string][] = [['dashboard', 'Projects'], ['agents', 'Agents'], ['inbox', 'Inbox'], ['prs', 'Pull requests'], ['worktrees', 'Worktrees'], ['notes', 'Notes'], ['usage', 'Usage'], ['settings', 'Settings']]
      open(
        el,
        screens.map(([view, label]) => ({ label, checked: s.view === view, onClick: () => (view === 'settings' ? dispatch({ type: 'OPEN_SETTINGS', section: s.settingsSection || 'general' }) : dispatch({ type: 'NAV', view: view as AppState['view'] })) })),
        220
      )
      return
    }
    const rank = (t: AppState['tasks'][number]): number => (needsYou(t) ? 0 : t.st === 'working' ? 1 : t.col === 'progress' ? 2 : 3)
    const tasks = s.tasks
      .filter((t) => t.projectId === pid && !t.archivedAt && !t.scratch && t.col !== 'done' && (t.st || t.col === 'progress' || t.col === 'review'))
      .sort((a, b) => rank(a) - rank(b) || b.lastActivityAt - a.lastActivityAt)
      .slice(0, 14)
    const project = s.projects.find((p) => p.id === pid)
    open(
      el,
      [
        { label: 'Board', glyph: '▦', checked: s.view === 'board', onClick: () => dispatch({ type: 'NAV', view: 'board', projectId: pid }) },
        ...(project?.repoPath ? [{ label: 'Scratchpad', glyph: '›', checked: s.taskId === scratchId(pid) && s.view === 'workspace', onClick: () => dispatch({ type: 'OPEN_SCRATCH', projectId: pid }) }] : []),
        ...(tasks.length ? [{ label: 'Under way', heading: true, separatorBefore: true, onClick: () => {} }] : []),
        ...tasks.map((t) => ({
          label: t.title,
          sub: t.key,
          dot: t.st ? statusColor(t.st) : 'var(--bd-5)',
          desc: t.st ? statusLabel(t) : undefined,
          checked: t.id === where.taskId,
          onClick: () => dispatch({ type: 'OPEN_TASK', taskId: t.id })
        }))
      ],
      320
    )
  }

  const find = shortcut('find')
  return (
    <div style={{ position: 'relative', display: 'flex', alignItems: 'center', minWidth: 0, WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <div
        style={{
          width: 'clamp(300px, 46vw, 660px)',
          height: 28,
          display: 'flex',
          alignItems: 'center',
          minWidth: 0,
          borderRadius: 9,
          border: '1px solid var(--bd-3)',
          background: 'color-mix(in srgb, var(--ov) 4%, transparent)',
          boxSizing: 'border-box',
          padding: 2,
          gap: 2
        }}
      >
        <NavArrow dir={-1} enabled={canBack} title={`Back${inParens('go-back')} - right-click for the places before`} onClick={() => run('go-back')} onMenu={(el) => historyMenu(el, -1)} />
        <NavArrow dir={1} enabled={canForward} title={`Forward${inParens('go-forward')} - right-click for the places after`} onClick={() => run('go-forward')} onMenu={(el) => historyMenu(el, 1)} />
        <span style={{ width: 1, height: 14, background: 'var(--bd-3)', margin: '0 3px', flex: 'none' }} />
        {/* Where you are: each step a switcher. */}
        <div style={{ display: 'flex', alignItems: 'center', minWidth: 0, flex: 1, gap: 1 }}>
          {where.projectName ? (
            <>
              <Crumb title={`${where.projectName} - switch project`} onClick={(el) => projectMenu(el)} shrink={0.4}>
                <span style={{ width: 16, height: 16, borderRadius: 4, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '600 8.5px var(--font-mono)', color: 'var(--t2)', background: 'color-mix(in srgb, var(--ov) 10%, transparent)', border: '1px solid var(--bd-3)' }}>{monogram(where.projectName)}</span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>{where.projectName}</span>
              </Crumb>
              <span style={{ color: 'var(--t5)', flex: 'none', font: '12px var(--font-ui)' }}>/</span>
              <Crumb title={where.taskId ? `${where.stLabel ? `${where.taskTitle} - ${where.stLabel}. ` : ''}Switch to another of its tasks` : 'Its tasks under way'} onClick={(el) => placeMenu(el)} shrink={1}>
                {where.taskId ? (
                  <>
                    {where.st ? <span className={where.st === 'working' ? 'sy-breathe' : undefined} style={{ width: 7, height: 7, borderRadius: '50%', flex: 'none', background: statusColor(where.st) }} /> : null}
                    {where.taskKey ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', flex: 'none' }}>{where.taskKey}</span> : null}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{where.taskTitle}</span>
                  </>
                ) : (
                  <span>{VIEW_TITLE[where.view] ?? ''}</span>
                )}
              </Crumb>
            </>
          ) : (
            <Crumb title="Go to another screen" onClick={(el) => placeMenu(el)} shrink={1}>
              <span style={{ fontWeight: 500 }}>{VIEW_TITLE[where.view] ?? ''}</span>
            </Crumb>
          )}
        </div>
        <SearchButton keyLabel={find} onClick={() => dispatch({ type: 'TOGGLE_PALETTE' })} />
      </div>
      {/* (Beside it, out of the layout: the capsule stays in the middle.) */}
      {needs ? (
        <div style={{ position: 'absolute', left: 'calc(100% + 8px)', top: '50%', transform: 'translateY(-50%)' }}>
          <NeedsYou count={needs} onClick={() => run('next-blocked')} />
        </div>
      ) : null}
      {menu ? <Menu anchor={menu.anchor} items={menu.items} width={menu.width} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}

/** A step of where you are: a click opens its switcher. */
function Crumb({ title, onClick, shrink, children }: { title: string; onClick: (el: HTMLElement) => void; shrink: number; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <button
      ref={ref}
      type="button"
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => ref.current && onClick(ref.current)}
      {...hoverProps}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        height: 22,
        padding: '0 7px',
        minWidth: 0,
        flex: `0 ${shrink} auto`,
        border: 'none',
        borderRadius: 6,
        cursor: 'pointer',
        font: '12px var(--font-ui)',
        color: hover ? 'var(--t1)' : 'var(--t2)',
        background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent'
      }}
    >
      {children}
      <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden style={{ flex: 'none', opacity: hover ? 0.8 : 0, transition: 'opacity .12s' }}>
        <path d="M1.5 3 4 5.5 6.5 3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

/** Search tasks, files and commands (the palette). */
function SearchButton({ keyLabel, onClick }: { keyLabel: string | null; onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <button
      type="button"
      title={`Search tasks, files and commands${keyLabel ? ` (${keyLabel})` : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      {...hoverProps}
      style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 7, height: 22, padding: '0 6px 0 8px', border: 'none', borderRadius: 6, cursor: 'pointer', font: '12px var(--font-ui)', color: hover ? 'var(--t1)' : 'var(--t3)', background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent' }}
    >
      <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden>
        <circle cx="6" cy="6" r="4" />
        <path d="M9 9l3.5 3.5" />
      </svg>
      <span>Search</span>
      {keyLabel ? <span style={{ font: '10px var(--font-mono)', color: 'var(--t4)', padding: '1px 5px', borderRadius: 4, border: '1px solid var(--bd-3)', background: 'var(--bg-app)' }}>{keyLabel}</span> : null}
    </button>
  )
}

/** ← or →: a click goes; a right-click lists the places that way. */
function NavArrow({ dir, enabled, title, onClick, onMenu }: { dir: -1 | 1; enabled: boolean; title: string; onClick: () => void; onMenu: (el: HTMLElement) => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const on = hover && enabled
  return (
    <button
      type="button"
      title={title}
      aria-label={dir < 0 ? 'Back' : 'Forward'}
      disabled={!enabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      onContextMenu={(e) => {
        e.preventDefault()
        if (enabled) onMenu(e.currentTarget)
      }}
      {...hoverProps}
      style={{ width: 24, height: 22, flex: 'none', borderRadius: 6, border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: !enabled ? 'var(--t5)' : on ? 'var(--t1)' : 'var(--t3)', background: on ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent', cursor: enabled ? 'pointer' : 'default' }}
    >
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        {dir < 0 ? <path d="M8.5 3 4.5 7l4 4" /> : <path d="M5.5 3l4 4-4 4" />}
      </svg>
    </button>
  )
}

/** Agents waiting on you: how many - a click goes to the next. */
function NeedsYou({ count, onClick }: { count: number; onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const key = shortcut('next-blocked')
  return (
    <button
      type="button"
      title={`${count} agent${count > 1 ? 's' : ''} waiting on you - go to the next${key ? ` (${key})` : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      {...hoverProps}
      style={{ flex: 'none', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6, height: 24, padding: '0 9px 0 7px', borderRadius: 12, cursor: 'pointer', font: '500 11.5px var(--font-ui)', color: 'var(--c-amber)', border: '1px solid color-mix(in srgb, var(--c-amber) 40%, transparent)', background: `color-mix(in srgb, var(--c-amber) ${hover ? 18 : 10}%, transparent)` }}
    >
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--c-amber)' }} />
      {count} need{count === 1 ? 's' : ''} you
      <svg width="9" height="9" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5.5 3l4 4-4 4" />
      </svg>
    </button>
  )
}
