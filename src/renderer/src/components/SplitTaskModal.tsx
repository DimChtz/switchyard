import React, { useEffect, useRef, useState } from 'react'
import { XIcon } from './ui'
import { Chevron } from './ui'
import type { Task } from '@shared/types'
import { Button, FooterNote, Modal, ModalFooter, TextArea, TextInput } from './ui'
import { useDispatch, useGetState } from '../store/AppStore'
import { createParts, newRunId, parseSplit, quickKind, splitPrompt, useQuickProgress, type Part } from '../lib/quickAgent'
import { useHover } from '../lib/useHover'

let show: ((taskId: string) => void) | null = null

/** Has an agent propose smaller tasks for this one, to edit and create (see SplitTaskModal). */
export function askSplit(taskId: string): void {
  show?.(taskId)
}

/** Mounted once (App). */
export function SplitTaskHost(): React.JSX.Element | null {
  const [taskId, setTaskId] = useState<string | null>(null)
  useEffect(() => {
    show = setTaskId
    return () => {
      show = null
    }
  }, [])
  const getState = useGetState()
  const task = taskId ? getState().tasks.find((t) => t.id === taskId) : undefined
  if (!task) return null
  return <SplitTaskModal key={task.id} task={task} onClose={() => setTaskId(null)} />
}

type Phase = { kind: 'reading'; run: string } | { kind: 'failed'; error: string } | { kind: 'ready' }

