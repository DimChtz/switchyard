import { describe, expect, it } from 'vitest'
import { claudeLine, claudeWindow, codexLine, newParsed, snapshot } from './agentInsight'

const assistant = (content: unknown[], usage?: Record<string, number>, model = 'claude-opus-5-5') => ({ type: 'assistant', timestamp: '2026-12-03T10:00:00Z', message: { model, content, usage } })
const result = (id: string, text: string) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } })

describe('Claude Code transcripts', () => {
  it('keeps the latest to-do list', () => {
    const p = newParsed('claude')
    claudeLine(p, assistant([{ type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }, { content: 'Test', status: 'pending' }] } }]))
    expect(snapshot(p).todos).toEqual([
      { text: 'Read', status: 'completed' },
      { text: 'Fix', status: 'in_progress' },
      { text: 'Test', status: 'pending' }
    ])
  })

  it('builds the list from the task tools (created, then updated)', () => {
    const p = newParsed('claude')
    claudeLine(p, assistant([{ type: 'tool_use', id: 'c1', name: 'TaskCreate', input: { subject: 'Write the parser' } }]))
    claudeLine(p, result('c1', 'Task #4 created successfully'))
    claudeLine(p, assistant([{ type: 'tool_use', id: 'u1', name: 'TaskUpdate', input: { taskId: '4', status: 'completed' } }]))
    expect(snapshot(p).todos).toEqual([{ text: 'Write the parser', status: 'completed' }])
  })

  it('takes the plan it proposed', () => {
    const p = newParsed('claude')
    claudeLine(p, assistant([{ type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: '# Plan\n1. Do it' } }]))
    expect(snapshot(p).plan?.text).toBe('# Plan\n1. Do it')
  })

  it("measures the context from the last message's usage (and starts over after a compaction)", () => {
    const p = newParsed('claude')
    claudeLine(p, assistant([], { input_tokens: 10, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 2_000, output_tokens: 500 }))
    expect(snapshot(p).context).toEqual({ used: 52_510, window: 200_000, model: 'claude-opus-5-5' })
    claudeLine(p, { type: 'system', subtype: 'compact_boundary' })
    expect(snapshot(p).context?.used).toBe(0)
  })

  it('knows the long-context window', () => {
    expect(claudeWindow('claude-sonnet-5-5[1m]', 1000)).toBe(1_000_000)
    expect(claudeWindow('claude-sonnet-5-5', 250_000)).toBe(1_000_000)
    expect(claudeWindow('claude-sonnet-5-5', 1000)).toBe(200_000)
  })

  it('lists the artifacts it published, with their titles, once each', () => {
    const p = newParsed('claude')
    claudeLine(p, assistant([{ type: 'tool_use', id: 'a1', name: 'Artifact', input: { file_path: 'C:/tmp/report.html', title: 'Weekly report' } }]))
    claudeLine(p, result('a1', 'Published: https://claude.ai/code/artifact/0b5f-12ab (private)'))
    claudeLine(p, assistant([{ type: 'tool_use', id: 'a2', name: 'Artifact', input: { url: 'https://claude.ai/code/artifact/0b5f-12ab' } }]))
    claudeLine(p, result('a2', 'Updated https://claude.ai/code/artifact/0b5f-12ab'))
    expect(snapshot(p).artifacts).toEqual([{ url: 'https://claude.ai/code/artifact/0b5f-12ab', title: 'Weekly report', at: Date.parse('2026-12-03T10:00:00Z') }])
  })
})

describe('Codex rollout logs', () => {
  it('reads its plan steps and its context window', () => {
    const p = newParsed('codex')
    codexLine(p, { type: 'turn_context', payload: { model: 'gpt-5-codex' } })
    codexLine(p, { type: 'response_item', payload: { type: 'function_call', name: 'update_plan', arguments: JSON.stringify({ plan: [{ step: 'Look', status: 'completed' }, { step: 'Change', status: 'in_progress' }] }) } })
    codexLine(p, { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 30_000, output_tokens: 1_000, total_tokens: 31_000 }, model_context_window: 272_000 } } })
    const s = snapshot(p)
    expect(s.todos).toEqual([
      { text: 'Look', status: 'completed' },
      { text: 'Change', status: 'in_progress' }
    ])
    expect(s.context).toEqual({ used: 31_000, window: 272_000, model: 'gpt-5-codex' })
  })
})
