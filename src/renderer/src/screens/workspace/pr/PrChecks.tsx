import React, { useState } from 'react'
import { Chevron } from '../../../components/ui'
import type { PrCheckLog, PrFull, Task } from '@shared/types'
import { Button } from '../../../components/ui'
import { useDispatch } from '../../../store/AppStore'
import { agentShort } from '../../../lib/derive'
import { openWeb } from '../../../lib/webTabs'
import { timeAgo } from '../../../lib/status'
import { useHover } from '../../../lib/useHover'
import { errText } from '../../../lib/errors'
import { Avatar, CHECK_LOOK, COPY_ICON, Empty, Icon, Section } from './parts'
import type { Act } from './PrConversation'

const ORDER: Record<string, number> = { fail: 0, pending: 1, pass: 2, skipped: 3 }

/** Its checks: how they stand (a bar), by workflow - failing first; a failing one's log right here, re-run one or all. */
export function PrChecks({ pr, task, cwd, busy, act, toAgent }: { pr: PrFull; task: Task; cwd: string; busy: string | null; act: Act; toAgent: (text: string, toast: string) => void }): React.JSX.Element {
  const agent = agentShort(task.agentKind)
  const count = (s: string): number => pr.checks.filter((c) => c.state === s).length
  const failing = pr.checks.filter((c) => c.state === 'fail')
  const groups = new Map<string, PrFull['checks']>()
  for (const c of [...pr.checks].sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name))) groups.set(c.workflow ?? 'Checks', [...(groups.get(c.workflow ?? 'Checks') ?? []), c])
  const total = pr.checks.length || 1
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Section>
        <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', background: 'var(--bd-3)' }}>
            {(['pass', 'fail', 'pending', 'skipped'] as const).map((s) => (count(s) ? <span key={s} style={{ width: `${(count(s) / total) * 100}%`, background: CHECK_LOOK[s].color }} /> : null))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', font: '12.5px var(--font-ui)', color: 'var(--t2)' }}>
            {(['fail', 'pending', 'pass', 'skipped'] as const).map((s) =>
              count(s) ? (
                <span key={s} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: CHECK_LOOK[s].color, font: '11px var(--font-mono)' }}>{CHECK_LOOK[s].glyph}</span>
                  {count(s)} {s === 'fail' ? 'failing' : s === 'pending' ? 'running' : s === 'pass' ? 'passed' : 'skipped'}
                </span>
              ) : null
            )}
            {!pr.checks.length ? <span style={{ color: 'var(--t4)' }}>No checks on this pull request.</span> : null}
            <span style={{ flex: 1 }} />
            {failing.some((c) => c.runId) ? (
              <Button size="xs" disabled={!!busy} onClick={() => void act({ kind: 'rerun', runIds: failing.flatMap((c) => (c.runId ? [c.runId] : [])) }, 'Re-run failed checks', 'Re-running the failed checks.')}>
                Re-run failed
              </Button>
            ) : null}
            {failing.length && task.agentKind ? (
              <Button size="xs" onClick={() => toAgent(`These checks fail on pull request #${pr.number}: ${failing.map((c) => c.name).join(', ')}. Look at their logs (gh pr checks ${pr.number}, gh run view --log-failed), fix the cause, and push.`, `Sent the failing checks to ${agent}.`)}>
                Send failures to {agent}
              </Button>
            ) : null}
          </div>
        </div>
      </Section>
      {[...groups].map(([wf, checks]) => (
        <Section key={wf} title={wf} count={checks.length} extra={checks.some((c) => c.state === 'fail') ? <span style={{ color: 'var(--c-red)' }}>{checks.filter((c) => c.state === 'fail').length} failing</span> : null}>
          {checks.map((c) => (
            <CheckRow key={c.name + (c.url ?? '')} check={c} cwd={cwd} task={task} prNumber={pr.number} act={act} />
          ))}
        </Section>
      ))}
    </div>
  )
}

