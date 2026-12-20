import { promises as fs } from 'fs'
import { basename } from 'path'
import type { AgentQuestion, ConvItem, Conversation, InsightTodo } from '@shared/types'
import { describeTool } from './transcript'

/**
 * An agent's conversation from its session log - Claude Code's transcript, Codex's rollout log - as
 * the conversation view shows it: your messages, its answers, each tool call on a line (with its
 * result), its plans and to-do lists. Logs only grow, so each read parses just what was added.
 */

const KEEP = 400
const OUTPUT_MAX = 4000
const DIFF_MAX = 80
const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'NotebookRead'])

interface Parsed {
  kind: Conversation['kind']
  offset: number
  rest: string
  items: ConvItem[]
  total: number
  /** Tool calls waiting for their result (tool_use / call id → the item). */
  tools: Map<string, Extract<ConvItem, { kind: 'tool' }>>
  seq: number
  /** The ids given out (an id is never given twice: the view keys its rows by them). */
  used: Set<string>
  /** Keep every entry (the search index takes them as they come). */
  noTrim?: boolean
}

const cache = new Map<string, Parsed>()

function fresh(kind: Parsed['kind']): Parsed {
  return { kind, offset: 0, rest: '', items: [], total: 0, tools: new Map(), seq: 0, used: new Set() }
}

/** `want`, or - given out before - a new one made from it. */
function uniqueId(p: Parsed, want: string): string {
  const id = p.used.has(want) ? `${want}.${p.seq++}` : want
  p.used.add(id)
  return id
}

function push(p: Parsed, item: ConvItem): void {
  p.used.add(item.id)
  p.items.push(item)
  p.total++
  if (!p.noTrim && p.items.length > KEEP * 1.5) p.items = p.items.slice(-KEEP)
}

const lines = (s: unknown): string[] => (typeof s === 'string' && s ? s.replace(/\r\n/g, '\n').split('\n') : [])

function textOf(c: unknown): string {
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map((b) => (typeof b === 'string' ? b : typeof b?.text === 'string' ? b.text : '')).filter(Boolean).join('\n')
  return ''
}

const cut = (s: string, n = OUTPUT_MAX): string => (s.length > n ? `${s.slice(0, n)}\n…` : s)

/** Lines kept around a change, for where it is. */
const CONTEXT = 2

/**
 * An edit as a real line diff: the lines it removed ("-"), added ("+") and a couple around them (" "),
 * "…" where unchanged ones were left out - and how many it really added and removed (not the whole
 * old and new text an Edit carries). Too big to compare: everything old out, everything new in.
 */
export function lineDiff(a: string[], b: string[]): { lines: string[]; added: number; removed: number } {
  // (The common start and end first: an Edit's text is mostly the same.)
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let post = 0
  while (post < a.length - pre && post < b.length - pre && a[a.length - 1 - post] === b[b.length - 1 - post]) post++
  const x = a.slice(pre, a.length - post)
  const y = b.slice(pre, b.length - post)
  const ops: string[] = []
  if (x.length * y.length > 250_000) ops.push(...x.map((l) => `-${l}`), ...y.map((l) => `+${l}`))
  else {
    // Longest common subsequence, then walked from the start.
    const n = x.length
    const m = y.length
    const L: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) {
        ops.push(` ${x[i]}`)
        i++
        j++
      } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) ops.push(`-${x[i++]}`)
      else ops.push(`+${y[j++]}`)
    }
  }
  const all = [...a.slice(0, pre).map((l) => ` ${l}`), ...ops, ...a.slice(a.length - post).map((l) => ` ${l}`)]
  const added = all.filter((l) => l[0] === '+').length
  const removed = all.filter((l) => l[0] === '-').length
  // Unchanged lines more than CONTEXT away from a change: left out ("…" once for each run).
  const near = all.map((l, k) => l[0] !== ' ' || all.slice(Math.max(0, k - CONTEXT), k + CONTEXT + 1).some((o) => o[0] !== ' '))
  const lines: string[] = []
  all.forEach((l, k) => {
    if (near[k]) lines.push(l)
    else if (lines[lines.length - 1] !== '…') lines.push('…')
  })
  if (lines[0] === '…') lines.shift()
  if (lines[lines.length - 1] === '…') lines.pop()
  return { lines, added, removed }
}

