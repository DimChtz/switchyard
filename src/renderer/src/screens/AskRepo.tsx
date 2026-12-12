import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Project } from '@shared/types'
import { shallowEqual, useAppSelector, useDispatch, useGetState } from '../store/AppStore'
import { Button, PAGE_HEAD, PAGE_META, PAGE_TITLE, PANE_BOX, Select } from '../components/ui'
import { Markdown } from '../lib/markdown'
import { LinkPeek } from '../components/LinkPeek'
import { newRunId, quickKind, useQuickProgress } from '../lib/quickAgent'
import { nextTaskKey } from '../lib/derive'
import { openWeb } from '../lib/webTabs'
import { useHover } from '../lib/useHover'

/**
 * Ask the repo: questions about a project's code, answered by a read-only agent (Claude Code or Codex)
 * that reads what it needs - no task, no worktree, nothing changed. A thread per project; a follow-up
 * continues the same conversation. An answer that turns out to be work becomes a task in a click.
 */

interface Turn {
  q: string
  a: string | null
  error: string | null
  at: number
}
interface Thread {
  session: string | null
  turns: Turn[]
}

const KEY = 'sy.askRepo'
let threads: Record<string, Thread> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
})()
const listeners = new Set<() => void>()
let version = 0
function changed(): void {
  version++
  try {
    localStorage.setItem(KEY, JSON.stringify(threads))
  } catch {
    // (Only the history.)
  }
  listeners.forEach((f) => f())
}
const EMPTY: Thread = { session: null, turns: [] }
function useThread(projectId: string): Thread {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  return threads[projectId] ?? EMPTY
}
function setThread(projectId: string, fn: (t: Thread) => Thread): void {
  threads = { ...threads, [projectId]: fn(threads[projectId] ?? EMPTY) }
  changed()
}

/** What's running per project (one question at a time). */
const runs = new Map<string, string>()

const EXAMPLES = ['Where is authentication handled?', 'How does a request get from the UI to the database?', 'What would it take to add dark mode?', 'Which parts have no tests?']

function askPrompt(q: string, project: Project, earlier: Turn[]): string {
  const context = earlier
    .filter((t) => t.a)
    .slice(-2)
    .map((t) => `Earlier question: ${t.q}\nYour answer: ${t.a}`)
    .join('\n\n')
  return [
    `Answer a question about the ${project.name} codebase (this folder). Read the code as you need to - read only, don't change anything.`,
    'Be specific and brief: name the files (relative paths in backticks, with a line number where it helps, like `src/app.ts:42`), quote only the lines that matter, and say plainly when something isn\'t there.',
    context ? `\n${context}\n` : '',
    `Question: ${q}`
  ]
    .filter(Boolean)
    .join('\n')
}

