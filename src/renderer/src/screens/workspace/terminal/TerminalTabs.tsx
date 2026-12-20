import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '../../../store/AppStore'
import { agentShort } from '../../../lib/derive'
import { statusColor, statusLabel } from '../../../lib/status'
import { TerminalView } from '../../../components/TerminalView'
import { AGENTS } from '@shared/constants'
import { agentSessionId, projectEnv, setupSessionId, startAgent, testsSessionId } from '../../../lib/agentControl'
import { Button, IconButton, Menu, confirm, type MenuAnchor, type MenuItem } from '../../../components/ui'
import type { Action } from '../../../store/types'
import { taskRoot } from '../../../lib/multiRepo'
import { useShells } from '../../../lib/wsStore'
import { prefsFor } from '../../../lib/projectPrefs'
import { errText } from '../../../lib/errors'
import type { AgentKind, PtyInfo, Project, Task } from '@shared/types'
import { ConversationView } from './ConversationView'
import { AgentComposer } from './AgentComposer'
import { hasConversation } from '../../../lib/conversation'
import { menuIn, slashedLately, useScreen } from '../../../lib/termScreen'

const VIEW_KEY = 'sy.agentView'

/** Whether agent tabs show the conversation (else the terminal). */
export const showsConversation = (): boolean => localStorage.getItem(VIEW_KEY) === 'conv'
const viewListeners = new Set<(v: 'term' | 'conv') => void>()

/** Agent tabs show the conversation ('conv') or the terminal, from now on. */
export function setAgentView(v: 'term' | 'conv'): void {
  localStorage.setItem(VIEW_KEY, v)
  viewListeners.forEach((f) => f(v))
}

/** The agent tab shows its terminal or its conversation - the last one picked, for every task. */
function useAgentView(): ['term' | 'conv', (v: 'term' | 'conv') => void] {
  const [view, set] = useState<'term' | 'conv'>(() => (localStorage.getItem(VIEW_KEY) === 'conv' ? 'conv' : 'term'))
  useEffect(() => {
    viewListeners.add(set)
    return () => {
      viewListeners.delete(set)
    }
  }, [])
  return [
    view,
    setAgentView
  ]
}

/** Terminal | Conversation, in the tab's header. */
function ViewToggle({ view, onChange, compact }: { view: 'term' | 'conv'; onChange: (v: 'term' | 'conv') => void; compact: boolean }): React.JSX.Element {
  const seg = (v: 'term' | 'conv', label: string, icon: React.ReactNode, tip: string): React.JSX.Element => (
    <span
      onClick={() => onChange(v)}
      title={compact ? `${label} - ${tip}` : tip}
      style={{ display: 'flex', alignItems: 'center', height: 20, padding: compact ? '0 6px' : '0 10px', borderRadius: 5, cursor: 'pointer', font: '11.5px var(--font-ui)', color: view === v ? 'var(--t1)' : 'var(--t3)', background: view === v ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : 'transparent' }}
    >
      {compact ? (
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
          {icon}
        </svg>
      ) : (
        label
      )}
    </span>
  )
  return (
    <div style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 7, border: '1px solid var(--bd-2)', flex: 'none' }}>
      {seg('term', 'Terminal', <><rect x="1.5" y="2.2" width="11" height="9.6" rx="1.4" /><path d="m4.2 5.6 1.8 1.4-1.8 1.4M7.4 9h2.4" /></>, 'The agent as it runs - its own screen')}
      {seg('conv', 'Conversation', <path d="M2 3.2h10a.8.8 0 0 1 .8.8v5.2a.8.8 0 0 1-.8.8H6.4L3.6 12.4V10H2a.8.8 0 0 1-.8-.8V4a.8.8 0 0 1 .8-.8zM4 5.8h6M4 7.8h4" />, 'What was said and done, formatted - tool calls on a line each')}
    </div>
  )
}

/**
 * The agent tab's header: how its agent stands (running, stopped, exited), what to do when it isn't
 * running (resume it, a new session), and Terminal | Conversation.
 */
