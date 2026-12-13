import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clearConvFocus, peekConvFocus, useConvFocusTick } from '../../../lib/convFocus'
import { Chevron } from '../../../components/ui'
import type { ConvItem, Task } from '@shared/types'
import { useConversation } from '../../../lib/conversation'
import { Markdown, type MdOptions } from '../../../lib/markdown'
import { agentShort } from '../../../lib/derive'
import { taskRoot } from '../../../lib/multiRepo'
import { addShell, wsOpen } from '../../../lib/wsStore'
import { openWeb } from '../../../lib/webTabs'
import { useAppSelector, useDispatch } from '../../../store/AppStore'
import { prefsFor } from '../../../lib/projectPrefs'
import { addChips, focusComposer, sendOrQueue, setDraft } from '../../../lib/composer'
import { DEFAULT_PREFS } from '@shared/constants'
import { Button, Tooltip } from '../../../components/ui'
import { agentSessionId } from '../../../lib/agentControl'
import { LinkPeek } from '../../../components/LinkPeek'
import { useHover } from '../../../lib/useHover'
import { commandReplyIn, liveWorkIn, menuIn, type LiveWork, type ScreenMenu } from '../../../lib/termScreen'
import { useSent } from '../../../lib/sentNow'

type Tool = Extract<ConvItem, { kind: 'tool' }>

/** Consecutive tool calls show as one block. */
type Row = { kind: 'tools'; id: string; tools: Tool[] } | { kind: 'question'; id: string; tool: Tool } | Exclude<ConvItem, Tool>

function rowsOf(items: ConvItem[]): Row[] {
  const out: Row[] = []
  for (const it of items) {
    if (it.kind === 'tool' && it.questions?.length) {
      out.push({ kind: 'question', id: `q${it.id}`, tool: it })
      continue
    }
    if (it.kind === 'tool') {
      const last = out[out.length - 1]
      if (last?.kind === 'tools') last.tools.push(it)
      else out.push({ kind: 'tools', id: `g${it.id}`, tools: [it] })
    } else out.push(it)
  }
  return out
}

