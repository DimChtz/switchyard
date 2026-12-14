import React, { useRef, useState } from 'react'
import { useAppSelector } from '../store/AppStore'
import { isMac, keyLabel } from '../lib/commands'
import { Menu, type MenuItem } from './ui'
import type { MenuEntry, MenuModel } from '@shared/types'
import { inParens } from '../lib/shortcuts'
import { TitleNav } from './TitleNav'
import { useHover } from '../lib/useHover'
import { useSidebarMini } from '../lib/sidebarMini'
import { LayoutButtons } from '../screens/workspace/layout/LayoutButtons'

function TitleBarImpl({ menus, run }: { menus: MenuModel[]; run: (id: string) => void }): React.JSX.Element {
  // (Only what it shows: a task's activity doesn't re-render the title bar.)
  const view = useAppSelector((s) => s.view)
  const zen = useAppSelector((s) => s.zen)
  const workspaceTaskId = useAppSelector((s) => (s.view === 'workspace' ? s.taskId : null))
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
        {/* Where you are and where you can go: back and forward, the project and task (each a switcher), search. */}
        <TitleNav run={run} />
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
