import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clearConvFocus, peekConvFocus, useConvFocusTick } from '../../../lib/convFocus'
import { Chevron } from '../../../components/ui'
import type { ConvItem, Task } from '@shared/types'
import { useConversation } from '../../../lib/conversation'
import { Markdown } from '../../../lib/markdown'
import { agentShort } from '../../../lib/derive'
import { statusColor } from '../../../lib/status'
import { taskRoot } from '../../../lib/multiRepo'
import { wsOpen } from '../../../lib/wsStore'
import { openWeb } from '../../../lib/webTabs'
import { useAppSelector, useDispatch } from '../../../store/AppStore'
import { prefsFor } from '../../../lib/projectPrefs'
import { sendOrQueue } from '../../../lib/composer'
import { DEFAULT_PREFS } from '@shared/constants'
import { Button, Tooltip } from '../../../components/ui'
import { agentSessionId } from '../../../lib/agentControl'
import { LinkPeek } from '../../../components/LinkPeek'
import { useHover } from '../../../lib/useHover'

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
export function ConversationView({ task, onShowTerminal }: { task: Task; onShowTerminal: () => void }): React.JSX.Element {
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
    }
  }

  const lastTool = [...(conv?.items ?? [])].reverse().find((i): i is Tool => i.kind === 'tool')
  // Waiting on an approval - unless it's a question, which shows as its own card.
  const asking = task.st === 'waiting' && task.askKind === 'permission' && !(lastTool?.status === 'running' && lastTool.questions?.length)

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      }}
      style={{ position: 'absolute', inset: 0, overflowY: 'auto', background: 'var(--bg-app)' }}
    >
      <div style={{ maxWidth: 780, margin: '0 auto', padding: '18px 22px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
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
              return (
                <div key={r.id} style={{ alignSelf: 'flex-end', maxWidth: '85%', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
                  <div style={{ padding: '8px 12px', borderRadius: 12, background: 'color-mix(in srgb, var(--ov) 7%, transparent)', border: '1px solid var(--bd-2)', font: '13px/1.55 var(--font-ui)', color: 'var(--t1)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {r.text.length > 1500 ? `${r.text.slice(0, 1500)}…` : r.text}
                    {r.images ? <span style={{ color: 'var(--t3)' }}>{r.text ? ' · ' : ''}{r.images} image{r.images > 1 ? 's' : ''}</span> : null}
                  </div>
                  <span style={{ font: '10.5px var(--font-mono)', color: 'var(--t5)' }}>{clockOf(r.at)}</span>
                </div>
              )
            case 'assistant':
              return <Markdown key={r.id} text={r.text} options={md} />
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
        {asking ? (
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t3)' }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor('working'), animation: 'sy-voice-pulse 1.2s ease-in-out infinite' }} />
            {agent} is working{lastTool?.status === 'running' ? ` · ${lastTool.what}` : '…'}
          </div>
        ) : conv && rows.length && (task.st === 'waiting' || task.st === 'done' || task.st === 'failed' || task.st === 'paused') && !(lastTool?.status === 'running' && lastTool.questions?.length) ? (
          <QuickReplies task={task} />
        ) : null}
      </div>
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
        <pre style={{ margin: '2px 0 6px 20px', padding: '8px 10px', maxHeight: 320, overflow: 'auto', borderRadius: 6, background: 'var(--bg-console)', border: '1px solid var(--bd-2)', font: '11.5px/1.5 var(--font-mono)', whiteSpace: 'pre', color: 'var(--t2)' }}>
          {t.diff
            ? t.diff.split('\n').map((l, i) => (
                <div key={i} style={{ color: l.startsWith('+') ? 'var(--c-green)' : l.startsWith('-') ? 'var(--c-red)' : 'var(--t4)' }}>
                  {l}
                </div>
              ))
            : t.output}
        </pre>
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
