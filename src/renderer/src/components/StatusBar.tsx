import React, { useState } from 'react'
import { VoiceButton } from './VoiceInput'
import { shallowEqual, useAppSelector, useDispatch } from '../store/AppStore'
import { useHover } from '../lib/useHover'
import { needsYou, statusColor } from '../lib/status'
import { agentShort, liveTasks } from '../lib/derive'
import { shortcut } from '../lib/shortcuts'
import { NoticeBell } from './NoticeCenter'
import { Menu, type MenuAnchor, type MenuItem } from './ui'
import { actOnUpdate, useUpdate } from '../lib/updates'

function AgentChip({ taskId }: { taskId: string }): React.JSX.Element {
  const dispatch = useDispatch()
  const [hover, hoverProps] = useHover()
  const task = useAppSelector((s) => s.tasks.find((t) => t.id === taskId))!
  return (
    <span
      onClick={() => dispatch({ type: 'OPEN_TASK', taskId })}
      {...hoverProps}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        height: 24,
        padding: '0 6px',
        fontFamily: 'var(--font-mono)',
        fontSize: 11.5,
        color: hover ? 'var(--t1)' : 'var(--t2)',
        background: hover ? 'color-mix(in srgb, var(--ov) 7%, transparent)' : 'transparent',
        whiteSpace: 'nowrap',
        cursor: 'pointer'
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: statusColor(task.st) }} />
      {task.key} · {agentShort(task.agentKind)}
    </span>
  )
}

/** A new version, until Switchyard restarts: restart and install it now (or later, on quit) - or get it from its page. */
function UpdateChip(): React.JSX.Element | null {
  const update = useUpdate()
  const [hover, hoverProps] = useHover()
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  if (!update) return null
  const ready = update.kind === 'ready'
  const items: MenuItem[] = ready
    ? [
        { label: 'Restart now to install', onClick: () => actOnUpdate(update) },
        { label: 'Later - it installs when you quit', onClick: () => {} },
        { label: 'What’s new', onClick: () => window.api.sys.openExternal(update.url), separatorBefore: true }
      ]
    : [
        { label: 'Download from the release page', onClick: () => actOnUpdate(update) },
        { label: 'Later', onClick: () => {} }
      ]
  return (
    <>
      <span
        onClick={(e) => setMenu({ el: e.currentTarget, align: 'end' })}
        title={ready ? `Switchyard ${update.version} is downloaded - restart to install it` : `Switchyard ${update.version} is out - this build can't install it itself`}
        {...hoverProps}
        style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 7px', height: 18, borderRadius: 9, cursor: 'pointer', font: '11.5px var(--font-ui)', color: 'var(--c-green)', background: `color-mix(in srgb, var(--c-green) ${hover ? 18 : 10}%, transparent)` }}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 8.5V1.5M2 4.5l3-3 3 3" />
        </svg>
        {ready ? `Update ready · ${update.version}` : `Update out · ${update.version}`}
      </span>
      {menu ? <Menu anchor={menu} items={items} onClose={() => setMenu(null)} /> : null}
    </>
  )
}

const BRANCH_ICON = (
  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <circle cx="4" cy="3" r="1.4" />
    <circle cx="4" cy="11" r="1.4" />
    <circle cx="10.5" cy="4.6" r="1.4" />
    <path d="M4 4.4v5.2M10.5 6c0 2.4-2.2 2.9-4.4 3.3-.9.2-1.6.5-2 1" />
  </svg>
)

/**
 * VS Code's status bar: where you are on the left (branch or project, then the agents), the app's own
 * things on the right (the next-blocked key, an update, dictation, notifications).
 */
function StatusBarImpl(): React.JSX.Element {
  // (Counts and ids, not the tasks: an agent's activity doesn't re-render the bar.)
  const liveIds = useAppSelector((s) => liveTasks(s).map((t) => t.id), shallowEqual)
  const queued = useAppSelector((s) => s.tasks.filter((t) => t.queued).length)
  const working = useAppSelector((s) => liveTasks(s).filter((t) => t.st === 'working').length)
  const needs = useAppSelector((s) => liveTasks(s).filter(needsYou).length)
  const where = useAppSelector((s): string | null => {
    if (s.view === 'workspace' && s.taskId) return s.tasks.find((t) => t.id === s.taskId)?.branch ?? null
    if (s.view === 'board' && s.projectId) {
      const project = s.projects.find((p) => p.id === s.projectId)
      if (project) return `${project.name} · ${project.defaultBranch ?? 'main'}`
    }
    return null
  })

  return (
    <div
      style={{
        height: 24,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: '0 8px',
        background: 'var(--bg-chrome)',
        fontSize: 12,
        color: 'var(--t2)',
        minWidth: 0
      }}
    >
      {where ? (
        <StatusItem title={where}>
          {BRANCH_ICON}
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 280 }}>{where}</span>
        </StatusItem>
      ) : null}
      <StatusItem title="Agents working, and waiting on you">
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: working ? 'var(--c-green)' : 'var(--t5)' }} />
        {working} working
        <span style={{ color: needs ? 'var(--c-amber)' : 'var(--t4)' }}>· {needs} need you</span>
        {queued ? <span style={{ color: 'var(--t4)' }}>· {queued} queued</span> : null}
      </StatusItem>
      {/* The running agents. */}
      <div style={{ display: 'flex', gap: 2, minWidth: 0, overflow: 'hidden' }}>
        {liveIds.slice(0, 6).map((id) => (
          <AgentChip key={id} taskId={id} />
        ))}
      </div>
      <div style={{ flex: 1 }} />
      {shortcut('next-blocked') ? <StatusItem title="Jump to the next agent waiting on you">{shortcut('next-blocked')} next blocked</StatusItem> : null}
      <UpdateChip />
      <VoiceButton />
      <NoticeBell />
    </div>
  )
}

/** A status bar item: icon and text, padded like VS Code's. */
function StatusItem({ title, children }: { title?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <span title={title} style={{ height: 24, display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px', whiteSpace: 'nowrap', color: 'var(--t3)' }}>
      {children}
    </span>
  )
}

/** (Memoized: it re-renders for what it reads of the store, not with the app around it.) */
export const StatusBar = React.memo(StatusBarImpl)
