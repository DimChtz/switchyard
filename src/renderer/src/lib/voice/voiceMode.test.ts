import { describe, expect, it, vi } from 'vitest'
vi.mock('./voice', () => ({ transcribeAudio: vi.fn() }))
import { forSpeech } from './voiceMode'

describe('voice mode', () => {
  it('reads an answer without its code or Markdown', () => {
    expect(forSpeech('## Done\n\nI changed `upload.ts`:\n\n```ts\nconst x = 1\n```\n- **retries** now')).toBe('Done I changed upload.ts: (code) retries now')
  })
  it('reads only the start of a long answer', () => {
    const long = 'First sentence here. '.repeat(40)
    const said = forSpeech(long, 100)
    expect(said.length).toBeLessThan(140)
    expect(said.endsWith('The rest is on screen.')).toBe(true)
  })
})
