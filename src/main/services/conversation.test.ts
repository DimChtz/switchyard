import { describe, expect, it } from 'vitest'
import { claudeLine, codexLine, conversationIndex, newConversation, searchEntries, toolItem } from './conversation'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const at = '2026-12-04T08:00:00Z'
const assistant = (id: string, content: unknown[]) => ({ type: 'assistant', timestamp: at, message: { id, content } })
const user = (content: unknown) => ({ type: 'user', timestamp: at, message: { content } })

describe('Claude Code conversations', () => {
  it('shows your messages and its answers, a message’s text blocks as one answer', () => {
    const p = newConversation('claude')
    claudeLine(p, user('Fix the flicker'))
    claudeLine(p, assistant('m1', [{ type: 'text', text: 'Looking.' }]))
    claudeLine(p, assistant('m1', [{ type: 'text', text: 'Found it.' }]))
    expect(p.items.map((i) => [i.kind, 'text' in i ? i.text : ''])).toEqual([
      ['user', 'Fix the flicker'],
      ['assistant', 'Looking.\n\nFound it.']
    ])
  })

  it('puts a tool call on a line, with its result and the lines an edit changed', () => {
    const p = newConversation('claude')
    claudeLine(p, assistant('m1', [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'src/a.ts', old_string: 'a\nb', new_string: 'c' } }]))
    claudeLine(p, user([{ type: 'tool_result', tool_use_id: 'e1', content: 'ok' }]))
    claudeLine(p, assistant('m2', [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm test' } }]))
    claudeLine(p, user([{ type: 'tool_result', tool_use_id: 'b1', is_error: true, content: [{ type: 'text', text: 'FAIL' }] }]))
    const [edit, run] = p.items
    expect(edit).toMatchObject({ kind: 'tool', what: 'Editing a.ts', file: 'src/a.ts', added: 1, removed: 2, status: 'ok', diff: '-a\n-b\n+c' })
    expect(run).toMatchObject({ kind: 'tool', command: 'npm test', status: 'error', output: 'FAIL' })
  })

  it("doesn't take a search's folder for a file", () => {
    expect(toolItem('g', 0, 'Grep', { pattern: 'x', path: 'src' }).file).toBeNull()
  })

  it('shows a slash command by its name, and leaves out Claude Code’s own notes and sidechains', () => {
    const p = newConversation('claude')
    claudeLine(p, user('<command-name>/compact</command-name>\n<command-args></command-args>'))
    claudeLine(p, user('<local-command-stdout>done</local-command-stdout>'))
    claudeLine(p, { ...user('from a subagent'), isSidechain: true })
    claudeLine(p, { type: 'system', subtype: 'compact_boundary', timestamp: at })
    expect(p.items.map((i) => i.kind)).toEqual(['command', 'compact'])
    expect(p.items[0]).toMatchObject({ text: '/compact' })
  })

  it('keeps what a slash command said back, on it', () => {
    const p = newConversation('claude')
    claudeLine(p, user('<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>'))
    claudeLine(p, user('<local-command-stdout>Set model to `claude-opus-5-5`</local-command-stdout>'))
    expect(p.items).toMatchObject([{ kind: 'command', text: '/model opus', output: 'Set model to claude-opus-5-5' }])
  })

  it('shows a message sent while it worked (handed over mid-turn), and your text beside what the editor added', () => {
    const p = newConversation('claude')
    claudeLine(p, user([{ type: 'text', text: '<ide_opened_file>The user opened a.ts</ide_opened_file>' }, { type: 'text', text: 'First' }]))
    claudeLine(p, user([{ type: 'text', text: '<pasted_content id="1">\nhey, a few things\n</pasted_content>' }]))
    claudeLine(p, { type: 'attachment', timestamp: at, attachment: { type: 'queued_command', commandMode: 'prompt', prompt: [{ type: 'text', text: '<ide_selection>x</ide_selection>\nAlso this' }, { type: 'image' }] } })
    claudeLine(p, { type: 'attachment', timestamp: at, attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'And that' } })
    claudeLine(p, { type: 'attachment', timestamp: at, attachment: { type: 'queued_command', prompt: '<task-notification>done</task-notification>' } })
    expect(p.items.map((i) => (i.kind === 'user' ? [i.text, i.images] : i.kind))).toEqual([
      ['First', 0],
      ['hey, a few things', 0],
      ['Also this', 1],
      ['And that', 0]
    ])
  })

  it('keeps plans and to-do lists where they happened', () => {
    const p = newConversation('claude')
    claudeLine(p, assistant('m1', [{ type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: '# Plan' } }]))
    claudeLine(p, assistant('m2', [{ type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'A', status: 'completed' }] } }]))
    expect(p.items).toMatchObject([
      { kind: 'plan', text: '# Plan' },
      { kind: 'todos', todos: [{ text: 'A', status: 'completed' }] }
    ])
  })
})

