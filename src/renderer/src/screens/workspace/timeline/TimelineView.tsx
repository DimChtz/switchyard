import React from 'react'
import { plural } from '../../../lib/summary'
import { useAppSelector, useDispatch } from '../../../store/AppStore'
import { useHover } from '../../../lib/useHover'
import { agentShort } from '../../../lib/derive'
import { timeAgo } from '../../../lib/status'
import { wsOpen } from '../../../lib/wsStore'
import { Button, useContextMenu } from '../../../components/ui'
import { formatCost } from '@shared/usage'
import type { Checkpoint, Task } from '@shared/types'
import { PanelHeader, type PanelChrome } from '../layout/PanelHeader'
import { beforeLastTurn, costOfCp, filesStat, nameOf, rewindTo, setTell, turnTab, useCheckpoints, useTell } from './timeline'

/**
 * The Timeline side bar: the agent's turns, newest first - what you asked, what it said, what it
 * changed. A click opens the turn in a tab (its changes, file by file); rewind is on each row's
 * hover and right-click, and in the turn's tab.
 */
export function TimelineView({ task, chrome, activeId }: { task: Task; chrome: PanelChrome; activeId: string | null }): React.JSX.Element {
  const dispatch = useDispatch()
  const prices = useAppSelector((s) => s.prefs.modelPrices)
  const list = useCheckpoints(task.id)
  const agent = agentShort(task.agentKind) || 'the agent'
  const newest = [...(list ?? [])].reverse()
  const undo = beforeLastTurn(list)
  const rewind = (c: Checkpoint): void => {
    if (!list) return
    void rewindTo(task, c, list, dispatch).then((id) => id && wsOpen(task.id, turnTab(id)))
  }
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <PanelHeader title="Timeline" chrome={chrome} />
      <div style={{ flex: 'none', padding: '0 12px 8px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1, font: '11.5px var(--font-mono)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {list === null ? 'Loading…' : plural(list.filter((c) => c.kind === 'turn').length, 'turn')}
        </span>
        <Button size="xs" disabled={!undo} onClick={() => undo && rewind(undo.before)} title={undo ? `Put the files back as they were before turn ${undo.turn.turn}` : 'No turn to undo yet'}>
          Undo last turn
        </Button>
      </div>
      <TellBox task={task} />
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '2px 8px 16px' }}>
        {list && !list.length ? (
          <div style={{ padding: '12px 6px', font: '12px/1.55 var(--font-ui)', color: 'var(--t4)', textWrap: 'pretty' }}>
            No checkpoints yet. The files are saved when {agent} starts and after each of its turns - then you can see what every turn changed, and rewind to any of them.
          </div>
        ) : null}
        {newest.map((c, i) => (
          <TurnRow
            key={c.id}
            c={c}
            name={list ? nameOf(c, list) : ''}
            agent={agent}
            first={i === 0}
            last={i === newest.length - 1}
            selected={activeId === c.id}
            cost={costOfCp(c, prices)}
            // (Rewinding to the newest changes nothing - unless it's a rewind, to undo.)
            canRewind={!(i === 0 && c.kind !== 'rewind')}
            onOpen={() => wsOpen(task.id, turnTab(c.id))}
            onRewind={() => rewind(c)}
          />
        ))}
      </div>
    </div>
  )
}