function AgentHeader({ task, session, view, onView, onResume, resumeLabel, danger, toolSlot }: { task: Task; session: PtyInfo | null; view: 'term' | 'conv'; onView: (v: 'term' | 'conv') => void; onResume: () => void; resumeLabel: string; danger: boolean; /** Where the conversation puts its buttons (find, steps, more). */ toolSlot: (el: HTMLElement | null) => void }): React.JSX.Element {
  const running = !!session?.running
  // (Narrow - beside other groups: shorter labels, the switch as icons.)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const compact = width < 560
  const name = AGENTS.find((a) => a.kind === task.agentKind)?.name ?? agentShort(task.agentKind)
  const state = running ? statusLabel(task) || 'running' : session ? (session.exitCode === 0 ? 'exited' : `exited with code ${session.exitCode}`) : 'not running'
  const color = running ? statusColor(task.st) : danger ? 'var(--c-red)' : 'var(--t4)'
  return (
    <div ref={ref} style={{ flex: 'none', height: 36, display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px 0 14px', borderBottom: '1px solid var(--bd-1)', background: 'var(--bg-app)', minWidth: 0 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: color, flex: 'none' }} />
      <span title={running ? undefined : `${name} · ${state} - a message resumes it`} style={{ flex: 1, font: '12.5px var(--font-ui)', color: 'var(--t2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
        {compact ? agentShort(task.agentKind) : name}
        <span style={{ color: danger && !running ? 'var(--c-red)' : 'var(--t4)' }}> · {state}</span>
        {!running && width > 760 ? <span style={{ color: 'var(--t4)' }}> - a message resumes it</span> : null}
      </span>
      {!running ? (
        <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <NewSessionButton task={task} running={false} icon />
          <IconButton title={resumeLabel} onClick={onResume} style={{ color: danger ? 'var(--c-red)' : 'var(--c-green)' }}>
            <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              {danger || session ? <path d="M11.5 7a4.5 4.5 0 1 1-1.3-3.2M11.5 2.5v2.8H8.7" /> : <path d="M4.5 2.8v8.4L11 7z" fill="currentColor" />}
            </svg>
          </IconButton>
        </span>
      ) : null}
      <span ref={toolSlot} style={{ display: view === 'conv' && hasConversation(task) ? 'flex' : 'none', alignItems: 'center', gap: 2, flex: 'none' }} />
      {hasConversation(task) ? <ViewToggle view={view} onChange={onView} compact={compact} /> : null}
    </div>
  )
}

/** The agent's session as a tab: its real terminal (or its conversation), with a header and a message box. */
export function AgentTab({ task, visible }: { task: Task; visible: boolean }): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const project = state.projects.find((p) => p.id === task.projectId)
  const agentDef = AGENTS.find((a) => a.kind === task.agentKind)
  const sessionId = agentSessionId(task.id)
  // The agent is started by the launch flow (or Resume/Restart), never just
  // by opening this - so this only attaches to a session that exists.
  const [session, setSession] = useState<PtyInfo | null | 'loading'>('loading')
  const [view, setView] = useAgentView()
  const [toolSlot, setToolSlot] = useState<HTMLElement | null>(null)
  const conv = view === 'conv' && hasConversation(task)

  useEffect(() => {
    let cancelled = false
    const refresh = (): void => {
      window.api.pty.info(sessionId).then((i) => {
        if (!cancelled) setSession(i)
      })
    }
    refresh()
    const offData = window.api.pty.onData((id) => {
      if (id === sessionId) setSession((cur) => (cur && cur !== 'loading' && cur.running ? cur : { running: true, exitCode: null }))
    })
    const offExit = window.api.pty.onExit((id) => {
      if (id === sessionId) refresh()
    })
    return () => {
      cancelled = true
      offData()
      offExit()
    }
  }, [sessionId, task.st])

  // Its screen, read while the conversation shows: what it's doing this moment, and the menus it opens
  // there. A slash command's menu the conversation can't show (/config, /mcp…): the terminal comes up for
  // it, and goes again once it's closed.
  const autoTerm = useRef(false)
  const screen = useScreen(sessionId, hasConversation(task) && (view === 'conv' || autoTerm.current))
  const menu = screen && task.st !== 'working' ? menuIn(screen) : null
  const hasMenu = !!menu
  const unreadable = hasMenu && !menu.options.length
  useEffect(() => {
    if (conv && unreadable && slashedLately(task.id)) {
      autoTerm.current = true
      setView('term')
      // (Its keys go to the menu.)
      setTimeout(() => document.querySelector<HTMLTextAreaElement>('[data-ws-tab="agent"] .xterm-helper-textarea')?.focus(), 60)
    } else if (autoTerm.current && view === 'term' && !hasMenu) {
      autoTerm.current = false
      setView('conv')
    } else if (view === 'conv') autoTerm.current = false
  }, [conv, unreadable, hasMenu, view, task.id, setView])

  // The message box floats over the conversation's foot (it scrolls on behind it): its height, for the
  // conversation to leave room under its last line.
  const [composerH, setComposerH] = useState(0)
  const composerRo = useRef<ResizeObserver | null>(null)
  const floatRef = useCallback((el: HTMLDivElement | null) => {
    composerRo.current?.disconnect()
    composerRo.current = null
    if (!el) return
    const ro = new ResizeObserver(() => setComposerH(el.offsetHeight))
    ro.observe(el)
    composerRo.current = ro
  }, [])

  if (session === 'loading') return <div style={{ flex: 1, minHeight: 0 }} />
  // The scratchpad: any agent, started here and now (none yet, or the last one exited).
  if (task.scratch && (!session || !session.running)) return <ScratchAgents task={task} project={project} ended={session ? (session.exitCode ?? 0) : null} />
  if (!agentDef || (!session && !task.worktreePath))
    return (
      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t4)', fontSize: 13, padding: 20, textAlign: 'center' }}>
        {task.worktreePath ? 'No agent on this task.' : 'This task has no worktree yet.'}
      </div>
    )
  // Exited with an error: the failure goes back to it; else it's resumed.
  const failed = !!session && !session.running && session.exitCode !== 0
  const resume = (): void => dispatch(failed ? { type: 'ANSWER_TASK', taskId: task.id, answer: 'retry' } : { type: 'RESUME_TASK', taskId: task.id })
  return (
    <>
      {task.scratch ? null : <AgentHeader task={task} session={session} view={view} onView={setView} onResume={resume} resumeLabel={failed ? 'Send failure back' : session ? `Restart ${agentDef.name}` : `Resume ${agentDef.name}`} danger={failed} toolSlot={setToolSlot} />}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
        {/* (Under the conversation, the terminal stays mounted - hidden, and out of the mouse's way: its own
            layers would otherwise take the wheel and the clicks meant for the conversation.) */}
        {session ? (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', visibility: conv ? 'hidden' : 'visible', pointerEvents: conv ? 'none' : 'auto' }}>
            <TerminalView key={sessionId} sessionId={sessionId} cwd={taskRoot(task) ?? ''} attachOnly autoFocus={visible && !conv} />
          </div>
        ) : null}
        {conv ? (
          <ConversationView task={task} screen={screen} bottomPad={composerH} onShowTerminal={() => setView('term')} toolSlot={task.scratch ? null : toolSlot} />
        ) : !session ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24, textAlign: 'center' }}>
            <div style={{ font: '13px var(--font-ui)', color: 'var(--t3)' }}>{agentDef.name} isn&apos;t running for this task.</div>
            <div style={{ font: '12px/1.55 var(--font-ui)', color: 'var(--t4)', maxWidth: 440, textWrap: 'pretty' } as React.CSSProperties}>
              {agentDef.resumeArgs ? 'Resume (above) reopens its previous conversation in this worktree' : "Resume (above) starts a new session with the task's first message"} - or write to it below. A new session starts over in conversation, not in code: it picks up from the work already here, or with another agent.
            </div>
          </div>
        ) : null}
        {/* Over the conversation: the box floats, the text scrolls on behind it (fading out under it). Only the
            box takes the mouse - beside it, the wheel still scrolls the conversation. */}
        {conv && !task.scratch ? (
          <div ref={floatRef} className="sy-float" style={{ position: 'absolute', left: 0, right: 10, bottom: 0, zIndex: 2, display: 'flex', flexDirection: 'column', pointerEvents: 'none', background: 'linear-gradient(to bottom, transparent, var(--bg-app) 26px)' }}>
            <AgentComposer task={task} />
          </div>
        ) : null}
      </div>
      {/* (In the terminal, the agent has its own input - the box is for the conversation, or to resume it.) */}
      {task.scratch || conv || session?.running ? null : <AgentComposer task={task} />}
    </>
  )
}

