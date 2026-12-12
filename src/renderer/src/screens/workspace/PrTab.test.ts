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
