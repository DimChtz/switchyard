import { openWeb } from '../../../lib/webTabs'
import { compactNow, handOff } from '../../../lib/agentSessions'
import { useDispatch, useGetState } from '../../../store/AppStore'
import React, { useState } from 'react'
import type { AgentInsight, InsightTodo, Task } from '@shared/types'
import { CONTEXT_WARN, tokens, useAgentInsight } from '../../../lib/agentInsight'
import { TipRows, TipTitle, Tooltip } from '../../../components/ui'
import { useHover } from '../../../lib/useHover'

const SECTION: React.CSSProperties = { font: '500 11px var(--font-mono)', letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t4)' }

/** How full: calm, then amber past 60%, red past 85% (it'll compact soon, or forget). */
function fullness(used: number, window: number | null): { pct: number | null; color: string } {
  if (!window) return { pct: null, color: 'var(--t3)' }
  const pct = Math.min(100, Math.round((used / window) * 100))
  return { pct, color: pct >= 85 ? 'var(--c-red)' : pct >= 60 ? 'var(--c-amber)' : 'var(--c-green)' }
}

function contextTip(c: NonNullable<AgentInsight['context']>, kind: AgentInsight['kind']): React.ReactNode {
  const { pct } = fullness(c.used, c.window)
  return (
    <>
      <TipTitle>Context window</TipTitle>
      <TipRows
        rows={[
          ['In use', `${c.used.toLocaleString()} tokens${pct != null ? ` (${pct}%)` : ''}`],
          ['Window', c.window ? `${c.window.toLocaleString()} tokens` : 'unknown'],
          ...(c.model ? ([['Model', c.model.replace(/^claude-/, '')]] as [string, string][]) : [])
        ]}
      />
      <div style={{ marginTop: 6, color: 'var(--t3)' }}>{kind === 'claude' ? 'Near full, Claude Code compacts the conversation - /compact does it now.' : 'Near full, the agent forgets the start of the conversation.'}</div>
    </>
  )
}

/** The workspace header's context ring: how full the agent's context window is (Claude Code, Codex). */
export function ContextRing({ task }: { task: Task }): React.JSX.Element | null {
  const insight = useAgentInsight(task)
  const c = insight?.context
  if (!c || !c.used) return null
  const { pct, color } = fullness(c.used, c.window)
  const r = 6
  const len = 2 * Math.PI * r
  return (
    <Tooltip content={contextTip(c, insight.kind)}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 5, font: '11px var(--font-mono)', color: 'var(--t3)', flex: 'none' }}>
        <svg width="16" height="16" viewBox="0 0 16 16" style={{ transform: 'rotate(-90deg)' }}>
          <circle cx="8" cy="8" r={r} fill="none" stroke="var(--bd-3)" strokeWidth="2" />
          {pct != null ? <circle cx="8" cy="8" r={r} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={`${(len * pct) / 100} ${len}`} /> : null}
        </svg>
        {pct != null ? `${pct}%` : tokens(c.used)}
      </span>
    </Tooltip>
  )
}

/** "3/7" - the to-do list's progress, for cards and rows (null without a list). */
export function todoProgress(insight: AgentInsight | null): { done: number; total: number; current: string | null } | null {
  const t = insight?.todos
  if (!t?.length) return null
  return { done: t.filter((x) => x.status === 'completed').length, total: t.length, current: t.find((x) => x.status === 'in_progress')?.text ?? null }
}

/** The Task view's sections from the agent's log: its to-dos, its plan, its context window, its artifacts. */
export function AgentInsightSections({ task }: { task: Task }): React.JSX.Element | null {
  const insight = useAgentInsight(task)
  if (!insight) return null
  const { todos, plan, context, artifacts } = insight
  if (!todos?.length && !plan && !context?.used && !artifacts.length) return null
  return (
    <>
      {todos?.length ? <Todos todos={todos} /> : null}
      {plan ? <Plan text={plan.text} /> : null}
      {context?.used ? <ContextBar task={task} context={context} kind={insight.kind} /> : null}
      {artifacts.length ? <Artifacts artifacts={artifacts} /> : null}
    </>
  )
}

