import { spawn, type ChildProcess } from 'child_process'
import { promises as fs } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type { WebContents } from 'electron'
import { windowsLaunch } from './winLaunch'
import { describeTool } from './transcript'
import { log } from './log'

/**
 * A quick, read-only agent run: one question about a repository, one answer - for drafting a task from a
 * line, splitting a big one, and Ask the repo. Claude Code in print mode (`claude -p`, only its reading
 * tools allowed; what it reads streams back as it goes, and a follow-up continues the same session), or
 * Codex (`codex exec` in its read-only sandbox). The prompt goes in on stdin - no quoting, no length limit.
 */

export interface QuickRun {
  id: string
  kind: 'claude' | 'codex'
  cwd: string
  prompt: string
  model?: string | null
  /** Claude Code: the session to continue (a follow-up question). */
  resume?: string | null
  timeoutMs?: number
}

export interface QuickResult {
  text: string
  /** Claude Code's session (for a follow-up). */
  session: string | null
  error: string | null
}

const running = new Map<string, ChildProcess>()
const READ_TOOLS = 'Read,Grep,Glob,LS'

function launch(cmd: string, args: string[]): { file: string; args: string[] } {
  if (process.platform !== 'win32') return { file: cmd, args }
  const l = windowsLaunch(cmd, args)
  return { file: l.file, args: l.args }
}

/** Claude Code's stream-json lines: what it's doing (to show), and its final answer. */
export function claudeEvent(line: string): { progress?: string; result?: string; session?: string; error?: string } | null {
  let j: { type?: string; subtype?: string; result?: string; session_id?: string; is_error?: boolean; message?: { content?: { type?: string; name?: string; input?: Record<string, unknown>; text?: string }[] } }
  try {
    j = JSON.parse(line)
  } catch {
    return null
  }
  if (j.type === 'result') return j.is_error || j.subtype?.startsWith('error') ? { error: j.result || j.subtype || 'The agent failed.', session: j.session_id } : { result: j.result ?? '', session: j.session_id }
  if (j.type === 'assistant') {
    const tool = j.message?.content?.find((b) => b.type === 'tool_use' && b.name)
    if (tool) return { progress: describeTool(tool.name!, tool.input) }
  }
  return null
}

export async function runQuick(r: QuickRun, sender: WebContents | null): Promise<QuickResult> {
  const progress = (what: string): void => {
    if (sender && !sender.isDestroyed()) sender.send('quickAgent:progress', r.id, what)
  }
  let outFile: string | null = null
  let cmd: string
  let args: string[]
  if (r.kind === 'claude') {
    cmd = 'claude'
    args = ['-p', '--output-format', 'stream-json', '--verbose', '--allowedTools', READ_TOOLS, '--disallowedTools', 'Edit,Write,MultiEdit,NotebookEdit,Bash', '--permission-mode', 'default']
    if (r.model) args.push('--model', r.model)
    if (r.resume) args.push('--resume', r.resume)
  } else {
    cmd = 'codex'
    outFile = join(tmpdir(), `switchyard-quick-${r.id}.txt`)
    args = ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--output-last-message', outFile]
    if (r.model) args.push('--model', r.model)
    args.push('-')
  }
  const l = launch(cmd, args)
  return new Promise<QuickResult>((resolve) => {
    let child: ChildProcess
    try {
      child = spawn(l.file, l.args, { cwd: r.cwd, env: { ...process.env, CI: '1' }, windowsHide: true })
    } catch (err) {
      resolve({ text: '', session: null, error: err instanceof Error ? err.message : String(err) })
      return
    }
    running.set(r.id, child)
    let buf = ''
    let stderr = ''
    let result: string | null = null
    let session: string | null = null
    let error: string | null = null
    let plain = ''
    const timer = setTimeout(() => {
      error = 'It took too long - stopped after a few minutes.'
      child.kill()
    }, r.timeoutMs ?? 5 * 60_000)
    child.stdout?.on('data', (d: Buffer) => {
      const s = d.toString('utf-8')
      if (r.kind !== 'claude') {
        plain += s
        const last = s.trim().split('\n').pop()
        if (last && last.length < 160) progress(last)
        return
      }
      buf += s
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const line of lines) {
        const e = line.trim() ? claudeEvent(line) : null
        if (!e) continue
        if (e.progress) progress(e.progress)
        if (e.session) session = e.session
        if (e.result !== undefined) result = e.result
        if (e.error) error = e.error
      }
    })
    child.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf-8')).slice(-4000)
    })
    child.on('error', (err) => {
      error = (err as NodeJS.ErrnoException).code === 'ENOENT' ? `${cmd} isn't installed (or not on PATH).` : err.message
    })
    child.on('close', async (code) => {
      clearTimeout(timer)
      running.delete(r.id)
      if (buf.trim() && r.kind === 'claude') {
        const e = claudeEvent(buf)
        if (e?.result !== undefined) result = e.result
        if (e?.session) session = e.session
        if (e?.error) error = e.error
      }
      if (outFile) {
        result = await fs.readFile(outFile, 'utf-8').catch(() => null)
        fs.unlink(outFile).catch(() => {})
        if (result === null && plain.trim()) result = plain.trim()
      }
      if (result === null && !error) error = code === null ? 'Stopped.' : stderr.trim().split('\n').slice(-3).join(' ') || `It exited with code ${code}.`
      if (error) log.warn('quickAgent', `${r.kind} run failed: ${error}`)
      resolve({ text: result ?? '', session, error: result !== null && !error ? null : error })
    })
    child.stdin?.end(r.prompt, 'utf-8')
  })
}

export function cancelQuick(id: string): void {
  running.get(id)?.kill()
}