function SplitTaskModal({ task, onClose }: { task: Task; onClose: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const [phase, setPhase] = useState<Phase>({ kind: 'failed', error: '' })
  const [parts, setParts] = useState<Part[]>([])
  const [archive, setArchive] = useState(true)
  const [open, setOpen] = useState<number | null>(null)
  const progress = useQuickProgress(phase.kind === 'reading' ? phase.run : null)
  const live = useRef(true)
  const s = getState()
  const project = s.projects.find((p) => p.id === task.projectId)
  const agent = quickKind(project, s.prefs) === 'codex' ? 'Codex' : 'Claude Code'

  const read = (): void => {
    if (!project?.repoPath) return setPhase({ kind: 'failed', error: 'This project has no repository folder to read.' })
    const run = newRunId()
    setPhase({ kind: 'reading', run })
    window.api.agents
      .quick({ id: run, kind: quickKind(project, getState().prefs), cwd: project.repoPath, prompt: splitPrompt(task, project) })
      .then((r) => {
        if (!live.current) return
        if (r.error) return setPhase({ kind: 'failed', error: r.error })
        const p = parseSplit(r.text)
        if (!p) return setPhase({ kind: 'failed', error: "The agent's answer wasn't a list of tasks." })
        setParts(p)
        setPhase({ kind: 'ready' })
      })
      .catch((err: unknown) => live.current && setPhase({ kind: 'failed', error: err instanceof Error ? err.message : String(err) }))
  }
  useEffect(() => {
    live.current = true
    read()
    return () => {
      live.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cancel = (): void => {
    if (phase.kind === 'reading') window.api.agents.quickCancel(phase.run)
    onClose()
  }
  const set = (i: number, patch: Partial<Part>): void => setParts((ps) => ps.map((p, k) => (k === i ? { ...p, ...patch } : p)))
  const usable = parts.filter((p) => p.title.trim())
  const create = (): void => {
    if (!usable.length) return
    const ids = createParts(task, usable, getState, dispatch)
    if (archive) dispatch({ type: 'ARCHIVE_TASKS', taskIds: [task.id] })
    dispatch({ type: 'TOAST', text: `${task.key} split into ${ids.length} tasks: ${ids[0]}-${ids[ids.length - 1].split('-').pop()}${archive ? ` (${task.key} archived)` : ''}.`, tone: 'done' })
    onClose()
  }

  return (
    <Modal width={640} top={80} kicker={`Split ${task.key}`} title={task.title} onClose={cancel}>
      <div style={{ padding: '14px 22px 18px', display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '62vh', overflowY: 'auto' }} onKeyDown={(e) => e.stopPropagation()}>
        {phase.kind === 'reading' ? (
          <div style={{ padding: '36px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--c-blue)', animation: 'sy-scene-pulse 1.2s ease-in-out infinite' }} />
            <div style={{ font: '500 13.5px var(--font-ui)', color: 'var(--t1)' }}>{agent} is reading the code to split it…</div>
            <div style={{ font: '12px var(--font-ui)', color: 'var(--t4)', minHeight: 18 }}>{progress ?? 'Read only - nothing is changed.'}</div>
          </div>
        ) : phase.kind === 'failed' ? (
          <div style={{ padding: '28px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}>
            <div style={{ font: '500 13.5px var(--font-ui)', color: 'var(--t1)' }}>Couldn&apos;t split it</div>
            <div style={{ font: '12.5px/1.5 var(--font-ui)', color: 'var(--t3)', maxWidth: 440 }}>{phase.error}</div>
            <Button onClick={read}>Try again</Button>
          </div>
        ) : (
          <>
            <div style={{ font: '12.5px/1.5 var(--font-ui)', color: 'var(--t3)' }}>
              In the order to do them. Edit, remove or add before creating - a task marked <ChainGlyph /> starts from the one before it (its branch builds on that one&apos;s).
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {parts.map((p, i) => (
                <div key={i} style={{ border: '1px solid var(--bd-2)', borderRadius: 9, background: 'var(--bg-panel)', overflow: 'hidden' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px 6px 12px' }}>
                    <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', width: 14, flex: 'none' }}>{i + 1}</span>
                    <TextInput value={p.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="Title" style={{ flex: 1, minWidth: 0, background: 'transparent', border: 'none', fontSize: 13 }} />
                    {i > 0 ? (
                      <RowButton on={p.afterPrevious} title={p.afterPrevious ? `Builds on ${i} - click: starts on its own` : `Starts on its own - click: builds on ${i}`} onClick={() => set(i, { afterPrevious: !p.afterPrevious })}>
                        <ChainGlyph />
                      </RowButton>
                    ) : null}
                    <RowButton title={open === i ? 'Hide the details' : `Details${p.criteria.length ? ` · ${p.criteria.length} criteria` : ''}`} onClick={() => setOpen(open === i ? null : i)}>
                      <Chevron dir={open === i ? 'down' : 'right'} />
                    </RowButton>
                    <RowButton title="Remove this one" onClick={() => setParts((ps) => ps.filter((_, k) => k !== i))}>
                      <XIcon size={11} />
                    </RowButton>
                  </div>
                  {open === i ? (
                    <div style={{ padding: '0 12px 10px 34px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <TextArea rows={4} value={p.description} onChange={(e) => set(i, { description: e.target.value })} placeholder="What to do (Markdown)" />
                      {p.criteria.length ? (
                        <div style={{ font: '12px/1.6 var(--font-ui)', color: 'var(--t3)' }}>
                          {p.criteria.map((c, k) => (
                            <div key={k}>✓ {c}</div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : p.description ? (
                    <div style={{ padding: '0 12px 8px 34px', font: '12px/1.45 var(--font-ui)', color: 'var(--t4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.description.split('\n')[0]}</div>
                  ) : null}
                </div>
              ))}
              <span
                onClick={() => {
                  setParts((ps) => [...ps, { title: '', description: '', criteria: [], afterPrevious: true }])
                  setOpen(parts.length)
                }}
                style={{ alignSelf: 'flex-start', font: '12.5px var(--font-ui)', color: 'var(--t3)', cursor: 'pointer', padding: '4px 2px' }}
              >
                + Add a task
              </span>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t2)', cursor: 'pointer' }}>
              <input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} />
              Archive {task.key} once it&apos;s split
            </label>
          </>
        )}
      </div>
      <ModalFooter>
        <FooterNote>{phase.kind === 'ready' ? `They go to ${task.col === 'ready' ? 'Ready' : 'Backlog'}, in this order` : 'Read only - nothing in the code changes'}</FooterNote>
        <Button size="lg" hint="esc" onClick={cancel}>
          Cancel
        </Button>
        <Button size="lg" variant="primary" disabled={phase.kind !== 'ready' || !usable.length} onClick={create}>
          {phase.kind === 'ready' ? `Create ${usable.length} task${usable.length === 1 ? '' : 's'}` : 'Create tasks'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}

function ChainGlyph(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" style={{ verticalAlign: '-2px' }}>
      <path d="M6 8a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5l-.6.6M8 6a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 6 11.5l.6-.6" />
    </svg>
  )
}

function RowButton({ on, title, onClick, children }: { on?: boolean; title: string; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onClick={onClick}
      title={title}
      style={{ width: 24, height: 24, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 6, cursor: 'pointer', font: '11px var(--font-ui)', color: on ? 'var(--c-blue)' : hover ? 'var(--t1)' : 'var(--t4)', background: on ? 'color-mix(in srgb, var(--c-blue) 12%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 7%, transparent)' : 'transparent' }}
    >
      {children}
    </span>
  )
}