/**
 * The scratchpad's agent: pick one and it starts in the project's folder
 * with no task to work on - you tell it what to do. `ended`: the exit code
 * of the one that ran before (null: none has).
 */
function ScratchAgents({ task, project, ended }: { task: Task; project: Project | undefined; ended: number | null }): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const [installed, setInstalled] = useState<Partial<Record<AgentKind, boolean>> | null>(null)
  const [busy, setBusy] = useState<AgentKind | null>(null)
  useEffect(() => {
    let cancelled = false
    window.api.agents
      .detectInstalled()
      .then((i) => !cancelled && setInstalled(i))
      .catch(() => !cancelled && setInstalled({}))
    return () => {
      cancelled = true
    }
  }, [])
  const agents = AGENTS.filter((a) => !state.prefs.agentsOff.includes(a.kind))
  const go = (kind: AgentKind, resume: boolean): void => {
    if (busy || !project) return
    setBusy(kind)
    dispatch({ type: 'SET_TASK_AGENT', taskId: task.id, agentKind: kind })
    // A fresh session has no first message: it's waiting for yours.
    startAgent({ ...task, agentKind: kind, firstMessage: null, session: resume ? task.session : null }, project, prefsFor(state, project.id), resume ? 'resume' : 'fresh')
      .catch((err: unknown) => dispatch({ type: 'TOAST', text: `Could not start ${AGENTS.find((a) => a.kind === kind)?.name ?? kind}: ${errText(err)}` }))
      .finally(() => setBusy(null))
  }
  const last = AGENTS.find((a) => a.kind === task.agentKind)
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 20, textAlign: 'center' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ font: '500 14px var(--font-ui)', color: 'var(--t1)' }}>{ended === null || !last ? 'Start an agent in the scratchpad' : `${last.name} ${ended === 0 ? 'exited' : `exited with code ${ended}`}`}</div>
        <div style={{ font: '12.5px var(--font-ui)', color: 'var(--t3)', maxWidth: 420, textWrap: 'pretty' } as React.CSSProperties}>
          It works in {project?.name ?? 'the project'}&apos;s own folder, on whatever is checked out there - no task, branch or worktree. Tell it what to do once it&apos;s up.
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
        {/* Only its own conversation (known by id): "the latest one here" could be one of yours in this folder. */}
        {last && task.session?.id && (last.kind === 'claude' || last.kind === 'codex') ? (
          <Button variant="primary" size="lg" disabled={!!busy} onClick={() => go(last.kind, true)}>
            Resume {last.name}
          </Button>
        ) : null}
        {agents.map((a) => (
          <Button
            key={a.kind}
            size="lg"
            variant={ended === null && a.kind === (project?.agentKind ?? state.prefs.defaultAgent) ? 'primary' : undefined}
            disabled={!!busy || installed?.[a.kind] === false}
            title={installed?.[a.kind] === false ? `${a.name} isn't installed` : undefined}
            onClick={() => go(a.kind, false)}
          >
            {busy === a.kind ? 'Starting…' : `${ended !== null && a.kind === last?.kind ? 'New' : 'Start'} ${a.name}`}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** A shell tab: its terminal (started the first time it shows). */
export function ShellTab({ task, project, id, visible }: { task: Task; project: Project; id: string; visible: boolean }): React.JSX.Element {
  const shell = useShells(task.id).find((s) => s.id === id)
  const cwd = shell?.cwd ?? taskRoot(task) ?? project.repoPath ?? ''
  // Not one of the task's shells (yet): a tab left from before a restart, about to be tidied away - nothing is started for it.
  if (!shell) return <div style={{ flex: 1, minHeight: 0 }} />
  return <TerminalView key={id} sessionId={id} cwd={cwd} cmd={shell?.profile?.path} args={shell?.profile?.args} env={projectEnv(project)} autoFocus={visible} initialInput={shell.run} />
}

/** The launch setup's or the tests' output (they run on their own; this only shows them). */
export function OutputTab({ task, kind, visible }: { task: Task; kind: 'setup' | 'tests'; visible: boolean }): React.JSX.Element {
  const cwd = taskRoot(task) ?? ''
  if (kind === 'tests') {
    if (!task.lastTest) return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t4)', fontSize: 13 }}>The tests haven't run yet.</div>
    return <TerminalView key={`tests:${task.lastTest.at}`} sessionId={testsSessionId(task.id)} cwd={cwd} attachOnly autoFocus={visible} />
  }
  return <TerminalView key="setup" sessionId={setupSessionId(task.id)} cwd={cwd} attachOnly autoFocus={visible} />
}

/**
 * The ways to start a task's agent afresh: a new session of the same agent
 * (told to pick up from the work in the worktree), a blank one, or another
 * agent. `running`: one is at work - it's ended first, after asking.
 */
export function newSessionItems(task: Task, agents: typeof AGENTS, dispatch: (a: Action) => void, running: boolean): MenuItem[] {
  const current = AGENTS.find((a) => a.kind === task.agentKind)
  const go = async (agentKind: AgentKind, blank: boolean): Promise<void> => {
    if (running) {
      const ok = await confirm({
        title: `End ${current?.name ?? 'the agent'}'s session?`,
        body: 'Its conversation stops here and a new one starts. The files and commits stay as they are - and the old conversation can still be found in the agent\'s own history.',
        confirmLabel: 'New session'
      })
      if (!ok) return
    }
    dispatch({ type: 'NEW_AGENT_SESSION', taskId: task.id, agentKind, blank })
  }
  const items: MenuItem[] = []
  if (current) {
    items.push({ label: `New ${current.name} session`, sub: 'picks up from the work so far', onClick: () => void go(current.kind, false) })
    items.push({ label: `New blank ${current.name} session`, sub: 'waits for your message', onClick: () => void go(current.kind, true) })
  }
  const others = agents.filter((a) => a.kind !== current?.kind)
  others.forEach((a, i) => items.push({ label: `Switch to ${a.name}`, sub: 'picks up from the work so far', separatorBefore: i === 0 && !!current, onClick: () => void go(a.kind, false) }))
  return items
}

/** "New session ▾": the menu of newSessionItems, under a button. */
export function NewSessionButton({ task, running, size = 'sm', label = 'New session…', icon }: { task: Task; running: boolean; size?: 'sm' | 'lg'; label?: string; icon?: boolean }): React.JSX.Element | null {
  const { state, dispatch } = useAppStore()
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  if (!task.worktreePath) return null
  const agents = AGENTS.filter((a) => !state.prefs.agentsOff.includes(a.kind))
  return (
    <>
      {icon ? (
        <IconButton title="New session… - start the agent over in a new conversation (this one, or another agent)" onClick={(e) => setMenu((m) => (m ? null : { el: e.currentTarget }))}>
          <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 3.2h10a.8.8 0 0 1 .8.8v5.2a.8.8 0 0 1-.8.8H6.4L3.6 12.4V10H2a.8.8 0 0 1-.8-.8V4a.8.8 0 0 1 .8-.8zM7 5v3M5.5 6.5h3" />
          </svg>
        </IconButton>
      ) : (
        <Button size={size} title="Start the agent over in a new conversation - this one, or another agent" onClick={(e) => setMenu((m) => (m ? null : { el: e.currentTarget }))}>
          {label}
        </Button>
      )}
      {menu ? <Menu anchor={menu} width={290} items={newSessionItems(task, agents, dispatch, running)} onClose={() => setMenu(null)} /> : null}
    </>
  )
}