function TurnRow({
  c,
  name,
  agent,
  first,
  last,
  selected,
  cost,
  canRewind,
  onOpen,
  onRewind
}: {
  c: Checkpoint
  name: string
  agent: string
  first: boolean
  last: boolean
  selected: boolean
  cost: number | null
  canRewind: boolean
  onOpen: () => void
  onRewind: () => void
}): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const { added, deleted } = filesStat(c)
  const color = c.kind === 'turn' ? 'var(--c-blue)' : c.kind === 'rewind' ? 'var(--c-amber)' : 'var(--t4)'
  const rewindLabel = c.kind === 'rewind' ? 'Undo this rewind' : 'Rewind here'
  const ctx = useContextMenu(() => [{ label: 'Open', onClick: onOpen }, ...(canRewind ? [{ label: `↶ ${rewindLabel}…`, separatorBefore: true, onClick: onRewind }] : [])])
  return (
    <div onClick={onOpen} onContextMenu={ctx.onContextMenu} {...hoverProps} style={{ display: 'flex', gap: 8, cursor: 'pointer' }}>
      {/* The line down the timeline, and this checkpoint's dot on it. */}
      <div style={{ width: 12, flex: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <span style={{ width: 1, height: 12, background: first ? 'transparent' : 'var(--bd-3)' }} />
        <span style={{ width: 9, height: 9, borderRadius: '50%', flex: 'none', background: selected ? color : 'var(--bg-app)', border: `2px solid ${color}`, boxSizing: 'border-box' }} />
        <span style={{ width: 1, flex: 1, background: last ? 'transparent' : 'var(--bd-3)' }} />
      </div>
      <div
        style={{
          position: 'relative',
          flex: 1,
          minWidth: 0,
          margin: '3px 0',
          padding: '6px 8px',
          borderRadius: 7,
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
          background: selected ? 'var(--bg-panel-3)' : hover ? 'var(--bg-hover)' : 'transparent'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)', whiteSpace: 'nowrap' }}>{name}</span>
          <span style={{ flex: 1 }} />
          <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', whiteSpace: 'nowrap' }}>{timeAgo(c.at)} ago</span>
        </div>
        {c.prompt ? <Quote who="you" text={c.prompt} /> : null}
        {c.said ? <Quote who={agent} text={c.said} accent /> : null}
        {c.files.length || cost != null ? (
          <div style={{ display: 'flex', gap: 8, font: '11px var(--font-mono)', color: 'var(--t3)' }}>
            {c.files.length ? (
              <span>
                {plural(c.files.length, 'file')} <span style={{ color: 'var(--c-green)' }}>+{added}</span> <span style={{ color: 'var(--c-red)' }}>-{deleted}</span>
              </span>
            ) : null}
            {cost != null ? <span title="What the turn cost, at API prices">{formatCost(cost)}</span> : null}
          </div>
        ) : null}
        {/* Over the row's corner on hover - it moves nothing. */}
        {canRewind ? (
          <span
            role="button"
            title={`${rewindLabel} - put the files back as they were ${c.kind === 'rewind' ? 'before it' : 'here'}`}
            aria-label={rewindLabel}
            onClick={(e) => {
              e.stopPropagation()
              onRewind()
            }}
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              height: 20,
              padding: '0 7px',
              borderRadius: 5,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              font: '11px var(--font-ui)',
              color: 'var(--t2)',
              background: 'var(--bg-panel-3)',
              border: '1px solid var(--bd-3)',
              visibility: hover ? 'visible' : 'hidden',
              cursor: 'pointer'
            }}
          >
            ↶ {c.kind === 'rewind' ? 'Undo' : 'Rewind'}
          </span>
        ) : null}
      </div>
      {ctx.menu}
    </div>
  )
}

function Quote({ who, text, accent }: { who: string; text: string; accent?: boolean }): React.JSX.Element {
  return (
    <div
      title={text}
      style={{
        font: '12px/1.45 var(--font-ui)',
        color: accent ? 'var(--t2)' : 'var(--t3)',
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
        overflowWrap: 'anywhere'
      }}
    >
      <span style={{ font: '11px var(--font-mono)', color: accent ? 'var(--c-blue)' : 'var(--t4)' }}>{who} </span>
      {text}
    </div>
  )
}

/** After a rewind: a message for the agent - it still thinks its changes are there. */
export function TellBox({ task }: { task: Task }): React.JSX.Element | null {
  const dispatch = useDispatch()
  const tell = useTell(task.id)
  if (tell === null) return null
  const agent = agentShort(task.agentKind) || 'the agent'
  const send = (): void => {
    dispatch({ type: 'MESSAGE_AGENT', taskId: task.id, text: tell, toast: `Sent to ${agent}.` })
    setTell(task.id, null)
  }
  return (
    <div style={{ flex: 'none', margin: '0 10px 8px', display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid color-mix(in srgb, var(--c-blue) 40%, transparent)', borderRadius: 8, background: 'color-mix(in srgb, var(--c-blue) 5%, transparent)' }}>
      <span style={{ font: '11.5px var(--font-mono)', color: 'var(--c-blue)' }}>Tell {agent} - it still thinks its changes are there</span>
      <textarea
        autoFocus
        value={tell}
        onChange={(e) => setTell(task.id, e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && tell.trim()) send()
          if (e.key === 'Escape') setTell(task.id, null)
        }}
        rows={3}
        style={{ resize: 'vertical', background: 'var(--bg-panel-3)', color: 'var(--t1)', border: '1px solid var(--bd-3)', borderRadius: 7, padding: '6px 8px', font: '12.5px/1.45 var(--font-ui)', outline: 'none' }}
      />
      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
        <Button size="sm" onClick={() => setTell(task.id, null)}>
          Don’t
        </Button>
        <Button size="sm" variant="primary" disabled={!tell.trim()} onClick={send}>
          Send to {agent}
        </Button>
      </div>
    </div>
  )
}
