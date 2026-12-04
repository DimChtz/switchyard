import { promises as fs } from 'fs'
import type { AgentInsight, InsightTodo } from '@shared/types'

/**
 * What an agent's session log says about where it is - for Claude Code (its transcript) and Codex (its
 * rollout log): its to-do list or plan steps, the plan it proposed, how full its context window is, and
 * the artifacts it published (Claude's claude.ai pages). Logs only grow, so each read parses just what
 * was added since the last one.
 */

interface Parsed {
  kind: 'claude' | 'codex'
  offset: number
  /** An unfinished last line, kept for the next read. */
  rest: string
  todos: InsightTodo[] | null
  plan: { text: string; at: number } | null
  context: { used: number; window: number | null; model: string | null } | null
  model: string | null
  artifacts: Map<string, { url: string; title: string; at: number }>
  /** Artifact calls waiting for their result (tool_use id → title). */
  pending: Map<string, { title: string; at: number }>
  /** Claude Code's task tools: id → task (TaskCreate / TaskUpdate). */
  tasks: Map<string, InsightTodo>
}

const cache = new Map<string, Parsed>()
const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+/g

/** Claude's context window for a model: 200k, or 1M for the long-context variants (or once more is in use). */
export function claudeWindow(model: string | null, used: number): number {
  if (model && /\[1m\]|-1m\b/i.test(model)) return 1_000_000
  return used > 200_000 ? 1_000_000 : 200_000
}

function todoStatus(s: unknown): InsightTodo['status'] {
  return s === 'completed' || s === 'done' ? 'completed' : s === 'in_progress' || s === 'in-progress' || s === 'active' ? 'in_progress' : 'pending'
}

function textOf(c: unknown): string {
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map((b) => (typeof b === 'string' ? b : typeof b?.text === 'string' ? b.text : '')).join('\n')
  return ''
}

function fresh(kind: Parsed['kind']): Parsed {
  return { kind, offset: 0, rest: '', todos: null, plan: null, context: null, model: null, artifacts: new Map(), pending: new Map(), tasks: new Map() }
}

function addArtifacts(p: Parsed, text: string, title: string, at: number): void {
  for (const url of text.match(ARTIFACT_URL) ?? []) {
    const had = p.artifacts.get(url)
    // (Published again: the latest title, first seen time kept for order.)
    p.artifacts.set(url, { url, title: title || had?.title || 'Artifact', at: had?.at ?? at })
  }
}

type Block = { type?: string; name?: string; id?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; text?: string }

/** One line of a Claude Code transcript. */
export function claudeLine(p: Parsed, line: Record<string, unknown>): void {
  const at = Date.parse(String(line.timestamp ?? '')) || 0
  const msg = line.message as { model?: string; content?: unknown; usage?: Record<string, number> } | undefined
  // Compacted: the context starts over.
  if (line.type === 'system' && line.subtype === 'compact_boundary') p.context = p.context ? { ...p.context, used: 0 } : null
  if (!msg) return
  if (line.type === 'assistant') {
    if (msg.model && !msg.model.startsWith('<')) p.model = msg.model
    const u = msg.usage
    if (u) {
      const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0)
      if (used > 0) p.context = { used, window: claudeWindow(p.model, used), model: p.model }
    }
    for (const b of (Array.isArray(msg.content) ? msg.content : []) as Block[]) {
      if (b.type !== 'tool_use' || !b.name) continue
      const input = b.input ?? {}
      if (b.name === 'TodoWrite' && Array.isArray(input.todos)) {
        p.todos = (input.todos as { content?: string; activeForm?: string; status?: string }[]).map((t) => ({ text: String(t.content ?? t.activeForm ?? ''), status: todoStatus(t.status) }))
      } else if (b.name === 'TaskCreate') {
        p.pending.set(`task:${b.id}`, { title: String(input.subject ?? input.title ?? input.description ?? ''), at })
      } else if (b.name === 'TaskUpdate' && input.taskId != null) {
        const t = p.tasks.get(String(input.taskId))
        if (t) p.tasks.set(String(input.taskId), { text: String(input.subject ?? t.text), status: input.status ? todoStatus(input.status) : t.status })
      } else if (b.name === 'ExitPlanMode' && typeof input.plan === 'string') {
        p.plan = { text: input.plan, at }
      } else if (/(^|__)artifact$/i.test(b.name) && b.id) {
        const title = String(input.title ?? (typeof input.file_path === 'string' ? input.file_path.split(/[\\/]/).pop() : '') ?? '')
        p.pending.set(b.id, { title, at })
        if (typeof input.url === 'string') addArtifacts(p, input.url, title, at)
      }
    }
  } else if (line.type === 'user' && Array.isArray(msg.content)) {
    for (const b of msg.content as Block[]) {
      if (b.type !== 'tool_result' || !b.tool_use_id) continue
      const text = textOf(b.content)
      const art = p.pending.get(b.tool_use_id)
      if (art) {
        p.pending.delete(b.tool_use_id)
        addArtifacts(p, text, art.title, art.at)
      }
      const task = p.pending.get(`task:${b.tool_use_id}`)
      if (task) {
        p.pending.delete(`task:${b.tool_use_id}`)
        const id = text.match(/#?(\d+)/)?.[1]
        if (id) p.tasks.set(id, { text: task.title, status: 'pending' })
      }
    }
  }
}

