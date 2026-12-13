import { describe, expect, it } from 'vitest'
import { modeIn } from './permMode'

describe('Claude Code’s permission mode, from its terminal', () => {
  it('reads the last status line shown, colors and all', () => {
    expect(modeIn('\x1b[38;5;214m⏵⏵ accept edits on\x1b[39m (shift+tab to cycle)')).toBe('acceptEdits')
    expect(modeIn('⏵⏵ accept edits on … later … \x1b[1m⏸ plan mode on\x1b[0m')).toBe('plan')
    expect(modeIn('⏵⏵ auto mode on')).toBe('auto')
    expect(modeIn('⏸ manual mode on')).toBe('default')
    expect(modeIn('⏵⏵ don’t ask on')).toBe('dontAsk')
  })

  it('says nothing when no status line shows', () => {
    expect(modeIn('> hello\n? for shortcuts')).toBeNull()
  })
})