/** A path the agent wrote, relative to the task's folder when inside it (null: outside - not opened here). */
export function relIn(root: string | null, path: string): string | null {
  if (!root) return null
  const norm = (s: string): string => s.replace(/\\/g, '/').replace(/\/+$/, '')
  const p = norm(path)
  const r = norm(root)
  if (!/^([a-zA-Z]:)?\//.test(p)) return p.replace(/^\.\//, '')
  return p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : null
}

/** A path in the task's folder, absolute (in the folder's own style of slashes). */
function absIn(root: string, rel: string): string {
  const sep = root.includes('\\') ? '\\' : '/'
  return `${root.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}`
}

const clockOf = (at: number): string => (at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')

/**
 * The agent's session as a conversation (Claude Code and Codex, read from their logs): your messages,
 * its answers as formatted text, each tool call on a line (click for its change or output), its plans
 * and to-do lists where they happened. The terminal stays where it was, a click away.
 */
export function ConversationView({ task, screen, bottomPad = 0, onShowTerminal }: { task: Task; screen: string[] | null; bottomPad?: number; onShowTerminal: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const conv = useConversation(task)
  const rows = useMemo(() => rowsOf(conv?.items ?? []), [conv])
  const root = taskRoot(task)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const agent = agentShort(task.agentKind) || 'The agent'

  // A search hit asked for a message: scroll to it (once the conversation is read) and mark it.
  const focusTick = useConvFocusTick()
  useEffect(() => {
    const want = peekConvFocus(task.id)
    if (!want || !conv) return
    clearConvFocus()
    const row = rows.find((r) => r.id === want || (r.kind === 'tools' && r.tools.some((t) => t.id === want)) || (r.kind === 'question' && r.tool.id === want))
    const el = row ? scroller.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.id)}"]`) : null
    if (!el) {
      dispatch({ type: 'TOAST', text: 'That message is further back than the conversation shows - the terminal has it all.' })
      return
    }
    stick.current = false
    el.scrollIntoView({ block: 'center' })
    el.animate([{ boxShadow: '0 0 0 2px var(--c-amber)', background: 'color-mix(in srgb, var(--c-amber) 10%, transparent)' }, { boxShadow: '0 0 0 2px transparent', background: 'transparent' }], { duration: 2400, easing: 'ease-out' })
  }, [conv, rows, focusTick, task.id, dispatch])

  // At the bottom, it follows along; scrolled up, it stays where you are.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [rows, task.st])

  const openPath = (path: string, line?: number | null): void => {
    const rel = relIn(root, path)
    if (rel) wsOpen(task.id, `file:${rel}`)
    else window.api.sys.showItem(path).catch(() => {})
    void line
  }
  const md = {
    onLink: (href: string, e: React.MouseEvent) => (e.shiftKey || !/^https?:/.test(href) ? window.api.sys.openExternal(href) : openWeb(href, task.id)),
    onPath: openPath,
    peek: (w: { href: string } | { path: string; line: number | null }): React.ReactNode => {
      if ('href' in w) return /^https?:/.test(w.href) ? <LinkPeek peek={{ kind: 'url', url: w.href }} /> : null
      const rel = relIn(root, w.path)
      return rel && root ? <LinkPeek peek={{ kind: 'file', abs: absIn(root, rel), rel, line: w.line }} /> : null
    },
    // A shell block runs in a new terminal of the task; any block can go into your message.
    onRunCode: (cmd: string) => addShell(task.id, { taskRoot: root ?? undefined, run: { name: cmd.trim().split(/\s+/)[0] || 'run', cmd } }),
    onUseCode: (code: string, lang: string) =>
      addChips(task.id, [{ kind: 'snippet', label: `${lang || 'code'} · ${code.split('\n').length} line${code.split('\n').length > 1 ? 's' : ''}`, text: `\`\`\`${lang}\n${code}\n\`\`\`` }])
  }

  // Scrolled up while it goes on: a button back to the latest (with how many entries came since).
  const [away, setAway] = useState(false)
  const seenRows = useRef(rows.length)
  if (!away) seenRows.current = rows.length
  const newSince = away ? Math.max(0, rows.length - seenRows.current) : 0
  const toLatest = (): void => {
    const el = scroller.current
    if (!el) return
    stick.current = true
    setAway(false)
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  const lastTool = [...(conv?.items ?? [])].reverse().find((i): i is Tool => i.kind === 'tool')
  // Waiting on an approval - unless it's a question, which shows as its own card.
  const asking = task.st === 'waiting' && task.askKind === 'permission' && !(lastTool?.status === 'running' && lastTool.questions?.length)
  // (What it asks to approve is the plan it just wrote.)
  const planAsk = conv?.items[conv.items.length - 1]?.kind === 'plan'
  // From its screen: what it's doing this moment (its log has only what's finished), and a menu it opened.
  // (What it writes that the log has already - its answer, a tool call it's running - isn't shown twice.)
  const live = useMemo(() => {
    const w = screen && task.st === 'working' ? liveWorkIn(screen) : null
    if (!w?.text.length || !conv) return w
    const items = conv.items
    const said = items[items.length - 1]
    const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
    const now = flat(w.text.join(' ')).slice(0, 80)
    const tool = /^[\w.-]+\(/.test(w.text[0].trim())
    if ((tool && said?.kind === 'tool' && said.status === 'running') || (!tool && said?.kind === 'assistant' && flat(said.text).includes(now))) return { ...w, text: [] }
    return w
  }, [screen, task.st, conv])
  // What you just sent that its log doesn't have yet: shown now, not once the log catches up.
  const pending = useSent(task.id, conv?.items ?? null)
  const menu = useMemo(() => (screen && task.st !== 'working' && !asking ? menuIn(screen) : null), [screen, task.st, asking])
  // (Following along as it writes.)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [live, menu, bottomPad, pending.length])

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        if (away === stick.current) setAway(!stick.current)
      }}
      style={{ position: 'absolute', inset: 0, zIndex: 1, overflowY: 'auto', background: 'var(--bg-app)' }}
    >
      <div style={{ padding: `18px 22px ${24 + bottomPad}px`, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!conv ? (
          <div style={{ padding: '40px 0', textAlign: 'center', font: '13px var(--font-ui)', color: 'var(--t4)' }}>
            {task.agentKind === 'claude' || task.agentKind === 'codex' ? `Reading ${agent}'s conversation…` : `${agent}'s conversation can't be read - only Claude Code's and Codex's.`}{' '}
            <a onClick={onShowTerminal}>Show the terminal</a>
          </div>
        ) : null}
        {conv && conv.total > conv.items.length ? (
          <div style={{ textAlign: 'center', font: '12px var(--font-ui)', color: 'var(--t4)' }}>
            {conv.total - conv.items.length} earlier entries aren&apos;t shown - <a onClick={onShowTerminal}>the terminal</a> has them all.
          </div>
        ) : null}
        {conv && !rows.length ? <div style={{ padding: '30px 0', textAlign: 'center', font: '13px var(--font-ui)', color: 'var(--t4)' }}>Nothing said yet.</div> : null}
        {rows.map((r) => (
          // (data-row: a search hit scrolls to it.)
          <div key={r.id} data-row={r.id} style={{ display: 'flex', flexDirection: 'column', borderRadius: 10 }}>
            {(() => {
          switch (r.kind) {
            case 'user':
              return <UserMessage key={r.id} item={r} taskId={task.id} />
            case 'assistant':
              return <AgentMessage key={r.id} item={r} taskId={task.id} md={md} />
            case 'tools':
              return <ToolBlock key={r.id} tools={r.tools} root={root} onOpen={openPath} />
            case 'question':
              return <QuestionCard key={r.id} tool={r.tool} task={task} live={r.tool.status === 'running' && task.st === 'waiting'} onTerminal={onShowTerminal} />
            case 'plan':
              return (
                <div key={r.id} style={{ border: '1px solid var(--bd-3)', borderRadius: 10, background: 'var(--bg-panel)', overflow: 'hidden' }}>
                  <div style={{ padding: '7px 12px', borderBottom: '1px solid var(--bd-2)', font: '500 11px var(--font-mono)', letterSpacing: 0.6, textTransform: 'uppercase', color: 'var(--c-blue)' }}>Plan · {clockOf(r.at)}</div>
                  <div style={{ padding: '10px 14px' }}>
                    <Markdown text={r.text} options={md} />
                  </div>
                </div>
              )
            case 'todos':
              return <TodosRow key={r.id} todos={r.todos} />
            case 'command':
              return <CommandChip key={r.id} text={r.text} output={r.output} at={r.at} />
            case 'compact':
              return (
                <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, font: '11px var(--font-mono)', color: 'var(--t4)' }}>
                  <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
                  context compacted · {clockOf(r.at)}
                  <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
                </div>
              )
          }
            })()}
          </div>
        ))}
        {pending.map((s) =>
          s.text.startsWith('/') ? (
            <CommandChip key={s.id} text={s.text} output={screen ? commandReplyIn(screen, s.text) : null} at={s.at} />
          ) : (
            <div key={s.id} style={{ display: 'flex', flexDirection: 'column', opacity: 0.75 }}>
              <UserMessage item={{ kind: 'user', id: s.id, at: s.at, text: s.text, images: 0 }} taskId={task.id} />
            </div>
          )
        )}
        {asking && planAsk ? (
          // Its plan, waiting for your go-ahead (Claude Code's plan approval): approve it - its first choice - or not yet.
          <div style={{ border: '1px solid color-mix(in srgb, var(--c-blue) 45%, transparent)', background: 'color-mix(in srgb, var(--c-blue) 6%, transparent)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>{agent} has a plan - go ahead with it?</span>
              <span style={{ font: '12px var(--font-ui)', color: 'var(--t3)' }}>It changes files only once you approve. Not quite right? Say what to change in your message.</span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Button size="sm" variant="primary" onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'yes' })} title="Approve the plan (its first choice in the terminal)">
                Approve the plan
              </Button>
              <Button size="sm" onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'no' })} title="Not yet - it keeps planning; tell it what to change">
                Keep planning
              </Button>
              <span style={{ flex: 1 }} />
              <Button size="sm" variant="ghost" onClick={onShowTerminal} title="All of its choices (how it should go about the edits)">
                More choices
              </Button>
            </div>
          </div>
        ) : asking ? (
          <div style={{ border: '1px solid color-mix(in srgb, var(--c-amber) 45%, transparent)', background: 'color-mix(in srgb, var(--c-amber) 6%, transparent)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>{agent} wants to {lastTool?.status === 'running' ? lastTool.what.replace(/^\w/, (c) => c.toLowerCase()) : 'go ahead'}</span>
              {lastTool?.status === 'running' && lastTool.command ? (
                <code style={{ font: '12px/1.5 var(--font-mono)', color: 'var(--t2)', background: 'var(--bg-console)', border: '1px solid var(--bd-2)', borderRadius: 6, padding: '6px 9px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{lastTool.command}</code>
              ) : null}
              {task.ask ? <span style={{ font: '12px var(--font-ui)', color: 'var(--t3)' }}>{task.ask}</span> : null}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Button size="sm" variant="primary" onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'yes' })}>
                Yes
              </Button>
              <Button
                size="sm"
                title="Yes - and don't ask again for this kind of thing (its second option)"
                onClick={() => {
                  const id = agentSessionId(task.id)
                  window.api.pty.write(id, '\x1b[B')
                  setTimeout(() => window.api.pty.write(id, '\r'), 150)
                }}
              >
                Yes, don&apos;t ask again
              </Button>
              <Button size="sm" onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'no' })} title="No - it stops and waits for you to say what to do instead">
                No
              </Button>
              <span style={{ flex: 1 }} />
              <Button size="sm" variant="ghost" onClick={onShowTerminal}>
                Terminal
              </Button>
            </div>
          </div>
        ) : task.st === 'working' ? (
          <LiveWorkRow agent={agent} live={live} lastTool={lastTool?.status === 'running' ? lastTool : null} md={md} />
        ) : menu && !(lastTool?.status === 'running' && lastTool.questions?.length) ? (
          <MenuCard menu={menu} task={task} agent={agent} onTerminal={onShowTerminal} />
        ) : conv && rows.length && (task.st === 'waiting' || task.st === 'done' || task.st === 'failed' || task.st === 'paused') && !(lastTool?.status === 'running' && lastTool.questions?.length) ? (
          <QuickReplies task={task} />
        ) : null}
        {/* Scrolled up: back to the latest (and how much came since). */}
        {away && rows.length ? (
          <div style={{ position: 'sticky', bottom: 10 + bottomPad, alignSelf: 'center', zIndex: 2 }}>
            <JumpToLatest count={newSince} onClick={toLatest} />
          </div>
        ) : null}
      </div>
    </div>
  )
}

