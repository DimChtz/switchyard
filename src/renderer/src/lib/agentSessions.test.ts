import { describe, expect, it, vi } from 'vitest'
vi.mock('./taskSplit', () => ({ openToSide: () => false }))
import { cantFork, forkMessage, handoffMessage, handoffRequest } from './agentSessions'
import type { Task } from '@shared/types'

const task = (o: Partial<Task>): Task => ({ id: 'T-1', key: 'T-1', title: 'Login', projectId: 'p', col: 'progress', agentKind: 'claude', st: 'waiting', worktreePath: '/w/t1', branch: 't-1', firstMessage: 'Build the login', ...o }) as Task

describe('fork', () => {
  it('only forks a task with a worktree of its own, in one repository, with an agent', () => {
    expect(cantFork(task({}))).toBeNull()
    expect(cantFork(task({ worktreePath: null }))).toMatch(/no worktree/)
    expect(cantFork(task({ inPlace: true }))).toMatch(/own folder/)
    expect(cantFork(task({ agentKind: null }))).toMatch(/no agent/)
  })

  it("tells the fork's agent where it works now - and what to try, or to wait", () => {
    const m = forkMessage(task({}), '/w/t2', 't-2', 'Try a reducer')
    expect(m).toContain('/w/t2 (branch t-2)')
    expect(m).toContain('/w/t1 belongs to the original task (T-1)')
    expect(m).toMatch(/In this fork: Try a reducer$/)
    expect(forkMessage(task({}), '/w/t2', 't-2', ' ')).toMatch(/Wait for my next message/)
  })
})

describe('handoff', () => {
  it('asks for the handoff in the file, and the fresh session reads it first', () => {
    expect(handoffRequest('/w/t1/.switchyard-handoff.md')).toContain('to /w/t1/.switchyard-handoff.md')
    const m = handoffMessage(task({}), { defaultBranch: 'main' }, '/w/t1/.switchyard-handoff.md')
    expect(m.startsWith('Build the login')).toBe(true)
    expect(m).toMatch(/read \/w\/t1\/\.switchyard-handoff\.md first\.$/)
  })
})
