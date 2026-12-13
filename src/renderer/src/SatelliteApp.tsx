import React, { useEffect, useMemo, useState } from 'react'
import type { SatelliteSpec, Task } from '@shared/types'
import { SatelliteStoreProvider } from './store/SatelliteStore'
import { shallowEqual, useAppSelector, useDispatch } from './store/AppStore'
import { ConfirmHost, TextContextMenu, TooltipHost } from './components/ui'
import { Toast } from './components/Toast'
import { ImageViewer } from './components/ImageViewer'
import { WorkspaceBody } from './screens/Workspace'
import { WorkspacePreview } from './screens/workspace/WorkspacePreview'
import { WebTab } from './screens/workspace/WebTab'
import { setWebPage } from './lib/webTabs'
import { needsYou, statusColor, statusLabel } from './lib/status'
import { agentShort } from './lib/derive'
import { sendOrQueue } from './lib/composer'
import { useHover } from './lib/useHover'

/** A window beside the main one: a task, its Preview, a browser tab - or the agents window. */
export default function SatelliteApp({ spec }: { spec: SatelliteSpec }): React.JSX.Element {
  return (
    <SatelliteStoreProvider spec={spec}>
      {spec.kind === 'mini' ? <MiniWindow /> : <Docked spec={spec} />}
      <ConfirmHost />
      <TextContextMenu />
      <Toast />
      <ImageViewer />
      <TooltipHost />
    </SatelliteStoreProvider>
  )
}

/** A task (or one of its tabs) in a window of its own, with a way back into the main window. */
function Docked({ spec }: { spec: SatelliteSpec }): React.JSX.Element {
  const task = useAppSelector((s) => s.tasks.find((t) => t.id === spec.taskId))
  const project = useAppSelector((s) => s.projects.find((p) => p.id === task?.projectId))
  useEffect(() => {
    document.title = task ? `${task.key} · ${task.title}${spec.kind === 'preview' ? ' · Preview' : ''}` : 'Switchyard'
  }, [task, spec.kind])
  // A browser tab: the page it showed.
  useMemo(() => spec.kind === 'web' && spec.tabId && spec.url && setWebPage(spec.tabId, { url: spec.url }), [spec])
  if (!task || !project) return <Gone />
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-app)' }}>
      <div style={{ flex: 'none', height: 30, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px 0 14px', borderBottom: '1px solid var(--bd-1)', background: 'var(--bg-chrome)', font: '12px var(--font-ui)', color: 'var(--t3)' }}>
        <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)' }}>{task.key}</span>
        <span style={{ color: 'var(--t2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
          {spec.kind === 'task' ? 'in its own window' : spec.kind === 'preview' ? 'Preview' : 'Browser'}
        </span>
        <span style={{ flex: 1 }} />
        <DockButton onClick={() => window.api.sys.satellite.dock(spec)} />
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {spec.kind === 'task' ? <WorkspaceBody task={task} project={project} /> : spec.kind === 'preview' ? <WorkspacePreview task={task} project={project} /> : <WebTab tabId={spec.tabId ?? `web:${spec.url}`} task={task} visible />}
      </div>
    </div>
  )
}

function DockButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onClick={onClick}
      title="Back into the main window (this one closes)"
      style={{ display: 'flex', alignItems: 'center', gap: 6, height: 22, padding: '0 9px', borderRadius: 6, cursor: 'pointer', color: hover ? 'var(--t1)' : 'var(--t3)', background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent' }}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
        <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" />
        <path d="M7.5 4.5 4.5 7.5M4.5 4.8v2.7h2.7" />
      </svg>
      Back to the main window
    </span>
  )
}

function Gone(): React.JSX.Element {
  return (
    <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '13px var(--font-ui)', color: 'var(--t4)' }}>
      This task isn&apos;t there any more. <a onClick={() => window.close()} style={{ marginLeft: 6 }}>Close</a>
    </div>
  )
}

const RANK: Record<string, number> = { failed: 0, waiting: 1, working: 2, paused: 3, done: 4 }

/**
 * The agents window: small, always on top - every running agent as a line (the ones needing you first,
 * with Approve / Deny), and a reply box for the one picked. For while you're in another app.
 */
