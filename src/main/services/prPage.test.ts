import { describe, expect, it, vi } from 'vitest'
vi.mock('./git', () => ({ gh: vi.fn(), hasGh: vi.fn() }))
import { checkState, runIdOf, toPrFull } from './prPage'

describe('a pull request, as its tab shows it', () => {
  it('reads check states from check runs and commit statuses', () => {
    expect(checkState({ status: 'COMPLETED', conclusion: 'SUCCESS' })).toBe('pass')
    expect(checkState({ status: 'COMPLETED', conclusion: 'FAILURE' })).toBe('fail')
    expect(checkState({ status: 'IN_PROGRESS', conclusion: null })).toBe('pending')
    expect(checkState({ status: 'COMPLETED', conclusion: 'SKIPPED' })).toBe('skipped')
    expect(checkState({ state: 'PENDING' })).toBe('pending')
    expect(checkState({ state: 'ERROR' })).toBe('fail')
  })
  it('finds the Actions run behind a check', () => {
    expect(runIdOf('https://github.com/o/r/actions/runs/123/job/9')).toBe('123')
    expect(runIdOf('https://ci.example.com/build/5')).toBeNull()
  })
  it('lists each reviewer once - their latest review, then those still asked', () => {
    const pr = toPrFull(
      {
        number: 7,
        state: 'OPEN',
        latestReviews: [{ author: { login: 'ann' }, state: 'APPROVED' }],
        reviewRequests: [{ login: 'bob' }, { login: 'ann' }, { slug: 'core-team' }],
        statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/5/job/1' }],
        commits: [{}, {}]
      },
      [{ id: 1, user: { login: 'bob' }, body: 'nit', path: 'a.ts', line: 3, created_at: '2026-01-01T00:00:00Z' }]
    )
    expect(pr.reviewers).toEqual([
      { login: 'ann', state: 'APPROVED' },
      { login: 'bob', state: 'PENDING' },
      { login: 'core-team', state: 'PENDING' }
    ])
    expect(pr.checks[0]).toMatchObject({ name: 'test', state: 'fail', runId: '5' })
    expect(pr.commits).toBe(2)
    expect(pr.lineComments[0]).toMatchObject({ author: 'bob', path: 'a.ts', line: 3, replyTo: null })
  })
})

describe('threads, events and logs', async () => {
  const { toExtras, parseFailedLog } = await import('./prPage')
  it('reads the review threads (by their first comment) and the events from GraphQL', () => {
    const x = toExtras({
      data: {
        repository: {
          pullRequest: {
            reviewThreads: { nodes: [{ id: 'T1', isResolved: true, comments: { nodes: [{ databaseId: 101 }] } }] },
            timelineItems: {
              nodes: [
                { __typename: 'HeadRefForcePushedEvent', createdAt: '2026-01-01T00:00:00Z', actor: { login: 'dim' }, beforeCommit: { abbreviatedOid: 'aaa' }, afterCommit: { abbreviatedOid: 'bbb' } },
                { __typename: 'ReviewRequestedEvent', createdAt: '2026-01-01T00:00:00Z', actor: { login: 'dim' }, requestedReviewer: { login: 'sam' } },
                { __typename: 'SomethingElse' }
              ]
            }
          }
        }
      }
    })
    expect(x.threads).toEqual({ 101: { id: 'T1', resolved: true } })
    expect(x.events.map((e) => [e.kind, e.detail])).toEqual([
      ['force', 'aaa → bbb'],
      ['requested', 'sam']
    ])
  })
  it('reads a failed log: the step, the text without timestamps, the errors marked', () => {
    const tab = String.fromCharCode(9)
    const log = parseFailedLog(['job' + tab + 'Run tests' + tab + '2026-12-12T10:00:00.0000000Z ok 1', 'job' + tab + 'Run tests' + tab + '2026-12-12T10:00:00.0000000Z AssertionError: expected 3 to be 1', 'job' + tab + 'Run tests' + tab + '2026-12-12T10:00:00.0000000Z ##[group]setup'].join(String.fromCharCode(10)))
    expect(log.lines).toEqual([
      { step: 'Run tests', text: 'ok 1', error: false },
      { step: 'Run tests', text: 'AssertionError: expected 3 to be 1', error: true }
    ])
    expect(log.skipped).toBe(0)
  })
})

describe('the files, checks and issues GraphQL adds', async () => {
  const { toExtras, reactionsOf } = await import('./prPage')
  it("reads files' changes and viewed marks, required checks, each commit's checks, the issues it closes", () => {
    const x = toExtras({
      data: {
        viewer: { login: 'me' },
        repository: {
          pullRequest: {
            id: 'PR_1',
            files: { nodes: [{ path: 'a.ts', changeType: 'ADDED', viewerViewedState: 'VIEWED' }, { path: 'b.ts', changeType: 'MODIFIED', viewerViewedState: 'UNVIEWED' }] },
            closingIssuesReferences: { nodes: [{ number: 3, title: 'Bug', state: 'OPEN', url: 'u' }] },
            all: { nodes: [{ commit: { oid: 'c1', statusCheckRollup: { state: 'FAILURE' } } }, { commit: { oid: 'c2', statusCheckRollup: null } }] },
            last: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ name: 'lint', isRequired: true }, { name: 'docs', isRequired: false }] } } } }] }
          }
        }
      }
    })
    expect(x).toMatchObject({ nodeId: 'PR_1', viewer: 'me', fileMeta: { 'a.ts': { status: 'A', viewed: true }, 'b.ts': { status: 'M', viewed: false } }, commitChecks: { c1: 'fail', c2: null }, required: ['lint'], issues: [{ number: 3 }] })
  })
  it('reads reactions', () => {
    expect(reactionsOf([{ content: 'THUMBS_UP', users: { totalCount: 2 } }, { content: 'EYES', users: { totalCount: 0 } }])).toEqual([{ emoji: '👍', count: 2 }])
  })
})