export function AskRepo(): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const projects = useAppSelector((s) => s.projects.filter((p) => p.repoPath), shallowEqual)
  const current = useAppSelector((s) => s.projectId)
  const [projectId, setProjectId] = useState<string | null>(() => (current && projects.some((p) => p.id === current) ? current : (projects[0]?.id ?? null)))
  const project = projects.find((p) => p.id === projectId) ?? projects[0]
  const thread = useThread(project?.id ?? '')
  const [text, setText] = useState('')
  const [run, setRun] = useState<string | null>(project ? (runs.get(project.id) ?? null) : null)
  const progress = useQuickProgress(run)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const agent = project ? (quickKind(project, getState().prefs) === 'codex' ? 'Codex' : 'Claude Code') : ''

  useEffect(() => setRun(project ? (runs.get(project.id) ?? null) : null), [project?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const lastAnswer = thread.turns[thread.turns.length - 1]?.a
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [thread.turns.length, run, lastAnswer])

  if (!project) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', font: '13px var(--font-ui)', color: 'var(--t4)' }}>Add a project with a repository to ask about its code.</div>
    )
  }

  const ask = (q: string): void => {
    const question = q.trim()
    if (!question || runs.has(project.id)) return
    const id = newRunId()
    runs.set(project.id, id)
    setRun(id)
    setText('')
    const earlier = thread.turns
    const kind = quickKind(project, getState().prefs)
    setThread(project.id, (t) => ({ ...t, turns: [...t.turns, { q: question, a: null, error: null, at: Date.now() }] }))
    window.api.agents
      .quick({ id, kind, cwd: project.repoPath!, prompt: kind === 'claude' && thread.session ? `${question}\n\n(Same rules: read only, name the files.)` : askPrompt(question, project, earlier), resume: kind === 'claude' ? thread.session : null })
      .then((r) =>
        setThread(project.id, (t) => ({
          session: r.session ?? t.session,
          turns: t.turns.map((x, i) => (i === t.turns.length - 1 ? { ...x, a: r.error ? null : r.text.trim(), error: r.error } : x))
        }))
      )
      .catch((err: unknown) => setThread(project.id, (t) => ({ ...t, turns: t.turns.map((x, i) => (i === t.turns.length - 1 ? { ...x, error: err instanceof Error ? err.message : String(err) } : x)) })))
      .finally(() => {
        runs.delete(project.id)
        setRun((cur) => (cur === id ? null : cur))
      })
  }
  const stop = (): void => {
    if (run) window.api.agents.quickCancel(run)
  }
  const makeTask = (t: Turn): void => {
    const s = getState()
    const key = nextTaskKey(s.tasks, project, s.keyHigh)
    const title = t.q.replace(/\?$/, '').slice(0, 80)
    dispatch({ type: 'AGENT_ADD_TASK', key, projectId: project.id, title, desc: `${t.q}\n\n**What ${agent} found in the code:**\n\n${t.a ?? ''}`, col: 'backlog' })
    dispatch({ type: 'TOAST', text: `${key} added to ${project.name}'s Backlog.`, tone: 'done', action: { label: 'Open', run: () => dispatch({ type: 'OPEN_TASK_SHEET', taskId: key }) } })
  }
  const abs = (rel: string): string => {
    const root = project.repoPath!
    const sep = root.includes('\\') ? '\\' : '/'
    return `${root.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}`
  }
  const md = {
    onLink: (href: string, e: React.MouseEvent) => (e.shiftKey || !/^https?:/.test(href) ? window.api.sys.openExternal(href) : openWeb(href)),
    onPath: (path: string) => dispatch({ type: 'OPEN_FILE_PREVIEW', projectId: project.id, path: path.replace(/^\.\//, '') }),
    peek: (w: { href: string } | { path: string; line: number | null }): React.ReactNode =>
      'href' in w ? (/^https?:/.test(w.href) ? <LinkPeek peek={{ kind: 'url', url: w.href }} /> : null) : <LinkPeek peek={{ kind: 'file', abs: abs(w.path.replace(/^\.\//, '')), rel: w.path, line: w.line }} />
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={PAGE_HEAD}>
        <span style={PAGE_TITLE}>Ask the repo</span>
        <span style={PAGE_META}>{agent} reads the code to answer · read only</span>
        <div style={{ flex: 1 }} />
        {projects.length > 1 ? <Select value={project.id} options={projects.map((p) => [p.id, p.name] as [string, string])} onChange={setProjectId} /> : null}
        {thread.turns.length ? (
          <Button size="sm" disabled={!!run} onClick={() => setThread(project.id, () => EMPTY)} title="Start over - a new conversation">
            New thread
          </Button>
        ) : null}
      </div>
      <div style={{ ...PANE_BOX, flex: 1, minHeight: 0, margin: '0 6px 6px', display: 'flex', flexDirection: 'column', background: 'var(--bg-app)' }}>
        <div ref={scroller} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div style={{ maxWidth: 760, margin: '0 auto', padding: '28px 24px', display: 'flex', flexDirection: 'column', gap: 22 }}>
            {!thread.turns.length ? (
              <div style={{ padding: '8vh 0 0', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 14 }}>
                <span style={{ width: 44, height: 44, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-panel)', border: '1px solid var(--bd-2)', color: 'var(--c-blue)' }}>
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="9" cy="9" r="6" />
                    <path d="m13.5 13.5 4 4M7.2 7.4a1.9 1.9 0 0 1 3.6.8c0 1.2-1.8 1.5-1.8 2.6M9 12.6v.1" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ font: '600 16px var(--font-ui)', color: 'var(--t1)' }}>Ask anything about {project.name}</div>
                  <div style={{ font: '13px/1.55 var(--font-ui)', color: 'var(--t3)', maxWidth: 440, textWrap: 'pretty' } as React.CSSProperties}>
                    {agent} reads the code to answer - nothing is changed, and no task or worktree is made. When an answer turns into work, make it a task.
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, maxWidth: 560, marginTop: 6 }}>
                  {EXAMPLES.map((e) => (
                    <Chip key={e} onClick={() => ask(e)}>
                      {e}
                    </Chip>
                  ))}
                </div>
              </div>
            ) : null}
            {thread.turns.map((t, i) => (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ alignSelf: 'flex-end', maxWidth: '85%', padding: '8px 12px', borderRadius: 12, background: 'color-mix(in srgb, var(--ov) 7%, transparent)', border: '1px solid var(--bd-2)', font: '13px/1.55 var(--font-ui)', color: 'var(--t1)', whiteSpace: 'pre-wrap' }}>{t.q}</div>
                {t.a ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <Markdown text={t.a} options={md} />
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Button size="xs" onClick={() => makeTask(t)} title="A task in Backlog: this question, with the answer as its starting point">
                        Make it a task
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => window.api.sys.copy(t.a ?? '')}>
                        Copy
                      </Button>
                    </div>
                  </div>
                ) : t.error ? (
                  <div style={{ font: '12.5px/1.5 var(--font-ui)', color: 'var(--c-red)' }}>
                    {t.error}{' '}
                    <a onClick={() => ask(t.q)} style={{ marginLeft: 6 }}>
                      Ask again
                    </a>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t3)' }}>
                    <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--c-blue)', animation: 'sy-scene-pulse 1.2s ease-in-out infinite' }} />
                    {progress ?? `${agent} is reading the code…`}
                    <a onClick={stop} style={{ marginLeft: 6, color: 'var(--t4)' }}>
                      Stop
                    </a>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
        <div style={{ flex: 'none', padding: '8px 16px 14px' }}>
          <div style={{ maxWidth: 760, margin: '0 auto', display: 'flex', alignItems: 'flex-end', gap: 8, padding: '10px 10px 10px 14px', borderRadius: 12, border: '1px solid var(--bd-3)', background: 'var(--bg-panel)' }}>
            <textarea
              ref={input}
              autoFocus
              value={text}
              rows={Math.min(6, Math.max(1, text.split('\n').length))}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  ask(text)
                }
              }}
              placeholder={thread.turns.length ? 'Ask a follow-up…' : `Ask about ${project.name}'s code…`}
              style={{ flex: 1, minWidth: 0, resize: 'none', background: 'transparent', border: 'none', outline: 'none', color: 'var(--t1)', font: '13px/1.55 var(--font-ui)', padding: '3px 0' }}
            />
            <button
              onClick={() => (run ? stop() : ask(text))}
              disabled={!run && !text.trim()}
              title={run ? 'Stop' : 'Ask (Enter)'}
              style={{ flex: 'none', width: 28, height: 28, borderRadius: 8, border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: run || text.trim() ? 'var(--bg-app)' : 'var(--t4)', background: run || text.trim() ? 'var(--t1)' : 'color-mix(in srgb, var(--ov) 8%, transparent)' }}
            >
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                {run ? <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" fill="currentColor" stroke="none" /> : <path d="M7 11.5v-9M3 6.5l4-4 4 4" />}
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Chip({ onClick, children }: { onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onClick={onClick}
      style={{ padding: '6px 12px', borderRadius: 16, cursor: 'pointer', font: '12.5px var(--font-ui)', color: hover ? 'var(--t1)' : 'var(--t2)', border: `1px solid ${hover ? 'var(--bd-4)' : 'var(--bd-2)'}`, background: hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'var(--bg-panel)' }}
    >
      {children}
    </span>
  )
}
