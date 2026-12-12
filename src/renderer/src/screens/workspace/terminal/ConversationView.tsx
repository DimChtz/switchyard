import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ConvItem, Task } from '@shared/types'
import { useConversation } from '../../../lib/conversation'
import { Markdown } from '../../../lib/markdown'
import { agentShort } from '../../../lib/derive'
import { statusColor } from '../../../lib/status'
import { taskRoot } from '../../../lib/multiRepo'
import { wsOpen } from '../../../lib/wsStore'
import { openWeb } from '../../../lib/webTabs'
import { useDispatch } from '../../../store/AppStore'
import { Button, Tooltip } from '../../../components/ui'
import { LinkPeek } from '../../../components/LinkPeek'
import { useHover } from '../../../lib/useHover'

type Tool = Extract<ConvItem, { kind: 'tool' }>

/** Consecutive tool calls show as one block. */
type Row = { kind: 'tools'; id: string; tools: Tool[] } | Exclude<ConvItem, Tool>

function rowsOf(items: ConvItem[]): Row[] {
  const out: Row[] = []
  for (const it of items) {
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
  const asking = task.st === 'waiting' && task.askKind === 'permission'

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
        {rows.map((r) => {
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
        })}
        {asking ? (
          <div style={{ border: '1px solid color-mix(in srgb, var(--c-amber) 45%, transparent)', background: 'color-mix(in srgb, var(--c-amber) 7%, transparent)', borderRadius: 10, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ flex: 1, minWidth: 200, font: '13px var(--font-ui)', color: 'var(--t1)' }}>{task.ask || `${agent} asks for your approval.`}</span>
            <Button size="sm" onClick={onShowTerminal}>
              Show terminal
            </Button>
            <Button size="sm" onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'no' })}>
              Deny
            </Button>
            <Button size="sm" variant="primary" onClick={() => dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: 'yes' })}>
              Approve
            </Button>
          </div>
        ) : task.st === 'working' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t3)' }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor('working'), animation: 'sy-voice-pulse 1.2s ease-in-out infinite' }} />
            {agent} is working{lastTool?.status === 'running' ? ` · ${lastTool.what}` : '…'}
          </div>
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
        {body ? <span style={{ color: 'var(--t5)', font: '10px var(--font-mono)', flex: 'none' }}>{open ? '▾' : '▸'}</span> : null}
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
        <span style={{ color: 'var(--t5)', font: '10px var(--font-mono)' }}>{open ? '▾' : '▸'}</span>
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