describe('Codex conversations', () => {
  const item = (payload: Record<string, unknown>) => ({ type: 'response_item', timestamp: at, payload })
  it('reads messages, shell calls (with their exit code) and patches', () => {
    const p = newConversation('codex')
    codexLine(p, item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…</environment_context>' }] }))
    codexLine(p, item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add a test' }] }))
    codexLine(p, item({ type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['bash', '-lc', 'npm test'] }) }))
    codexLine(p, item({ type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ output: 'boom', metadata: { exit_code: 1 } }) }))
    codexLine(p, item({ type: 'custom_tool_call', name: 'apply_patch', call_id: 'c2', input: '*** Begin Patch\n*** Update File: src/a.ts\n-old\n+new\n+more\n*** End Patch' }))
    codexLine(p, item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] }))
    expect(p.items).toMatchObject([
      { kind: 'user', text: 'Add a test' },
      { kind: 'tool', command: 'npm test', status: 'error', output: 'boom' },
      { kind: 'tool', name: 'apply_patch', file: 'src/a.ts', added: 2, removed: 1 },
      { kind: 'assistant', text: 'Done.' }
    ])
  })
})

describe('questions the agent asks', () => {
  it('keeps AskUserQuestion’s questions and options', () => {
    const p = newConversation('claude')
    claudeLine(p, assistant('m1', [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Which storage?', header: 'Storage', multiSelect: false, options: [{ label: 'SQLite', description: 'local' }, { label: 'Postgres', description: 'server' }] }] } }]))
    expect(p.items[0]).toMatchObject({ kind: 'tool', status: 'running', questions: [{ question: 'Which storage?', header: 'Storage', options: [{ label: 'SQLite' }, { label: 'Postgres' }] }] })
  })
})

describe('searching conversations', () => {
  const entries = [
    { id: 'u1', at: 1, kind: 'user' as const, text: 'Add a retry to the upload' },
    { id: 'a1', at: 2, kind: 'assistant' as const, text: 'I added exponential backoff to the upload retry loop.' },
    { id: 'x1', at: 3, kind: 'tool' as const, text: 'Running npm test: npm test -- upload' }
  ]

  it('finds entries with every word, newest first, with the text around it', () => {
    expect(searchEntries(entries, 'upload RETRY').map((h) => h.entry.id)).toEqual(['a1', 'u1'])
    expect(searchEntries(entries, 'backoff')[0].snippet).toContain('exponential backoff')
    expect(searchEntries(entries, 'nothing here')).toEqual([])
    expect(searchEntries(entries, '  ')).toEqual([])
  })

  it('indexes the whole log - more than the view keeps', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sy-conv-'))
    const path = join(dir, 't.jsonl')
    const line = (i: number): string => JSON.stringify({ type: 'user', timestamp: new Date(1000 + i).toISOString(), message: { content: `message number ${i}` } })
    writeFileSync(path, Array.from({ length: 1000 }, (_, i) => line(i)).join('\n') + '\n')
    const idx = await conversationIndex(path, 'claude')
    expect(idx).toHaveLength(1000)
    expect(searchEntries(idx, 'number 3').some((h) => h.entry.text === 'message number 3')).toBe(true)
  })
})
