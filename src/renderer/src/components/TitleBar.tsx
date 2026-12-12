import React, { useRef, useState } from 'react'
import { useAppSelector, useDispatch } from '../store/AppStore'
import { isMac, keyLabel } from '../lib/commands'
import { Menu, type MenuItem } from './ui'
import type { MenuEntry, MenuModel } from '@shared/types'
import { canGo } from '../store/history'
import { inParens, shortcut } from '../lib/shortcuts'
import { useHover } from '../lib/useHover'
import { useSidebarMini } from '../lib/sidebarMini'
import { LayoutButtons } from '../screens/workspace/layout/LayoutButtons'

const VIEW_TITLE: Record<string, string> = {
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

function TitleBarImpl({ menus, run }: { menus: MenuModel[]; run: (id: string) => void }): React.JSX.Element {
  // (Only what it shows: a task's activity doesn't re-render the title bar.)
  const dispatch = useDispatch()
  const view = useAppSelector((s) => s.view)
  const zen = useAppSelector((s) => s.zen)
  const workspaceTaskId = useAppSelector((s) => (s.view === 'workspace' ? s.taskId : null))
  const canBack = useAppSelector((s) => canGo(s, -1))
  const canForward = useAppSelector((s) => canGo(s, 1))
  const title = useAppSelector((s) => {
    if (s.view === 'workspace' && s.taskId) {
      const t = s.tasks.find((x) => x.id === s.taskId)
      if (t) return t.title
    }
    if (s.view === 'board' && s.projectId) {
      const p = s.projects.find((x) => x.id === s.projectId)
      if (p) return p.name
    }
    return VIEW_TITLE[s.view] ?? ''
  })
  const sidebarMini = useSidebarMini()
  const [open, setOpen] = useState<number | null>(null)
  // Moved to with ← / →: the first item is highlighted, as in a native menu bar.
  const [viaKeyboard, setViaKeyboard] = useState(false)


  return (
    <>
      <div
        style={
          {
            height: 36,
            flex: 'none',
            // Menus | back, forward and the title, centred | room for the
            // window controls. Nothing may overlap: an element over the
            // menus would put its drag area over theirs, leaving only slivers
            // of each menu clickable.
            display: 'grid',
            gridTemplateColumns: '1fr auto 1fr',
            alignItems: 'center',
            columnGap: 12,
            background: 'var(--bg-chrome)',
            position: 'relative',
            zIndex: 46,
            // Native window controls live on top of the page here: macOS's
            // traffic lights sit inset at the left (titleBarStyle:
            // 'hiddenInset'), Windows/Linux draw minimize/maximize/close at
            // the right (titleBarOverlay) - this bar just needs to leave
            // room for whichever one applies and stay draggable everywhere
            // else, the same way VS Code's single title bar works.
            paddingLeft: isMac ? 78 : 8,
            paddingRight: isMac ? 14 : 140,
            WebkitAppRegion: 'drag'
          } as React.CSSProperties
        }
      >
        {/* macOS shows these menus in the system menu bar instead. */}
        {isMac ? (
          <span />
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, justifySelf: 'start', minWidth: 0, WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            {menus.map((m, i) => (
              <TopMenu
                key={m.label}
                menu={m}
                open={open === i}
                viaKeyboard={viaKeyboard}
                onToggle={() => {
                  setViaKeyboard(false)
                  setOpen(open === i ? null : i)
                }}
                onEnter={() => {
                  if (open === null || open === i) return
                  setViaKeyboard(false)
                  setOpen(i)
                }}
                onClose={() => setOpen(null)}
                onNavigate={(dir) => {
                  setViaKeyboard(true)
                  setOpen((i + dir + menus.length) % menus.length)
                }}
                onPick={run}
              />
            ))}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 2, WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            <NavButton dir={-1} enabled={canBack} title={`Go back${inParens('go-back')}`} onClick={() => run('go-back')} />
            <NavButton dir={1} enabled={canForward} title={`Go forward${inParens('go-forward')}`} onClick={() => run('go-forward')} />
          </div>
          <CommandCenter title={title} onClick={() => dispatch({ type: 'TOGGLE_PALETTE' })} />
          {/* As wide as the buttons, so the box stays in the middle. */}
          <span style={{ width: 46, flex: 'none' }} />
        </div>
        <div style={{ justifySelf: 'end', display: 'flex', alignItems: 'center', gap: 1, WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          {workspaceTaskId && view === 'workspace' && !zen ? <LayoutButtons taskId={workspaceTaskId} /> : null}
          <BarIcon title={`Toggle sidebar${inParens('toggle-sidebar')}`} onClick={() => run('toggle-sidebar')}>
            <rect x="1.5" y="2" width="11" height="10" rx="1.5" />
            <path d="M5 2v10" />
            <rect x="2" y="2.5" width="2.6" height="9" fill="currentColor" stroke="none" opacity={sidebarMini || zen ? 0 : 1} />
          </BarIcon>
        </div>
      </div>
      {/* Clicking anywhere else closes an open menu. */}
      {open !== null ? <div onMouseDown={() => setOpen(null)} style={{ position: 'absolute', inset: 0, zIndex: 45 }} /> : null}
    </>
  )
}

/** VS Code's command center: where you are, and a click (or ⌘K) to search or run anything. */
function CommandCenter({ title, onClick }: { title: string; onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const key = shortcut('find')
  return (
    <div
      onClick={onClick}
      title={`Search tasks, files and commands${key ? ` (${key})` : ''}`}
      {...hoverProps}
      style={
        {
          width: 'clamp(240px, 38vw, 560px)',
          height: 24,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          padding: '0 10px',
          boxSizing: 'border-box',
          borderRadius: 6,
          border: `1px solid ${hover ? 'var(--bd-5)' : 'var(--bd-3)'}`,
          background: hover ? 'color-mix(in srgb, var(--ov) 7%, transparent)' : 'color-mix(in srgb, var(--ov) 4%, transparent)',
          color: hover ? 'var(--t1)' : 'var(--t2)',
          font: '12px var(--font-ui)',
          cursor: 'pointer',
          userSelect: 'none',
          minWidth: 0,
          WebkitAppRegion: 'no-drag'
        } as React.CSSProperties
      }
    >
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" style={{ flex: 'none', opacity: 0.8 }}>
        <circle cx="6" cy="6" r="4" />
        <path d="M9 9l3.5 3.5" />
      </svg>
      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{title}</span>
      {key ? <span style={{ font: '10.5px var(--font-mono)', color: 'var(--t4)', flex: 'none' }}>{key}</span> : null}
    </div>
  )
}

/** A layout toggle at the title bar's right (as VS Code's). */
export function BarIcon({ title, onClick, dim, children }: { title: string; onClick: () => void; dim?: boolean; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      onClick={onClick}
      title={title}
      aria-label={title}
      {...hoverProps}
      style={{ width: 26, height: 24, borderRadius: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flex: 'none', color: hover ? 'var(--t1)' : dim ? 'var(--t-dim)' : 'var(--t2)', background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent' }}
    >
      <svg width="15" height="15" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    </span>
  )
}

/** ← or → (as VS Code's title bar): back to the place before, or forward again. */
function NavButton({ dir, enabled, title, onClick }: { dir: -1 | 1; enabled: boolean; title: string; onClick: () => void }): React.JSX.Element {
  const [hover, setHover] = useState(false)
  const on = hover && enabled
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={!enabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: 22,
        height: 22,
        borderRadius: 4,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: !enabled ? 'var(--t5)' : on ? 'var(--t1)' : 'var(--t3)',
        background: on ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent',
        cursor: enabled ? 'pointer' : 'default'
      }}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
        {dir < 0 ? <path d="M11.5 7H2.5M6 3.5 2.5 7 6 10.5" /> : <path d="M2.5 7h9M8 3.5 11.5 7 8 10.5" />}
      </svg>
    </button>
  )
}

/** A menu's entries as Menu items (a separator marks the item after it). */
function toItems(entries: MenuEntry[], onPick: (id: string) => void): MenuItem[] {
  const items: MenuItem[] = []
  let sep = false
  for (const e of entries) {
    if (e.type === 'separator') {
      sep = true
      continue
    }
    items.push({ label: e.label, shortcut: e.key ? keyLabel(e.key) : undefined, disabled: e.enabled === false, separatorBefore: sep, onClick: () => onPick(e.id) })
    sep = false
  }
  return items
}

function TopMenu({
  menu,
  open,
  viaKeyboard,
  onToggle,
  onEnter,
  onClose,
  onNavigate,
  onPick
}: {
  menu: MenuModel
  open: boolean
  viaKeyboard: boolean
  onToggle: () => void
  onEnter: () => void
  onClose: () => void
  onNavigate: (dir: -1 | 1) => void
  onPick: (id: string) => void
}): React.JSX.Element {
  const [hover, setHover] = useState(false)
  const label = useRef<HTMLSpanElement>(null)
  return (
    <div>
      <span
        ref={label}
        // mousedown, not click: keeps focus (and the selection) where it
        // was, so Cut/Copy/Paste act on it.
        onMouseDown={(e) => {
          e.preventDefault()
          onToggle()
        }}
        onMouseEnter={() => {
          setHover(true)
          onEnter()
        }}
        onMouseLeave={() => setHover(false)}
        style={{
          height: 24,
          padding: '0 9px',
          borderRadius: 4,
          display: 'flex',
          alignItems: 'center',
          font: '12.5px var(--font-ui)',
          color: open || hover ? 'var(--t1)' : 'var(--t2)',
          background: open ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent',
          cursor: 'default',
          userSelect: 'none'
        }}
      >
        {menu.label}
      </span>
      {open && label.current ? (
        <Menu
          anchor={{ el: label.current }}
          width={268}
          items={toItems(menu.items, onPick)}
          initialActive={viaKeyboard ? 0 : -1}
          onClose={onClose}
          onNavigate={onNavigate}
        />
      ) : null}
    </div>
  )
}

/** (Memoized: it re-renders for what it reads of the store, not with the app around it.) */
export const TitleBar = React.memo(TitleBarImpl)
