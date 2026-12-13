import { AGENTS, parseEnv } from '@shared/constants'
import type { AgentKind, EffortLevel, Prefs, Project, Task } from '@shared/types'
import { localModelArgs, localModelEnv } from '@shared/localModels'
import { forAgent } from '@shared/mdImages'

export function agentSessionId(taskId: string): string {
  return `agent-${taskId}`
}

export function setupSessionId(taskId: string): string {
  return `setup-${taskId}`
}

export function testsSessionId(taskId: string): string {
  return `tests-${taskId}`
}

/**
 * Runs a shell command as a terminal session (so its output can be watched
 * live and reopened later) and resolves with its exit code.
 */
export function runCommandSession(
  id: string,
  cwd: string,
  command: string,
  env: Record<string, string>,
  onData?: (data: string) => void
): Promise<number> {
  return new Promise((resolve, reject) => {
    const offData = onData
      ? window.api.pty.onData((dataId, data) => {
          if (dataId === id) onData(data)
        })
      : () => {}
    const offExit = window.api.pty.onExit((exitId, exitCode) => {
      if (exitId !== id) return
      offData()
      offExit()
      resolve(exitCode)
    })
    window.api.pty.spawn({ id, cwd, execCommand: command, env, cols: 120, rows: 30 }).catch((err) => {
      offData()
      offExit()
      reject(err)
    })
  })
}

/**
 * Stops every process this app runs in a task's worktree (agent, setup,
 * tests, dev server) - before the worktree is merged away or removed, so
 * nothing keeps running in (or locking) a deleted folder.
 */
export async function killTaskSessions(taskId: string): Promise<void> {
  await Promise.all([
    ...[agentSessionId(taskId), setupSessionId(taskId), testsSessionId(taskId), `preview-${taskId}`].map((id) => window.api.pty.kill(id)),
    window.api.pty.killPrefix(shellPrefix(taskId)),
    // A task in several repositories: the others' dev servers and setup runs.
    window.api.pty.killPrefix(`preview-${taskId}~`),
    window.api.pty.killPrefix(`${setupSessionId(taskId)}-`)
  ])
}

/** Session ids of a task's terminal tabs start with this. */
export function shellPrefix(taskId: string): string {
  return `${taskId}-shell-`
}

/** The project's environment variables (Project settings), for anything run in its worktrees. */
export function projectEnv(project: Project | undefined): Record<string, string> {
  return parseEnv(project?.env)
}

/** Agent TUIs submit on Enter, so multi-line text is sent as one line (where it can't go as a paste). */
export function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim()
}

/**
 * Each CLI's flag for the model, and whether it can plan before it acts
 * (the Start modal's per-task choices). Null: it has no such flag.
 */
export const MODEL_FLAG: Partial<Record<AgentKind, string>> = {
  claude: '--model',
  codex: '--model',
  gemini: '--model',
  aider: '--model',
  opencode: '--model',
  cursor: '--model',
  copilot: '--model'
}

/** Models offered for each agent (any other can be typed). */
export const MODEL_SUGGESTIONS: Partial<Record<AgentKind, string[]>> = {
  claude: ['opus', 'sonnet', 'haiku'],
  codex: ['gpt-5-codex', 'gpt-5', 'gpt-5-mini'],
  gemini: ['gemini-2.5-pro', 'gemini-2.5-flash']
}

/** What each suggested model is good for (the Start modal's picker). */
export const MODEL_INFO: Record<string, string> = {
  opus: 'the most capable - for hard, open-ended work',
  sonnet: 'fast and capable - a good default',
  haiku: 'the fastest and cheapest - for small, clear changes',
  'gpt-5-codex': 'tuned for coding',
  'gpt-5': 'general purpose',
  'gpt-5-mini': 'fast and cheap',
  'gemini-2.5-pro': 'the most capable',
  'gemini-2.5-flash': 'fast and cheap'
}

/** Agents that can be told to plan first and wait for a go-ahead. */
export function canPlanFirst(kind: AgentKind | null | undefined): boolean {
  return kind === 'claude'
}