/** An edit as -/+ lines (and a few around them), cut short. */
function diffOf(d: { lines: string[] }): string | null {
  const out = d.lines
  if (!out.length) return null
  return out.length > DIFF_MAX ? `${out.slice(0, DIFF_MAX).join('\n')}\n… ${out.length - DIFF_MAX} more lines` : out.join('\n')
}

/** A tool call as an entry: what it did, the file, the lines it changed, the command. */
export function toolItem(id: string, at: number, name: string, input: Record<string, unknown>): Extract<ConvItem, { kind: 'tool' }> {
  const s = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '')
  // (A search's `path` is where it looked, not a file it read or changed.)
  const file = FILE_TOOLS.has(name) ? s('file_path') || s('notebook_path') || s('path') || null : null
  let added = 0
  let removed = 0
  let diff: string | null = null
  const edits: { old_string?: string; new_string?: string }[] =
    name === 'Edit' ? [{ old_string: s('old_string'), new_string: s('new_string') }] : name === 'MultiEdit' && Array.isArray(input.edits) ? (input.edits as { old_string?: string; new_string?: string }[]) : []
  if (edits.length) {
    const parts = edits.map((e) => lineDiff(lines(e.old_string), lines(e.new_string)))
    added = parts.reduce((n, d) => n + d.added, 0)
    removed = parts.reduce((n, d) => n + d.removed, 0)
    diff = diffOf({ lines: parts.flatMap((d, k) => (k ? ['…', ...d.lines] : d.lines)) })
  } else if (name === 'Write') {
    const b = lines(s('content'))
    added = b.length
    diff = diffOf({ lines: b.map((l) => `+${l}`) })
  }
  const command = s('command') || s('pattern') || s('query') || s('url') || null
  const item: Extract<ConvItem, { kind: 'tool' }> = { kind: 'tool', id, at, name, what: describeTool(name, input), file, added, removed, command, status: 'running', output: null, diff }
  if (name === 'Task' || name === 'Agent') item.sub = { type: s('subagent_type') || 'general-purpose', prompt: s('prompt'), steps: 0, last: null }
  return item
}

function todoStatus(s: unknown): InsightTodo['status'] {
  return s === 'completed' || s === 'done' ? 'completed' : s === 'in_progress' || s === 'in-progress' || s === 'active' ? 'in_progress' : 'pending'
}

type Block = { type?: string; name?: string; id?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; text?: string; thinking?: string; is_error?: boolean }