function JumpToLatest({ count, onClick }: { count: number; onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <button
      type="button"
      {...hoverProps}
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 28,
        padding: '0 12px',
        borderRadius: 14,
        border: `1px solid ${count ? 'color-mix(in srgb, var(--c-blue) 55%, transparent)' : 'var(--bd-4)'}`,
        background: hover ? 'var(--bg-panel-2)' : 'var(--bg-menu)',
        color: count ? 'var(--c-blue)' : 'var(--t2)',
        font: '12px var(--font-ui)',
        cursor: 'pointer',
        boxShadow: '0 6px 18px color-mix(in srgb, var(--sh) 35%, transparent)'
      }}
    >
      <Chevron dir="down" size={10} />
      {count ? `${count} new` : 'Latest'}
    </button>
  )
}

/** Small text actions under a message, shown while it's hovered (the space kept, so nothing jumps). */
function MsgActions({ shown, align, children }: { shown: boolean; align: 'start' | 'end'; children: React.ReactNode }): React.JSX.Element {
  return <div style={{ display: 'flex', gap: 12, justifyContent: align === 'end' ? 'flex-end' : 'flex-start', minHeight: 16, opacity: shown ? 1 : 0, transition: 'opacity .12s' }}>{children}</div>
}

function MsgAction({ onClick, title, children }: { onClick: () => void; title: string; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span {...hoverProps} onClick={onClick} title={title} style={{ font: '11px var(--font-ui)', color: hover ? 'var(--t1)' : 'var(--t4)', cursor: 'pointer' }}>
      {children}
    </span>
  )
}

