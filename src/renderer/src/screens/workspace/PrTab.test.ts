import { describe, expect, it, vi } from 'vitest'
vi.mock('../../store/AppStore', () => ({}))
vi.mock('../../lib/webTabs', () => ({ openWeb: vi.fn() }))
vi.mock('../../lib/wsStore', () => ({ wsOpen: vi.fn() }))
vi.mock('../../components/ui', () => ({}))
import { isPrUrl } from './PrTab'

describe('pull request tabs', () => {
  it("opens GitHub's pull requests as tabs - not other pages", () => {
    expect(isPrUrl('https://github.com/o/r/pull/42')).toBe(true)
    expect(isPrUrl('https://github.example.com/o/r/pull/42/files')).toBe(true)
    expect(isPrUrl('https://gitlab.com/o/r/-/merge_requests/3')).toBe(false)
    expect(isPrUrl('https://github.com/o/r/issues/42')).toBe(false)
  })
})

describe('the timeline', async () => {
  const { timelineOf } = await import('./PrTab')
  const base = { createdAt: 0, author: 'dim', comments: [], lineComments: [], threads: {}, events: [], reviewList: [], commitList: [] }
  it('puts everything in order, and runs of commits together', () => {
    const items = timelineOf({
      ...base,
      commitList: [
        { oid: 'a', headline: 'one', at: 10, author: 'dim' },
        { oid: 'b', headline: 'two', at: 20, author: 'dim' },
        { oid: 'c', headline: 'three', at: 40, author: 'dim' }
      ],
      comments: [{ id: '1', author: 'ann', body: 'hi', at: 30 }],
      reviewList: [{ author: 'bob', state: 'COMMENTED', body: '', at: 35 }]
    } as never)
    expect(items.map((i) => (i.kind === 'commits' ? `commits:${i.commits.length}` : i.kind))).toEqual(['opened', 'commits:2', 'comment', 'commits:1'])
  })
})