/** One line of a Codex rollout log. */
export function codexLine(p: Parsed, line: Record<string, unknown>): void {
  const pl = (line.payload ?? {}) as Record<string, unknown>
  const at = Date.parse(String(line.timestamp ?? '')) || 0
  if (line.type === 'turn_context' && typeof pl.model === 'string') p.model = pl.model
  if (pl.type === 'token_count' && pl.info && typeof pl.info === 'object') {
    const info = pl.info as { last_token_usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number }; model_context_window?: number }
    const last = info.last_token_usage
    const used = last ? (last.total_tokens ?? (last.input_tokens ?? 0) + (last.output_tokens ?? 0)) : 0
    if (used > 0) p.context = { used, window: info.model_context_window ?? null, model: p.model }
  }
  // Its plan tool: the steps, each pending / in progress / completed.
  if (pl.type === 'function_call' && pl.name === 'update_plan' && typeof pl.arguments === 'string') {
    try {
      const args = JSON.parse(pl.arguments) as { plan?: { step?: string; status?: string }[]; explanation?: string }
      if (Array.isArray(args.plan)) p.todos = args.plan.map((s) => ({ text: String(s.step ?? ''), status: todoStatus(s.status) }))
    } catch {
      // (Not JSON: skipped.)
    }
  }
  if (pl.type === 'message' && pl.role === 'assistant') addArtifacts(p, textOf(pl.content), '', at)
}

/** Parses what was added to the log since the last read. */
export async function readInsight(path: string, kind: Parsed['kind']): Promise<AgentInsight | null> {
  let p = cache.get(path)
  const st = await fs.stat(path).catch(() => null)
  if (!st) return null
  // A different log at the path, or it shrank: from the start.
  if (!p || p.kind !== kind || st.size < p.offset) p = fresh(kind)
  if (st.size > p.offset) {
    const f = await fs.open(path, 'r')
    try {
      const buf = Buffer.alloc(st.size - p.offset)
      await f.read(buf, 0, buf.length, p.offset)
      p.offset = st.size
      const lines = (p.rest + buf.toString('utf-8')).split('\n')
      p.rest = lines.pop() ?? ''
      for (const text of lines) {
        if (!text.trim()) continue
        let line: Record<string, unknown>
        try {
          line = JSON.parse(text)
        } catch {
          continue
        }
        if (kind === 'claude') claudeLine(p, line)
        else codexLine(p, line)
      }
    } finally {
      await f.close()
    }
  }
  cache.set(path, p)
  return snapshot(p)
}

export function snapshot(p: Parsed): AgentInsight {
  const todos = p.todos ?? (p.tasks.size ? [...p.tasks.values()] : null)
  return {
    kind: p.kind,
    todos: todos?.filter((t) => t.text) ?? null,
    plan: p.plan,
    context: p.context,
    artifacts: [...p.artifacts.values()].sort((a, b) => a.at - b.at)
  }
}

/** For tests: a parser state to feed lines to. */
export function newParsed(kind: Parsed['kind']): Parsed {
  return fresh(kind)
}