/** Copy, with a moment of "Copied". */
function CopyAction({ text }: { text: string }): React.JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <MsgAction
      title="Copy the text"
      onClick={() => {
        window.api.sys.copy(text)
        setDone(true)
        setTimeout(() => setDone(false), 1400)
      }}
    >
      {done ? <span style={{ color: 'var(--c-green)' }}>✓ Copied</span> : 'Copy'}
    </MsgAction>
  )
}

const LONG = 1500

/** What you said: long ones folded (Show all); copy it, or put it back in the message box to change and send again. */
function UserMessage({ item, taskId }: { item: Extract<ConvItem, { kind: 'user' }>; taskId: string }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const [all, setAll] = useState(false)
  const long = item.text.length > LONG
  return (
    <div {...hoverProps} style={{ alignSelf: 'flex-end', maxWidth: '85%', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
      <div style={{ padding: '8px 12px', borderRadius: 12, background: 'color-mix(in srgb, var(--ov) 7%, transparent)', border: '1px solid var(--bd-2)', font: '13px/1.55 var(--font-ui)', color: 'var(--t1)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {long && !all ? `${item.text.slice(0, LONG)}…` : item.text}
        {item.images ? <span style={{ color: 'var(--t3)' }}>{item.text ? ' · ' : ''}{item.images} image{item.images > 1 ? 's' : ''}</span> : null}
        {long ? (
          <span onClick={() => setAll((a) => !a)} style={{ display: 'block', marginTop: 4, font: '11.5px var(--font-ui)', color: 'var(--c-blue)', cursor: 'pointer' }}>
            {all ? 'Show less' : `Show all (${Math.round(item.text.length / 100) / 10}k characters)`}
          </span>
        ) : null}
      </div>
      <MsgActions shown={hover} align="end">
        {item.text ? <CopyAction text={item.text} /> : null}
        {item.text ? (
          <MsgAction title="Put it in the message box, to change and send again" onClick={() => {
            setDraft(taskId, (d) => ({ ...d, text: item.text }))
            focusComposer(taskId)
          }}>
            Edit and resend
          </MsgAction>
        ) : null}
        <span style={{ font: '10.5px var(--font-mono)', color: 'var(--t5)' }}>{clockOf(item.at)}</span>
      </MsgActions>
    </div>
  )
}

/** What the agent answered: copy it (as Markdown), or quote it in your message. */
function AgentMessage({ item, taskId, md }: { item: Extract<ConvItem, { kind: 'assistant' }>; taskId: string; md: MdOptions }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div {...hoverProps} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Markdown text={item.text} options={md} />
      <MsgActions shown={hover} align="start">
        <CopyAction text={item.text} />
        <MsgAction
          title="Quote it in your message (to answer a part of it)"
          onClick={() => {
            const quoted = item.text.length > 1200 ? `${item.text.slice(0, 1200)}…` : item.text
            addChips(taskId, [{ kind: 'snippet', label: `quote · ${item.text.replace(/\s+/g, ' ').slice(0, 28)}…`, text: quoted.split('\n').map((l) => `> ${l}`).join('\n') }])
          }}
        >
          Quote
        </MsgAction>
        {item.at ? <span style={{ font: '10.5px var(--font-mono)', color: 'var(--t5)' }}>{clockOf(item.at)}</span> : null}
      </MsgActions>
    </div>
  )
}

const TOOL_GLYPH: Record<string, string> = { Edit: '✎', MultiEdit: '✎', Write: '✎', apply_patch: '✎', NotebookEdit: '✎', Read: '◱', Bash: '›', PowerShell: '›', Grep: '⌕', Glob: '⌕', WebFetch: '◍', WebSearch: '◍', Task: '◆', Agent: '◆' }

/** A run of tool calls: one line each; more than a few fold into "N more". */
function ToolBlock({ tools, root, onOpen }: { tools: Tool[]; root: string | null; onOpen: (path: string) => void }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const FOLD = 6
  const shown = all || tools.length <= FOLD + 1 ? tools : tools.slice(-FOLD)
  const edits = tools.filter((t) => t.added || t.removed)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', borderLeft: '2px solid var(--bd-2)', paddingLeft: 10, gap: 1 }}>
      {shown.length < tools.length ? (
        <span onClick={() => setAll(true)} style={{ font: '12px var(--font-ui)', color: 'var(--t4)', cursor: 'pointer', padding: '2px 0' }}>
          {tools.length - shown.length} earlier step{tools.length - shown.length > 1 ? 's' : ''}
          {edits.length ? ` · ${edits.length} edit${edits.length > 1 ? 's' : ''}` : ''} ›
        </span>
      ) : null}
      {shown.map((t) => (
        <ToolLine key={t.id} tool={t} root={root} onOpen={onOpen} />
      ))}
    </div>
  )
}

function ToolLine({ tool: t, root, onOpen }: { tool: Tool; root: string | null; onOpen: (path: string) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [hover, hoverProps] = useHover()
  const body = t.diff ?? t.output
  const color = t.status === 'error' ? 'var(--c-red)' : t.status === 'running' ? 'var(--c-amber)' : 'var(--t4)'
  const rel = t.file ? relIn(root, t.file) : null
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div
        {...hoverProps}
        onClick={() => body && setOpen((o) => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 22, font: '12.5px var(--font-ui)', color: hover && body ? 'var(--t1)' : 'var(--t2)', cursor: body ? 'pointer' : 'default' }}
      >
        <span style={{ width: 12, textAlign: 'center', color, flex: 'none', fontFamily: 'var(--font-mono)' }}>{t.status === 'error' ? '✕' : (TOOL_GLYPH[t.name] ?? '·')}</span>
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {rel && t.file ? (
            <>
              {t.what.replace(/\s\S+$/, ' ')}
              <Tooltip content={root ? <LinkPeek peek={{ kind: 'file', abs: absIn(root, rel), rel, line: null }} /> : rel} maxWidth={560}>
                <span
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpen(t.file!)
                  }}
                  style={{ color: 'var(--c-blue)', cursor: 'pointer', textDecoration: hover ? 'underline' : 'none', textUnderlineOffset: 3 }}
                >
                  {rel.split('/').pop()}
                </span>
              </Tooltip>
            </>
          ) : (
            t.what
          )}
        </span>
        {t.added || t.removed ? (
          <span style={{ font: '11px var(--font-mono)', flex: 'none' }}>
            <span style={{ color: 'var(--c-green)' }}>+{t.added}</span> <span style={{ color: 'var(--c-red)' }}>−{t.removed}</span>
          </span>
        ) : null}
        {body ? <Chevron dir={open ? 'down' : 'right'} size={9} style={{ color: 'var(--t5)' }} /> : null}
      </div>
      {open && body ? (
        // (Copy on hover, as a code block's.)
        <div className="md-codeblock" style={{ margin: '2px 0 6px 20px' }}>
          <pre style={{ margin: 0, padding: '8px 10px', maxHeight: 320, overflow: 'auto', borderRadius: 6, background: 'var(--bg-console)', border: '1px solid var(--bd-2)', font: '11.5px/1.5 var(--font-mono)', whiteSpace: 'pre', color: 'var(--t2)' }}>
            {t.command && !t.diff ? <div style={{ color: 'var(--t4)' }}>$ {t.command}</div> : null}
            {t.diff
              ? t.diff.split('\n').map((l, i) => (
                  <div key={i} style={{ color: l.startsWith('+') ? 'var(--c-green)' : l.startsWith('-') ? 'var(--c-red)' : 'var(--t4)' }}>
                    {l}
                  </div>
                ))
              : t.output}
          </pre>
          <div className="md-codebar">
            <CopyButton text={body} />
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** A to-do list update: its progress, the list a click away. */
function TodosRow({ todos }: { todos: { text: string; status: string }[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const done = todos.filter((t) => t.status === 'completed').length
  const now = todos.find((t) => t.status === 'in_progress')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div onClick={() => setOpen((o) => !o)} style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t3)', cursor: 'pointer' }}>
        <span style={{ width: 54, height: 4, borderRadius: 2, background: 'var(--bd-3)', overflow: 'hidden', flex: 'none' }}>
          <span style={{ display: 'block', height: '100%', width: `${todos.length ? (done / todos.length) * 100 : 0}%`, background: 'var(--c-green)' }} />
        </span>
        <span style={{ font: '11px var(--font-mono)' }}>
          {done}/{todos.length}
        </span>
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{now ? now.text : done === todos.length ? 'all done' : 'to-dos'}</span>
        <Chevron dir={open ? 'down' : 'right'} size={9} style={{ color: 'var(--t5)' }} />
      </div>
      {open ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingLeft: 4 }}>
          {todos.map((t, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, font: '12.5px var(--font-ui)', color: t.status === 'completed' ? 'var(--t4)' : t.status === 'in_progress' ? 'var(--t1)' : 'var(--t2)', textDecoration: t.status === 'completed' ? 'line-through' : 'none' }}>
              <span style={{ width: 12, color: t.status === 'completed' ? 'var(--c-green)' : t.status === 'in_progress' ? 'var(--c-amber)' : 'var(--t5)' }}>{t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '◐' : '○'}</span>
              {t.text}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The agent asking you (Claude Code's AskUserQuestion): each question with its options to click - the pick goes to
 * its terminal as the option's number. Answered: what you picked.
 */
function QuestionCard({ tool, task, live, onTerminal }: { tool: Tool; task: Task; live: boolean; onTerminal: () => void }): React.JSX.Element {
  const qs = tool.questions ?? []
  const [picked, setPicked] = useState<Record<number, number[]>>({})
  const send = (keys: string): void => window.api.pty.write(agentSessionId(task.id), keys)
  const pick = (qi: number, oi: number): void => {
    const q = qs[qi]
    setPicked((p) => ({ ...p, [qi]: q.multiSelect ? (p[qi]?.includes(oi) ? p[qi].filter((x) => x !== oi) : [...(p[qi] ?? []), oi]) : [oi] }))
    // (Its number picks it - toggles it, in a question that takes several.)
    send(String(oi + 1))
  }
  const all = qs.every((_, i) => picked[i]?.length)
  return (
    <div style={{ border: `1px solid ${live ? 'color-mix(in srgb, var(--c-blue) 40%, transparent)' : 'var(--bd-2)'}`, borderRadius: 10, background: live ? 'color-mix(in srgb, var(--c-blue) 5%, var(--bg-panel))' : 'var(--bg-panel)', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: '1px solid var(--bd-2)', font: '500 11px var(--font-mono)', letterSpacing: 0.6, textTransform: 'uppercase', color: live ? 'var(--c-blue)' : 'var(--t4)' }}>
        {live ? `${agentShort(task.agentKind) || 'The agent'} asks you` : 'Asked you'}
        <span style={{ flex: 1 }} />
        {live ? (
          <span onClick={onTerminal} style={{ font: '11.5px var(--font-ui)', textTransform: 'none', letterSpacing: 0, color: 'var(--t3)', cursor: 'pointer' }}>
            Something else? Answer in the terminal
          </span>
        ) : null}
      </div>
      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {qs.map((q, qi) => (
          <div key={qi} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              {q.header ? <span style={{ font: '500 11px var(--font-ui)', color: 'var(--t3)', padding: '1px 7px', borderRadius: 4, background: 'color-mix(in srgb, var(--ov) 7%, transparent)', flex: 'none' }}>{q.header}</span> : null}
              <span style={{ font: '500 13px/1.45 var(--font-ui)', color: 'var(--t1)' }}>{q.question}</span>
            </div>
            {live ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {q.options.map((o, oi) => {
                  const on = picked[qi]?.includes(oi)
                  return (
                    <div
                      key={oi}
                      onClick={() => pick(qi, oi)}
                      style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px', borderRadius: 8, cursor: 'pointer', border: `1px solid ${on ? 'var(--c-blue)' : 'var(--bd-3)'}`, background: on ? 'color-mix(in srgb, var(--c-blue) 10%, transparent)' : 'var(--bg-app)' }}
                    >
                      <span style={{ font: '11px var(--font-mono)', color: on ? 'var(--c-blue)' : 'var(--t4)', marginTop: 2, flex: 'none' }}>{oi + 1}</span>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{o.label}</span>
                        {o.description ? <span style={{ font: '12px/1.45 var(--font-ui)', color: 'var(--t3)' }}>{o.description}</span> : null}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : null}
          </div>
        ))}
        {live && (qs.length > 1 || qs.some((q) => q.multiSelect)) ? (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button size="sm" variant="primary" disabled={!all} onClick={() => send('\r')} title="Sends your answers">
              Submit answers
            </Button>
          </div>
        ) : null}
        {!live && tool.output ? <div style={{ font: '12.5px/1.5 var(--font-ui)', color: 'var(--t3)', whiteSpace: 'pre-wrap' }}>{tool.output.replace(/^User has answered your questions?:\s*/i, '')}</div> : null}
      </div>
    </div>
  )
}

/**
 * Quick replies, under the agent's answer once its turn is over: a click sends one. What's wrong comes
 * first (failing tests, failing checks, a review asking for changes), then your own list (Settings →
 * General → Agents; a project can have its own).
 */
function QuickReplies({ task }: { task: Task }): React.JSX.Element | null {
  const dispatch = useDispatch()
  const own = useAppSelector((s) => prefsFor(s, task.projectId).quickReplies) ?? DEFAULT_PREFS.quickReplies
  const testCmd = useAppSelector((s) => s.projects.find((p) => p.id === task.projectId)?.testCmd)
  const failing = (task.prDetails?.checks ?? []).filter((c) => c.state === 'fail').map((c) => c.name)
  const urgent: { label: string; text: string }[] = []
  if (task.lastTest?.status === 'failed')
    urgent.push({ label: 'Fix the failing tests', text: `The tests fail${testCmd ? ` (\`${testCmd}\` exits with ${task.lastTest.exitCode ?? 'an error'})` : ''}. Run them, find out why, and fix it.` })
  if (failing.length) urgent.push({ label: 'Fix the failing checks', text: `The pull request's checks fail: ${failing.join(', ')}. Look at why (gh run view --log-failed) and fix it.` })
  if (task.prDetails?.reviewDecision === 'CHANGES_REQUESTED') urgent.push({ label: 'Address the review', text: 'The pull request has review comments asking for changes. Read them (gh pr view --comments) and address each one.' })
  const all = [...urgent.map((u) => ({ ...u, urgent: true })), ...own.map((t) => ({ label: t, text: t, urgent: false }))]
  if (!all.length) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
      {all.map((r) => (
        <ReplyChip key={r.label} urgent={r.urgent} title={r.text === r.label ? 'Send it' : r.text} onClick={() => sendOrQueue(task, r.text, dispatch)}>
          {r.label}
        </ReplyChip>
      ))}
    </div>
  )
}

function ReplyChip({ urgent, title, onClick, children }: { urgent: boolean; title: string; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const tone = urgent ? 'var(--c-red)' : 'var(--t2)'
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      {...hoverProps}
      style={{
        height: 26,
        padding: '0 11px',
        borderRadius: 13,
        border: `1px solid ${urgent ? 'color-mix(in srgb, var(--c-red) 45%, transparent)' : hover ? 'var(--bd-5)' : 'var(--bd-3)'}`,
        background: hover ? (urgent ? 'color-mix(in srgb, var(--c-red) 10%, transparent)' : 'color-mix(in srgb, var(--ov) 6%, transparent)') : 'transparent',
        color: tone,
        font: '12px var(--font-ui)',
        cursor: 'pointer',
        whiteSpace: 'nowrap'
      }}
    >
      {children}
    </button>
  )
}

function CopyButton({ text }: { text: string }): React.JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className={`md-codebtn${done ? ' done' : ''}`}
      title="Copy it"
      onClick={(e) => {
        e.stopPropagation()
        window.api.sys.copy(text)
        setDone(true)
        setTimeout(() => setDone(false), 1400)
      }}
    >
      {done ? '✓ Copied' : 'Copy'}
    </button>
  )
}

/**
 * While it works: what it's writing or doing this moment, as its terminal shows it (its log has only
 * what's finished), and its spinner's line - "Pondering… · 12s · ↓ 1.2k tokens".
 */
function LiveWorkRow({ agent, live, lastTool, md }: { agent: string; live: LiveWork | null; lastTool: Tool | null; md: MdOptions }): React.JSX.Element {
  const lines = (live?.text ?? []).map((l) => l.replace(/^ {2}/, ''))
  // (A tool call - "Bash(npm test)" and its "⎿ Running…" - as it shows; anything else is its answer, formatted.)
  const tool = !!lines.length && /^[\w.-]+\(/.test(lines[0].trim())
  const all = lines.join('\n').trim()
  const cut = all.split('\n').length > 14
  const last = all.split('\n').slice(-14).join('\n')
  // (The terminal broke its lines at its width: a paragraph is one line again - lists, headings, code and tables stay.)
  const shown = tool ? last : last.replace(/([^\n])\n(?!\n|\s*([-*+>|#]|\d+\.|```))/g, '$1 ')
  const fade = cut ? { maskImage: 'linear-gradient(to bottom, transparent, #000 40px)', WebkitMaskImage: 'linear-gradient(to bottom, transparent, #000 40px)' } : null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {shown ? (
        tool ? (
          <pre style={{ margin: 0, font: '12px/1.5 var(--font-mono)', color: 'var(--t3)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', ...fade }}>{shown}</pre>
        ) : (
          <div style={{ font: '13.5px/1.6 var(--font-ui)', color: 'var(--t2)', ...fade }}>
            <Markdown text={shown} options={md} />
          </div>
        )
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t3)', minWidth: 0 }}>
        <WorkSpark />
        <WorkWord first={live?.verb ?? null} title={`${agent} is working`} />
        {!shown && lastTool ? <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--t4)' }}>{lastTool.what}</span> : null}
        {live?.meta ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{live.meta}</span> : null}
      </div>
    </div>
  )
}

/**
 * A menu it opened in its terminal (/model, /resume…): its choices here - a click moves its cursor there
 * and picks it - or, one this can't read, the way to it.
 */
function MenuCard({ menu, task, agent, onTerminal }: { menu: ScreenMenu; task: Task; agent: string; onTerminal: () => void }): React.JSX.Element {
  const id = agentSessionId(task.id)
  const choose = (i: number): void => {
    const d = i - menu.at
    const key = d > 0 ? '\x1b[B' : '\x1b[A'
    let t = 0
    for (let k = 0; k < Math.abs(d); k++) setTimeout(() => window.api.pty.write(id, key), (t += 35))
    setTimeout(() => window.api.pty.write(id, '\r'), t + 90)
  }
  return (
    <div style={{ border: '1px solid color-mix(in srgb, var(--c-blue) 40%, transparent)', borderRadius: 10, background: 'color-mix(in srgb, var(--c-blue) 5%, var(--bg-panel))', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: '1px solid var(--bd-2)', font: '500 11px var(--font-mono)', letterSpacing: 0.6, textTransform: 'uppercase', color: 'var(--c-blue)' }}>
        {agent} asks in its terminal
        <span style={{ flex: 1 }} />
        <span onClick={onTerminal} style={{ font: '11.5px var(--font-ui)', textTransform: 'none', letterSpacing: 0, color: 'var(--t3)', cursor: 'pointer' }}>
          Show the terminal
        </span>
      </div>
      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {menu.options.length ? (
          <>
            {menu.title ? <span style={{ font: '500 13px/1.45 var(--font-ui)', color: 'var(--t1)' }}>{menu.title}</span> : null}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {menu.options.map((o, i) => (
                <MenuOption key={o.n} n={o.n} label={o.label} desc={o.desc} current={o.current} onClick={() => choose(i)} />
              ))}
            </div>
          </>
        ) : (
          <span style={{ font: '13px/1.45 var(--font-ui)', color: 'var(--t2)' }}>It has a menu open there that can&apos;t be shown here.</span>
        )}
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <Button size="sm" variant="ghost" onClick={() => window.api.pty.write(id, '\x1b')} title="Close the menu (Esc in its terminal)">
            Cancel
          </Button>
          {menu.options.length ? null : (
            <Button size="sm" variant="primary" onClick={onTerminal}>
              Show the terminal
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

function MenuOption({ n, label, desc, current, onClick }: { n: number; label: string; desc: string; current: boolean; onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div
      {...hoverProps}
      onClick={onClick}
      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, cursor: 'pointer', border: `1px solid ${hover ? 'var(--c-blue)' : 'var(--bd-3)'}`, background: hover ? 'color-mix(in srgb, var(--c-blue) 8%, var(--bg-app))' : 'var(--bg-app)' }}
    >
      <span style={{ font: '11px var(--font-mono)', color: hover ? 'var(--c-blue)' : 'var(--t4)', flex: 'none' }}>{n}</span>
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{label}</span>
        {desc ? <span style={{ font: '12px var(--font-ui)', color: 'var(--t3)', marginLeft: 8 }}>{desc}</span> : null}
      </span>
      {current ? <span style={{ font: '10.5px var(--font-mono)', color: 'var(--c-green)', flex: 'none' }}>current</span> : null}
    </div>
  )
}

/** What it's up to, in the spirit of the thing - a new one every few seconds while it works. */
const WORK_WORDS = [
  'Vibing', 'Noodling', 'Percolating', 'Marinating', 'Conjuring', 'Tinkering', 'Brewing', 'Cogitating', 'Wrangling', 'Untangling',
  'Spelunking', 'Doodling', 'Simmering', 'Hatching', 'Mulling', 'Puzzling', 'Whirring', 'Scheming', 'Finagling', 'Flabbergasting',
  'Rummaging', 'Pondering', 'Fiddling', 'Kneading', 'Sleuthing', 'Juggling', 'Moseying', 'Bamboozling', 'Concocting', 'Unraveling'
]

/** Another word than `not`. */
function pickWord(not: string): string {
  let w = not
  while (w === not) w = WORK_WORDS[Math.floor(Math.random() * WORK_WORDS.length)]
  return w
}

/** A small spark that turns and breathes while it works. */
function WorkSpark(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden style={{ flex: 'none', color: 'var(--c-amber)', animation: 'sy-spark 2.4s ease-in-out infinite', filter: 'drop-shadow(0 0 3px color-mix(in srgb, var(--c-amber) 55%, transparent))' }}>
      <path d="M7 0.8C7.4 4.6 9.4 6.6 13.2 7 9.4 7.4 7.4 9.4 7 13.2 6.6 9.4 4.6 7.4 0.8 7 4.6 6.6 6.6 4.6 7 0.8Z" fill="currentColor" />
    </svg>
  )
}

/**
 * The word for what it's doing: typed in a letter at a time, a light sweeping across it, and every few
 * seconds another one (its own word first, when its terminal shows one).
 */
function WorkWord({ first, title }: { first: string | null; title: string }): React.JSX.Element {
  const [word, setWord] = useState(() => first?.replace(/…$/, '') ?? pickWord(''))
  const [typed, setTyped] = useState(0)
  // Typed in; then, a while later, the next.
  useEffect(() => {
    if (typed < word.length + 1) {
      const t = setTimeout(() => setTyped((n) => n + 1), 45)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      setWord((w) => pickWord(w))
      setTyped(0)
    }, 3800)
    return () => clearTimeout(t)
  }, [typed, word])
  const text = `${word}…`.slice(0, typed)
  const typing = typed < word.length + 1
  return (
    <span title={title} style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', minWidth: 0 }}>
      <span
        style={{
          font: '500 12.5px var(--font-ui)',
          color: 'transparent',
          backgroundImage: 'linear-gradient(90deg, var(--t3) 0%, var(--t3) 40%, var(--t1) 50%, var(--t3) 60%, var(--t3) 100%)',
          backgroundSize: '200% 100%',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          animation: 'sy-shimmer 2s linear infinite'
        }}
      >
        {text}
      </span>
      {typing ? <span style={{ width: 1.5, height: 13, marginLeft: 1, background: 'var(--t2)', animation: 'sy-caret .5s steps(1) infinite' }} /> : null}
    </span>
  )
}

/** A slash command you ran (/effort max), and what it said back - a quiet line, not a message. */
function CommandChip({ text, output, at }: { text: string; output: string | null; at: number }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
      <span title={clockOf(at)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '80%', padding: '3px 10px', borderRadius: 12, border: '1px solid var(--bd-2)', background: 'var(--bg-panel)', font: '11px var(--font-mono)', color: 'var(--t2)', minWidth: 0 }}>
        <span style={{ flex: 'none' }}>{text}</span>
        {output ? <span style={{ color: 'var(--t4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '11.5px var(--font-ui)' }}>· {output}</span> : null}
      </span>
      <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
    </div>
  )
}
