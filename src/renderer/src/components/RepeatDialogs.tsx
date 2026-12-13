import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/AppStore'
import { Button, Modal, Segmented, Select, TextArea, TextInput, Toggle, confirm } from './ui'
import { WEEKDAYS, describeRepeat, nextSlot, ordinal } from '@shared/repeat'
import { AGENTS } from '@shared/constants'
import { prefsFor } from '../lib/projectPrefs'
import { deleteRepeat, draftRepeat, openRepeat, runRepeatNow, saveRepeat, useRepeats, type RepeatOpen } from '../lib/repeats'
import type { RepeatRule } from '@shared/types'

const when = (t: number | null): string =>
  t ? new Date(t).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'

/** The repeating-task dialogs, opened from anywhere with openRepeat(): a rule to edit, or a project's list. */
export function RepeatHost(): React.JSX.Element | null {
  // (A rule opened from the list goes back to the list when it closes.)
  const [open, setOpen] = useState<(RepeatOpen & { back?: RepeatOpen }) | null>(null)
  useEffect(() => {
    const on = (e: Event): void => {
      const o = (e as CustomEvent<RepeatOpen>).detail
      setOpen((prev) => (o.kind === 'edit' && prev?.kind === 'list' ? { ...o, back: prev } : o))
    }
    window.addEventListener('switchyard:repeat', on)
    return () => window.removeEventListener('switchyard:repeat', on)
  }, [])
  if (!open) return null
  return open.kind === 'edit' ? (
    <RepeatEditor key={open.rule.id} initial={open.rule} onClose={() => setOpen(open.back ?? null)} />
  ) : (
    <RepeatList projectId={open.projectId} onClose={() => setOpen(null)} />
  )
}

function Field({ label, children, sub }: { label: string; sub?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '96px minmax(0,1fr)', columnGap: 14, alignItems: 'baseline' }}>
      <span style={{ font: '12.5px var(--font-ui)', color: 'var(--t3)', paddingTop: 6 }}>{label}</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
        {children}
        {sub ? <span style={{ font: '11.5px/1.45 var(--font-ui)', color: 'var(--t4)' }}>{sub}</span> : null}
      </div>
    </div>
  )
}

/** One repeating task: what it makes, when, and whether it starts. */
function RepeatEditor({ initial, onClose }: { initial: RepeatRule; onClose: () => void }): React.JSX.Element {
  const { state } = useAppStore()
  const existing = useRepeats().some((r) => r.id === initial.id)
  const [rule, setRule] = useState(initial)
  const project = state.projects.find((p) => p.id === rule.projectId)
  const agentKind = project?.agentKind ?? prefsFor(state, rule.projectId).defaultAgent
  const agent = AGENTS.find((a) => a.kind === agentKind)?.name ?? 'its agent'
  const set = (patch: Partial<RepeatRule>): void => setRule((r) => ({ ...r, ...patch }))
  const ok = rule.title.trim().length > 0 && /^\d{2}:\d{2}$/.test(rule.time)
  const next = nextSlot(rule, Date.now())

  const save = (): void => {
    if (!ok) return
    // (A new or changed schedule counts from now: it doesn't run at once for a time already past today.)
    saveRepeat({ ...rule, title: rule.title.trim(), createdAt: Date.now() })
    onClose()
  }

  return (
    <Modal
      width={560}
      kicker={`Repeating task · ${project?.name ?? ''}`}
      title={existing ? 'Edit repeating task' : 'New repeating task'}
      onClose={onClose}
      footer={
        <>
          {existing ? (
            <Button
              variant="ghost"
              tone="danger"
              onClick={async () => {
                if (await confirm({ title: `Stop repeating “${rule.title}”?`, body: 'The tasks it already made stay.', confirmLabel: 'Delete', danger: true })) {
                  deleteRepeat(rule.id)
                  onClose()
                }
              }}
            >
              Delete
            </Button>
          ) : null}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ok} onClick={save}>
            {existing ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <div
        style={{ padding: '16px 22px 20px', display: 'flex', flexDirection: 'column', gap: 14, overflowY: 'auto' }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save()
          else if (e.key === 'Escape') onClose()
        }}
      >
        <Field label="Title" sub="Each task gets the date after it - “Update dependencies · Dec 14”.">
          <TextInput autoFocus value={rule.title} placeholder="Update dependencies and fix what breaks" onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label="Description" sub="What the agent is told, each time.">
          <TextArea rows={4} value={rule.desc} placeholder="Run the outdated check, update what's safe, run the tests and fix what fails." onChange={(e) => set({ desc: e.target.value })} />
        </Field>
        <Field label="Every">
          <Segmented<RepeatRule['every']>
            value={rule.every}
            options={[
              ['day', 'Day'],
              ['weekday', 'Weekday'],
              ['week', 'Week'],
              ['month', 'Month']
            ]}
            onChange={(every) => set({ every, day: every === 'month' ? Math.min(Math.max(rule.day, 1), 28) : every === 'week' ? rule.day % 7 : rule.day })}
            style={{ alignSelf: 'flex-start' }}
          />
        </Field>
        {rule.every === 'week' ? (
          <Field label="On">
            <Segmented<string>
              value={String(rule.day)}
              options={[1, 2, 3, 4, 5, 6, 0].map((d): [string, string] => [String(d), WEEKDAYS[d].slice(0, 3)])}
              onChange={(d) => set({ day: Number(d) })}
              style={{ alignSelf: 'flex-start' }}
            />
          </Field>
        ) : null}
        {rule.every === 'month' ? (
          <Field label="On the">
            <div style={{ width: 120 }}>
              <Select
                value={String(rule.day)}
                options={Array.from({ length: 28 }, (_, i): [string, string] => [String(i + 1), ordinal(i + 1)])}
                onChange={(d) => set({ day: Number(d) })}
                style={{ height: 30, width: '100%', background: 'var(--bg-app)', border: '1px solid var(--bd-3)', borderRadius: 7, padding: '0 10px', color: 'var(--t1)', font: '12.5px var(--font-ui)' }}
              />
            </div>
          </Field>
        ) : null}
        <Field label="At">
          <TextInput type="time" value={rule.time} onChange={(e) => set({ time: e.target.value })} style={{ width: 120, colorScheme: 'dark light' } as React.CSSProperties} />
        </Field>
        <Field label="Then" sub={rule.start ? `Started with ${agent}, its default branch and first message (queued when too many work at once).` : 'It waits in Ready - you start it.'}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', font: '12.5px var(--font-ui)', color: 'var(--t2)', paddingTop: 3 }}>
            <Toggle on={rule.start} onChange={(v) => set({ start: v })} />
            Start it right away
          </label>
        </Field>
        <div style={{ marginTop: 2, padding: '9px 12px', borderRadius: 8, background: 'color-mix(in srgb, var(--c-blue) 7%, transparent)', border: '1px solid color-mix(in srgb, var(--c-blue) 22%, transparent)', font: '12.5px var(--font-ui)', color: 'var(--t2)' }}>
          {describeRepeat(rule)} · next on {when(next)}
        </div>
      </div>
    </Modal>
  )
}

