import { describe, expect, it } from 'vitest'
import { commandReplyIn, liveWorkIn, menuIn } from './termScreen'

const prompt = ['╭──────────────────────────────────────╮', '│ >                                    │', '╰──────────────────────────────────────╯', '  ⏵⏵ accept edits on (shift+tab to cycle)']

describe('what the agent is doing, from its screen', () => {
  it('reads its spinner and the answer it is writing', () => {
    const w = liveWorkIn([
      '> fix the tests',
      '',
      '⏺ Bash(npm test)',
      '  ⎿  ✓ 42 passed',
      '',
      '⏺ All 42 tests pass. Now I will look at',
      '  the flaky one in sync.test.ts.',
      '',
      '✻ Pondering… (12s · ↓ 1.2k tokens · esc to interrupt)',
      '',
      ...prompt
    ])
    expect(w?.verb).toBe('Pondering…')
    expect(w?.meta).toBe('12s · ↓ 1.2k tokens')
    expect(w?.text.join('\n')).toBe('All 42 tests pass. Now I will look at\n  the flaky one in sync.test.ts.')
  })

  it('leaves out its answer before your message (only what it writes since)', () => {
    const w = liveWorkIn(['⏺ The last answer, already in the conversation.', '', '> and now this', '', '✻ Vibing… (2s · esc to interrupt)', '', ...prompt])
    expect(w?.verb).toBe('Vibing…')
    expect(w?.text).toEqual([])
  })

  it('reads what a slash command said back', () => {
    expect(commandReplyIn(['> /effort max', '  ⎿  Set effort level to max', '', ...prompt], '/effort max')).toBe('Set effort level to max')
    expect(commandReplyIn(['> /effort max', '', ...prompt], '/effort max')).toBeNull()
  })

  it('has nothing to say without a spinner', () => {
    expect(liveWorkIn(['⏺ Done.', '', ...prompt])).toBeNull()
  })
})

describe('a menu it opened in its terminal', () => {
  it('reads its numbered choices, where its cursor is and the current one', () => {
    const m = menuIn([
      '> /model',
      '',
      ' Select model',
      ' Switch between Claude models. Applies to this session.',
      '',
      ' ❯ 1. Default (recommended)  Opus 5.5 ✔',
      '   2. Sonnet                 Sonnet 5.5',
      '   3. Haiku                  Haiku 5.5',
      '',
      ' Enter to confirm · Esc to exit'
    ])
    expect(m?.options.map((o) => o.n)).toEqual([1, 2, 3])
    expect(m?.options[0]).toMatchObject({ label: 'Default (recommended)', desc: 'Opus 5.5', current: true })
    expect(m?.at).toBe(0)
    expect(m?.title).toBe('Select model')
  })

  it('knows one it cannot read', () => {
    expect(menuIn(['  Settings', '  Theme   Dark', '  Editor mode   normal', '', '  ↑/↓ to navigate · Esc to exit'])).toEqual({ title: null, options: [], at: 0 })
  })

  it('sees none at its prompt, nor in a numbered answer', () => {
    expect(menuIn(['⏺ Steps:', '  1. Install', '  2. Run', '', ...prompt])).toBeNull()
  })
})
