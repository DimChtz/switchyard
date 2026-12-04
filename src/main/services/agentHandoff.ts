import { promises as fs } from 'fs'
import { basename, dirname, isAbsolute, join } from 'path'
import * as store from './store'
import { claudeHome, claudeProjectDir } from './outside'
import { gitAt } from './gitEnv'
import { log } from './log'

/**
 * A forked task's Claude Code conversation: Claude Code keeps a working directory's conversations in a
 * folder of its own, so the transcript is copied to the fork's - `--resume <id> --fork-session` there then
 * continues from it as a new conversation (the original's is left alone). Returns the copy's path.
 */
export async function forkClaudeSession(transcript: string, cwd: string): Promise<string> {
  const dir = join(claudeHome(), 'projects', claudeProjectDir(cwd))
  await fs.mkdir(dir, { recursive: true })
  const to = join(dir, basename(transcript))
  await fs.copyFile(transcript, to)
  return to
}

const HANDOFF = '.switchyard-handoff.md'

/**
 * Where a task's agent writes its handoff for a fresh session (its context nearly full): a file in its
 * folder that git doesn't see (the repository's own exclude file) - an earlier one is removed first, so
 * the file being there means it's written.
 */
export async function handoffFile(taskId: string): Promise<string> {
  const task = store.getTasks().find((t) => t.id === taskId)
  const folder = task?.taskDir || task?.worktreePath
  if (!task || !folder || !task.worktreePath) throw new Error('This task has no worktree.')
  const path = join(folder, HANDOFF)
  await fs.rm(path, { force: true })
  await excludeFromGit(task.worktreePath, `/${HANDOFF}`).catch((err) => log.warn('agents', 'Could not keep the handoff file out of git', err))
  return path
}

/** Written (and not empty) - the agent then finished its turn soon after. */
export async function handoffReady(path: string): Promise<boolean> {
  if (basename(path) !== HANDOFF) return false
  return fs.stat(path).then(
    (s) => s.size > 0,
    () => false
  )
}

async function excludeFromGit(worktree: string, pattern: string): Promise<void> {
  const common = (await gitAt(worktree).revparse(['--git-common-dir'])).trim()
  const file = join(isAbsolute(common) ? common : join(worktree, common), 'info', 'exclude')
  const content = await fs.readFile(file, 'utf-8').catch(() => '')
  if (content.split(/\r?\n/).includes(pattern)) return
  await fs.mkdir(dirname(file), { recursive: true })
  const sep = content.length > 0 && !content.endsWith('\n') ? '\n' : ''
  await fs.writeFile(file, `${content}${sep}# Switchyard's handoffs between agent sessions\n${pattern}\n`, 'utf-8')
}
