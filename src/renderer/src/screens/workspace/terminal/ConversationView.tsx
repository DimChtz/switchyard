import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clearConvFocus, peekConvFocus, useConvFocusTick } from '../../../lib/convFocus'
import { Chevron, Menu, type MenuAnchor, type MenuItem } from '../../../components/ui'
import type { ConvItem, Task } from '@shared/types'
import { readEarlier, useConversationState } from '../../../lib/conversation'
import { Markdown, type MdOptions } from '../../../lib/markdown'
import { agentShort } from '../../../lib/derive'
import { taskRoot } from '../../../lib/multiRepo'
import { addShell, wsOpen } from '../../../lib/wsStore'
import { openWeb } from '../../../lib/webTabs'
import { useAppSelector, useDispatch } from '../../../store/AppStore'
import { prefsFor } from '../../../lib/projectPrefs'
import { addChips, focusComposer, isIdle, sendOrQueue, setDraft, useQueue } from '../../../lib/composer'
import { DEFAULT_PREFS } from '@shared/constants'
import { Button, Tooltip } from '../../../components/ui'
import { agentSessionId } from '../../../lib/agentControl'
import { LinkPeek } from '../../../components/LinkPeek'
import { useHover } from '../../../lib/useHover'
import { commandReplyIn, liveWorkIn, menuIn, type LiveWork, type ScreenMenu } from '../../../lib/termScreen'
import { useSent } from '../../../lib/sentNow'
import { useFilesMaybe } from '../files/FilesContext'
import { splitSent, type SentPart } from '../../../lib/sentParts'
import { askPhrase } from '../../../lib/askPhrase'
import { convToMarkdown } from '../../../lib/convMarkdown'
import { viewImage } from '../../../lib/imageViewer'

type Tool = Extract<ConvItem, { kind: 'tool' }>

/** Consecutive tool calls show as one block; a thought knows how long it took (until what came next). */
type Row =
  | { kind: 'tools'; id: string; at: number; tools: Tool[] }
  | { kind: 'question'; id: string; at: number; tool: Tool }
  | { kind: 'thought'; id: string; at: number; item: Extract<ConvItem, { kind: 'thinking' }>; secs: number | null }
  | Exclude<ConvItem, Tool | { kind: 'thinking' }>