function MiniWindow(): React.JSX.Element {
  const dispatch = useDispatch()
  const tasks = useAppSelector((s) => s.tasks.filter((t) => t.agentKind && !t.archivedAt && t.col !== 'done' && t.st && t.st !== 'done' && !t.scratch), shallowEqual)
  const sorted = [...tasks].sort((a, b) => (needsYou(b) ? 1 : 0) - (needsYou(a) ? 1 : 0) || (RANK[a.st ?? 'done'] ?? 5) - (RANK[b.st ?? 'done'] ?? 5))
  const [pick, setPick] = useState<string | null>(null)
  const picked = sorted.find((t) => t.id === pick) ?? sorted.find(needsYou) ?? null
  const [text, setText] = useState('')
  const waiting = sorted.filter(needsYou).length
  const working = sorted.filter((t) => t.st === 'working').length
  useEffect(() => {
    document.title = waiting ? `${waiting} need you · Switchyard` : 'Agents · Switchyard'
  }, [waiting])
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-panel)', border: '1px solid var(--bd-3)', boxSizing: 'border-box', borderRadius: 0, overflow: 'hidden' }}>
      <div style={{ flex: 'none', height: 32, display: 'flex', alignItems: 'center', gap: 8, padding: '0 6px 0 12px', borderBottom: '1px solid var(--bd-2)', WebkitAppRegion: 'drag' } as React.CSSProperties}>
        <span style={{ font: '500 12px var(--font-ui)', color: 'var(--t1)' }}>Agents</span>
        <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)' }}>
          {working} working{waiting ? <span style={{ color: 'var(--c-amber)' }}> · {waiting} need you</span> : null}
        </span>
        <span style={{ flex: 1 }} />
        <MiniIcon title="Open Switchyard" onClick={() => dispatch({ type: 'NAV', view: 'agents' })}>
          <path d="M2 10 10 2M5 2h5v5" />
        </MiniIcon>
        <MiniIcon title="Close" onClick={() => window.close()}>
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
        </MiniIcon>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 4, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {sorted.length ? (
          sorted.map((t) => <MiniRow key={t.id} task={t} picked={picked?.id === t.id} onPick={() => setPick(t.id)} />)
        ) : (
          <div style={{ margin: 'auto', font: '12.5px var(--font-ui)', color: 'var(--t4)', textAlign: 'center', padding: 20 }}>No agents running.</div>
        )}
      </div>
      {picked ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!text.trim()) return
            sendOrQueue(picked, text.trim(), dispatch)
            setText('')
          }}
          style={{ flex: 'none', borderTop: '1px solid var(--bd-2)', padding: 6, display: 'flex', gap: 6 }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Reply to ${picked.key}${picked.st === 'working' ? ' - when its turn ends' : ''}`}
            style={{ flex: 1, minWidth: 0, height: 26, padding: '0 8px', borderRadius: 6, border: '1px solid var(--bd-3)', background: 'var(--bg-app)', color: 'var(--t1)', font: '12px var(--font-ui)', outline: 'none' }}
          />
        </form>
      ) : null}
    </div>
  )
}

function MiniRow({ task, picked, onPick }: { task: Task; picked: boolean; onPick: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const [hover, hoverProps] = useHover()
  const asks = task.st === 'waiting' && task.askKind === 'permission'
  const need = needsYou(task)
  return (
    <div
      {...hoverProps}
      onClick={onPick}
      onDoubleClick={() => dispatch({ type: 'OPEN_TASK', taskId: task.id })}
      title={`${task.key} · ${task.title}${task.ask ? `\n${task.ask}` : ''}\nDouble-click: open it in Switchyard`}
      style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 8px', borderRadius: 6, cursor: 'default', background: picked ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor(task.st), flex: 'none', boxShadow: need ? '0 0 0 3px color-mix(in srgb, var(--c-amber) 22%, transparent)' : 'none' }} />
        <span style={{ font: '10.5px var(--font-mono)', color: 'var(--t4)', flex: 'none' }}>{task.key}</span>
        <span style={{ flex: 1, minWidth: 0, font: '12px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{task.title}</span>
        <span style={{ font: '10.5px var(--font-ui)', color: need ? 'var(--c-amber)' : 'var(--t4)', flex: 'none' }}>
          {agentShort(task.agentKind)} · {statusLabel(task) || task.st}
        </span>
      </div>
      {asks ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 14 }}>
          <span style={{ flex: 1, minWidth: 0, font: '11.5px var(--font-ui)', color: 'var(--t3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{task.ask || 'Asks for approval'}</span>
          <MiniButton onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'no' })}>Deny</MiniButton>
          <MiniButton primary onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'yes' })}>
            Approve
          </MiniButton>
        </div>
      ) : null}
    </div>
  )
}

function MiniButton({ primary, onClick, children }: { primary?: boolean; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      style={{ height: 20, padding: '0 8px', borderRadius: 5, border: primary ? 'none' : '1px solid var(--bd-4)', background: primary ? 'var(--t1)' : 'transparent', color: primary ? 'var(--bg-app)' : 'var(--t2)', font: '500 11px var(--font-ui)', cursor: 'pointer' }}
    >
      {children}
    </button>
  )
}

function MiniIcon({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onClick={onClick}
      title={title}
      style={{ width: 22, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 5, cursor: 'pointer', color: hover ? 'var(--t1)' : 'var(--t3)', background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent', WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        {children}
      </svg>
    </span>
  )
}
