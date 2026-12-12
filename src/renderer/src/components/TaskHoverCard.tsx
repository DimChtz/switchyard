import React from 'react'
import type { AgentInsight, DiffStat, Task } from '@shared/types'
import { prSummary } from '@shared/pr'
import { clock, statusColor, statusLabel, timeAgo } from '../lib/status'
import { agentShort } from '../lib/derive'
import { CONTEXT_WARN, contextShare, tokens } from '../lib/agentInsight'
import { todoProgress } from '../screens/workspace/terminal/AgentInsightView'
import { ActivityStrip, ActivitySummary } from './ActivityStrip'

/** A long path's last three parts. */
function shortPath(p: string): string {
  const sep = p.includes('\\') ? '\\' : '/'
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length > 3 ? `…${sep}${parts.slice(-3).join(sep)}` : p
}

const prColor = (state: string | null | undefined): string => (state === 'MERGED' ? 'var(--c-green)' : state === 'CLOSED' ? 'var(--c-red)' : 'var(--c-blue)')

const mono = (s: React.ReactNode, color = 'var(--t1)'): React.ReactNode => <span style={{ font: '11.5px var(--font-mono)', color }}>{s}</span>

/**
 * Everything about a task at a glance - shown on hovering its sidebar row: its agent and what it's
 * doing, its context window, its workspace and branch, its pull request, its changes.
 */
export function TaskHoverCard({ task, project, column, stats, insight, forkedFrom }: { task: Task; project: string; column: string; stats?: DiffStat; insight: AgentInsight | null; forkedFrom?: string | null }): React.JSX.Element {
  const todo = todoProgress(insight)
  const share = contextShare(insight)
  const ctx = insight?.context
  const rows: [string, React.ReactNode][] = []

  if (task.agentKind) {
    const model = task.model || ctx?.model
    rows.push([
      'Agent',
      <span key="a">
        <span style={{ color: statusColor(task.st) }}>
          {agentShort(task.agentKind)} · {task.st === 'done' ? 'done' : statusLabel(task) || 'stopped'}
        </span>
        {model ? <span style={{ color: 'var(--t3)' }}> · {model}</span> : null}
      </span>
    ])
  } else rows.push(['Agent', <span key="a" style={{ color: 'var(--t3)' }}>none</span>])
  if (task.ask && task.st === 'waiting') rows.push(['Asks', <span key="q" style={{ color: 'var(--c-amber)' }}>{task.ask}</span>])
  if (task.sleeping) rows.push(['Usage limit', <span key="s" style={{ color: 'var(--c-blue)' }}>{task.sleeping.until ? `sleeps until ${clock(task.sleeping.until)}` : 'tries again soon'}</span>])
  if (todo) {
    rows.push([
      'To-dos',
      <span key="t">
        {mono(`${todo.done}/${todo.total}`)}
        {todo.current ? <span style={{ color: 'var(--t2)' }}> · {todo.current}</span> : null}
      </span>
    ])
  }
  if (share !== null && ctx?.window) {
    const pct = Math.round(share * 100)
    const color = share >= CONTEXT_WARN ? 'var(--c-red)' : share >= 0.6 ? 'var(--c-amber)' : 'var(--c-green)'
    rows.push([
      'Context',
      <span key="c" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 60, height: 4, borderRadius: 2, background: 'var(--bd-3)', overflow: 'hidden', flex: 'none' }}>
          <span style={{ display: 'block', width: `${pct}%`, height: '100%', background: color }} />
        </span>
        {mono(`${pct}%`, share >= 0.6 ? color : undefined)}
        {mono(`${tokens(ctx.used)} / ${tokens(ctx.window)}`, 'var(--t3)')}
      </span>
    ])
  }
  if (task.worktreePath) rows.push([task.inPlace ? 'Folder' : 'Workspace', mono(shortPath(task.worktreePath), 'var(--t2)')])
  if (task.branch) {
    rows.push([
      'Branch',
      <span key="b">
        {mono(task.branch)}
        {task.baseBranch ? mono(` → ${task.baseBranch}`, 'var(--t3)') : null}
      </span>
    ])
  }
  if (task.pr) {
    const d = task.prDetails
    const sum = d && task.pr.state === 'OPEN' ? prSummary(d) : null
    const tone = sum?.tone === 'fail' ? 'var(--c-red)' : sum?.tone === 'pending' ? 'var(--c-amber)' : sum?.tone === 'pass' ? 'var(--c-green)' : 'var(--t2)'
    rows.push([
      'Pull request',
      <span key="p">
        <span style={{ color: prColor(task.pr.state) }}>
          #{task.pr.number ?? ''} · {(task.pr.state ?? 'open').toLowerCase()}
        </span>
        {sum ? <span style={{ color: tone }}> · {sum.text}</span> : null}
      </span>
    ])
  }
  if (stats && (stats.added || stats.deleted || stats.files)) {
    rows.push([
      'Changes',
      <span key="d" style={{ font: '11.5px var(--font-mono)' }}>
        <span style={{ color: 'var(--c-green)' }}>+{stats.added}</span> <span style={{ color: 'var(--c-red)' }}>−{stats.deleted}</span>
        <span style={{ color: 'var(--t3)' }}>
          {' '}
          · {stats.files} file{stats.files === 1 ? '' : 's'}
        </span>
      </span>
    ])
  }
  const crit = task.criteria ?? []
  if (crit.length) {
    const passed = crit.filter((c) => c.status === 'passed').length
    const failed = crit.filter((c) => c.status === 'failed').length
    rows.push([
      'Criteria',
      <span key="k">
        {mono(`${passed}/${crit.length}`, passed === crit.length ? 'var(--c-green)' : undefined)}
        <span style={{ color: 'var(--t3)' }}> passed</span>
        {failed ? <span style={{ color: 'var(--c-red)' }}> · {failed} failed</span> : null}
      </span>
    ])
  }
  if (forkedFrom) rows.push(['Forked from', mono(forkedFrom, 'var(--t2)')])
  const when = [task.startedAt ? `started ${timeAgo(task.startedAt)} ago` : null, task.lastActivityAt ? `active ${timeAgo(task.lastActivityAt)} ago` : null].filter(Boolean).join(' · ')
  if (when) rows.push(['Activity', <span key="w" style={{ color: 'var(--t2)' }}>{when}</span>])
  rows.push([
    'Last 4h',
    <span key="h" style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 3 }}>
      <ActivityStrip taskId={task.id} height={5} always />
      <ActivitySummary taskId={task.id} />
    </span>
  ])

  return (
    <div style={{ whiteSpace: 'normal', width: 320, display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 0' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor(task.st), flex: 'none', alignSelf: 'center' }} />
          <span style={{ font: '500 13px/1.35 var(--font-ui)', color: 'var(--t1)' }}>{task.title}</span>
        </div>
        <div style={{ font: '11px var(--font-mono)', color: 'var(--t4)', marginLeft: 15 }}>
          {task.key} · {project} · {column}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 12, rowGap: 4, alignItems: 'baseline', paddingTop: 8, borderTop: '1px solid var(--bd-2)' }}>
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <span style={{ color: 'var(--t3)', whiteSpace: 'nowrap' }}>{k}</span>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{v}</span>
          </React.Fragment>
        ))}
      </div>
      <div style={{ color: 'var(--t4)', font: '11px var(--font-ui)', paddingTop: 6, borderTop: '1px solid var(--bd-2)' }}>Alt-click or drag onto the workspace to open it beside the open task · right-click for more</div>
    </div>
  )
}
