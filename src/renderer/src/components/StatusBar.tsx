import React, { useState } from 'react'
import { VoiceButton } from './VoiceInput'
import { shallowEqual, useAppSelector, useDispatch } from '../store/AppStore'
import { useHover } from '../lib/useHover'
import { needsYou, statusColor, statusLabel, TEST_COLOR, TEST_LABEL } from '../lib/status'
import { liveTasks } from '../lib/derive'
import { NoticeBell } from './NoticeCenter'
import { Menu, type MenuAnchor, type MenuItem } from './ui'
import { actOnUpdate, useUpdate } from '../lib/updates'
import { useAgentInsight, contextShare, CONTEXT_WARN, tokens } from '../lib/agentInsight'
import { wsOpen } from '../lib/wsStore'
import type { Task } from '@shared/types'

/**
 * The status bar: on the left, where you are - a task's branch, its pull request and checks, its tests,
 * its agent's model and context (a project's board: its base branch against origin); on the right, every
 * agent at work as a dot (those waiting on you first; hover for which, click to go), then the app's own
 * things (an update, dictation, notifications).
 */

/** "claude-opus-5-5-20261101" → "Opus 5.5" */
function shortModel(m: string): string {
  const c = /claude-(\w+)-(\d+)-(\d+)/.exec(m)
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}.${c[3]}`
  return m.replace(/^claude-/, '').replace(/-\d{8}$/, '')
}

const BRANCH_ICON = (
  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden>
    <circle cx="4" cy="3" r="1.4" />
    <circle cx="4" cy="11" r="1.4" />
    <circle cx="10.5" cy="4.6" r="1.4" />
    <path d="M4 4.4v5.2M10.5 6c0 2.4-2.2 2.9-4.4 3.3-.9.2-1.6.5-2 1" />
  </svg>
)

const PR_ICON = (
  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="3.5" cy="3" r="1.4" />
    <circle cx="3.5" cy="11" r="1.4" />
    <circle cx="10.5" cy="11" r="1.4" />
    <path d="M3.5 4.4v5.2M10.5 9.6V6.2c0-1.2-.8-2-2-2H6.5M8 2.8 6.5 4.2 8 5.6" />
  </svg>
)

/** A status bar item: icon and text; a button when it does something. */
function Item({ title, onClick, color, children }: { title?: string; onClick?: (e: React.MouseEvent<HTMLElement>) => void; color?: string; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const style: React.CSSProperties = {
    height: 22,
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    padding: '0 6px',
    whiteSpace: 'nowrap',
    borderRadius: 5,
    border: 'none',
    font: '11.5px var(--font-ui)',
    color: color ?? (hover && onClick ? 'var(--t1)' : 'var(--t3)'),
    background: hover && onClick ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent',
    cursor: onClick ? 'pointer' : 'default',
    minWidth: 0
  }
  return onClick ? (
    <button type="button" title={title} onClick={onClick} {...hoverProps} style={style}>
      {children}
    </button>
  ) : (
    <span title={title} style={style}>
      {children}
    </span>
  )
}

/** The open task's branch, pull request, tests, and its agent's model and context. */
function TaskContext({ taskId }: { taskId: string }): React.JSX.Element | null {
  const dispatch = useDispatch()
  const task = useAppSelector((s) => s.tasks.find((t) => t.id === taskId))
  const insight = useAgentInsight(task)
  if (!task || task.scratch) return null
  const pr = task.pr
  const checks = task.prDetails?.checks ?? []
  const failing = checks.filter((c) => c.state === 'fail').length
  const pending = checks.filter((c) => c.state === 'pending').length
  const prState = pr?.state ?? null
  const prColor = prState === 'MERGED' ? 'var(--c-green)' : prState === 'CLOSED' ? 'var(--t4)' : failing ? 'var(--c-red)' : pending ? 'var(--c-amber)' : 'var(--c-blue)'
  const prText = prState === 'MERGED' ? 'merged' : prState === 'CLOSED' ? 'closed' : failing ? `${failing} failing` : pending ? 'checks running' : checks.length ? 'checks pass' : task.prDetails?.reviewDecision === 'APPROVED' ? 'approved' : 'open'
  const share = contextShare(insight)
  const model = insight?.context?.model ?? task.model ?? null
  const openPr = (): void => {
    if (!pr) return
    if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(pr.url)) wsOpen(task.id, `pr:${pr.url.replace(/[#?].*$/, '')}`)
    else window.api.sys.openExternal(pr.url)
  }
  return (
    <>
      {task.branch ? (
        <Item
          title={`Branch ${task.branch} - click to copy its name`}
          onClick={() => {
            window.api.sys.copy(task.branch!)
            dispatch({ type: 'TOAST', text: `Copied ${task.branch}` })
          }}
        >
          {BRANCH_ICON}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 220 }}>{task.branch}</span>
        </Item>
      ) : null}
      {pr ? (
        <Item title={`Pull request${pr.number ? ` #${pr.number}` : ''} - ${prText}. Click to open it`} onClick={openPr} color={prColor}>
          {PR_ICON}
          {pr.number ? <span>#{pr.number}</span> : null}
          <span style={{ color: 'var(--t4)' }}>{prText}</span>
        </Item>
      ) : null}
      {task.lastTest ? (
        <Item title={`${TEST_LABEL[task.lastTest.status]} - click to run them again`} onClick={() => dispatch({ type: 'RUN_TESTS', taskId: task.id })} color={TEST_COLOR[task.lastTest.status]}>
          <span style={{ font: '11px var(--font-mono)' }}>{task.lastTest.status === 'passed' ? '✓' : task.lastTest.status === 'failed' ? '✕' : '◌'}</span>
          <span style={{ color: 'var(--t3)' }}>tests</span>
        </Item>
      ) : null}
      {model || share !== null ? (
        <Item title={share !== null ? `${model ?? 'Its model'} · context ${Math.round(share * 100)}% full (${tokens(insight!.context!.used)} of ${tokens(insight!.context!.window!)})` : (model ?? '')}>
          {share !== null ? (
            <svg width="11" height="11" viewBox="0 0 14 14" aria-hidden style={{ color: share >= CONTEXT_WARN ? 'var(--c-red)' : share >= 0.6 ? 'var(--c-amber)' : 'var(--t4)' }}>
              <circle cx="7" cy="7" r="5.2" fill="none" stroke="var(--bd-4)" strokeWidth="1.8" />
              <circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray={`${share * 32.7} 32.7`} transform="rotate(-90 7 7)" strokeLinecap="round" />
            </svg>
          ) : null}
          {model ? <span>{shortModel(model)}</span> : null}
          {share !== null ? <span style={{ color: 'var(--t4)', font: '10.5px var(--font-mono)' }}>{Math.round(share * 100)}%</span> : null}
        </Item>
      ) : null}
    </>
  )
}

/** A project's board: its base branch, and how it stands against origin. */
function ProjectContext({ projectId }: { projectId: string }): React.JSX.Element | null {
  const project = useAppSelector((s) => s.projects.find((p) => p.id === projectId))
  const base = useAppSelector((s) => s.base[projectId])
  if (!project) return null
  const branch = base?.base ?? project.defaultBranch ?? 'main'
  const fetched = base?.fetchedAt ? new Date(base.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null
  return (
    <Item title={`${project.name} · ${branch}${base?.hasRemote ? ` - ${base.behind} behind and ${base.ahead} ahead of origin${fetched ? ` (fetched ${fetched})` : ''}` : ''}${base?.error ? ` - ${base.error}` : ''}`}>
      {BRANCH_ICON}
      <span>{branch}</span>
      {base?.hasRemote && (base.behind || base.ahead) ? (
        <span style={{ font: '10.5px var(--font-mono)', color: base.behind ? 'var(--c-amber)' : 'var(--t4)' }}>
          {base.behind ? `↓${base.behind}` : ''}
          {base.behind && base.ahead ? ' ' : ''}
          {base.ahead ? `↑${base.ahead}` : ''}
        </span>
      ) : null}
      {base?.error ? <span style={{ color: 'var(--c-red)' }}>⚠</span> : null}
    </Item>
  )
}

type FleetTask = { id: string; key: string; title: string; st: Task['st']; askKind: Task['askKind']; ask: Task['ask']; scratch: Task['scratch']; projectId: string; inQueue: boolean }
type Group = { id: 'you' | 'failed' | 'working' | 'queued'; label: string; color: string; tasks: FleetTask[] }

/**
 * The agents at work, in words: "2 need you", "1 failed", "3 working", "1 queued" - each in its own
 * colour. One task: a click opens it; more: a click lists them (where they are, what they're doing).
 */
function Fleet(): React.JSX.Element | null {
  const dispatch = useDispatch()
  const tasks = useAppSelector(
    (s) => {
      const live = liveTasks(s).filter((t) => !t.archivedAt)
      const queued = s.tasks.filter((t) => t.queued && !t.archivedAt && !live.includes(t))
      return [...live, ...queued].map((t) => ({ id: t.id, key: t.key, title: t.title, st: t.st, askKind: t.askKind, ask: t.ask, scratch: t.scratch, projectId: t.projectId, inQueue: !!t.queued }))
    },
    (a, b) => a.length === b.length && a.every((x, i) => shallowEqual(x, b[i]))
  )
  const projects = useAppSelector((s) => s.projects.map((p) => [p.id, p.name] as const), (a, b) => a.length === b.length && a.every((x, i) => x[0] === b[i][0] && x[1] === b[i][1]))
  const openId = useAppSelector((s) => (s.view === 'workspace' ? s.taskId : null))
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; group: Group['id'] } | null>(null)
  const name = (pid: string): string => projects.find(([id]) => id === pid)?.[1] ?? ''
  const place = (t: FleetTask): string => (t.scratch ? `${name(t.projectId)} scratchpad` : t.title)

  const groups: Group[] = (
    [
      { id: 'you', label: 'need you', color: 'var(--c-amber)', tasks: tasks.filter((t) => needsYou(t) && t.st !== 'failed') },
      { id: 'failed', label: 'failed', color: 'var(--c-red)', tasks: tasks.filter((t) => t.st === 'failed') },
      { id: 'working', label: 'working', color: 'var(--c-green)', tasks: tasks.filter((t) => t.st === 'working') },
      { id: 'queued', label: 'queued', color: 'var(--t4)', tasks: tasks.filter((t) => t.inQueue && t.st !== 'working') }
    ] satisfies Group[]
  ).filter((g) => g.tasks.length)

  if (!groups.length)
    return (
      <span title="No agent is working right now" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px', font: '11.5px var(--font-ui)', color: 'var(--t4)', whiteSpace: 'nowrap' }}>
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--t5)' }} />
        No agents working
      </span>
    )

  const go = (t: FleetTask): void => dispatch({ type: 'OPEN_TASK', taskId: t.id })
  const open = menu ? groups.find((g) => g.id === menu.group) : undefined
  const items: MenuItem[] = (open?.tasks ?? []).map((t) => ({
    label: place(t),
    sub: t.scratch ? undefined : t.key,
    dot: statusColor(t.st),
    desc: `${t.id === openId ? 'open now · ' : ''}${t.inQueue && t.st !== 'working' ? 'waiting for a free slot' : statusLabel(t)} · ${name(t.projectId)}`,
    onClick: () => go(t)
  }))
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
      {groups.map((g) => {
        const one = g.tasks.length === 1 ? g.tasks[0] : null
        const n = g.tasks.length
        const text = g.id === 'you' ? (n === 1 ? 'needs you' : 'need you') : g.label
        return (
          <FleetChip
            key={g.id}
            color={g.color}
            breathe={g.id === 'working'}
            loud={g.id === 'you' || g.id === 'failed'}
            title={one ? `${place(one)}${one.scratch ? '' : ` (${one.key})`} - ${statusLabel(one) || g.label}. Click to open it` : `${n} agents ${g.label === 'need you' ? 'waiting on you' : g.label} - click to see which`}
            onClick={(el) => (one ? go(one) : setMenu({ anchor: { el, align: 'end' }, group: g.id }))}
          >
            <span style={{ font: '600 11.5px var(--font-ui)' }}>{n}</span>
            <span>{one && g.id !== 'queued' ? `${text} · ${one.scratch ? 'scratchpad' : one.key}` : text}</span>
          </FleetChip>
        )
      })}
      {menu && open ? <Menu anchor={menu.anchor} items={items} width={320} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}

/** One kind of agent at work: its colour's dot (breathing while they work), how many, and what. */
function FleetChip({ color, breathe, loud, title, onClick, children }: { color: string; breathe: boolean; loud: boolean; title: string; onClick: (el: HTMLElement) => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => onClick(e.currentTarget)}
      {...hoverProps}
      style={{
        height: 20,
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        padding: '0 8px 0 7px',
        borderRadius: 10,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
        font: '11.5px var(--font-ui)',
        color: loud ? color : hover ? 'var(--t1)' : 'var(--t2)',
        border: `1px solid ${loud ? `color-mix(in srgb, ${color} 40%, transparent)` : 'var(--bd-3)'}`,
        background: loud ? `color-mix(in srgb, ${color} ${hover ? 18 : 10}%, transparent)` : `color-mix(in srgb, var(--ov) ${hover ? 9 : 3}%, transparent)`
      }}
    >
      <span className={breathe ? 'sy-breathe' : undefined} style={{ width: 6, height: 6, borderRadius: '50%', background: color, flex: 'none' }} />
      {children}
    </button>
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

function StatusBarImpl(): React.JSX.Element {
  // (Ids, not the tasks: an agent's activity doesn't re-render the bar - its parts read what they show.)
  const where = useAppSelector((s) => (s.view === 'workspace' && s.taskId ? { task: s.taskId, project: null } : s.view === 'board' && s.projectId ? { task: null, project: s.projectId } : { task: null, project: null }), shallowEqual)
  return (
    <div
      style={{
        height: 28,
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
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0, overflow: 'hidden', flex: '0 1 auto' }}>
        {where.task ? <TaskContext taskId={where.task} /> : where.project ? <ProjectContext projectId={where.project} /> : null}
      </div>
      <div style={{ flex: 1 }} />
      <Fleet />
      <span style={{ width: 1, height: 12, background: 'var(--bd-3)', margin: '0 4px' }} />
      <UpdateChip />
      <VoiceButton />
      <NoticeBell />
    </div>
  )
}

/** (Memoized: it re-renders for what it reads of the store, not with the app around it.) */
export const StatusBar = React.memo(StatusBarImpl)
