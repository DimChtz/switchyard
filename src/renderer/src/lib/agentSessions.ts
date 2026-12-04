import type { AppState, Action } from '../store/types'
import type { Task } from '@shared/types'
import { AGENTS, branchFor } from '@shared/constants'
import { pickUpMessage, projectEnv, runCommandSession, setupSessionId, startAgent } from './agentControl'
import { prefsFor } from './projectPrefs'
import { nextTaskKey } from './derive'
import { isMulti } from './multiRepo'
import { prepareWorktree } from './worktreePrep'
import { errText } from './errors'
import { every } from './ticker'
import { openToSide } from './taskSplit'

type Dispatch = (a: Action) => void
type GetState = () => AppState

const agentName = (t: Task): string => AGENTS.find((a) => a.kind === t.agentKind)?.short ?? 'the agent'

// --- context nearly full -------------------------------------------------------------------------

/** Has the agent compact its conversation now (Claude Code's and Codex's /compact), before it happens on its own mid-step. */
export function compactNow(task: Task, dispatch: Dispatch): void {
  dispatch({ type: 'MESSAGE_AGENT', taskId: task.id, text: '/compact', toast: `Asked ${agentName(task)} to compact its context.` })
}

const handingOff = new Set<string>()
export const isHandingOff = (taskId: string): boolean => handingOff.has(taskId)

/** What the agent is asked for: a handoff for whoever continues, in the file. */
export function handoffRequest(file: string): string {
  return [
    `Your context window is nearly full, so a fresh session will continue this task. Write a handoff for it to ${file} (Markdown):`,
    '- the goal, and what "done" means for it',
    "- what's done so far, and what's left - in order",
    '- the decisions made and why, and what was tried and dropped',
    '- the files that matter, and anything surprising about the code',
    'Keep it under 150 lines. Write only that file, then stop - the fresh session takes it from there.'
  ].join('\n')
}

/** The fresh session's first message: the task, the work so far, and the handoff to read first. */
export function handoffMessage(task: Task, project: { defaultBranch?: string | null }, file: string): string {
  return `${pickUpMessage(task, { defaultBranch: project.defaultBranch ?? undefined })}\n\nThe previous session wrote a handoff for you before its context filled up: read ${file} first.`
}

/**
 * A fresh session from a handoff: the agent writes one (in a file git doesn't see), and once it has and
 * its turn is over, a new session of it starts on the task, told to read the handoff first.
 */
export async function handOff(taskId: string, getState: GetState, dispatch: Dispatch): Promise<void> {
  if (handingOff.has(taskId)) return dispatch({ type: 'TOAST', text: 'Already waiting for its handoff.' })
  const task = getState().tasks.find((t) => t.id === taskId)
  if (!task?.agentKind) return
  let file: string
  try {
    file = await window.api.agents.handoffFile(taskId)
  } catch (err) {
    return dispatch({ type: 'TOAST', text: `Could not start the handoff: ${errText(err)}` })
  }
  handingOff.add(taskId)
  dispatch({ type: 'MESSAGE_AGENT', taskId, text: handoffRequest(file), toast: `Asked ${agentName(task)} for a handoff - a fresh session starts once it's written.` })
  const since = Date.now()
  let checking = false
  const stop = every(3000, async () => {
    if (checking) return
    checking = true
    try {
      const cur = getState().tasks.find((t) => t.id === taskId)
      if (!cur || cur.col === 'done' || Date.now() - since > 20 * 60_000) {
        end()
        if (cur && cur.col !== 'done') dispatch({ type: 'TOAST', text: `${cur.key}: no handoff after 20 minutes - nothing was restarted.` })
        return
      }
      // Its turn over, and the file there.
      if (cur.st === 'working' || !(await window.api.agents.handoffReady(file))) return
      end()
      const s = getState()
      const project = s.projects.find((p) => p.id === cur.projectId)
      if (!project) return
      const fresh: Task = { ...cur, session: null, planFirst: false, firstMessage: handoffMessage(cur, project, file) }
      await startAgent(fresh, project, prefsFor(s, project.id), 'fresh')
      dispatch({ type: 'TOAST', text: `${cur.key}: a fresh ${agentName(cur)} session continues from the handoff.`, tone: 'done' })
    } catch (err) {
      end()
      dispatch({ type: 'TOAST', text: `The handoff failed: ${errText(err)}` })
    } finally {
      checking = false
    }
  })
  function end(): void {
    stop()
    handingOff.delete(taskId)
  }
}

// --- fork ----------------------------------------------------------------------------------------

