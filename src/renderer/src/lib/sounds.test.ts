import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFS } from '@shared/constants'
import { SOUND_NAMES, soundsOf } from './sounds'

describe('sounds', () => {
  it('has a sound for each event, and an own choice wins', () => {
    expect(soundsOf(DEFAULT_PREFS)).toEqual({ done: 'chime', asks: 'knock', failed: 'low', merged: 'rise' })
    expect(soundsOf({ ...DEFAULT_PREFS, sounds: { asks: 'off' } }).asks).toBe('off')
    expect(soundsOf({ ...DEFAULT_PREFS, sounds: { asks: 'off' } }).done).toBe('chime')
  })

  it('offers every sound it can play, and None', () => {
    const names = SOUND_NAMES.map(([n]) => n)
    for (const n of Object.values(DEFAULT_PREFS.sounds)) expect(names).toContain(n)
    expect(names).toContain('off')
  })
})