export function rowsOf(items: ConvItem[]): Row[] {
  const out: Row[] = []
  items.forEach((it, k) => {
    if (it.kind === 'tool' && it.questions?.length) {
      out.push({ kind: 'question', id: `q${it.id}`, at: it.at, tool: it })
      return
    }
    if (it.kind === 'tool') {
      const last = out[out.length - 1]
      if (last?.kind === 'tools') last.tools.push(it)
      else out.push({ kind: 'tools', id: `g${it.id}`, at: it.at, tools: [it] })
      return
    }
    if (it.kind === 'thinking') {
      const next = items[k + 1]?.at
      const secs = next && it.at && next > it.at ? Math.round((next - it.at) / 1000) : null
      out.push({ kind: 'thought', id: it.id, at: it.at, item: it, secs })
      return
    }
    out.push(it)
  })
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
const fullTime = (at: number): string => (at ? new Date(at).toLocaleString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '')
const dayOf = (at: number): string => (at ? new Date(at).toDateString() : '')

/** "Today", "Yesterday", "Monday", or the date. */
function dayLabel(at: number): string {
  const d = new Date(at)
  const today = new Date()
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

/** A div or span that acts as a button: clicked, or Enter / Space with the focus on it. */
function act(onClick: () => void): { role: 'button'; tabIndex: number; onClick: (e: React.MouseEvent) => void; onKeyDown: (e: React.KeyboardEvent) => void } {
  return {
    role: 'button',
    tabIndex: 0,
    onClick: (e) => {
      e.stopPropagation()
      onClick()
    },
    onKeyDown: (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      e.stopPropagation()
      onClick()
    }
  }
}

/**
 * Locked after a click (so a second click doesn't send its keys again) until `key` changes - what was
 * clicked happened - or a few seconds go by without that.
 */
function useLock(key: string): [boolean, () => void] {
  const [at, setAt] = useState<string | null>(null)
  useEffect(() => {
    if (at === null) return
    const t = setTimeout(() => setAt(null), 4000)
    return () => clearTimeout(t)
  }, [at])
  return [at === key, () => setAt(key)]
}

/** Answers a card takes from the keyboard (1-9, Y / N), while the conversation has the focus. */
type KeyTaker = React.MutableRefObject<((key: string) => boolean) | null>

const HIDE_STEPS = 'sy.conv.hideSteps'

// (Rewind: the message it was asked from - its /rewind menu marks it.)
const rewindTo = new Map<string, string>()

const EARLIER = 400

/**
 * The agent's session as a conversation (Claude Code and Codex, read from their logs): your messages,
 * its answers as formatted text, its thinking, each tool call on a line (click for its change or
 * output), its plans and to-do lists where they happened. The terminal stays where it was, a click away.
 */
/** `toolSlot`: where its buttons (find, steps, more) go - the tab's header; without one they float top right. */
export function ConversationView({ task, screen, bottomPad = 0, onShowTerminal, toolSlot = null }: { task: Task; screen: string[] | null; bottomPad?: number; onShowTerminal: () => void; toolSlot?: HTMLElement | null }): React.JSX.Element {
  const dispatch = useDispatch()
  const files = useFilesMaybe()
  const { conv, loaded } = useConversationState(task)
  const root = taskRoot(task)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const agent = agentShort(task.agentKind) || 'The agent'
  const keys: KeyTaker = useRef(null)

  // Entries before the ones the log read gives (Load earlier): from index `from` among all.
  const [earlier, setEarlier] = useState<{ from: number; items: ConvItem[] }>({ from: 0, items: [] })
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  useEffect(() => setEarlier({ from: 0, items: [] }), [task.id, task.session?.transcript])
  const start = conv ? conv.total - conv.items.length : 0
  // (The read moved on past what was loaded before - the gap in between, read too.)
  useEffect(() => {
    const end = earlier.from + earlier.items.length
    if (!earlier.items.length || start <= end) return
    let gone = false
    void readEarlier(task.id, start, start - end).then((more) => !gone && setEarlier((e) => ({ from: e.from, items: [...e.items, ...more] })))
    return () => {
      gone = true
    }
  }, [start, earlier, task.id])
  const items = useMemo(() => {
    if (!conv) return []
    if (!earlier.items.length) return conv.items
    const have = new Set(conv.items.map((i) => i.id))
    return [...earlier.items.filter((i) => !have.has(i.id)), ...conv.items]
  }, [conv, earlier])
  const first = earlier.items.length ? earlier.from : start
  const loadEarlier = useCallback(
    async (all = false): Promise<void> => {
      if (first <= 0 || loadingEarlier) return
      setLoadingEarlier(true)
      const el = scroller.current
      const fromBottom = el ? el.scrollHeight - el.scrollTop : 0
      const n = all ? first : Math.min(EARLIER, first)
      const more = await readEarlier(task.id, first, n)
      stick.current = false
      setEarlier((e) => ({ from: first - more.length, items: [...more, ...(e.items.length ? e.items : [])] }))
      setLoadingEarlier(false)
      // (Where you were stays put: the new entries go on above it.)
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - fromBottom
      })
    },
    [first, loadingEarlier, task.id]
  )

  const rows = useMemo(() => rowsOf(items), [items])
  const [hideSteps, setHideSteps] = useState(() => localStorage.getItem(HIDE_STEPS) === '1')
  const toggleSteps = (): void =>
    setHideSteps((h) => {
      localStorage.setItem(HIDE_STEPS, h ? '0' : '1')
      return !h
    })

  // A search hit asked for a message: scroll to it (reading earlier entries if it's further back) and mark it.
  const focusTick = useConvFocusTick()
  useEffect(() => {
    const want = peekConvFocus(task.id)
    if (!want || !conv) return
    const row = rows.find((r) => r.id === want || (r.kind === 'tools' && r.tools.some((t) => t.id === want)) || ((r.kind === 'question' || r.kind === 'thought') && (r.kind === 'question' ? r.tool.id : r.item.id) === want))
    if (!row && first > 0) {
      if (!loadingEarlier) void loadEarlier(true)
      return
    }
    clearConvFocus()
    const el = row ? scroller.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.id)}"]`) : null
    if (!el) {
      dispatch({ type: 'TOAST', text: "That message isn't in this conversation's log any more." })
      return
    }
    stick.current = false
    el.scrollIntoView({ block: 'center' })
    el.animate([{ boxShadow: '0 0 0 2px var(--c-amber)', background: 'color-mix(in srgb, var(--c-amber) 10%, transparent)' }, { boxShadow: '0 0 0 2px transparent', background: 'transparent' }], { duration: 2400, easing: 'ease-out' })
  }, [conv, rows, focusTick, task.id, dispatch, first, loadingEarlier, loadEarlier])

  // At the bottom, it follows along - also as what's shown grows by itself (a block opened, code drawn);
  // scrolled up, it stays where you are.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [rows, task.st])
  useEffect(() => {
    const el = scroller.current
    const inner = content.current
    if (!el || !inner) return
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(inner)
    return () => ro.disconnect()
  }, [])

  const taskId = task.id
  // (Read when a link is clicked - not a reason to draw every message again.)
  const filesRef = useRef(files)
  filesRef.current = files
  const openPath = useCallback(
    (path: string, line?: number | null): void => {
      const rel = relIn(root, path)
      const f = filesRef.current
      if (rel && line && f) f.jumpTo(rel, line - 1, 0, 0)
      else if (rel) wsOpen(taskId, `file:${rel}`)
      else window.api.sys.showItem(path).catch(() => {})
    },
    [root, taskId]
  )
  const md = useMemo<MdOptions>(
    () => ({
      onLink: (href: string, e: React.MouseEvent) => (e.shiftKey || !/^https?:/.test(href) ? window.api.sys.openExternal(href) : openWeb(href, taskId)),
      onPath: openPath,
      peek: (w: { href: string } | { path: string; line: number | null }): React.ReactNode => {
        if ('href' in w) return /^https?:/.test(w.href) ? <LinkPeek peek={{ kind: 'url', url: w.href }} /> : null
        const rel = relIn(root, w.path)
        return rel && root ? <LinkPeek peek={{ kind: 'file', abs: absIn(root, rel), rel, line: w.line }} /> : null
      },
      // A shell block runs in a new terminal of the task; any block can go into your message.
      onRunCode: (cmd: string) => addShell(taskId, { taskRoot: root ?? undefined, run: { name: cmd.trim().split(/\s+/)[0] || 'run', cmd } }),
      onUseCode: (code: string, lang: string) =>
        addChips(taskId, [{ kind: 'snippet', label: `${lang || 'code'} · ${code.split('\n').length} line${code.split('\n').length > 1 ? 's' : ''}`, text: `\`\`\`${lang}\n${code}\n\`\`\`` }])
    }),
    [openPath, root, taskId]
  )
  const openDiff = useCallback((rel: string) => wsOpen(taskId, `diff:${rel}`), [taskId])

  // Scrolled up while it goes on: a button back to the latest (with how many entries came since).
  const [away, setAway] = useState(false)
  const total = conv?.total ?? 0
  const seen = useRef(total)
  if (!away) seen.current = total
  const newSince = away ? Math.max(0, total - seen.current) : 0
  const toLatest = (): void => {
    const el = scroller.current
    if (!el) return
    stick.current = true
    setAway(false)
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  const lastTool = [...items].reverse().find((i): i is Tool => i.kind === 'tool')
  // A tool call still marked running is live only while it works (or waits on you, for the last one) -
  // after an interruption or a restart it never got its result: it shows as stopped.
  const liveToolId = lastTool?.status === 'running' && (task.st === 'working' || task.st === 'waiting') ? lastTool.id : null
  const liveQuestion = !!(lastTool && lastTool.id === liveToolId && lastTool.questions?.length)
  // Waiting on an approval - unless it's a question, which shows as its own card.
  const asking = task.st === 'waiting' && task.askKind === 'permission' && !liveQuestion
  // (What it asks to approve is the plan it just wrote.)
  const planAsk = items[items.length - 1]?.kind === 'plan'
  // From its screen: what it's doing this moment (its log has only what's finished), and a menu it opened.
  // (What it writes that the log has already - its answer, a tool call it's running - isn't shown twice.)
  const onScreen = useMemo(() => (screen && task.st === 'working' ? liveWorkIn(screen) : null), [screen, task.st])
  const seenWork = useHeld(onScreen, task.st === 'working' ? 900 : 0)
  const live = useMemo(() => {
    const w = seenWork
    if (!w?.text.length || !items.length) return w
    // (Against its last few entries, not only the last: its thinking, a to-do list or a tool's result
    // can be logged after what's still on its screen - which would show again, then go, then show.)
    const recent = items.slice(-12)
    const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
    const tool = /^([\w.-]+)\(/.exec(w.text[0].trim())?.[1]
    if (tool) return recent.some((i) => i.kind === 'tool' && i.name === tool) ? { ...w, text: [] } : w
    const now = flat(w.text.join(' ')).slice(0, 80)
    return now && recent.some((i) => i.kind === 'assistant' && flat(i.text).includes(now)) ? { ...w, text: [] } : w
  }, [seenWork, items])
  // What you just sent that its log doesn't have yet: shown now, not once the log catches up.
  const pending = useSent(task.id, conv?.items ?? null)
  const queue = useQueue(task.id)
  const menu = useMemo(() => (screen && task.st !== 'working' && !asking ? menuIn(screen) : null), [screen, task.st, asking])
  // (Following along as it writes.)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [live, menu, bottomPad, pending.length, queue.length])

  // Find in the conversation (Ctrl+F while it - or its message box - has the focus).
  const [find, setFind] = useState<string | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return
      const tab = scroller.current?.parentElement
      if (!tab || !tab.contains(document.activeElement)) return
      e.preventDefault()
      e.stopPropagation()
      setFind((f) => f ?? '')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const permKey = `${task.st}|${task.askKind}|${task.ask}|${lastTool?.id}|${lastTool?.status}`
  const [permLocked, lockPerm] = useLock(permKey)
  const answer = (a: 'yes' | 'no'): void => {
    if (permLocked) return
    lockPerm()
    dispatch({ type: 'ANSWER_TASK', taskId: task.id, answer: a })
  }
  const yesAlways = (): void => {
    if (permLocked) return
    lockPerm()
    const id = agentSessionId(task.id)
    window.api.pty.write(id, '\x1b[B')
    setTimeout(() => window.api.pty.write(id, '\r'), 150)
  }
  // (Y / N answer an approval from the keyboard.)
  if (asking)
    keys.current = (k) => {
      if (k === 'y') answer('yes')
      else if (k === 'n') answer('no')
      else return false
      return true
    }
  else if (!liveQuestion && !menu) keys.current = null

  const exportMd = (): string => convToMarkdown(items, agentShort(task.agentKind) || 'Agent', task.title)
  const [more, setMore] = useState<MenuAnchor | null>(null)
  const moreItems: MenuItem[] = [
    { label: hideSteps ? 'Show its steps' : 'Hide its steps', desc: hideSteps ? 'Each tool call on its own line again' : 'Only what was said - each run of tool calls on one line', onClick: toggleSteps },
    { label: 'Find in the conversation', shortcut: 'Ctrl+F', onClick: () => setFind((f) => f ?? '') },
    { label: 'Copy as Markdown', separatorBefore: true, onClick: () => {
      window.api.sys.copy(exportMd())
      dispatch({ type: 'TOAST', text: first > 0 ? 'Copied what the view shows - load the earlier entries first for all of it.' : 'Copied the conversation as Markdown.' })
    } },
    { label: 'Save as Markdown…', onClick: () => void window.api.dialog.saveText(`${task.key} conversation.md`, exportMd(), { name: 'Markdown', extensions: ['md'] }) },
    ...(first > 0 ? [{ label: `Load the whole conversation (${first} earlier)`, separatorBefore: true, onClick: () => void loadEarlier(true) }] : [])
  ]

  const tools = (
    <>
      <TopButton title="Find in the conversation (Ctrl+F)" onClick={() => setFind((f) => (f === null ? '' : null))} on={find !== null}>
        <circle cx="6" cy="6" r="4" />
        <path d="M9 9l3.5 3.5" />
      </TopButton>
      <TopButton title={hideSteps ? 'Show its steps (each tool call)' : 'Hide its steps - only what was said'} onClick={toggleSteps} on={hideSteps}>
        <path d="M2.5 4h9M2.5 7h6M2.5 10h9" />
      </TopButton>
      <TopButton title="More: copy or save it as Markdown…" onClick={(e) => setMore({ el: e.currentTarget, align: 'end' })}>
        <circle cx="3.5" cy="7" r=".6" fill="currentColor" />
        <circle cx="7" cy="7" r=".6" fill="currentColor" />
        <circle cx="10.5" cy="7" r=".6" fill="currentColor" />
      </TopButton>
    </>
  )

  let lastDay = ''
  return (
    <div
      ref={scroller}
      className="sy-conv"
      tabIndex={-1}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        if (away === stick.current) setAway(!stick.current)
        if (el.scrollTop < 60 && first > 0 && !loadingEarlier && earlier.items.length) void loadEarlier()
      }}
      onKeyDown={(e) => {
        const t = e.target as HTMLElement
        if (e.ctrlKey || e.metaKey || e.altKey || t.closest('input, textarea, [contenteditable="true"]')) return
        if (keys.current?.(e.key.toLowerCase())) e.preventDefault()
      }}
      style={{ position: 'absolute', inset: 0, zIndex: 1, overflowY: 'auto', background: 'var(--bg-app)', outline: 'none' }}
    >
      {/* Its tools - find, the steps shown or not, export - in the tab's header (or top right, floating);
          the find bar top right. (Sticky, taking no room.) */}
      {toolSlot ? createPortal(tools, toolSlot) : null}
      <div style={{ position: 'sticky', top: 0, height: 0, zIndex: 3 }}>
        <div style={{ position: 'absolute', top: 8, right: 12, display: 'flex', alignItems: 'center', gap: 2 }}>
          {find !== null ? <FindBar scroller={scroller} content={content} rows={rows} query={find} onQuery={setFind} onClose={() => setFind(null)} more={first > 0 ? () => void loadEarlier(true) : null} /> : null}
          {toolSlot ? null : tools}
        </div>
      </div>
      {more ? <Menu anchor={more} items={moreItems} width={290} onClose={() => setMore(null)} /> : null}
      <div ref={content} style={{ padding: `18px 22px ${24 + bottomPad}px`, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!conv ? (
          <div style={{ padding: '40px 0', textAlign: 'center', font: '13px var(--font-ui)', color: 'var(--t4)' }}>
            {task.agentKind !== 'claude' && task.agentKind !== 'codex'
              ? `${agent}'s conversation can't be read - only Claude Code's and Codex's.`
              : loaded
                ? `No conversation yet - it shows here once ${agent} has started and written to its log.`
                : `Reading ${agent}'s conversation…`}{' '}
            <a {...act(onShowTerminal)}>Show the terminal</a>
          </div>
        ) : null}
        {conv && first > 0 ? (
          <div style={{ textAlign: 'center', font: '12px var(--font-ui)', color: 'var(--t4)' }}>
            {loadingEarlier ? (
              'Reading earlier entries…'
            ) : (
              <>
                {first} earlier entr{first === 1 ? 'y' : 'ies'} ·{' '}
                <a {...act(() => void loadEarlier())}>Load {Math.min(EARLIER, first)} more</a>
                {first > EARLIER ? (
                  <>
                    {' · '}
                    <a {...act(() => void loadEarlier(true))}>all</a>
                  </>
                ) : null}
              </>
            )}
          </div>
        ) : null}
        {conv && !rows.length ? <div style={{ padding: '30px 0', textAlign: 'center', font: '13px var(--font-ui)', color: 'var(--t4)' }}>Nothing said yet.</div> : null}
        {rows.map((r) => {
          // A new day: its name, between.
          const day = dayOf(r.at)
          const sep = day && day !== lastDay && (lastDay || day !== new Date().toDateString()) ? <DaySep key={`d${r.id}`} at={r.at} /> : null
          if (day) lastDay = day
          return (
            <React.Fragment key={r.id}>
              {sep}
              {/* (data-row: a search hit scrolls to it.) */}
              <div data-row={r.id} style={{ display: 'flex', flexDirection: 'column', borderRadius: 10 }}>
                <RowView r={r} task={task} root={root} md={md} openPath={openPath} openDiff={openDiff} liveToolId={liveToolId} hideSteps={hideSteps} keys={keys} onTerminal={onShowTerminal} />
              </div>
            </React.Fragment>
          )
        })}
        {pending.map((s) =>
          s.text.startsWith('/') ? (
            <CommandChip key={s.id} text={s.text} output={screen ? commandReplyIn(screen, s.text) : null} at={s.at} />
          ) : (
            <div key={s.id} style={{ display: 'flex', flexDirection: 'column', opacity: 0.75 }}>
              <UserMessage item={{ kind: 'user', id: s.id, at: s.at, text: s.text, images: 0 }} task={task} sending />
            </div>
          )
        )}
        {/* Waiting for its turn to end: where they'll go, dimmed (the box above the message box has them too). */}
        {queue.map((q) => (
          <div key={q.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, opacity: 0.55 }}>
            <div style={{ alignSelf: 'flex-end', maxWidth: '85%', padding: '8px 12px', borderRadius: 12, border: '1px dashed var(--bd-4)', font: '13px/1.55 var(--font-ui)', color: 'var(--t2)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{splitSent(q.text).text || q.text}</div>
            <span style={{ font: '10.5px var(--font-mono)', color: 'var(--c-amber)' }}>queued · sends when {agent}&apos;s turn ends</span>
          </div>
        ))}
        {asking && planAsk ? (
          // Its plan, waiting for your go-ahead (Claude Code's plan approval): approve it - its first choice - or not yet.
          <div style={{ border: '1px solid color-mix(in srgb, var(--c-blue) 45%, transparent)', background: 'color-mix(in srgb, var(--c-blue) 6%, transparent)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>{agent} has a plan - go ahead with it?</span>
              <span style={{ font: '12px var(--font-ui)', color: 'var(--t3)' }}>It changes files only once you approve. Not quite right? Say what to change in your message.</span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button size="sm" variant="primary" disabled={permLocked} onClick={() => answer('yes')} title="Approve the plan (its first choice in the terminal) - Y">
                Approve the plan
              </Button>
              <Button size="sm" disabled={permLocked} onClick={() => answer('no')} title="Not yet - it keeps planning; tell it what to change - N">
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
              <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>
                {agent} wants to {lastTool?.id === liveToolId ? askPhrase(lastTool?.what) : 'go ahead'}
              </span>
              {lastTool?.id === liveToolId && lastTool?.command ? (
                <code style={{ font: '12px/1.5 var(--font-mono)', color: 'var(--t2)', background: 'var(--bg-console)', border: '1px solid var(--bd-2)', borderRadius: 6, padding: '6px 9px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{lastTool.command}</code>
              ) : null}
              {task.ask ? <span style={{ font: '12px var(--font-ui)', color: 'var(--t3)' }}>{task.ask}</span> : null}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button size="sm" variant="primary" disabled={permLocked} onClick={() => answer('yes')} title="Yes (Y)">
                Yes
              </Button>
              {/* (Claude Code's second choice; Codex's differ - its terminal has them.) */}
              {task.agentKind === 'claude' ? (
                <Button size="sm" disabled={permLocked} title="Yes - and don't ask again for this kind of thing (its second option)" onClick={yesAlways}>
                  Yes, don&apos;t ask again
                </Button>
              ) : null}
              <Button size="sm" disabled={permLocked} onClick={() => answer('no')} title="No - it stops and waits for you to say what to do instead (N)">
                No
              </Button>
              <span style={{ flex: 1 }} />
              <span style={{ font: '11px var(--font-ui)', color: 'var(--t5)' }}>Y / N</span>
              <Button size="sm" variant="ghost" onClick={onShowTerminal}>
                Terminal
              </Button>
            </div>
          </div>
        ) : task.st === 'working' ? (
          <LiveWorkRow agent={agent} live={live} lastTool={lastTool && lastTool.id === liveToolId ? lastTool : null} md={md} />
        ) : menu && !liveQuestion ? (
          <MenuCard menu={menu} task={task} agent={agent} onTerminal={onShowTerminal} keys={keys} />
        ) : conv && rows.length && (task.st === 'waiting' || task.st === 'done' || task.st === 'failed' || task.st === 'paused') && !liveQuestion ? (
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

/** One row of the conversation. */
function RowView({ r, task, root, md, openPath, openDiff, liveToolId, hideSteps, keys, onTerminal }: { r: Row; task: Task; root: string | null; md: MdOptions; openPath: (p: string, line?: number | null) => void; openDiff: (rel: string) => void; liveToolId: string | null; hideSteps: boolean; keys: KeyTaker; onTerminal: () => void }): React.JSX.Element | null {
  switch (r.kind) {
    case 'user':
      return <UserMessage item={r} task={task} />
    case 'assistant':
      return <AgentMessage item={r} taskId={task.id} md={md} />
    case 'tools':
      return <ToolBlock tools={r.tools} root={root} onOpen={openPath} onDiff={openDiff} liveToolId={liveToolId} folded={hideSteps} />
    case 'question':
      return <QuestionCard tool={r.tool} task={task} live={r.tool.id === liveToolId && task.st === 'waiting'} onTerminal={onTerminal} keys={keys} />
    case 'thought':
      return <Thought text={r.item.text} secs={r.secs} md={md} />
    case 'plan':
      return (
        <div style={{ border: '1px solid var(--bd-3)', borderRadius: 10, background: 'var(--bg-panel)', overflow: 'hidden' }}>
          <div title={fullTime(r.at)} style={{ padding: '7px 12px', borderBottom: '1px solid var(--bd-2)', font: '500 11px var(--font-mono)', letterSpacing: 0.6, textTransform: 'uppercase', color: 'var(--c-blue)' }}>Plan · {clockOf(r.at)}</div>
          <div style={{ padding: '10px 14px' }}>
            <MemoMarkdown text={r.text} md={md} />
          </div>
        </div>
      )
    case 'todos':
      return <TodosRow todos={r.todos} />
    case 'command':
      return <CommandChip text={r.text} output={r.output} at={r.at} />
    case 'compact':
      return <CompactRow at={r.at} summary={r.summary ?? null} md={md} />
    case 'note':
      return <NoteRow tone={r.tone} text={r.text} at={r.at} />
  }
}

const MemoMarkdown = React.memo(function MemoMarkdown({ text, md }: { text: string; md: MdOptions }): React.JSX.Element {
  return <Markdown text={text} options={md} />
})

/** A day's name between two days' messages. */
function DaySep({ at }: { at: number }): React.JSX.Element {
  return (
    <div title={new Date(at).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} style={{ display: 'flex', alignItems: 'center', gap: 10, font: '500 11px var(--font-ui)', color: 'var(--t4)', margin: '4px 0' }}>
      <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
      {dayLabel(at)}
      <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
    </div>
  )
}

function TopButton({ title, onClick, on, children }: { title: string; onClick: (e: React.MouseEvent<HTMLElement>) => void; on?: boolean; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
      {...hoverProps}
      style={{ width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 7, cursor: 'pointer', border: `1px solid ${hover || on ? 'var(--bd-3)' : 'transparent'}`, color: on ? 'var(--c-blue)' : hover ? 'var(--t1)' : 'var(--t4)', background: hover || on ? 'var(--bg-menu)' : 'color-mix(in srgb, var(--bg-app) 80%, transparent)' }}
    >
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        {children}
      </svg>
    </button>
  )
}

// ── Find in the conversation ─────────────────────────────────────────

interface HighlightRegistry {
  set: (name: string, h: unknown) => void
  delete: (name: string) => void
}
const highlights = (): HighlightRegistry | null => ((CSS as unknown as { highlights?: HighlightRegistry }).highlights ?? null)
const HighlightCtor = (): (new (...r: Range[]) => unknown) | null => ((window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight ?? null)

/** The words found in what the conversation shows, marked (the one it's on, brighter); Enter goes to the next. */
function FindBar({ scroller, content, rows, query, onQuery, onClose, more }: { scroller: React.RefObject<HTMLDivElement>; content: React.RefObject<HTMLDivElement>; rows: Row[]; query: string; onQuery: (q: string) => void; onClose: () => void; more: (() => void) | null }): React.JSX.Element {
  const [ranges, setRanges] = useState<Range[]>([])
  const [at, setAt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  // The matches, again as the query or the conversation changes.
  useEffect(() => {
    const el = content.current
    const q = query.trim().toLowerCase()
    if (!el || !q) {
      setRanges([])
      return
    }
    const found: Range[] = []
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = n.nodeValue?.toLowerCase() ?? ''
      for (let i = text.indexOf(q); i >= 0 && found.length < 2000; i = text.indexOf(q, i + q.length)) {
        const r = document.createRange()
        r.setStart(n, i)
        r.setEnd(n, i + q.length)
        found.push(r)
      }
    }
    setRanges(found)
    setAt((a) => Math.min(a, Math.max(0, found.length - 1)))
  }, [query, rows, content])
  // Marked; the current one brought into view.
  useEffect(() => {
    const reg = highlights()
    const H = HighlightCtor()
    if (!reg || !H) return
    reg.set('sy-find', new H(...ranges))
    const now = ranges[at]
    if (now) {
      reg.set('sy-find-now', new H(now))
      const box = now.getBoundingClientRect()
      const sc = scroller.current
      if (sc) {
        const view = sc.getBoundingClientRect()
        if (box.top < view.top + 50 || box.bottom > view.bottom - 120) sc.scrollTop += box.top - view.top - view.height / 3
      }
    } else reg.delete('sy-find-now')
    return () => {
      reg.delete('sy-find')
      reg.delete('sy-find-now')
    }
  }, [ranges, at, scroller])
  const go = (d: number): void => setAt((a) => (ranges.length ? (a + d + ranges.length) % ranges.length : 0))
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, height: 28, padding: '0 4px 0 8px', marginRight: 4, borderRadius: 8, border: '1px solid var(--bd-4)', background: 'var(--bg-menu)', boxShadow: '0 6px 18px color-mix(in srgb, var(--sh) 35%, transparent)' }}>
      <input
        ref={input}
        value={query}
        placeholder="Find in the conversation"
        onChange={(e) => {
          onQuery(e.target.value)
          setAt(0)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') go(e.shiftKey ? -1 : 1)
          if (e.key === 'Escape') onClose()
        }}
        style={{ width: 180, background: 'transparent', border: 'none', outline: 'none', color: 'var(--t1)', font: '12px var(--font-ui)' }}
      />
      <span style={{ font: '11px var(--font-mono)', color: query && !ranges.length ? 'var(--c-red)' : 'var(--t4)', minWidth: 44, textAlign: 'right' }}>{query.trim() ? (ranges.length ? `${at + 1}/${ranges.length}` : 'none') : ''}</span>
      {more && query.trim() ? (
        <span {...act(more)} title="Look in the earlier entries too (loads them)" style={{ font: '11px var(--font-ui)', color: 'var(--c-blue)', cursor: 'pointer', padding: '0 4px' }}>
          earlier
        </span>
      ) : null}
      <span {...act(() => go(-1))} title="Previous (Shift+Enter)" style={{ display: 'flex', padding: 4, cursor: 'pointer', color: 'var(--t3)' }}>
        <Chevron dir="up" size={10} />
      </span>
      <span {...act(() => go(1))} title="Next (Enter)" style={{ display: 'flex', padding: 4, cursor: 'pointer', color: 'var(--t3)' }}>
        <Chevron dir="down" size={10} />
      </span>
      <span {...act(onClose)} title="Close (Esc)" style={{ display: 'flex', padding: 4, cursor: 'pointer', color: 'var(--t3)', font: '13px var(--font-ui)', lineHeight: 1 }}>
        ×
      </span>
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

/** Small text actions under a message: shown while it's hovered or has the focus (the space kept, so nothing jumps). */
function MsgActions({ align, children }: { align: 'start' | 'end'; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="sy-msg-actions" style={{ display: 'flex', gap: 12, justifyContent: align === 'end' ? 'flex-end' : 'flex-start', minHeight: 16 }}>
      {children}
    </div>
  )
}

function MsgAction({ onClick, title, children }: { onClick: () => void; title: string; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span {...hoverProps} {...act(onClick)} title={title} style={{ font: '11px var(--font-ui)', color: hover ? 'var(--t1)' : 'var(--t4)', cursor: 'pointer' }}>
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

/** A time, the date and seconds on hover. */
function Clock({ at }: { at: number }): React.JSX.Element | null {
  return at ? (
    <span title={fullTime(at)} style={{ font: '10.5px var(--font-mono)', color: 'var(--t5)' }}>
      {clockOf(at)}
    </span>
  ) : null
}

const LONG = 1500

/**
 * What you said - as you wrote it in the box: your text, and what you attached as chips again (files, a
 * task, code, quotes, "Plan first", the images as pictures). Long ones folded (Show all); copy it, put it
 * back in the box to change and send again, or (Claude Code) rewind the conversation to it.
 */
const UserMessage = React.memo(function UserMessage({ item, task, sending }: { item: Extract<ConvItem, { kind: 'user' }>; task: Task; sending?: boolean }): React.JSX.Element {
  const dispatch = useDispatch()
  const [all, setAll] = useState(false)
  const sent = useMemo(() => splitSent(item.text), [item.text])
  const text = sent.text
  const long = text.length > LONG
  const busy = !isIdle(task)
  return (
    <div className="sy-msg" style={{ alignSelf: 'flex-end', maxWidth: '85%', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      {sent.images.length ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {sent.images.map((p) => (
            <Thumb key={p} path={p} taskId={task.id} />
          ))}
        </div>
      ) : null}
      {text || item.images ? (
        <div style={{ padding: '8px 12px', borderRadius: 12, background: 'color-mix(in srgb, var(--ov) 7%, transparent)', border: '1px solid var(--bd-2)', font: '13px/1.55 var(--font-ui)', color: 'var(--t1)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {long && !all ? `${text.slice(0, LONG)}…` : text}
          {item.images ? (
            <span style={{ color: 'var(--t3)' }}>
              {text ? ' · ' : ''}
              {item.images} image{item.images > 1 ? 's' : ''}
            </span>
          ) : null}
          {long ? (
            <span {...act(() => setAll((a) => !a))} style={{ display: 'block', marginTop: 4, font: '11.5px var(--font-ui)', color: 'var(--c-blue)', cursor: 'pointer' }}>
              {all ? 'Show less' : `Show all (${Math.round(text.length / 100) / 10}k characters)`}
            </span>
          ) : null}
        </div>
      ) : null}
      {sent.parts.length || sent.plan ? (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {sent.parts.map((p, i) => (
            <PartChip key={i} part={p} />
          ))}
          {sent.plan ? (
            <span title="Asked to plan first and wait for your go-ahead" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 22, padding: '0 8px', borderRadius: 6, border: '1px solid color-mix(in srgb, var(--c-blue) 40%, transparent)', color: 'var(--c-blue)', font: '11.5px var(--font-ui)' }}>
              ☰ Plan first
            </span>
          ) : null}
        </div>
      ) : null}
      <MsgActions align="end">
        {sending ? <span style={{ font: '11px var(--font-ui)', color: 'var(--t4)' }}>Sending…</span> : null}
        {item.text && !sending ? <CopyAction text={item.text} /> : null}
        {item.text && !sending ? (
          <MsgAction
            title="Put it in the message box, to change and send again"
            onClick={() => {
              setDraft(task.id, (d) => ({ ...d, text: sent.text || item.text, plan: d.plan || sent.plan }))
              focusComposer(task.id)
            }}
          >
            Edit and resend
          </MsgAction>
        ) : null}
        {task.agentKind === 'claude' && !sending && text ? (
          <MsgAction
            title={busy ? 'Once its turn is over: go back to this message (/rewind) - the conversation, and if you pick so the code' : 'Go back to this message (/rewind) - pick it in the menu that opens; the conversation, and if you pick so the code'}
            onClick={() => {
              if (busy) return dispatch({ type: 'TOAST', text: 'Rewind once its turn is over (or stop it first).' })
              rewindTo.set(task.id, text)
              sendOrQueue(task, '/rewind', dispatch, true)
            }}
          >
            Rewind to here
          </MsgAction>
        ) : null}
        <Clock at={item.at} />
      </MsgActions>
    </div>
  )
})

/** An attached thing, as its chip was in the box; code and quotes open to show what they were. */
function PartChip({ part }: { part: SentPart }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const opens = part.kind === 'snippet' || part.kind === 'quote'
  const glyph = part.kind === 'task' ? '◆' : part.kind === 'file' ? '@' : part.kind === 'quote' ? '“' : '‹›'
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', maxWidth: '100%' }}>
      <span
        {...(opens ? act(() => setOpen((o) => !o)) : {})}
        title={opens ? (open ? 'Fold it' : 'Show it') : part.text}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: 320, height: 22, padding: '0 8px', borderRadius: 6, background: 'color-mix(in srgb, var(--ov) 5%, transparent)', border: '1px solid var(--bd-3)', font: '11.5px var(--font-ui)', color: 'var(--t2)', cursor: opens ? 'pointer' : 'default' }}
      >
        <span style={{ font: '11px var(--font-mono)', color: part.kind === 'task' ? 'var(--c-blue)' : 'var(--t4)' }}>{glyph}</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{part.label}</span>
        {opens ? <Chevron dir={open ? 'down' : 'right'} size={8} style={{ color: 'var(--t5)' }} /> : null}
      </span>
      {open ? (
        <pre style={{ margin: '4px 0 0', maxWidth: '100%', maxHeight: 280, overflow: 'auto', padding: '8px 10px', borderRadius: 6, background: 'var(--bg-console)', border: '1px solid var(--bd-2)', font: '11.5px/1.5 var(--font-mono)', color: 'var(--t2)', whiteSpace: 'pre', textAlign: 'left' }}>{part.text}</pre>
      ) : null}
    </span>
  )
}

// (Read once each: a picture you sent, as a small thumbnail.)
const thumbs = new Map<string, Promise<string | null>>()

/** An image you sent, as a picture; a click shows it full size. */
function Thumb({ path, taskId }: { path: string; taskId: string }): React.JSX.Element {
  const [src, setSrc] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let gone = false
    if (!thumbs.has(path)) thumbs.set(path, window.api.notes.image(path).catch(() => null))
    void thumbs.get(path)!.then((s) => !gone && setSrc(s))
    return () => {
      gone = true
    }
  }, [path])
  const name = path.split(/[\\/]/).pop() ?? path
  return (
    <span {...act(() => viewImage(path, taskId))} title={`${name} - click to see it full size`} style={{ width: 88, height: 66, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--bd-3)', background: 'var(--bg-panel)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', font: '10.5px var(--font-ui)', color: 'var(--t4)' }}>
      {src ? <img src={src} alt={name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : src === null ? '▣ ' + name.slice(0, 10) : null}
    </span>
  )
}

/** What the agent answered: copy it (as Markdown), or quote it in your message. */
const AgentMessage = React.memo(function AgentMessage({ item, taskId, md }: { item: Extract<ConvItem, { kind: 'assistant' }>; taskId: string; md: MdOptions }): React.JSX.Element {
  return (
    <div className="sy-msg" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <MemoMarkdown text={item.text} md={md} />
      <MsgActions align="start">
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
        <Clock at={item.at} />
      </MsgActions>
    </div>
  )
})

/** What it thought before answering: a quiet line, the thinking a click away. */
const Thought = React.memo(function Thought({ text, secs, md }: { text: string; secs: number | null; md: MdOptions }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const first = text.replace(/\s+/g, ' ').trim()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span {...act(() => setOpen((o) => !o))} style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t4)', cursor: 'pointer', minWidth: 0 }}>
        <span style={{ width: 12, textAlign: 'center', flex: 'none' }}>✻</span>
        <span style={{ flex: 'none' }}>{secs && secs >= 2 ? `Thought for ${secs < 90 ? `${secs}s` : `${Math.round(secs / 60)}m`}` : 'Thought'}</span>
        {!open ? <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--t5)', fontStyle: 'italic' }}>{first.slice(0, 140)}</span> : null}
        <Chevron dir={open ? 'down' : 'right'} size={9} style={{ color: 'var(--t5)', flex: 'none' }} />
      </span>
      {open ? (
        <div style={{ marginLeft: 20, paddingLeft: 12, borderLeft: '2px solid var(--bd-2)', color: 'var(--t3)', fontSize: 12.5 }}>
          <MemoMarkdown text={text} md={md} />
        </div>
      ) : null}
    </div>
  )
})

/** You stopped it, or the API failed: a line where it happened. */
function NoteRow({ tone, text, at }: { tone: 'interrupt' | 'error'; text: string; at: number }): React.JSX.Element {
  if (tone === 'interrupt')
    return (
      <div title={fullTime(at)} style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12px var(--font-ui)', color: 'var(--t4)' }}>
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden>
          <rect x="3" y="3" width="8" height="8" rx="1.5" fill="currentColor" />
        </svg>
        {text}
      </div>
    )
  return (
    <div title={fullTime(at)} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 12px', borderRadius: 8, border: '1px solid color-mix(in srgb, var(--c-red) 40%, transparent)', background: 'color-mix(in srgb, var(--c-red) 6%, transparent)', font: '12.5px/1.5 var(--font-ui)', color: 'var(--t2)' }}>
      <span style={{ color: 'var(--c-red)', flex: 'none' }}>⚠</span>
      <span style={{ overflowWrap: 'anywhere' }}>{text}</span>
    </div>
  )
}

/** "context compacted", and the summary it kept a click away. */
function CompactRow({ at, summary, md }: { at: number; summary: string | null; md: MdOptions }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, font: '11px var(--font-mono)', color: 'var(--t4)' }}>
        <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
        <span title={fullTime(at)}>context compacted · {clockOf(at)}</span>
        {summary ? (
          <span {...act(() => setOpen((o) => !o))} style={{ color: 'var(--c-blue)', cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
            {open ? 'hide the summary' : 'what it kept'}
          </span>
        ) : null}
        <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
      </div>
      {open && summary ? (
        <div style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid var(--bd-2)', background: 'var(--bg-panel)', fontSize: 12.5, color: 'var(--t2)', maxHeight: 420, overflow: 'auto' }}>
          <MemoMarkdown text={summary} md={md} />
        </div>
      ) : null}
    </div>
  )
}

const TOOL_GLYPH: Record<string, string> = { Edit: '✎', MultiEdit: '✎', Write: '✎', apply_patch: '✎', NotebookEdit: '✎', Read: '◱', Bash: '›', PowerShell: '›', Grep: '⌕', Glob: '⌕', WebFetch: '◍', WebSearch: '◍', Task: '◆', Agent: '◆' }

/** A run of tool calls: one line each; more than a few fold into "N earlier steps". Steps hidden: one line for all. */
const ToolBlock = React.memo(function ToolBlock({ tools, root, onOpen, onDiff, liveToolId, folded }: { tools: Tool[]; root: string | null; onOpen: (path: string, line?: number | null) => void; onDiff: (rel: string) => void; liveToolId: string | null; folded: boolean }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const [unfold, setUnfold] = useState(false)
  const FOLD = 6
  const edits = tools.filter((t) => t.added || t.removed)
  const errors = tools.filter((t) => t.status === 'error').length
  if (folded && !unfold) {
    const running = tools.some((t) => t.id === liveToolId)
    return (
      <span {...act(() => setUnfold(true))} title="Show these steps" style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12px var(--font-ui)', color: 'var(--t4)', cursor: 'pointer', borderLeft: '2px solid var(--bd-2)', paddingLeft: 10, minHeight: 20 }}>
        <span style={{ color: running ? 'var(--c-amber)' : 'var(--t5)' }}>›</span>
        {tools.length} step{tools.length > 1 ? 's' : ''}
        {edits.length ? ` · ${edits.length} edit${edits.length > 1 ? 's' : ''}` : ''}
        {errors ? <span style={{ color: 'var(--c-red)' }}>· {errors} failed</span> : null}
        <Chevron dir="right" size={8} style={{ color: 'var(--t5)' }} />
      </span>
    )
  }
  const shown = all || tools.length <= FOLD + 1 ? tools : tools.slice(-FOLD)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', borderLeft: '2px solid var(--bd-2)', paddingLeft: 10, gap: 1 }}>
      {shown.length < tools.length ? (
        <span {...act(() => setAll(true))} style={{ font: '12px var(--font-ui)', color: 'var(--t4)', cursor: 'pointer', padding: '2px 0' }}>
          {tools.length - shown.length} earlier step{tools.length - shown.length > 1 ? 's' : ''}
          {edits.length ? ` · ${edits.length} edit${edits.length > 1 ? 's' : ''}` : ''} ›
        </span>
      ) : null}
      {shown.map((t) => (
        <ToolLine key={t.id} tool={t} root={root} onOpen={onOpen} onDiff={onDiff} stopped={t.status === 'running' && t.id !== liveToolId} />
      ))}
      {folded ? (
        <span {...act(() => setUnfold(false))} style={{ font: '11.5px var(--font-ui)', color: 'var(--t5)', cursor: 'pointer', padding: '2px 0' }}>
          fold ‹
        </span>
      ) : null}
    </div>
  )
})

function ToolLine({ tool: t, root, onOpen, onDiff, stopped }: { tool: Tool; root: string | null; onOpen: (path: string, line?: number | null) => void; onDiff: (rel: string) => void; stopped: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [hover, hoverProps] = useHover()
  const sub = t.sub
  const body = t.diff ?? t.output
  const opens = !!(body || sub?.prompt)
  const color = t.status === 'error' ? 'var(--c-red)' : stopped ? 'var(--t5)' : t.status === 'running' ? 'var(--c-amber)' : 'var(--t4)'
  const rel = t.file ? relIn(root, t.file) : null
  const base = rel?.split('/').pop() ?? ''
  // (Its words without the file's name, which is the link: "Editing " + "my file.ts".)
  const verb = rel && t.what.endsWith(base) ? t.what.slice(0, t.what.length - base.length) : `${t.what} `
  const toggle = (): void => {
    if (opens) setOpen((o) => !o)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div
        {...hoverProps}
        {...(opens ? act(toggle) : {})}
        aria-expanded={opens ? open : undefined}
        style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 22, font: '12.5px var(--font-ui)', color: hover && opens ? 'var(--t1)' : stopped ? 'var(--t4)' : 'var(--t2)', cursor: opens ? 'pointer' : 'default' }}
      >
        <span title={stopped ? 'Stopped before it finished' : undefined} style={{ width: 12, textAlign: 'center', color, flex: 'none', fontFamily: 'var(--font-mono)' }}>
          {t.status === 'error' ? '✕' : stopped ? '⊘' : (TOOL_GLYPH[t.name] ?? '·')}
        </span>
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {rel && t.file ? (
            <>
              {verb}
              <Tooltip content={root ? <LinkPeek peek={{ kind: 'file', abs: absIn(root, rel), rel, line: null }} /> : rel} maxWidth={560}>
                <span
                  {...act(() => onOpen(t.file!))}
                  style={{ color: 'var(--c-blue)', cursor: 'pointer', textDecoration: hover ? 'underline' : 'none', textUnderlineOffset: 3 }}
                >
                  {base}
                </span>
              </Tooltip>
            </>
          ) : (
            t.what
          )}
          {sub ? (
            <span style={{ color: 'var(--t4)' }}>
              {' '}
              · {sub.type}
              {sub.background ? ' · in the background' : ''}
              {sub.steps ? ` · ${sub.steps} step${sub.steps > 1 ? 's' : ''}` : ''}
              {((t.status === 'running' && !stopped) || sub.working) && sub.last ? ` · ${sub.last}` : ''}
            </span>
          ) : null}
        </span>
        {sub?.working && !stopped ? (
          <span title={`The subagent is still at work${sub.background ? ' - in the background, while the main agent goes on' : ''}`} style={{ display: 'flex', alignItems: 'center', gap: 5, font: '11px var(--font-ui)', color: 'var(--c-green)', flex: 'none' }}>
            <span className="sy-breathe" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--c-green)' }} />
            working
          </span>
        ) : null}
        {stopped ? <span style={{ font: '11px var(--font-ui)', color: 'var(--t5)', flex: 'none' }}>stopped</span> : null}
        {t.added || t.removed ? (
          <span style={{ font: '11px var(--font-mono)', flex: 'none' }}>
            <span style={{ color: 'var(--c-green)' }}>+{t.added}</span> <span style={{ color: 'var(--c-red)' }}>−{t.removed}</span>
          </span>
        ) : null}
        {opens ? <Chevron dir={open ? 'down' : 'right'} size={9} style={{ color: 'var(--t5)' }} /> : null}
      </div>
      {open && opens ? (
        // (Copy on hover, as a code block's.)
        <div className="md-codeblock" style={{ margin: '2px 0 6px 20px' }}>
          <pre style={{ margin: 0, padding: '8px 10px', maxHeight: 320, overflow: 'auto', borderRadius: 6, background: 'var(--bg-console)', border: '1px solid var(--bd-2)', font: '11.5px/1.5 var(--font-mono)', whiteSpace: 'pre', color: 'var(--t2)' }}>
            {sub?.prompt ? <div style={{ color: 'var(--t3)', whiteSpace: 'pre-wrap', marginBottom: t.output ? 8 : 0 }}>{sub.prompt}</div> : null}
            {t.command && !t.diff && !sub ? <div style={{ color: 'var(--t4)' }}>$ {t.command}</div> : null}
            {t.diff
              ? t.diff.split('\n').map((l, i) => (
                  <div key={i} style={{ color: l.startsWith('+') ? 'var(--c-green)' : l.startsWith('-') ? 'var(--c-red)' : 'var(--t4)', background: l.startsWith('+') ? 'color-mix(in srgb, var(--c-green) 7%, transparent)' : l.startsWith('-') ? 'color-mix(in srgb, var(--c-red) 7%, transparent)' : 'transparent' }}>
                    {l}
                  </div>
                ))
              : t.output}
          </pre>
          <div className="md-codebar">
            {t.diff && rel ? (
              <button type="button" className="md-codebtn" title="The file's changes on this branch, in full" onClick={(e) => {
                e.stopPropagation()
                onDiff(rel)
              }}>
                Full diff
              </button>
            ) : null}
            <CopyButton text={body ?? sub?.prompt ?? ''} />
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** A to-do list update: its progress, the list a click away. */
const TodosRow = React.memo(function TodosRow({ todos }: { todos: { text: string; status: string }[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const done = todos.filter((t) => t.status === 'completed').length
  const now = todos.find((t) => t.status === 'in_progress')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div {...act(() => setOpen((o) => !o))} aria-expanded={open} style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t3)', cursor: 'pointer' }}>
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
})

// (What was picked in a question, kept by its tool call: the card can go and come back - switching task or view.)
const picks = new Map<string, Record<number, number[]>>()

/**
 * The agent asking you (Claude Code's AskUserQuestion): each question with its options to click (or its
 * number, 1-9) - the pick goes to its terminal as the option's number; one question with one answer
 * can take your own words too. Answered: what you picked.
 */
function QuestionCard({ tool, task, live, onTerminal, keys }: { tool: Tool; task: Task; live: boolean; onTerminal: () => void; keys: KeyTaker }): React.JSX.Element {
  const qs = tool.questions ?? []
  const [picked, setPickedState] = useState<Record<number, number[]>>(() => picks.get(tool.id) ?? {})
  const setPicked = (fn: (p: Record<number, number[]>) => Record<number, number[]>): void =>
    setPickedState((p) => {
      const next = fn(p)
      picks.set(tool.id, next)
      return next
    })
  const [own, setOwn] = useState('')
  const single = qs.length === 1 && !qs[0].multiSelect
  // (One answer sent: the card waits for it to be taken - a second click would type into its next prompt.)
  const [locked, lock] = useLock(`${tool.id}|${tool.status}|${task.st}`)
  const send = (k: string): void => window.api.pty.write(agentSessionId(task.id), k)
  const pick = (qi: number, oi: number): void => {
    if (locked) return
    const q = qs[qi]
    setPicked((p) => ({ ...p, [qi]: q.multiSelect ? (p[qi]?.includes(oi) ? p[qi].filter((x) => x !== oi) : [...(p[qi] ?? []), oi]) : [oi] }))
    // (Its number picks it - toggles it, in a question that takes several.)
    send(String(oi + 1))
    if (single) lock()
  }
  const sendOwn = (): void => {
    const t = own.trim()
    if (!t || locked || !single) return
    lock()
    // (Its last choice - after the options - is "type something": picked, then the words, then Enter.)
    send(String(qs[0].options.length + 1))
    setTimeout(() => send(t), 150)
    setTimeout(() => send('\r'), 320)
    setOwn('')
  }
  const all = qs.every((_, i) => picked[i]?.length)
  // (1-9 from the keyboard, in its first unanswered question.)
  useEffect(() => {
    if (!live) return
    keys.current = (k) => {
      const n = Number(k)
      if (!(n >= 1 && n <= 9)) return false
      const qi = Math.max(0, qs.findIndex((_, i) => !picked[i]?.length))
      if (n > (qs[qi]?.options.length ?? 0)) return false
      pick(qi, n - 1)
      return true
    }
    return () => {
      keys.current = null
    }
  })
  return (
    <div style={{ border: `1px solid ${live ? 'color-mix(in srgb, var(--c-blue) 40%, transparent)' : 'var(--bd-2)'}`, borderRadius: 10, background: live ? 'color-mix(in srgb, var(--c-blue) 5%, var(--bg-panel))' : 'var(--bg-panel)', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: '1px solid var(--bd-2)', font: '500 11px var(--font-mono)', letterSpacing: 0.6, textTransform: 'uppercase', color: live ? 'var(--c-blue)' : 'var(--t4)' }}>
        {live ? `${agentShort(task.agentKind) || 'The agent'} asks you` : 'Asked you'}
        <span style={{ flex: 1 }} />
        {live ? (
          <span {...act(onTerminal)} style={{ font: '11.5px var(--font-ui)', textTransform: 'none', letterSpacing: 0, color: 'var(--t3)', cursor: 'pointer' }}>
            Show the terminal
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
              <div role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {q.options.map((o, oi) => {
                  const on = picked[qi]?.includes(oi)
                  return (
                    <div
                      key={oi}
                      {...act(() => pick(qi, oi))}
                      role={q.multiSelect ? 'checkbox' : 'radio'}
                      aria-checked={!!on}
                      aria-disabled={locked}
                      style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px', borderRadius: 8, cursor: locked ? 'default' : 'pointer', opacity: locked && !on ? 0.55 : 1, border: `1px solid ${on ? 'var(--c-blue)' : 'var(--bd-3)'}`, background: on ? 'color-mix(in srgb, var(--c-blue) 10%, transparent)' : 'var(--bg-app)' }}
                    >
                      <span style={{ font: '11px var(--font-mono)', color: on ? 'var(--c-blue)' : 'var(--t4)', marginTop: 2, flex: 'none' }}>{oi + 1}</span>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{o.label}</span>
                        {o.description ? <span style={{ font: '12px/1.45 var(--font-ui)', color: 'var(--t3)' }}>{o.description}</span> : null}
                      </span>
                    </div>
                  )
                })}
                {single ? (
                  // Something else: in your own words.
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '4px 4px 4px 10px', borderRadius: 8, border: '1px dashed var(--bd-3)' }}>
                    <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', flex: 'none' }}>{q.options.length + 1}</span>
                    <input
                      value={own}
                      disabled={locked}
                      placeholder="Something else - say it in your own words"
                      onChange={(e) => setOwn(e.target.value)}
                      onKeyDown={(e) => {
                        e.stopPropagation()
                        if (e.key === 'Enter') sendOwn()
                      }}
                      style={{ flex: 1, minWidth: 0, background: 'transparent', border: 'none', outline: 'none', color: 'var(--t1)', font: '12.5px var(--font-ui)', padding: '4px 0' }}
                    />
                    <Button size="sm" disabled={!own.trim() || locked} onClick={sendOwn}>
                      Send
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
        {live && !single ? (
          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10 }}>
            <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t4)' }}>Something else? Answer in the terminal.</span>
            <Button size="sm" variant="primary" disabled={!all || locked} onClick={() => {
              lock()
              send('\r')
            }} title="Sends your answers">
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
 * What its screen said, kept through a moment of nothing (`ms`): it redraws all the time, and a read in the
 * middle of one has no spinner on it - the row would go and come back. Something again: shown at once.
 */
function useHeld(value: LiveWork | null, ms: number): LiveWork | null {
  const [held, setHeld] = useState<LiveWork | null>(value)
  const same = (a: LiveWork | null, b: LiveWork | null): boolean => a === b || (!!a && !!b && a.verb === b.verb && a.meta === b.meta && a.text.join('\n') === b.text.join('\n'))
  useEffect(() => {
    if (value || !ms) {
      setHeld((h) => (same(h, value) ? h : value))
      return
    }
    const t = setTimeout(() => setHeld(null), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return value ?? (ms ? held : null)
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
    <div className="sy-motion" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-live="polite">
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
        {!shown && lastTool ? <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--t4)' }}>{lastTool.sub?.last ? `${lastTool.what} · ${lastTool.sub.last}` : lastTool.what}</span> : null}
        {live?.meta ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{live.meta}</span> : null}
      </div>
    </div>
  )
}

/**
 * A menu it opened in its terminal (/model, /resume, /rewind…): its choices here - a click (or its number)
 * moves its cursor there and picks it - or, one this can't read, the way to it.
 */
function MenuCard({ menu, task, agent, onTerminal, keys }: { menu: ScreenMenu; task: Task; agent: string; onTerminal: () => void; keys: KeyTaker }): React.JSX.Element {
  const id = agentSessionId(task.id)
  // (One pick at a time: the next once the menu has changed - a second click would count from the old cursor.)
  const [locked, lock] = useLock(`${menu.title}|${menu.at}|${menu.options.map((o) => o.label).join('|')}`)
  const choose = (i: number): void => {
    if (locked) return
    lock()
    const d = i - menu.at
    const key = d > 0 ? '\x1b[B' : '\x1b[A'
    let t = 0
    for (let k = 0; k < Math.abs(d); k++) setTimeout(() => window.api.pty.write(id, key), (t += 35))
    setTimeout(() => window.api.pty.write(id, '\r'), t + 90)
  }
  // (A message you asked to rewind to: its line in /rewind's menu.)
  const target = rewindTo.get(task.id)
  const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const mark = target ? menu.options.findIndex((o) => flat(o.label).length > 3 && flat(target).startsWith(flat(o.label).slice(0, 40))) : -1
  useEffect(() => {
    keys.current = (k) => {
      const n = Number(k)
      const i = menu.options.findIndex((o) => o.n === n)
      if (!(n >= 1 && n <= 9) || i < 0) return false
      choose(i)
      return true
    }
    return () => {
      keys.current = null
    }
  })
  return (
    <div style={{ border: '1px solid color-mix(in srgb, var(--c-blue) 40%, transparent)', borderRadius: 10, background: 'color-mix(in srgb, var(--c-blue) 5%, var(--bg-panel))', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: '1px solid var(--bd-2)', font: '500 11px var(--font-mono)', letterSpacing: 0.6, textTransform: 'uppercase', color: 'var(--c-blue)' }}>
        {agent} asks in its terminal
        <span style={{ flex: 1 }} />
        <span {...act(onTerminal)} style={{ font: '11.5px var(--font-ui)', textTransform: 'none', letterSpacing: 0, color: 'var(--t3)', cursor: 'pointer' }}>
          Show the terminal
        </span>
      </div>
      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {menu.options.length ? (
          <>
            {menu.title ? <span style={{ font: '500 13px/1.45 var(--font-ui)', color: 'var(--t1)' }}>{menu.title}</span> : null}
            <div role="listbox" aria-label={menu.title ?? 'Choices'} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {menu.options.map((o, i) => (
                <MenuOption key={o.n} n={o.n} label={o.label} desc={o.desc} current={o.current} marked={i === mark} disabled={locked} onClick={() => choose(i)} />
              ))}
            </div>
          </>
        ) : (
          <span style={{ font: '13px/1.45 var(--font-ui)', color: 'var(--t2)' }}>It has a menu open there that can&apos;t be shown here.</span>
        )}
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              rewindTo.delete(task.id)
              window.api.pty.write(id, '\x1b')
            }}
            title="Close the menu (Esc in its terminal)"
          >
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

function MenuOption({ n, label, desc, current, marked, disabled, onClick }: { n: number; label: string; desc: string; current: boolean; marked: boolean; disabled: boolean; onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const lit = (hover && !disabled) || marked
  return (
    <div
      {...hoverProps}
      {...act(onClick)}
      role="option"
      aria-selected={current}
      aria-disabled={disabled}
      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, border: `1px solid ${lit ? 'var(--c-blue)' : 'var(--bd-3)'}`, background: lit ? 'color-mix(in srgb, var(--c-blue) 8%, var(--bg-app))' : 'var(--bg-app)' }}
    >
      <span style={{ font: '11px var(--font-mono)', color: lit ? 'var(--c-blue)' : 'var(--t4)', flex: 'none' }}>{n}</span>
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{label}</span>
        {desc ? <span style={{ font: '12px var(--font-ui)', color: 'var(--t3)', marginLeft: 8 }}>{desc}</span> : null}
      </span>
      {marked ? <span style={{ font: '10.5px var(--font-ui)', color: 'var(--c-blue)', flex: 'none' }}>← your message</span> : null}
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
 * The word for what it's doing: typed in a letter at a time, a light sweeping across it. Its own word,
 * whenever its terminal shows a new one; between those, every few seconds another of ours.
 */
function WorkWord({ first, title }: { first: string | null; title: string }): React.JSX.Element {
  const own = first?.replace(/…$/, '') ?? null
  const [word, setWord] = useState(() => own ?? pickWord(''))
  const [typed, setTyped] = useState(0)
  // Its own new word: that one, typed in.
  useEffect(() => {
    if (!own) return
    setWord(own)
    setTyped(0)
  }, [own])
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
      <span title={fullTime(at)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '80%', padding: '3px 10px', borderRadius: 12, border: '1px solid var(--bd-2)', background: 'var(--bg-panel)', font: '11px var(--font-mono)', color: 'var(--t2)', minWidth: 0 }}>
        <span style={{ flex: 'none' }}>{text}</span>
        {output ? <span style={{ color: 'var(--t4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '11.5px var(--font-ui)' }}>· {output}</span> : null}
      </span>
      <span style={{ flex: 1, height: 1, background: 'var(--bd-2)' }} />
    </div>
  )
}