/** Why a task can't be forked (null: it can). */
export function cantFork(task: Task): string | null {
  if (!task.worktreePath || !task.branch) return 'It has no worktree yet.'
  if (task.inPlace) return "It works in the project's own folder."
  if (isMulti(task)) return 'It works in several repositories.'
  if (!task.agentKind) return 'It has no agent.'
  return null
}

/** What the fork's agent is told first: where it is now, and what to try (when you said). */
export function forkMessage(from: Task, path: string, branch: string, instruction: string): string {
  const where = `This conversation was forked into a new worktree, ${path} (branch ${branch}), with a copy of all the work so far - the uncommitted changes too. From now on, work only there: ${from.worktreePath} belongs to the original task (${from.key}), which carries on separately.`
  return instruction.trim() ? `${where}\n\nIn this fork: ${instruction.trim()}` : `${where}\n\nWait for my next message before changing anything.`
}

/**
 * Forks a task: a new task on a new branch from where this one is (its worktree copied, uncommitted
 * changes too), whose agent continues the same conversation - Claude Code's forked (the original goes
 * on untouched); other agents start a session told to pick up from the work. Opens beside the original.
 */
export async function forkTask(taskId: string, opts: { title: string; instruction: string }, getState: GetState, dispatch: Dispatch): Promise<Task | null> {
  const s = getState()
  const from = s.tasks.find((t) => t.id === taskId)
  const project = from ? s.projects.find((p) => p.id === from.projectId) : undefined
  if (!from || !project?.repoPath) return null
  const why = cantFork(from)
  if (why) {
    dispatch({ type: 'TOAST', text: `Can't fork ${from.key}: ${why}` })
    return null
  }
  const key = nextTaskKey(s.tasks, project, s.keyHigh)
  const title = opts.title.trim() || `${from.title} (fork)`
  const prefs = prefsFor(s, project.id)
  const wanted = branchFor(prefs.branchPattern, title, key)
  dispatch({ type: 'TOAST', text: `Forking ${from.key}…` })
  try {
    const { path, branch } = await window.api.git.forkWorktree(project.repoPath, from.worktreePath!, wanted)
    const prep = await prepareWorktree(project, path)
    if (prep.error) dispatch({ type: 'TOAST', text: prep.error })
    // Claude Code: the conversation, copied where the fork's agent looks for it.
    const claude = from.agentKind === 'claude' && from.session?.id && from.session.transcript
    const session = claude ? { id: from.session!.id, transcript: await window.api.agents.forkSession(from.session!.transcript, path) } : null
    const now = Date.now()
    const task: Task = {
      id: key,
      key,
      projectId: project.id,
      title,
      desc: from.desc,
      col: 'progress',
      agentKind: from.agentKind,
      model: from.model ?? null,
      st: 'working',
      worktreeId: null,
      worktreePath: path,
      branch,
      baseBranch: from.baseBranch ?? null,
      buildsOn: from.buildsOn ?? null,
      ask: null,
      doneNote: null,
      firstMessage: from.firstMessage,
      criteria: from.criteria?.map((c) => ({ ...c, status: 'open' as const, note: null, image: null, by: null, at: undefined })),
      createdAt: now,
      startedAt: now,
      lastActivityAt: now,
      session,
      forkedFrom: from.id
    }
    dispatch({ type: 'ADD_TASK', task })
    const tell = forkMessage(from, path, branch, opts.instruction)
    if (session) await startAgent(task, project, prefs, 'resume', tell, { forkSession: true })
    else await startAgent({ ...task, firstMessage: `${pickUpMessage(task, project)}\n\n${tell}` }, project, prefs, 'fresh')
    // Its setup (dependencies…) in the background.
    if (project.setupCmd) {
      runCommandSession(setupSessionId(key), path, project.setupCmd, projectEnv(project), () => {})
        .then((code) => code !== 0 && dispatch({ type: 'TOAST', text: `${key}: setup failed (exit ${code}) - run it in a terminal.` }))
        .catch(() => {})
    }
    // Beside the original when it's open; on its own otherwise.
    if (!openToSide(getState(), key, dispatch)) dispatch({ type: 'OPEN_TASK', taskId: key })
    dispatch({ type: 'TOAST', text: `${key} forked from ${from.key} - on ${branch}${session ? ', continuing the same conversation' : ''}.`, tone: 'done' })
    return task
  } catch (err) {
    dispatch({ type: 'TOAST', text: `Could not fork ${from.key}: ${errText(err)}` })
    return null
  }
}
