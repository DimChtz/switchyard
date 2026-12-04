import { describe, expect, it, vi } from 'vitest'
vi.mock('./wsStore', () => ({ wsOpen: vi.fn() }))
import { hostOf, isWebTab, toWebUrl, webTabUrl } from './webTabs'

describe('browser tabs', () => {
  it('reads what was typed in the address bar', () => {
    expect(toWebUrl('https://claude.ai/artifact/abc')).toBe('https://claude.ai/artifact/abc')
    expect(toWebUrl('github.com/foo/bar')).toBe('https://github.com/foo/bar')
    expect(toWebUrl('localhost:5173/x')).toBe('http://localhost:5173/x')
    expect(toWebUrl('react useEffect cleanup')).toBe('https://www.google.com/search?q=react%20useEffect%20cleanup')
    expect(toWebUrl('   ')).toBeNull()
  })

  it("keeps the address a tab was opened at in its id (an empty tab's has none)", () => {
    expect(isWebTab('web:https://x.dev/a')).toBe(true)
    expect(isWebTab('file:src/a.ts')).toBe(false)
    expect(webTabUrl('web:https://x.dev/a?b=c:d')).toBe('https://x.dev/a?b=c:d')
    expect(webTabUrl('web:new:abc')).toBe('')
    expect(hostOf('https://www.github.com/x')).toBe('github.com')
  })
})