/** A check: its state, if it's required, how long it took - re-run it, open it, or (failing) its log right here. */
function CheckRow({ check: c, cwd, task, prNumber, act }: { check: PrFull['checks'][number]; cwd: string; task: Task; prNumber: number; act: Act }): React.JSX.Element {
  const dispatch = useDispatch()
  const [hover, hoverProps] = useHover()
  const [open, setOpen] = useState(false)
  const [log, setLog] = useState<PrCheckLog | null>(null)
  const [error, setError] = useState<string | null>(null)
  const look = CHECK_LOOK[c.state]
  const took = c.startedAt && c.completedAt ? Math.max(1, Math.round((c.completedAt - c.startedAt) / 60000)) : null
  const canLog = c.state === 'fail' && !!c.runId
  const agent = agentShort(task.agentKind)
  const toggle = (): void => {
    if (!canLog) return void (c.url && openWeb(c.url, task.id))
    setOpen((o) => !o)
    if (!log && !error)
      window.api.git
        .prCheckLog(cwd, c.runId!, c.jobId)
        .then(setLog)
        .catch((err: unknown) => setError(errText(err)))
  }
  const steps: { step: string; lines: PrCheckLog['lines'] }[] = []
  for (const l of log?.lines ?? []) {
    const last = steps[steps.length - 1]
    if (last && last.step === l.step) last.lines.push(l)
    else steps.push({ step: l.step, lines: [l] })
  }
  const sendLog = (): void => {
    if (!log) return
    const tail = log.lines.slice(-80).map((l) => l.text).join('\n')
    dispatch({ type: 'MESSAGE_AGENT', taskId: task.id, text: `The check "${c.name}" fails on pull request #${prNumber}. Its log ends with:\n\n\`\`\`\n${tail}\n\`\`\`\n\nFind the cause, fix it, and push.`, toast: `Sent ${c.name}'s log to ${agent}.` })
  }
  return (
    <div style={{ borderTop: '1px solid var(--bd-1)' }}>
      <div {...hoverProps} onClick={toggle} title={canLog ? (open ? 'Hide its log' : 'Its log - the failing steps') : c.url ? 'Its page, in a tab' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 36, padding: '0 10px 0 14px', cursor: canLog || c.url ? 'pointer' : 'default', background: hover ? 'color-mix(in srgb, var(--ov) 4%, transparent)' : 'transparent' }}>
        <span style={{ width: 14, textAlign: 'center', color: look.color, font: '12px var(--font-mono)', flex: 'none' }}>{look.glyph}</span>
        <span style={{ flex: 1, minWidth: 0, font: '12.5px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
        {c.required ? <span style={{ font: '10.5px var(--font-ui)', color: 'var(--t3)', padding: '1px 6px', borderRadius: 4, border: '1px solid var(--bd-3)', flex: 'none' }}>Required</span> : null}
        <span style={{ font: '11px var(--font-mono)', color: 'var(--t5)', flex: 'none', minWidth: 52, textAlign: 'right' }}>{c.state === 'pending' ? 'running' : took ? `${took}m` : c.completedAt ? timeAgo(c.completedAt) : ''}</span>
        {c.jobId && c.state !== 'pending' ? (
          <Icon title="Re-run this check" onClick={() => void act({ kind: 'rerunJob', jobId: c.jobId! }, 'Re-run the check', `Re-running ${c.name}.`)}>
            ↻
          </Icon>
        ) : null}
        {c.url ? (
          <Icon title="Its page, in a tab" onClick={() => openWeb(c.url!, task.id)}>
            ↗
          </Icon>
        ) : null}
        <span style={{ width: 10, display: 'flex', color: 'var(--t4)', flex: 'none' }}>{canLog ? <Chevron dir={open ? 'down' : 'right'} size={9} /> : null}</span>
      </div>
      {open ? (
        <div style={{ margin: '0 12px 12px', borderRadius: 7, border: '1px solid var(--bd-2)', background: 'var(--bg-console)', overflow: 'hidden' }}>
          {error ? (
            <div style={{ padding: '10px 12px', font: '12px var(--font-ui)', color: 'var(--c-red)' }}>{error}</div>
          ) : !log ? (
            <div style={{ padding: '10px 12px', font: '12px var(--font-ui)', color: 'var(--t4)' }}>Reading the log…</div>
          ) : (
            <>
              <div style={{ maxHeight: 420, overflow: 'auto', padding: '6px 0' }}>
                {log.skipped ? <div style={{ padding: '2px 12px 6px', font: '11px var(--font-ui)', color: 'var(--t5)' }}>{log.skipped} earlier lines</div> : null}
                {steps.map((s, i) => (
                  <div key={i}>
                    {s.step ? <div style={{ padding: '4px 12px 2px', font: '500 11px var(--font-ui)', color: 'var(--t3)' }}>{s.step}</div> : null}
                    {s.lines.map((l, k) => (
                      <div key={k} style={{ padding: '0 12px', font: '11.5px/1.55 var(--font-mono)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: l.error ? 'var(--c-red)' : 'var(--t3)', background: l.error ? 'color-mix(in srgb, var(--c-red) 8%, transparent)' : 'transparent' }}>
                        {l.text || ' '}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6, padding: '8px 10px', borderTop: '1px solid var(--bd-1)' }}>
                {task.agentKind ? (
                  <Button size="xs" onClick={sendLog}>
                    Send this log to {agent}
                  </Button>
                ) : null}
                <Button size="xs" variant="ghost" onClick={() => window.api.sys.copy(log.lines.map((l) => l.text).join('\n'))}>
                  Copy
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** Its commits, newest first: their checks, who, when - a click shows its changes on GitHub. */
export function PrCommits({ pr, task }: { pr: PrFull; task: Task }): React.JSX.Element {
  const list = [...pr.commitList].reverse()
  return (
    <Section title={`${pr.commitList.length} commit${pr.commitList.length === 1 ? '' : 's'}`} flush>
      {list.length ? list.map((c) => <CommitRow key={c.oid} commit={c} state={pr.commitChecks[c.oid] ?? null} onOpen={() => openWeb(`${pr.url}/commits/${c.oid}`, task.id)} />) : <Empty>No commits.</Empty>}
    </Section>
  )
}

function CommitRow({ commit: c, state, onOpen }: { commit: PrFull['commitList'][number]; state: string | null; onOpen: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const [copied, setCopied] = useState(false)
  const look = state ? CHECK_LOOK[state] : null
  return (
    <div {...hoverProps} onClick={onOpen} title="Its changes on GitHub" style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '0 10px 0 14px', borderTop: '1px solid var(--bd-1)', cursor: 'pointer', background: hover ? 'color-mix(in srgb, var(--ov) 4%, transparent)' : 'transparent' }}>
      <span title={state ? `Checks: ${state}` : 'No checks'} style={{ width: 14, textAlign: 'center', color: look?.color ?? 'var(--t5)', font: '11px var(--font-mono)', flex: 'none' }}>
        {look?.glyph ?? '·'}
      </span>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ font: '13px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.headline}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, font: '11.5px var(--font-ui)', color: 'var(--t4)' }}>
          <Avatar name={c.author} size={14} />
          {c.author || 'someone'} · {timeAgo(c.at)} ago
        </span>
      </span>
      <span
        onClick={(e) => {
          e.stopPropagation()
          window.api.sys.copy(c.oid)
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        }}
        title="Copy the full hash"
        style={{ display: 'flex', alignItems: 'center', gap: 5, height: 22, padding: '0 7px', borderRadius: 5, border: '1px solid var(--bd-3)', font: '11px var(--font-mono)', color: 'var(--t3)', flex: 'none' }}
      >
        {c.oid.slice(0, 7)} {copied ? '✓' : COPY_ICON}
      </span>
    </div>
  )
}
