import { describe, expect, it } from 'vitest'
import { claudeLine, codexLine, conversationIndex, lineDiff, readConversation, backgroundSubagents, newConversation, searchEntries, toolItem } from './conversation'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'fs'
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

describe('what else happened in a turn', () => {
  it('shows its thinking, an interruption and an API error', () => {
    const p = newConversation('claude')
    claudeLine(p, assistant('m1', [{ type: 'thinking', thinking: 'Hmm, the cache.' }]))
    claudeLine(p, assistant('m1', [{ type: 'text', text: 'Fixing it.' }]))
    claudeLine(p, user([{ type: 'text', text: '[Request interrupted by user for tool use]' }]))
    claudeLine(p, { ...assistant('m2', [{ type: 'text', text: 'API Error: 529 Overloaded' }]), isApiErrorMessage: true })
    expect(p.items).toMatchObject([
      { kind: 'thinking', text: 'Hmm, the cache.' },
      { kind: 'assistant', text: 'Fixing it.' },
      { kind: 'note', tone: 'interrupt' },
      { kind: 'note', tone: 'error', text: 'API Error: 529 Overloaded' }
    ])
  })

  it('keeps the summary a compaction left, on it', () => {
    const p = newConversation('claude')
    claudeLine(p, { type: 'system', subtype: 'compact_boundary', timestamp: at })
    claudeLine(p, { ...user('This session is being continued… Summary: fixed the flicker.'), isCompactSummary: true })
    expect(p.items).toMatchObject([{ kind: 'compact', summary: 'This session is being continued… Summary: fixed the flicker.' }])
  })

  it('counts a subagent’s steps on it', () => {
    const p = newConversation('claude')
    claudeLine(p, assistant('m1', [{ type: 'tool_use', id: 's1', name: 'Task', input: { description: 'Find uses', prompt: 'Find every use of x', subagent_type: 'Explore' } }]))
    claudeLine(p, { ...assistant('x1', [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'x' } }]), isSidechain: true })
    claudeLine(p, { ...assistant('x2', [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'a.ts' } }]), isSidechain: true })
    expect(p.items).toMatchObject([{ kind: 'tool', sub: { type: 'Explore', prompt: 'Find every use of x', steps: 2, last: 'Reading a.ts' } }])
  })

  it('never gives two entries the same id', () => {
    const p = newConversation('claude')
    claudeLine(p, assistant('m1', [{ type: 'text', text: 'One' }]))
    claudeLine(p, assistant('m1', [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }]))
    claudeLine(p, assistant('m1', [{ type: 'text', text: 'Two' }]))
    const ids = p.items.map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('reads Codex’s reasoning and a turn you stopped', () => {
    const p = newConversation('codex')
    codexLine(p, { type: 'response_item', timestamp: at, payload: { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Checking the tests' }] } })
    codexLine(p, { type: 'event_msg', timestamp: at, payload: { type: 'turn_aborted' } })
    expect(p.items).toMatchObject([{ kind: 'thinking', text: 'Checking the tests' }, { kind: 'note', tone: 'interrupt' }])
  })
})

describe('an edit as a line diff', () => {
  it('counts only the lines that changed, with a couple around them', () => {
    const a = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const b = ['a', 'b', 'c', 'd', 'E', 'f', 'g', 'h']
    expect(lineDiff(a, b)).toEqual({ lines: [' c', ' d', '-e', '+E', ' f', ' g'], added: 1, removed: 1 })
    expect(toolItem('e', 0, 'Edit', { file_path: 'x.ts', old_string: a.join('\n'), new_string: b.join('\n') })).toMatchObject({ added: 1, removed: 1 })
  })

  it('marks the unchanged lines it leaves out between changes', () => {
    const a = ['1', '2', '3', '4', '5', '6', '7', '8', '9']
    const b = ['X', '2', '3', '4', '5', '6', '7', '8', 'Y']
    expect(lineDiff(a, b).lines).toEqual(['-1', '+X', ' 2', ' 3', '…', ' 7', ' 8', '-9', '+Y'])
  })
})

describe('reading a log while it grows', () => {
  it('loses nothing when reads overlap', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sy-conv-'))
    const path = join(dir, 'grow.jsonl')
    const line = (n: number): string => `${JSON.stringify({ type: 'assistant', timestamp: '2026-12-14T08:00:00Z', message: { id: `m${n}`, content: [{ type: 'text', text: `answer ${n}` }] } })}\n`
    writeFileSync(path, line(0))
    const reads: Promise<unknown>[] = []
    for (let n = 1; n <= 40; n++) {
      // Half a line, a read, the rest of it, another read - all at once.
      const s = line(n)
      appendFileSync(path, s.slice(0, 30))
      reads.push(readConversation(path, 'claude'))
      appendFileSync(path, s.slice(30))
      reads.push(readConversation(path, 'claude'))
    }
    await Promise.all(reads)
    const conv = await readConversation(path, 'claude')
    expect(conv?.items.map((i) => (i.kind === 'assistant' ? i.text : i.kind))).toEqual(Array.from({ length: 41 }, (_, n) => `answer ${n}`))
  })
})

describe('subagents, from their own logs', () => {
  const L = (o: unknown): string => `${JSON.stringify(o)}\n`
  it('shows a background one at work - its steps and the last - until it says it finished', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sy-sub-'))
    const main = join(dir, 's.jsonl')
    writeFileSync(
      main,
      L({ type: 'assistant', timestamp: '2026-12-20T08:00:00Z', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Agent', input: { description: 'Audit', prompt: 'Audit it', subagent_type: 'general-purpose', run_in_background: true } }] } }) +
        L({ type: 'user', timestamp: '2026-12-20T08:00:01Z', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'launched' }] } })
    )
    mkdirSync(join(dir, 's', 'subagents'), { recursive: true })
    const meta = join(dir, 's', 'subagents', 'agent-x.meta.json')
    writeFileSync(meta, JSON.stringify({ toolUseId: 'tu1', requestShape: 'background' }))
    writeFileSync(
      join(dir, 's', 'subagents', 'agent-x.jsonl'),
      L({ isSidechain: true, type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Grep', input: { pattern: 'x' } }] } }) +
        L({ isSidechain: true, type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Read', input: { file_path: 'src/a.ts' } }] } })
    )
    const conv = await readConversation(main, 'claude')
    const tool = conv?.items.find((i) => i.kind === 'tool')
    expect(tool?.kind === 'tool' && tool.sub).toMatchObject({ steps: 2, background: true, working: true })
    expect(await backgroundSubagents(main)).toHaveLength(1)
    writeFileSync(meta, JSON.stringify({ toolUseId: 'tu1', requestShape: 'background', finished: true }))
    expect(await backgroundSubagents(main)).toHaveLength(0)
    const after = await readConversation(main, 'claude')
    const t2 = after?.items.find((i) => i.kind === 'tool')
    expect(t2?.kind === 'tool' && t2.sub?.working).toBe(false)
  })
})