function Todos({ todos }: { todos: InsightTodo[] }): React.JSX.Element {
  const done = todos.filter((t) => t.status === 'completed').length
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ ...SECTION, flex: 1 }}>Progress</span>
        <span style={{ font: '11px var(--font-mono)', color: 'var(--t3)' }}>
          {done}/{todos.length}
        </span>
      </div>
      <div style={{ height: 3, borderRadius: 2, background: 'var(--bd-2)', overflow: 'hidden' }}>
        <div style={{ width: `${(done / todos.length) * 100}%`, height: '100%', background: 'var(--c-green)', transition: 'width .3s' }} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {todos.map((t, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', font: '12.5px/1.4 var(--font-ui)', color: t.status === 'completed' ? 'var(--t4)' : t.status === 'in_progress' ? 'var(--t1)' : 'var(--t2)' }}>
            <span style={{ flex: 'none', width: 14, marginTop: 1, display: 'flex', justifyContent: 'center' }}>
              {t.status === 'completed' ? (
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="var(--c-green)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2.5 6.2 5 8.5l4.5-5" />
                </svg>
              ) : t.status === 'in_progress' ? (
                <span style={{ width: 8, height: 8, marginTop: 2, borderRadius: '50%', border: '1.5px solid var(--c-blue)', borderRightColor: 'transparent', animation: 'sy-voice-spin 1s linear infinite', boxSizing: 'border-box' }} />
              ) : (
                <span style={{ width: 8, height: 8, marginTop: 2, borderRadius: '50%', border: '1px solid var(--bd-5)', boxSizing: 'border-box' }} />
              )}
            </span>
            <span style={{ textDecoration: t.status === 'completed' ? 'line-through' : 'none', overflowWrap: 'anywhere', fontWeight: t.status === 'in_progress' ? 500 : 400 }}>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function Plan({ text }: { text: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const lines = text.split('\n')
  const long = lines.length > 8
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ ...SECTION, flex: 1 }}>Plan</span>
        <span onClick={() => navigator.clipboard.writeText(text).catch(() => {})} title="Copy the plan" style={{ font: '11.5px var(--font-ui)', color: 'var(--t3)', cursor: 'pointer' }}>
          Copy
        </span>
      </div>
      <div
        style={{
          font: '12.5px/1.5 var(--font-ui)',
          color: 'var(--t2)',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          background: 'var(--bg-panel-2)',
          border: '1px solid var(--bd-1)',
          borderRadius: 8,
          padding: '10px 12px',
          maxHeight: open ? 'none' : 168,
          overflow: 'hidden',
          position: 'relative'
        }}
      >
        {open || !long ? text : lines.slice(0, 8).join('\n')}
      </div>
      {long ? (
        <span onClick={() => setOpen(!open)} style={{ font: '12px var(--font-ui)', color: 'var(--c-blue)', cursor: 'pointer', alignSelf: 'flex-start' }}>
          {open ? 'Show less' : `Show all ${lines.length} lines`}
        </span>
      ) : null}
    </div>
  )
}

function ContextBar({ task, context, kind }: { task: Task; context: NonNullable<AgentInsight['context']>; kind: AgentInsight['kind'] }): React.JSX.Element {
  const { pct, color } = fullness(context.used, context.window)
  const dispatch = useDispatch()
  const getState = useGetState()
  const full = pct != null && pct >= CONTEXT_WARN * 100 && (task.st === 'working' || task.st === 'waiting')
  const link: React.CSSProperties = { font: '12px var(--font-ui)', color: 'var(--c-blue)', cursor: 'pointer' }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <Tooltip content={contextTip(context, kind)}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ ...SECTION, flex: 1 }}>Context</span>
          <span style={{ font: '11px var(--font-mono)', color: 'var(--t3)' }}>
            {tokens(context.used)}
            {context.window ? ` / ${tokens(context.window)}` : ''}
            {pct != null ? ` · ${pct}%` : ''}
          </span>
        </div>
        <div style={{ height: 5, borderRadius: 3, background: 'var(--bd-2)', overflow: 'hidden' }}>
          <div style={{ width: `${pct ?? 0}%`, height: '100%', background: color, borderRadius: 3, transition: 'width .3s, background .3s' }} />
        </div>
      </div>
    </Tooltip>
      {full ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', font: '12px/1.4 var(--font-ui)', color: 'var(--t3)' }}>
          <span style={{ flexBasis: '100%' }}>Nearly full - it compacts soon and loses detail.</span>
          <span style={link} onClick={() => handOff(task.id, getState, dispatch)} title="It writes a handoff, then a fresh session continues from it">
            Fresh session from a handoff
          </span>
          <span style={link} onClick={() => compactNow(task, dispatch)} title="/compact - it summarises its conversation now">
            Compact now
          </span>
        </div>
      ) : null}
    </div>
  )
}

function Artifacts({ artifacts }: { artifacts: AgentInsight['artifacts'] }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ ...SECTION, flex: 1 }}>Artifacts</span>
        <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)' }}>{artifacts.length}</span>
      </div>
      {[...artifacts].reverse().map((a) => (
        <ArtifactRow key={a.url} a={a} />
      ))}
    </div>
  )
}

function ArtifactRow({ a }: { a: AgentInsight['artifacts'][number] }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div
      onClick={(e) => (e.shiftKey ? window.api.sys.openExternal(a.url) : openWeb(a.url))}
      title={`${a.url}\nOpens in a tab here - Shift+click: in your browser`}
      {...hoverProps}
      style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 9px', borderRadius: 8, border: '1px solid var(--bd-2)', background: hover ? 'var(--bg-hover)' : 'var(--bg-panel-2)', cursor: 'pointer' }}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="var(--c-blue)" strokeWidth="1.2" strokeLinejoin="round" style={{ flex: 'none' }}>
        <rect x="1.8" y="2.2" width="10.4" height="9.6" rx="1.6" />
        <path d="M1.8 5h10.4" />
      </svg>
      <span style={{ flex: 1, minWidth: 0, font: '12.5px var(--font-ui)', color: 'var(--t1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</span>
      <span style={{ font: '11px var(--font-ui)', color: 'var(--t4)', flex: 'none' }}>↗</span>
    </div>
  )
}
