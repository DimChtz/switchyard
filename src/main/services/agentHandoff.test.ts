import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const data = vi.hoisted(() => ({ tasks: [] as unknown[], home: '' }))
vi.mock('./store', () => ({ getTasks: () => data.tasks }))
vi.mock('./log', () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('./outside', () => ({ claudeHome: () => data.home, claudeProjectDir: (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-') }))

import { forkClaudeSession, handoffFile, handoffReady } from './agentHandoff'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sy-handoff-'))
  data.home = join(dir, 'claude')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('handoff', () => {
  it('gives a file in the worktree that git ignores, and says when it is written', async () => {
    const r = join(dir, 'repo')
    execFileSync('git', ['init', '-q', r])
    data.tasks = [{ id: 'T-1', worktreePath: r }]
    writeFileSync(join(r, '.switchyard-handoff.md'), 'old')
    const file = await handoffFile('T-1')
    expect(file).toBe(join(r, '.switchyard-handoff.md'))
    expect(existsSync(file)).toBe(false)
    expect(await handoffReady(file)).toBe(false)
    writeFileSync(file, '# Handoff\n')
    expect(await handoffReady(file)).toBe(true)
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: r, encoding: 'utf-8' })).toBe('')
    // Asked again: not listed twice.
    await handoffFile('T-1')
    expect(readFileSync(join(r, '.git', 'info', 'exclude'), 'utf-8').split('/.switchyard-handoff.md').length).toBe(2)
    // Only that file.
    expect(await handoffReady(join(r, '.git', 'config'))).toBe(false)
  })
})

describe('forkClaudeSession', () => {
  it("copies the transcript to the fork's folder in Claude Code's projects", async () => {
    const src = join(dir, 'a', 'abc-123.jsonl')
    mkdirSync(join(dir, 'a'))
    writeFileSync(src, '{"type":"user"}\n')
    const to = await forkClaudeSession(src, 'E:\\work\\fork')
    expect(to).toBe(join(data.home, 'projects', 'E--work-fork', 'abc-123.jsonl'))
    expect(readFileSync(to, 'utf-8')).toBe('{"type":"user"}\n')
  })
})
