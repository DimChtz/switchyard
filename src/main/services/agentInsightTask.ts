import * as store from './store'
import { readInsight } from './agentInsight'
import { readConversation } from './conversation'
import { codexSessionsIn } from './codexUsage'
import type { AgentInsight, Conversation } from '@shared/types'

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

/** The task's agent's conversation - Claude Code from its transcript, Codex from its rollout log; null for the others. */
export async function conversationFor(taskId: string): Promise<Conversation | null> {
  const task = store.getTasks().find((t) => t.id === taskId)
  if (!task) return null
  if (task.agentKind === 'claude' && task.session?.transcript) return readConversation(task.session.transcript, 'claude')
  if (task.agentKind === 'codex' && task.worktreePath) {
    const path = await codexLog(taskId, task.worktreePath, (task.startedAt ?? task.createdAt) - 60_000)
    return path ? readConversation(path, 'codex') : null
  }
  return null
}
