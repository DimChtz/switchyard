import * as store from './store'
import { readInsight } from './agentInsight'
import { conversationIndex, readConversation, readEarlier, searchEntries } from './conversation'
import { codexSessionsIn } from './codexUsage'
import type { AgentInsight, ConvHit, ConvItem, Conversation, Task } from '@shared/types'

/** A Codex task's log, found once a minute (finding it reads the day folders). */
const codexLogs = new Map<string, { path: string | null; at: number }>()

async function codexLog(taskId: string, folder: string, since: number): Promise<string | null> {
  const had = codexLogs.get(taskId)
  if (had && Date.now() - had.at < 60_000) return had.path
  const sessions = await codexSessionsIn(folder, since).catch(() => [])
  // The newest (rollout-<date>T<time>-… names sort by when they started).
  const name = (p: string): string => p.split(/[\\/]/).pop() ?? ''
  const path = sessions.map((x) => x.path).sort((a, b) => name(b).localeCompare(name(a)))[0] ?? null
  codexLogs.set(taskId, { path, at: Date.now() })
  return path
}

/** The task's agent's insight - Claude Code from its transcript, Codex from its rollout log; null for the others. */
export async function insightFor(taskId: string): Promise<AgentInsight | null> {
  const task = store.getTasks().find((t) => t.id === taskId)
  if (!task) return null
  if (task.agentKind === 'claude' && task.session?.transcript) return readInsight(task.session.transcript, 'claude')
  if (task.agentKind === 'codex' && task.worktreePath) {
    const path = await codexLog(taskId, task.worktreePath, (task.startedAt ?? task.createdAt) - 60_000)
    return path ? readInsight(path, 'codex') : null
  }
  return null
}

/** Where a task's agent keeps its conversation: Claude Code's transcript, Codex's rollout log. */
async function logOf(task: Task): Promise<{ path: string; kind: 'claude' | 'codex' } | null> {
  if (task.agentKind === 'claude' && task.session?.transcript) return { path: task.session.transcript, kind: 'claude' }
  if (task.agentKind === 'codex' && task.worktreePath) {
    const path = await codexLog(task.id, task.worktreePath, (task.startedAt ?? task.createdAt) - 60_000)
    return path ? { path, kind: 'codex' } : null
  }
  return null
}

/** The task's agent's conversation - Claude Code from its transcript, Codex from its rollout log; null for the others. */
export async function conversationFor(taskId: string): Promise<Conversation | null> {
  const task = store.getTasks().find((t) => t.id === taskId)
  const log = task ? await logOf(task) : null
  return log ? readConversation(log.path, log.kind) : null
}

/** Entries of the task's conversation before index `from` (the view's "Load earlier"). */
export async function conversationEarlierFor(taskId: string, from: number, count: number): Promise<ConvItem[]> {
  const task = store.getTasks().find((t) => t.id === taskId)
  const log = task ? await logOf(task) : null
  return log ? readEarlier(log.path, log.kind, from, Math.min(Math.max(1, count), 5000)) : []
}

/** At most this many hits from one task, and in all. */
const PER_TASK = 4
const MAX_HITS = 120

/**
 * Every task's conversation (archived ones too) searched for all of the words: what you said, what the
 * agent answered, its plans and the commands it ran. Newest first; a few hits per task.
 */
export async function searchConversations(query: string): Promise<ConvHit[]> {
  if (!query.trim()) return []
  const hits: ConvHit[] = []
  for (const task of store.getTasks()) {
    const log = await logOf(task).catch(() => null)
    if (!log) continue
    const found = searchEntries(await conversationIndex(log.path, log.kind).catch(() => []), query)
    found.slice(0, PER_TASK).forEach(({ entry, snippet }, i) =>
      hits.push({ taskId: task.id, itemId: entry.id, at: entry.at, kind: entry.kind, snippet, more: i === 0 ? Math.max(0, found.length - PER_TASK) : 0 })
    )
  }
  return hits.sort((a, b) => b.at - a.at).slice(0, MAX_HITS)
}