/** Agents whose thinking effort can be set (Claude Code: --effort at start, /effort while it runs). */
export function canSetEffort(kind: AgentKind | null | undefined): boolean {
  return kind === 'claude'
}

/** Claude Code's effort levels, least to most. */
export const EFFORT_LEVELS: [EffortLevel, string][] = [
  ['low', 'quick answers, small clear changes'],
  ['medium', 'balanced - the default on newer models'],
  ['high', 'thinks more before acting'],
  ['xhigh', 'thorough - for hard problems'],
  ['max', 'as much as it can (uses the most)']
]

/** The task's own choices as arguments: its model, plan mode, and effort. */
export function taskArgs(task: Pick<Task, 'agentKind' | 'model' | 'planFirst' | 'effort' | 'permMode'>): string[] {
  const kind = task.agentKind
  if (!kind) return []
  const args: string[] = []
  const flag = MODEL_FLAG[kind]
  // A model on this machine (ollama/…, lmstudio/…): the agent's own way of running it.
  const local = localModelArgs(kind, task.model)
  if (local) args.push(...local)
  else if (task.model?.trim() && flag) args.push(flag, task.model.trim())
  // (The mode picked for it - over Settings → Agents'; plan first, for its first message, over both.)
  if (task.permMode && kind === 'claude') args.push('--permission-mode', task.permMode)
  if (task.planFirst && canPlanFirst(kind)) args.push('--permission-mode', 'plan')
  if (task.effort && canSetEffort(kind)) args.push('--effort', task.effort)
  return args
}

/** Short line describing what a blocked agent wants, for cards and banners. */
export function askText(task: Task): string {
  if (task.st === 'failed') return task.ask ?? 'The agent exited with an error.'
  if (task.askKind === 'permission') return task.ask ?? 'Waiting for your approval.'
  if (task.ask) return `Asks: ${task.ask}`
  // With Claude Code's hooks, the activity is its last message.
  return task.activity ? `Finished its turn: ${task.activity}` : 'Finished its turn - waiting for your next message.'
}

/**
 * Starts the task's agent CLI in its worktree.
 *  - 'fresh': a new session with the task's first message.
 *  - 'resume': reopen the previous conversation when the CLI supports it
 *    (Claude's --continue), optionally with a follow-up message; otherwise
 *    a new session with the first message again.
 */
