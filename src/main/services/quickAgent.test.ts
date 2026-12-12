import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({}))
import { claudeEvent } from './quickAgent'

describe("Claude Code's stream", () => {
  it('shows what it reads, and takes its answer and session from the result', () => {
    expect(claudeEvent(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'src/a.ts' } }] } }))).toEqual({ progress: 'Reading a.ts' })
    expect(claudeEvent(JSON.stringify({ type: 'result', subtype: 'success', result: 'It is in a.ts', session_id: 's1' }))).toEqual({ result: 'It is in a.ts', session: 's1' })
  })
  it('reports a failed run', () => {
    expect(claudeEvent(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, session_id: 's1' }))).toMatchObject({ error: 'error_max_turns' })
  })
  it('skips what it can’t read', () => {
    expect(claudeEvent('not json')).toBeNull()
    expect(claudeEvent(JSON.stringify({ type: 'system', subtype: 'init' }))).toBeNull()
  })
})