/** A user message's text as you typed it: a slash command's name, not its wrapping tags; Claude Code's own notes left out. */
function userText(raw: string): string | null {
  const cmd = raw.match(/<command-name>([^<]+)<\/command-name>/)
  if (cmd) {
    const args = raw.match(/<command-args>([^<]*)<\/command-args>/)?.[1]?.trim()
    return `${cmd[1].trim()}${args ? ` ${args}` : ''}`
  }
  // What the editor added (the file open, the selection) and reminders go; a paste's wrapper too, not the paste.
  const t = raw
    .replace(/<(ide_[\w-]+|system-reminder)\b[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<\/?pasted_content\b[^>]*>/g, '')
    .trim()
  if (!t || t.startsWith('Caveat:') || t.startsWith('[Request interrupted')) return null
  // (Claude Code's own: a command's output, a background task's note, a message from another agent - one element, all of it.)
  if (/^<([\w-]+)[^>]*>[\s\S]*<\/\1>$/.test(t) || /^<(local-command|command-|task-notification|bash-|agent-message)/.test(t)) return null
  return t
}

/** AskUserQuestion's questions, as they're shown (anything malformed left out). */
export function questionsOf(input: Record<string, unknown>): AgentQuestion[] {
  const qs = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : []
  return qs
    .filter((q) => q && typeof q.question === 'string')
    .map((q) => ({
      question: String(q.question),
      header: String(q.header ?? ''),
      multiSelect: !!q.multiSelect,
      options: (Array.isArray(q.options) ? (q.options as Record<string, unknown>[]) : []).map((o) => ({ label: String(o.label ?? ''), description: String(o.description ?? '') })).filter((o) => o.label)
    }))
}

/** A subagent's own step (a sidechain line): counted on the subagent's entry - its latest tool call shown. */
function sideStep(p: Parsed, line: Record<string, unknown>): void {
  if (line.type !== 'assistant') return
  const msg = line.message as { content?: unknown } | undefined
  const uses = ((Array.isArray(msg?.content) ? msg.content : []) as Block[]).filter((b) => b.type === 'tool_use' && b.name)
  if (!uses.length) return
  const sub = [...p.tools.values()].reverse().find((t) => t.sub)
  if (!sub?.sub) return
  sub.sub.steps += uses.length
  const b = uses[uses.length - 1]
  sub.sub.last = describeTool(b.name!, b.input ?? {})
}

/** One line of a Claude Code transcript. */
export function claudeLine(p: Parsed, line: Record<string, unknown>): void {
  if (line.isSidechain) return sideStep(p, line)
  if (line.isMeta) return
  const at = Date.parse(String(line.timestamp ?? '')) || 0
  if (line.type === 'system' && line.subtype === 'compact_boundary') return push(p, { kind: 'compact', id: `c${p.seq++}`, at, summary: null })
  // A message you sent while it worked: Claude Code hands it over mid-turn, logged as a queued command
  // (not a user message) - its text, or its blocks with images.
  const att = line.attachment as { type?: string; commandMode?: string; prompt?: unknown } | undefined
  if (att?.type === 'queued_command') {
    if (att.commandMode && att.commandMode !== 'prompt') return
    const blocks = Array.isArray(att.prompt) ? (att.prompt as Block[]) : []
    const text =
      typeof att.prompt === 'string'
        ? userText(att.prompt)
        : blocks
            .filter((b) => b.type === 'text')
            .map((b) => userText(b.text ?? ''))
            .filter(Boolean)
            .join('\n') || null
    const images = blocks.filter((b) => b.type === 'image').length
    if (text || images) push(p, { kind: 'user', id: `u${p.seq++}`, at, text: text ?? '', images })
    return
  }
  const msg = line.message as { id?: string; content?: unknown } | undefined
  if (!msg) return
  if (line.type === 'user') {
    if (line.isCompactSummary) {
      // The summary it kept: on the compaction it came from.
      const c = [...p.items].reverse().find((i): i is Extract<ConvItem, { kind: 'compact' }> => i.kind === 'compact')
      const text = textOf(msg.content).trim()
      if (c && text && !c.summary) c.summary = cut(text, 20_000)
      return
    }
    // You stopped it (Esc): a quiet line where it happened.
    if (/^\[Request interrupted by user/.test(textOf(msg.content).trim())) {
      push(p, { kind: 'note', id: `n${p.seq++}`, at, tone: 'interrupt', text: /for tool use/.test(textOf(msg.content)) ? 'You stopped it while it was using a tool' : 'You stopped it' })
      return
    }
    if (typeof msg.content === 'string') {
      // A slash command you ran: its own entry - and what it said back, on it.
      if (/<command-name>/.test(msg.content)) {
        const cmd = userText(msg.content)
        if (cmd) push(p, { kind: 'command', id: `k${p.seq++}`, at, text: cmd, output: null })
        return
      }
      const out = /^\s*<local-command-stdout>([\s\S]*)<\/local-command-stdout>\s*$/.exec(msg.content)
      if (out) {
        const last = p.items[p.items.length - 1]
        // eslint-disable-next-line no-control-regex
        const said = out[1].replace(/\x1b\[[0-9;]*m/g, '').replace(/`/g, '').trim()
        if (last?.kind === 'command' && last.output === null && said) last.output = cut(said, 300)
        return
      }
      const text = userText(msg.content)
      if (text) push(p, { kind: 'user', id: `u${p.seq++}`, at, text, images: 0 })
      return
    }
    const blocks = (Array.isArray(msg.content) ? msg.content : []) as Block[]
    const texts: string[] = []
    let images = 0
    for (const b of blocks) {
      if (b.type === 'tool_result' && b.tool_use_id) {
        const tool = p.tools.get(b.tool_use_id)
        if (!tool) continue
        p.tools.delete(b.tool_use_id)
        tool.status = b.is_error ? 'error' : 'ok'
        const out = textOf(b.content).trim()
        tool.output = out ? cut(out) : null
      } else if (b.type === 'text' && b.text) {
        const t = userText(b.text)
        if (t) texts.push(t)
      } else if (b.type === 'image') images++
    }
    if (texts.length || images) push(p, { kind: 'user', id: `u${p.seq++}`, at, text: texts.join('\n'), images })
    return
  }
  if (line.type !== 'assistant') return
  // The API failed (rate limit, overloaded, a bad request…): Claude Code logs it as its answer.
  if (line.isApiErrorMessage) {
    const text = textOf(msg.content).trim()
    if (text) push(p, { kind: 'note', id: `n${p.seq++}`, at, tone: 'error', text: cut(text, 600) })
    return
  }
  for (const b of (Array.isArray(msg.content) ? msg.content : []) as Block[]) {
    if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) {
      const last = p.items[p.items.length - 1]
      if (last?.kind === 'thinking' && msg.id && (last.id === `h${msg.id}` || last.id.startsWith(`h${msg.id}.`))) last.text += `\n\n${b.thinking.trim()}`
      else push(p, { kind: 'thinking', id: uniqueId(p, `h${msg.id ?? p.seq++}`), at, text: b.thinking.trim() })
    } else if (b.type === 'text' && b.text?.trim()) {
      // A message's blocks come as separate lines: text right after text is one answer.
      const last = p.items[p.items.length - 1]
      if (last?.kind === 'assistant' && msg.id && (last.id === `a${msg.id}` || last.id.startsWith(`a${msg.id}.`))) last.text += `\n\n${b.text.trim()}`
      else push(p, { kind: 'assistant', id: uniqueId(p, `a${msg.id ?? p.seq++}`), at, text: b.text.trim() })
    } else if (b.type === 'tool_use' && b.name) {
      const input = b.input ?? {}
      if (b.name === 'TodoWrite' && Array.isArray(input.todos)) {
        push(p, { kind: 'todos', id: `t${b.id ?? p.seq++}`, at, todos: (input.todos as { content?: string; activeForm?: string; status?: string }[]).map((t) => ({ text: String(t.content ?? t.activeForm ?? ''), status: todoStatus(t.status) })) })
        continue
      }
      if (b.name === 'ExitPlanMode' && typeof input.plan === 'string') {
        push(p, { kind: 'plan', id: `p${b.id ?? p.seq++}`, at, text: input.plan })
        continue
      }
      const item = toolItem(b.id ?? `x${p.seq++}`, at, b.name, input)
      if (b.name === 'AskUserQuestion') item.questions = questionsOf(input)
      if (b.id) p.tools.set(b.id, item)
      push(p, item)
    }
  }
}

/** "*** Update File: a.ts" … "+x" "-y" - Codex's apply_patch, as an entry. */
function patchItem(id: string, at: number, patch: string): Extract<ConvItem, { kind: 'tool' }> {
  const files = [...patch.matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)].map((m) => m[1].trim())
  const body = lines(patch).filter((l) => /^[+-]/.test(l) && !l.startsWith('+++') && !l.startsWith('---'))
  const added = body.filter((l) => l.startsWith('+')).length
  const removed = body.length - added
  const file = files[0] ?? null
  return {
    kind: 'tool',
    id,
    at,
    name: 'apply_patch',
    what: files.length > 1 ? `Editing ${files.length} files` : `Editing ${file ? basename(file) : 'files'}`,
    file,
    added,
    removed,
    command: null,
    status: 'running',
    output: null,
    diff: body.length ? (body.length > DIFF_MAX ? `${body.slice(0, DIFF_MAX).join('\n')}\n… ${body.length - DIFF_MAX} more lines` : body.join('\n')) : null
  }
}

/** One line of a Codex rollout log. */
export function codexLine(p: Parsed, line: Record<string, unknown>): void {
  const pl = (line.payload ?? {}) as Record<string, unknown>
  const at = Date.parse(String(line.timestamp ?? '')) || 0
  // Its events: a turn you stopped, an error.
  if (line.type === 'event_msg') {
    if (pl.type === 'turn_aborted') push(p, { kind: 'note', id: `n${p.seq++}`, at, tone: 'interrupt', text: 'You stopped it' })
    else if (pl.type === 'error' && typeof pl.message === 'string') push(p, { kind: 'note', id: `n${p.seq++}`, at, tone: 'error', text: cut(pl.message, 600) })
    return
  }
  if (line.type !== 'response_item') return
  // Its reasoning (the summary it gives of it).
  if (pl.type === 'reasoning') {
    const text = (Array.isArray(pl.summary) ? (pl.summary as { text?: string }[]) : [])
      .map((s) => (typeof s?.text === 'string' ? s.text.trim() : ''))
      .filter(Boolean)
      .join('\n\n')
    if (text) push(p, { kind: 'thinking', id: `h${p.seq++}`, at, text })
    return
  }
  if (pl.type === 'message') {
    const text = textOf(pl.content).trim()
    if (pl.role === 'user') {
      const t = userText(text)
      if (t) push(p, { kind: 'user', id: `u${p.seq++}`, at, text: t, images: 0 })
    } else if (pl.role === 'assistant' && text) push(p, { kind: 'assistant', id: `a${p.seq++}`, at, text })
    return
  }
  const callId = String(pl.call_id ?? pl.id ?? `x${p.seq++}`)
  if (pl.type === 'function_call' || pl.type === 'custom_tool_call' || pl.type === 'local_shell_call') {
    const name = String(pl.name ?? (pl.type === 'local_shell_call' ? 'shell' : 'tool'))
    let args: Record<string, unknown> = {}
    const raw = typeof pl.arguments === 'string' ? pl.arguments : typeof pl.input === 'string' ? pl.input : null
    if (raw) {
      try {
        args = JSON.parse(raw)
      } catch {
        args = { input: raw }
      }
    } else if (pl.action && typeof pl.action === 'object') args = pl.action as Record<string, unknown>
    if (name === 'update_plan' && Array.isArray(args.plan)) {
      push(p, { kind: 'todos', id: `t${callId}`, at, todos: (args.plan as { step?: string; status?: string }[]).map((s) => ({ text: String(s.step ?? ''), status: todoStatus(s.status) })) })
      return
    }
    let item: Extract<ConvItem, { kind: 'tool' }>
    if (name === 'apply_patch') item = patchItem(callId, at, String(args.input ?? args.patch ?? raw ?? ''))
    else if (name === 'shell' || name === 'exec_command' || name === 'container.exec') {
      const cmd = Array.isArray(args.command) ? (args.command as string[]).join(' ').replace(/^(bash|sh|powershell(\.exe)?|pwsh) (-lc|-c|-Command) /i, '') : String(args.command ?? args.cmd ?? '')
      item = toolItem(callId, at, 'Bash', { command: cmd })
    } else item = toolItem(callId, at, name, args)
    p.tools.set(callId, item)
    push(p, item)
    return
  }
  if (pl.type === 'function_call_output' || pl.type === 'custom_tool_call_output') {
    const tool = p.tools.get(callId)
    if (!tool) return
    p.tools.delete(callId)
    let out = typeof pl.output === 'string' ? pl.output : textOf((pl.output as { content?: unknown } | undefined)?.content)
    let failed = false
    try {
      const j = JSON.parse(out) as { output?: string; metadata?: { exit_code?: number } }
      if (typeof j.output === 'string') out = j.output
      failed = !!j.metadata?.exit_code
    } catch {
      // (Plain text.)
    }
    tool.status = failed ? 'error' : 'ok'
    tool.output = out.trim() ? cut(out.trim()) : null
  }
}

/** Parses what was added to the log (up to `size`) since the last read. */
async function feed(p: Parsed, path: string, size: number): Promise<void> {
  if (size <= p.offset) return
  const f = await fs.open(path, 'r')
  try {
    const buf = Buffer.alloc(size - p.offset)
    await f.read(buf, 0, buf.length, p.offset)
    p.offset = size
    const all = (p.rest + buf.toString('utf-8')).split('\n')
    p.rest = all.pop() ?? ''
    for (const text of all) {
      if (!text.trim()) continue
      let line: Record<string, unknown>
      try {
        line = JSON.parse(text)
      } catch {
        continue
      }
      if (p.kind === 'claude') claudeLine(p, line)
      else codexLine(p, line)
    }
  } finally {
    await f.close()
  }
}

/**
 * One read of a log at a time (per log): two at once would parse the same state together - and the
 * second's bytes could land before the first's, a line cut in two failing to parse and lost for good.
 */
const queues = new Map<string, Promise<unknown>>()
function oneAtATime<T>(key: string, run: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve()
  const next = prev.then(run, run)
  const tail = next.catch(() => {})
  queues.set(key, tail)
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key)
  })
  return next
}

// ── Subagents ───────────────────────────────────────────────────────
// Claude Code writes each subagent's steps to a log of its own - <session>/subagents/agent-<id>.jsonl -
// next to a .meta.json naming the tool call that started it ("toolUseId"), how ("requestShape":
// "foreground" waits for it) and, once it's done, "finished". Its main log says nothing while one works.

/** A subagent still writing within this long counts as at work (an older Claude Code never says "finished"). */
const SUB_FRESH = 5 * 60_000

interface SubLog {
  toolUseId: string
  background: boolean
  finished: boolean
  mtime: number
  offset: number
  rest: string
  steps: number
  last: string | null
}
const subLogs = new Map<string, SubLog>()

/** The subagents of a session (by the tool call that started each): their steps so far, read on from where it was. */
export async function subagentsOf(transcript: string): Promise<SubLog[]> {
  const dir = `${transcript.replace(/\.jsonl$/, '')}/subagents`
  const names = await fs.readdir(dir).catch(() => [] as string[])
  const out: SubLog[] = []
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue
    const path = `${dir}/${name}`
    let s = subLogs.get(path)
    if (!s?.finished) {
      const meta = await fs
        .readFile(path.replace(/\.jsonl$/, '.meta.json'), 'utf-8')
        .then((t) => JSON.parse(t) as { toolUseId?: string; requestShape?: string; finished?: boolean })
        .catch(() => null)
      if (!meta?.toolUseId) continue
      const st = await fs.stat(path).catch(() => null)
      if (!st) continue
      if (!s) subLogs.set(path, (s = { toolUseId: meta.toolUseId, background: meta.requestShape !== undefined && meta.requestShape !== 'foreground', finished: false, mtime: 0, offset: 0, rest: '', steps: 0, last: null }))
      s.finished = meta.finished === true
      s.mtime = st.mtimeMs
      if (st.size > s.offset) await subFeed(s, path, st.size)
    }
    out.push(s)
  }
  return out
}

async function subFeed(s: SubLog, path: string, size: number): Promise<void> {
  const f = await fs.open(path, 'r')
  try {
    const buf = Buffer.alloc(size - s.offset)
    await f.read(buf, 0, buf.length, s.offset)
    s.offset = size
    const all = (s.rest + buf.toString('utf-8')).split('\n')
    s.rest = all.pop() ?? ''
    for (const text of all) {
      if (!text.includes('"tool_use"')) continue
      try {
        const line = JSON.parse(text) as { type?: string; message?: { content?: unknown } }
        if (line.type !== 'assistant') continue
        const uses = ((Array.isArray(line.message?.content) ? line.message.content : []) as Block[]).filter((b) => b.type === 'tool_use' && b.name)
        if (!uses.length) continue
        s.steps += uses.length
        const b = uses[uses.length - 1]
        s.last = describeTool(b.name!, b.input ?? {})
      } catch {
        // (A line still being written.)
      }
    }
  } finally {
    await f.close()
  }
}

/** Still at work: not finished, and written to lately. */
export const subWorking = (s: SubLog, now = Date.now()): boolean => !s.finished && now - s.mtime < SUB_FRESH

/** The subagents started in the background that are still at work (the main agent's turn may be over). */
export async function backgroundSubagents(transcript: string): Promise<SubLog[]> {
  return (await subagentsOf(transcript)).filter((s) => s.background && subWorking(s))
}

/** Each subagent entry, with what its own log says: steps, the last of them, whether it's still at work. */
async function withSubagents(transcript: string, items: ConvItem[]): Promise<void> {
  if (!items.some((i) => i.kind === 'tool' && i.sub)) return
  const subs = new Map((await subagentsOf(transcript)).map((s) => [s.toolUseId, s]))
  for (const i of items) {
    if (i.kind !== 'tool' || !i.sub) continue
    const s = subs.get(i.id)
    if (!s) continue
    i.sub.steps = Math.max(i.sub.steps, s.steps)
    i.sub.last = s.last ?? i.sub.last
    i.sub.background = s.background
    i.sub.working = i.status === 'running' || (s.background && subWorking(s))
  }
}

/** Parses what was added to the log since the last read. */
export function readConversation(path: string, kind: Parsed['kind']): Promise<Conversation | null> {
  return oneAtATime(`conv:${path}`, async () => {
    let p = cache.get(path)
    const st = await fs.stat(path).catch(() => null)
    if (!st) return null
    if (!p || p.kind !== kind || st.size < p.offset) p = fresh(kind)
    await feed(p, path, st.size)
    cache.set(path, p)
    // (A copy: the parser keeps changing its own - nested parts too, a subagent's steps.)
    const items = structuredClone(p.items.slice(-KEEP))
    if (kind === 'claude') await withSubagents(path, items).catch(() => {})
    return { kind: p.kind, items, total: p.total }
  })
}

/** The whole log, every entry kept: read when earlier entries are asked for (the last one asked, read on from where it was). */
let whole: { path: string; parsed: Parsed } | null = null

/**
 * Entries before the ones the view has: those from `from - count` up to `from` (indexes into all of
 * them, oldest 0). Read again from the start the first time (a long log takes a moment), then on.
 */
export function readEarlier(path: string, kind: Parsed['kind'], from: number, count: number): Promise<ConvItem[]> {
  return oneAtATime('whole', async () => {
    const st = await fs.stat(path).catch(() => null)
    if (!st) return []
    if (!whole || whole.path !== path || whole.parsed.kind !== kind || st.size < whole.parsed.offset) whole = { path, parsed: { ...fresh(kind), noTrim: true } }
    await feed(whole.parsed, path, st.size)
    const end = Math.max(0, Math.min(from, whole.parsed.items.length))
    return structuredClone(whole.parsed.items.slice(Math.max(0, end - count), end))
  })
}

/** What a search looks through: what was said, plans, and the tools' commands (not their output). */
export interface IndexEntry {
  id: string
  at: number
  kind: 'user' | 'assistant' | 'plan' | 'tool'
  text: string
}

const indexes = new Map<string, { parsed: Parsed; entries: IndexEntry[] }>()

function entryOf(i: ConvItem): IndexEntry | null {
  if (i.kind === 'user' || i.kind === 'assistant' || i.kind === 'plan') return i.text.trim() ? { id: i.id, at: i.at, kind: i.kind, text: i.text } : null
  if (i.kind === 'tool') return { id: i.id, at: i.at, kind: 'tool', text: i.command && !i.what.includes(i.command) ? `${i.what}: ${i.command}` : i.what }
  return null
}

/**
 * Every entry of a conversation, as text to search - all of it, from the start (the view keeps only the
 * last few hundred). Kept small: the text, not the tools' output; and read on from where it was.
 */
export function conversationIndex(path: string, kind: Parsed['kind']): Promise<IndexEntry[]> {
  return oneAtATime(`index:${path}`, () => indexOf(path, kind))
}

async function indexOf(path: string, kind: Parsed['kind']): Promise<IndexEntry[]> {
  const st = await fs.stat(path).catch(() => null)
  if (!st) return []
  let ix = indexes.get(path)
  if (!ix || ix.parsed.kind !== kind || st.size < ix.parsed.offset) ix = { parsed: { ...fresh(kind), noTrim: true }, entries: [] }
  await feed(ix.parsed, path, st.size)
  indexes.set(path, ix)
  // All but the newest (an answer can still grow), which is read again next time.
  const p = ix.parsed
  for (const i of p.items.splice(0, Math.max(0, p.items.length - 1))) {
    const e = entryOf(i)
    if (e) ix.entries.push(e)
  }
  const last = p.items[0] ? entryOf(p.items[0]) : null
  return last ? [...ix.entries, last] : ix.entries
}

/** The entries that have every word (any case), newest first, each with a snippet around the first word. */
export function searchEntries(entries: IndexEntry[], query: string): { entry: IndexEntry; snippet: string }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: { entry: IndexEntry; snippet: string }[] = []
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]
    const low = e.text.toLowerCase()
    if (!words.every((w) => low.includes(w))) continue
    out.push({ entry: e, snippet: snippetOf(e.text, low.indexOf(words[0])) })
  }
  return out
}

function snippetOf(text: string, at: number): string {
  const from = Math.max(0, at - 70)
  const to = Math.min(text.length, at + 170)
  const s = text.slice(from, to).replace(/\s+/g, ' ').trim()
  return `${from > 0 ? '…' : ''}${s}${to < text.length ? '…' : ''}`
}

/** For tests: a parser state to feed lines to. */
export function newConversation(kind: Parsed['kind']): Parsed {
  return fresh(kind)
}
