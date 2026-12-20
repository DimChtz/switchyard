import React, { useEffect, useState } from 'react'
import { plural } from '../../../lib/summary'
import { useAppSelector, useDispatch } from '../../../store/AppStore'
import { agentShort } from '../../../lib/derive'
import { timeAgo } from '../../../lib/status'
import { wsOpen, wsShowView } from '../../../lib/wsStore'
import { Button } from '../../../components/ui'
import { formatCost } from '@shared/usage'
import type { FileDiff, Task } from '@shared/types'
import { costOfCp, filesStat, nameOf, rewindTo, turnTab, useCheckpoints } from './timeline'

/**
 * One turn of the agent's, in a tab: what you asked, what it said, and what it changed, file by
 * file - and rewinding to it. `id` null: the newest checkpoint.
 */
export function TurnTab({ task, id, visible }: { task: Task; id: string | null; visible: boolean }): React.JSX.Element {
  const dispatch = useDispatch()
  const prices = useAppSelector((s) => s.prefs.modelPrices)
  const list = useCheckpoints(task.id, visible)
  const c = list ? (id ? list.find((x) => x.id === id) : list[list.length - 1]) : undefined
  const [diff, setDiff] = useState<{ id: string; files: FileDiff[] } | null>(null)
  const [file, setFile] = useState<string | null>(null)
  const agent = agentShort(task.agentKind) || 'the agent'

  useEffect(() => {
    if (!c || !visible) return
    let cancelled = false
    window.api.checkpoints
      .diff(task.id, c.id)
      .then((files) => {
        if (cancelled) return
        setDiff({ id: c.id, files })
        setFile((f) => (f && files.some((x) => x.path === f) ? f : (files[0]?.path ?? null)))
      })
      .catch(() => !cancelled && setDiff({ id: c.id, files: [] }))
    return () => {
      cancelled = true
    }
  }, [task.id, c?.id, visible, c])

  if (!list) return <Centre text="Loading…" />
  if (!c) return <Centre text={id ? 'This checkpoint is gone.' : 'No checkpoints yet.'} />

  const newest = list[list.length - 1]
  const canRewind = !(c === newest && c.kind !== 'rewind')
  const cost = costOfCp(c, prices)
  const { added, deleted } = filesStat(c)
  const files = diff?.id === c.id ? diff.files : null
  const activeFile = files?.find((f) => f.path === file) ?? null
  const rewind = (): void => {
    void rewindTo(task, c, list, dispatch).then((next) => {
      if (!next) return
      // (Its message for the agent shows in the side bar.)
      wsShowView('timeline')
      wsOpen(task.id, turnTab(next))
    })
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 'none', padding: '12px 16px 10px', display: 'flex', flexDirection: 'column', gap: 8, borderBottom: '1px solid var(--bd-1)', maxHeight: '45%', overflow: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ font: '500 14px var(--font-ui)', color: 'var(--t1)' }}>{nameOf(c, list)}</span>
          <span style={{ font: '11.5px var(--font-mono)', color: 'var(--t4)' }}>
            {timeAgo(c.at)} ago
            {c.files.length ? (
              <>
                {' · '}
                {plural(c.files.length, 'file')} <span style={{ color: 'var(--c-green)' }}>+{added}</span> <span style={{ color: 'var(--c-red)' }}>-{deleted}</span>
              </>
            ) : null}
            {cost != null ? ` · ${formatCost(cost)}` : ''}
          </span>
          <span style={{ flex: 1 }} />
          {canRewind ? (
            <Button size="sm" onClick={rewind} title={c.kind === 'rewind' ? 'Put the files back as they were before this rewind' : 'Put the files back as they were here'}>
              ↶ {c.kind === 'rewind' ? 'Undo this rewind' : 'Rewind here'}
            </Button>
          ) : (
            <span style={{ font: '11.5px var(--font-mono)', color: 'var(--t4)' }}>the files now</span>
          )}
        </div>
        {c.prompt ? <Said who="you" text={c.prompt} /> : null}
        {c.said ? <Said who={agent} text={c.said} accent /> : null}
      </div>
      <div style={{ flex: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '8px 16px', borderBottom: '1px solid var(--bd-1)', minHeight: 40, boxSizing: 'border-box' }}>
        {files === null ? (
          <span style={{ font: '12px var(--font-mono)', color: 'var(--t4)' }}>Loading…</span>
        ) : !files.length ? (
          <span style={{ font: '12px var(--font-mono)', color: 'var(--t4)' }}>{c.kind === 'start' ? 'The files when the session started' : c.kind === 'rewind' ? 'The files were already like that' : 'No file changed'}</span>
        ) : (
          files.map((f) => (
            <span
              key={f.path}
              onClick={() => setFile(f.path)}
              title={f.path}
              style={{
                height: 22,
                padding: '0 8px',
                borderRadius: 6,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                font: '11.5px var(--font-mono)',
                cursor: 'pointer',
                color: f.path === file ? 'var(--t1)' : 'var(--t2)',
                background: f.path === file ? 'var(--bg-panel-3)' : 'transparent',
                border: `1px solid ${f.path === file ? 'var(--bd-5)' : 'var(--bd-2)'}`,
                textDecoration: f.status === 'deleted' ? 'line-through' : 'none'
              }}
            >
              {f.path.split('/').pop()}
              <span style={{ color: 'var(--c-green)' }}>+{f.added}</span>
              <span style={{ color: 'var(--c-red)' }}>-{f.deleted}</span>
            </span>
          ))
        )}
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', background: 'var(--bg-console)', padding: '8px 0' }}>
        {activeFile ? (
          <>
            <div style={{ padding: '0 16px 6px', font: '11.5px var(--font-mono)', color: 'var(--t4)' }}>
              {activeFile.path}
              {activeFile.status !== 'modified' ? ` · ${activeFile.status}` : ''}
            </div>
            {activeFile.lines.length ? (
              activeFile.lines.map((l, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    gap: 12,
                    padding: '0 16px',
                    font: '12px/20px var(--font-mono)',
                    background: l.kind === '+' ? 'color-mix(in srgb, var(--c-green) 8%, transparent)' : l.kind === '-' ? 'color-mix(in srgb, var(--c-red) 8%, transparent)' : 'transparent',
                    color: l.kind === '@' ? 'var(--c-blue)' : l.kind === '+' ? 'var(--c-green)' : l.kind === '-' ? 'var(--c-red)' : 'var(--t2)'
                  }}
                >
                  <span style={{ width: 34, flex: 'none', textAlign: 'right', color: 'var(--t5)' }}>{l.kind === '-' ? l.oldLine : (l.newLine ?? '')}</span>
                  <span style={{ width: 10, flex: 'none', opacity: 0.7 }}>{l.kind === ' ' || l.kind === '@' ? '' : l.kind}</span>
                  <span style={{ whiteSpace: 'pre-wrap' }}>{l.text}</span>
                </div>
              ))
            ) : (
              <div style={{ padding: '6px 16px', color: 'var(--t4)', fontSize: 12.5 }}>Binary file or no textual change.</div>
            )}
          </>
        ) : null}
      </div>
    </div>
  )
}

function Said({ who, text, accent }: { who: string; text: string; accent?: boolean }): React.JSX.Element {
  return (
    <div style={{ font: '12.5px/1.5 var(--font-ui)', color: accent ? 'var(--t2)' : 'var(--t3)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      <span style={{ font: '11px var(--font-mono)', color: accent ? 'var(--c-blue)' : 'var(--t4)' }}>{who} </span>
      {text}
    </div>
  )
}

function Centre({ text }: { text: string }): React.JSX.Element {
  return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t4)', fontSize: 13 }}>{text}</div>
}
