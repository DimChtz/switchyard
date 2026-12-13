import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '../store/AppStore'
import { Modal } from './ui'
import { agentShort } from '../lib/derive'
import { statusColor, timeAgo } from '../lib/status'
import { focusConversationItem } from '../lib/convFocus'
import { setAgentView } from '../screens/workspace/terminal/TerminalTabs'
import type { ConvHit, Task } from '@shared/types'

/** Opens (or closes) the search through every conversation: Ctrl+Shift+H, or the command palette. */
export function toggleConversationSearch(): void {
  window.dispatchEvent(new CustomEvent('switchyard:conv-search'))
}

const KIND_LABEL: Record<ConvHit['kind'], string> = { user: 'You', assistant: '', plan: 'Plan', tool: 'Ran' }

/**
 * Search what was said in every task's conversation - yours and the agents', their plans and the commands
 * they ran - archived tasks too. A hit opens the task's conversation at that message.
 */
export function ConversationSearch(): React.JSX.Element | null {
  const { state, dispatch } = useAppStore()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<ConvHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const t = (): void => setOpen((o) => !o)
    window.addEventListener('switchyard:conv-search', t)
    return () => window.removeEventListener('switchyard:conv-search', t)
  }, [])

  // Searches as you type (after a pause); the last answer wins.
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (q.length < 2) {
      setHits(null)
      setBusy(false)
      return
    }
    let live = true
    setBusy(true)
    const timer = setTimeout(() => {
      window.api.agents
        .searchConversations(q)
        .then((h) => {
          if (!live) return
          setHits(h)
          setActive(0)
        })
        .catch(() => live && setHits([]))
        .finally(() => live && setBusy(false))
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, open])

  // Grouped by task, the task with the newest hit first (as the hits come).
  const groups = useMemo(() => {
    const by = new Map<string, ConvHit[]>()
    for (const h of hits ?? []) by.set(h.taskId, [...(by.get(h.taskId) ?? []), h])
    return [...by.entries()].map(([taskId, hs]) => ({ task: state.tasks.find((t) => t.id === taskId), hits: hs, more: hs.reduce((n, h) => n + h.more, 0) })).filter((g): g is { task: Task; hits: ConvHit[]; more: number } => !!g.task)
  }, [hits, state.tasks])
  const flat = groups.flatMap((g) => g.hits)
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)

  const close = (): void => {
    setOpen(false)
    setQuery('')
    setHits(null)
  }
  const go = (h: ConvHit | undefined): void => {
    const task = h && state.tasks.find((t) => t.id === h.taskId)
    if (!h || !task) return
    close()
    setAgentView('conv')
    focusConversationItem(task.id, h.itemId)
    if (task.scratch) dispatch({ type: 'OPEN_SCRATCH', projectId: task.projectId })
    else dispatch({ type: 'OPEN_TASK', taskId: task.id, tab: 'terminal' })
  }

  useEffect(() => {
    list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  if (!open) return null
  let i = -1
  return (
    <Modal width={680} top={72} onClose={close}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', height: 52, borderBottom: '1px solid var(--bd-2)', flex: 'none' }}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="var(--t3)" strokeWidth="1.4" strokeLinecap="round">
          <path d="M2.5 3.5h11a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3.5 2.5V11.5h-2a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z" />
        </svg>
        <input
          autoFocus
          value={query}
          placeholder="Search every conversation…"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close()
            else if (e.key === 'ArrowDown') setActive((a) => Math.min(flat.length - 1, a + 1))
            else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1))
            else if (e.key === 'Enter') go(flat[active])
            else return
            e.preventDefault()
            e.stopPropagation()
          }}
          style={{ flex: 1, minWidth: 0, background: 'transparent', border: 'none', outline: 'none', font: '15px var(--font-ui)', color: 'var(--t1)' }}
        />
        {busy ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)' }}>searching…</span> : null}
      </div>
      <div ref={list} style={{ overflowY: 'auto', minHeight: 0, padding: groups.length ? '6px 8px 10px' : 0 }}>
        {hits === null ? (
          <Empty>
            What you and the agents said, their plans and the commands they ran - in every task, archived ones too.
            <br />
            Every word you type must appear.
          </Empty>
        ) : !groups.length && !busy ? (
          <Empty>Nothing said matches “{query.trim()}”.</Empty>
        ) : null}
        {groups.map((g) => (
          <div key={g.task.id} style={{ display: 'flex', flexDirection: 'column', marginTop: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px 4px', minWidth: 0 }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', flex: 'none', background: g.task.st ? statusColor(g.task.st) : 'var(--t5)' }} />
              <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', flex: 'none' }}>{g.task.key}</span>
              <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{g.task.title}</span>
              {g.task.archivedAt ? <span style={{ font: '10.5px var(--font-ui)', color: 'var(--t5)', flex: 'none' }}>archived</span> : null}
              <span style={{ flex: 1 }} />
              {g.more ? <span style={{ font: '11px var(--font-ui)', color: 'var(--t5)', flex: 'none' }}>+{g.more} more</span> : null}
            </div>
            {g.hits.map((h) => {
              i++
              const n = i
              const on = n === active
              return (
                <div
                  key={h.itemId}
                  data-i={n}
                  onMouseMove={() => setActive(n)}
                  onClick={() => go(h)}
                  style={{ display: 'grid', gridTemplateColumns: '54px minmax(0,1fr) auto', alignItems: 'baseline', gap: 10, padding: '7px 10px 7px 23px', borderRadius: 8, cursor: 'pointer', background: on ? 'color-mix(in srgb, var(--c-blue) 13%, transparent)' : 'transparent' }}
                >
                  <span style={{ font: '11px var(--font-ui)', color: h.kind === 'user' ? 'var(--c-blue)' : 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{KIND_LABEL[h.kind] || agentShort(g.task.agentKind) || 'Agent'}</span>
                  <span style={{ font: h.kind === 'tool' ? '12px/1.5 var(--font-mono)' : '12.5px/1.5 var(--font-ui)', color: 'var(--t2)', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' } as React.CSSProperties}>
                    <Marked text={h.snippet} words={words} />
                  </span>
                  <span style={{ font: '10.5px var(--font-mono)', color: 'var(--t5)', whiteSpace: 'nowrap' }}>{h.at ? timeAgo(h.at) : ''}</span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </Modal>
  )
}

function Empty({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div style={{ padding: '28px 24px 30px', textAlign: 'center', font: '12.5px/1.6 var(--font-ui)', color: 'var(--t4)' }}>{children}</div>
}

/** The text with the searched words marked. */
function Marked({ text, words }: { text: string; words: string[] }): React.JSX.Element {
  if (!words.length) return <>{text}</>
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return (
    <>
      {text.split(re).map((part, k) =>
        k % 2 ? (
          <mark key={k} style={{ background: 'color-mix(in srgb, var(--c-amber) 28%, transparent)', color: 'var(--t1)', borderRadius: 3, padding: '0 1px' }}>
            {part}
          </mark>
        ) : (
          <React.Fragment key={k}>{part}</React.Fragment>
        )
      )}
    </>
  )
}