export async function startAgent(task: Task, project: Project, prefs: Prefs, mode: 'fresh' | 'resume', followUp?: string, opts: { forkSession?: boolean } = {}): Promise<void> {
  const def = AGENTS.find((a) => a.kind === task.agentKind)
  if (!def) throw new Error('This task has no agent.')
  if (!project.repoPath || !task.worktreePath) throw new Error('This task has no worktree.')
  const bin = (await window.api.agents.resolveBin(def.kind)) ?? def.bin
  // Options go after the message: some take several values and would
  // otherwise swallow it.
  // Plan first replaces the permission mode for the start (plan, then you approve the plan).
  const perms = task.planFirst && canPlanFirst(def.kind) && mode === 'fresh' ? permissionArgs(def.kind, prefs).filter((a, i, all) => a !== '--permission-mode' && all[i - 1] !== '--permission-mode') : permissionArgs(def.kind, prefs)
  const options = [...perms, ...splitArgs(prefs.agentArgs[def.kind] ?? ''), ...(mode === 'fresh' ? taskArgs(task) : taskArgs({ ...task, planFirst: false }))]
  // An agent that can't take a message at launch gets it typed in once it's ready.
  let typed: string | null = null
  const prompt = (msg: string | null | undefined): string[] => {
    if (!msg) return []
    if (def.typesPrompt) {
      typed = msg
      return []
    }
    return def.promptFlag ? [def.promptFlag, msg] : [msg]
  }

  // Claude Code reports its status through hooks (see main/services/hooks),
  // and its own session id lets Resume reopen exactly that conversation.
  if (def.kind === 'claude') options.push('--settings', await window.api.agents.hookSettings(task.id, prefs.agentTools))
  // Switchyard's tools for it (MCP): screenshots of the preview, tests, conflicts, review, the board.
  const tools = prefs.agentTools ? await window.api.agents.toolLaunch(task.id, def.kind) : { args: [], env: {} }
  options.push(...tools.args)
  // Its own conversation when it's known (Claude Code's from its hooks; one brought in from outside).
  // (In the project's own folder "the latest conversation here" may be one of yours: only its own, by id.)
  const resumeArgs = task.session?.id && def.kind === 'claude' ? ['--resume', task.session.id] : task.session?.id && def.kind === 'codex' ? ['resume', task.session.id] : task.inPlace ? undefined : def.resumeArgs

  let args: string[]
  // A forked task: Claude Code continues the conversation as a new one (the original's stays as it was).
  const fork = opts.forkSession && def.kind === 'claude' && task.session?.id ? ['--fork-session'] : []
  if (mode === 'resume' && resumeArgs) args = [...resumeArgs, ...fork, ...prompt(followUp)]
  else if (followUp && mode === 'resume') args = prompt(followUp)
  else args = prompt(task.firstMessage)
  args = [...args, ...options]

  const id = agentSessionId(task.id)
  const env = {
    ...projectEnv(project),
    ...localModelEnv(def.kind, task.model, { ollama: prefs.ollamaUrl, lmstudio: prefs.lmStudioUrl }),
    ...tools.env,
    // Its CLI runs `git status` on its own (at start, beside its other commands): without this each
    // one may take the index lock for a moment - and the agent's own commit or rebase then fails on it.
    // (It only skips status's opportunistic index refresh; nothing else changes.)
    GIT_OPTIONAL_LOCKS: '0'
  }
  // A task in several repositories works in its folder, where they sit side by side.
  const cwd = task.taskDir || task.worktreePath
  await window.api.pty.spawn({ id, cwd, cmd: bin, args, env })
  if (typed) await window.api.agents.typeWhenReady(task.id, typed)
  if (mode !== 'resume' || !resumeArgs) return

  // There may be no previous conversation to reopen (never saved, or
  // cleared): the CLI then says so and exits straight away - start a fresh
  // session with the task's message instead. Any other quick exit (you
  // quit it, it failed) is left as it is - a fresh start would redo the
  // whole task.
  const fresh = [task.firstMessage, followUp].filter(Boolean).join('\n\n')
  const off = window.api.pty.onExit(async (exitId) => {
    if (exitId !== id) return
    off()
    clearTimeout(timer)
    const out = await window.api.pty.getBuffer(id)
    if (!/no (previous |prior )?(conversation|session)s? (was |were )?(found|to (resume|continue))|no conversation found/i.test(out)) return
    typed = null
    await window.api.pty.spawn({ id, cwd, cmd: bin, args: [...prompt(fresh), ...options], env })
    if (typed) await window.api.agents.typeWhenReady(task.id, typed)
  })
  const timer = setTimeout(off, 15_000)
}

/**
 * What a new session on a task that's under way is told: the task, as it
 * was given at the start, and that the work so far is already in its
 * folder - to look at that and carry on, not to start over.
 */
export function pickUpMessage(task: Task, project: Pick<Project, 'defaultBranch'>): string {
  const base = task.baseBranch || project.defaultBranch || 'main'
  const intro = task.firstMessage?.trim() || `${task.key}: ${task.title}${task.desc?.trim() ? `\n\n${forAgent(task.desc.trim())}` : ''}`
  const where = task.inPlace ? 'this folder' : 'this worktree'
  const log = task.inPlace ? '`git status`' : `\`git status\` and \`git log ${base}..HEAD\``
  return `${intro}\n\nAn earlier agent session already worked on this task in ${where}: what it did is here (changed files, and commits). Look at ${log} first, then carry on from where it stopped - don't start over.`
}

/**
 * Starts a new session for the task's agent (or another one) in its
 * worktree, replacing the one that runs. `blank`: no message - it waits for
 * yours; otherwise it's told to pick up from the work so far.
 */
