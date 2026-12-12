import { describe, expect, it, vi } from 'vitest'
// (The store and its hooks aren't needed for what's tested here.)
vi.mock('../store/AppStore', () => ({ useAppSelector: () => null, useDispatch: () => () => {}, shallowEqual: () => true }))
vi.mock('./agentControl', () => ({ agentSessionId: (id: string) => id }))
import { segmentsOf, span, summarize, type Change } from './statusHistory'
import { buildPreset } from './wsPresets'
import { groupsOf } from './wsLayout'
import { refMatches } from './termLinks'
import { messageOf } from './composer'

describe('activity strips', () => {
  const h = 3600_000
  const list: Change[] = [
    [0, 'working'],
    [2 * h, 'waiting'],
    [3 * h, 'working'],
    [3.5 * h, 'done']
  ]
  it('cuts the history to the window', () => {
    expect(segmentsOf(list, 1 * h, 4 * h)).toEqual([
      { from: 1 * h, to: 2 * h, st: 'working' },
      { from: 2 * h, to: 3 * h, st: 'waiting' },
      { from: 3 * h, to: 3.5 * h, st: 'working' },
      { from: 3.5 * h, to: 4 * h, st: 'done' }
    ])
  })
  it('adds up time worked and waited for you, and finds the longest wait', () => {
    const s = summarize(segmentsOf(list, 0, 4 * h))
    expect(s.worked).toBe(2.5 * h)
    expect(s.waited).toBe(1 * h)
    expect(s.longestWait?.from).toBe(2 * h)
    expect(s.any).toBe(true)
    expect(summarize(segmentsOf([[0, 'paused']], 0, h)).any).toBe(false)
  })
  it('says spans short', () => {
    expect(span(30_000)).toBe('<1m')
    expect(span(42 * 60_000)).toBe('42m')
    expect(span(72 * 60_000)).toBe('1h 12m')
  })
})

describe('layout presets', () => {
  const ctx = { firstDiff: 'src/a.ts', shells: ['shell:s1'], tests: true, newShell: () => 'shell:new' }
  it('Build: the agent (and terminals) beside the Preview', () => {
    const { layout, open } = buildPreset('build', ctx)
    expect(groupsOf(layout.root).map((g) => g.tabs)).toEqual([['agent', 'shell:s1'], ['preview']])
    expect(open.L).toBe('task')
  })
  it('Review: the first change big, the agent narrow, Changes in the side bar', () => {
    const { layout, open } = buildPreset('review', ctx)
    expect(groupsOf(layout.root).map((g) => g.tabs)).toEqual([['diff:src/a.ts'], ['agent']])
    expect(open.L).toBe('changes')
  })
  it('Debug: the agent over its terminals - a new one when it has none', () => {
    expect(groupsOf(buildPreset('debug', ctx).layout.root).map((g) => g.tabs)).toEqual([['agent'], ['shell:s1', 'tests']])
    expect(groupsOf(buildPreset('debug', { ...ctx, shells: [], tests: false }).layout.root).map((g) => g.tabs)).toEqual([['agent'], ['shell:new']])
  })
})

describe('terminal links', () => {
  it('finds commits and #numbers - not plain numbers, words or paths', () => {
    expect(refMatches('merged a1b2c3d into main, fixes #123').map((m) => [m.kind, m.value])).toEqual([
      ['commit', 'a1b2c3d'],
      ['number', '123']
    ])
    expect(refMatches('1234567 deadbeef src/ab12cd3.ts color:#fff a&#39;')).toEqual([])
  })
})

describe('the message box', () => {
  it('sends the text, then what’s attached - images listed for the agent to open', () => {
    expect(
      messageOf({
        text: ' Fix this ',
        chips: [
          { id: '1', kind: 'file', label: 'a.ts', text: '@src/a.ts' },
          { id: '2', kind: 'image', label: 'x.png', text: 'C:/x.png' }
        ]
      })
    ).toBe('Fix this\n\n@src/a.ts\n\nImages (open and look at them): C:/x.png')
  })
})

describe('quick agent answers', async () => {
  const { parseJsonAnswer, parseDraft, parseSplit, draftDescription } = await import('./quickAgent')
  it('finds the JSON in an answer - bare or in a code block', () => {
    expect(parseJsonAnswer('Here you go:\n```json\n{"a": 1}\n```')).toEqual({ a: 1 })
    expect(parseJsonAnswer('{"a": 2} trailing words')).toEqual({ a: 2 })
    expect(parseJsonAnswer('no json here')).toBeNull()
  })
  it('reads a draft, keeping the old title when there is none', () => {
    const d = parseDraft('{"description":"Do it","criteria":["works", 3, ""],"files":["a.ts"],"size":"medium"}', 'old')!
    expect(d).toEqual({ title: 'old', description: 'Do it', criteria: ['works'], files: ['a.ts'], size: 'M' })
    expect(draftDescription(d)).toBe('Do it\n\n**Likely files:** `a.ts`\n\n**Size:** medium')
  })
  it('reads a split - the first part never builds on a previous one', () => {
    const parts = parseSplit('{"tasks":[{"title":"A","afterPrevious":true},{"title":" "},{"title":"B"},{"title":"C","afterPrevious":false}]}')!
    expect(parts.map((p) => [p.title, p.afterPrevious])).toEqual([
      ['A', false],
      ['B', true],
      ['C', false]
    ])
    expect(parseSplit('{"tasks":[]}')).toBeNull()
  })
})
