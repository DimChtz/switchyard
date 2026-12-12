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