/** A project's repeating tasks: when each comes next, run one now, pause, edit, or make a new one. */
function RepeatList({ projectId, onClose }: { projectId: string; onClose: () => void }): React.JSX.Element {
  const { state } = useAppStore()
  const rules = useRepeats(projectId)
  const project = state.projects.find((p) => p.id === projectId)
  const now = Date.now()
  return (
    <Modal
      width={640}
      kicker={project?.name}
      title="Repeating tasks"
      onClose={onClose}
      footer={
        <>
          <span style={{ flex: 1, font: '12px var(--font-ui)', color: 'var(--t4)' }}>Made while Switchyard is open - a time missed while it was closed runs once when it opens.</span>
          <Button variant="primary" onClick={() => openRepeat({ kind: 'edit', rule: draftRepeat(projectId) })}>
            New repeating task
          </Button>
        </>
      }
    >
      <div style={{ overflowY: 'auto', padding: rules.length ? '8px 10px 10px' : 0 }}>
        {!rules.length ? (
          <div style={{ padding: '30px 30px 34px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ font: '500 13.5px var(--font-ui)', color: 'var(--t2)' }}>Nothing repeats yet</span>
            <span style={{ font: '12.5px/1.55 var(--font-ui)', color: 'var(--t4)' }}>
              “Every Monday: update dependencies and fix what breaks.” “Every night: look for flaky tests.”
              <br />A task appears on the board each time - started, or waiting in Ready.
            </span>
          </div>
        ) : null}
        {rules.map((r, i) => {
          const made = state.tasks.filter((t) => t.repeatOf === r.id).length
          return (
            <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 12px', borderTop: i ? '1px solid var(--bd-1)' : 'none', opacity: r.paused ? 0.6 : 1 }}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke={r.paused ? 'var(--t4)' : 'var(--c-blue)'} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>
                <path d="M13 6.5A5 5 0 0 0 3.6 4.6M3 9.5a5 5 0 0 0 9.4 1.9" />
                <path d="M3.4 2.2v2.6H6M12.6 13.8v-2.6H10" />
              </svg>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</span>
                <span style={{ font: '12px var(--font-ui)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {describeRepeat(r)} · {r.start ? 'starts' : 'waits in Ready'} · {r.paused ? 'paused' : `next ${when(nextSlot(r, now))}`}
                  {made ? ` · made ${made}` : ''}
                </span>
              </div>
              <Button size="sm" variant="ghost" onClick={() => runRepeatNow(r.id)} title="Make its task now (the schedule goes on as before)">
                Run now
              </Button>
              <Button size="sm" variant="ghost" onClick={() => saveRepeat({ ...r, paused: !r.paused, ...(r.paused ? { createdAt: Date.now() } : {}) })}>
                {r.paused ? 'Resume' : 'Pause'}
              </Button>
              <Button size="sm" onClick={() => openRepeat({ kind: 'edit', rule: r })}>
                Edit
              </Button>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