export function newAgentSession(task: Task, project: Project, prefs: Prefs, kind: AgentKind | null, blank: boolean): Promise<void> {
  const fresh: Task = { ...task, agentKind: kind, session: null, planFirst: false, firstMessage: blank ? null : pickUpMessage(task, project) }
  // A task that never started has nothing to pick up: its own first message.
  if (!blank && !task.startedAt && task.firstMessage) fresh.firstMessage = task.firstMessage
  return startAgent(fresh, project, prefs, 'fresh')
}

/**
 * Each CLI's flags for the permission settings (Settings → Agents).
 * "agent" leaves the CLI's own configuration alone.
 */
export function permissionArgs(kind: AgentKind, prefs: Prefs): string[] {
  if (kind === 'codex') return codexPermissionArgs(prefs)
  if (kind === 'gemini') return geminiPermissionArgs(prefs)
  if (kind === 'aider') return prefs.editPerm === 'auto' && prefs.shellPerm === 'auto' ? ['--yes-always'] : []
  if (kind === 'cursor') return prefs.shellPerm === 'auto' ? ['--force'] : []
  if (kind === 'copilot') return copilotPermissionArgs(prefs)
  // OpenCode keeps its permissions in its own configuration.
  if (kind === 'opencode') return []
  const args: string[] = []
  if (prefs.editPerm === 'auto') args.push('--permission-mode', 'acceptEdits')
  else if (prefs.editPerm === 'ask') args.push('--permission-mode', 'default')
  if (prefs.shellPerm === 'auto') args.push('--allowedTools', 'Bash')
  else if (prefs.shellPerm === 'allowlist') {
    const tools = prefs.allowlist
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => `Bash(${c}:*)`)
    if (tools.length) args.push('--allowedTools', ...tools)
  } else if (prefs.shellPerm === 'ask' && prefs.editPerm === 'agent') args.push('--permission-mode', 'default')
  return args
}

/**
 * Codex: file edits are governed by its sandbox, commands by its approval
 * policy. It has no per-command allow list, so "allowlist" asks for anything
 * it doesn't consider safe (untrusted).
 */
function codexPermissionArgs(prefs: Prefs): string[] {
  const args: string[] = []
  if (prefs.editPerm === 'auto') args.push('--sandbox', 'workspace-write')
  else if (prefs.editPerm === 'ask') args.push('--sandbox', 'read-only')
  const approval =
    prefs.shellPerm === 'auto'
      ? prefs.editPerm === 'ask'
        ? 'on-request'
        : 'never'
      : prefs.shellPerm === 'ask' || prefs.shellPerm === 'allowlist'
        ? 'untrusted'
        : prefs.editPerm === 'ask'
          ? 'on-request'
          : null
  if (approval) args.push('--ask-for-approval', approval)
  return args
}

/** Copilot CLI: tools allowed without asking - all of them, or file writes and the allowlist's commands. */
function copilotPermissionArgs(prefs: Prefs): string[] {
  if (prefs.shellPerm === 'auto' && prefs.editPerm !== 'ask') return ['--allow-all-tools']
  const args: string[] = []
  if (prefs.editPerm === 'auto') args.push('--allow-tool', 'write')
  if (prefs.shellPerm === 'allowlist')
    for (const c of prefs.allowlist
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean))
      args.push('--allow-tool', `shell(${c})`)
  return args
}

/** Gemini CLI: one approval mode covers edits and commands. */
function geminiPermissionArgs(prefs: Prefs): string[] {
  if (prefs.editPerm === 'auto' && prefs.shellPerm === 'auto') return ['--approval-mode', 'yolo']
  if (prefs.editPerm === 'auto') return ['--approval-mode', 'auto_edit']
  if (prefs.editPerm === 'ask' || prefs.shellPerm === 'ask' || prefs.shellPerm === 'allowlist') return ['--approval-mode', 'default']
  return []
}

/** Splits "--model opus --foo 'a b'" into arguments. */
export function splitArgs(s: string): string[] {
  return [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
}
