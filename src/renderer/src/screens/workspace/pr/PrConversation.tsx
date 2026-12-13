import React, { useState } from 'react'
import { XIcon } from '../../../components/ui'
import type { PrAction, PrFull, Task } from '@shared/types'
import { Button, Menu, type MenuAnchor, type MenuItem } from '../../../components/ui'
import { Markdown } from '../../../lib/markdown'
import { timeAgo } from '../../../lib/status'
import { agentShort } from '../../../lib/derive'
import { openWeb } from '../../../lib/webTabs'
import { wsOpen } from '../../../lib/wsStore'
import { useHover } from '../../../lib/useHover'
import { Avatar, CHECK_LOOK, CommentBlock, CommentInput, Dot, Icon, Link, Mono, REVIEW_LOOK, Section } from './parts'

export type Act = (a: PrAction, label: string, done?: string) => Promise<boolean>

// --- the timeline -------------------------------------------------------------------------------------

type Thread = { root: PrFull['lineComments'][number]; replies: PrFull['lineComments']; id: string | null; resolved: boolean }
type Item =
  | { kind: 'opened'; at: number }
  | { kind: 'commits'; at: number; commits: PrFull['commitList'] }
  | { kind: 'review'; at: number; r: PrFull['reviewList'][number] }
  | { kind: 'comment'; at: number; c: PrFull['comments'][number] }
  | { kind: 'thread'; at: number; t: Thread }
  | { kind: 'event'; at: number; e: PrFull['events'][number] }

/** The review threads on lines: each first comment with its replies, and whether it's resolved. */
export function threadsOf(pr: PrFull): Thread[] {
  return pr.lineComments
    .filter((c) => !c.replyTo)
    .map((root) => ({ root, replies: pr.lineComments.filter((c) => c.replyTo === root.id).sort((a, b) => a.at - b.at), id: pr.threads[root.id]?.id ?? null, resolved: !!pr.threads[root.id]?.resolved }))
}

/** Everything that happened, in order: commits (in runs), reviews, comments, threads on lines, events. */
export function timelineOf(pr: PrFull): Item[] {
  const items = (
    [
      { kind: 'opened' as const, at: pr.createdAt },
      ...pr.commitList.map((c) => ({ kind: 'commits' as const, at: c.at, commits: [c] })),
      // (A review that's only its line comments says nothing of its own - unless it approves or asks for changes.)
      ...pr.reviewList.filter((r) => r.body.trim() || r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED').map((r) => ({ kind: 'review' as const, at: r.at, r })),
      ...pr.comments.map((c) => ({ kind: 'comment' as const, at: c.at, c })),
      ...threadsOf(pr).map((t) => ({ kind: 'thread' as const, at: t.root.at, t })),
      ...pr.events.map((e) => ({ kind: 'event' as const, at: e.at, e }))
    ] as Item[]
  ).sort((a, b) => a.at - b.at)
  const out: Item[] = []
  for (const it of items) {
    const last = out[out.length - 1]
    if (it.kind === 'commits' && last?.kind === 'commits') last.commits = [...last.commits, ...it.commits]
    else out.push(it.kind === 'commits' ? { ...it, commits: [...it.commits] } : it)
  }
  return out
}

const EVENT_TEXT: Record<PrFull['events'][number]['kind'], string> = {
  force: 'force-pushed',
  ready: 'marked it ready for review',
  draft: 'turned it back into a draft',
  requested: 'asked for a review from',
  merged: 'merged it',
  closed: 'closed it',
  reopened: 'reopened it'
}

/** The conversation: the description, then everything that happened - with the details beside it (or above, when narrow). */
export function PrConversation({ pr, task, wide, busy, act, toAgent, cwd }: { pr: PrFull; task: Task; wide: boolean; busy: string | null; act: Act; toAgent: (text: string, toast: string) => void; cwd: string }): React.JSX.Element {
  const main = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
      <Description pr={pr} task={task} busy={busy} act={act} />
      <Timeline pr={pr} task={task} busy={busy} act={act} toAgent={toAgent} />
    </div>
  )
  const details = <Details pr={pr} task={task} busy={busy} act={act} cwd={cwd} />
  return wide ? (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 280px', gap: 18, alignItems: 'start' }}>
      {main}
      <div style={{ position: 'sticky', top: 104 }}>{details}</div>
    </div>
  ) : (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {details}
      {main}
    </div>
  )
}

/** The description: formatted, folded when long, edited in place. */
function Description({ pr, task, busy, act }: { pr: PrFull; task: Task; busy: string | null; act: Act }): React.JSX.Element {
  const [editing, setEditing] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const long = pr.body.length > 900 || pr.body.split('\n').length > 18
  return (
    <Section
      title="Description"
      extra={
        editing === null && pr.state !== 'MERGED' ? (
          <Icon title="Edit the description" onClick={() => setEditing(pr.body)}>
            ✎
          </Icon>
        ) : null
      }
    >
      {editing !== null ? (
        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <CommentInput value={editing} onChange={setEditing} placeholder="Describe the change (Markdown)…" autoFocus rows={8} onSubmit={async () => (await act({ kind: 'edit', body: editing }, 'Save the description')) && setEditing(null)} />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <Button size="sm" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={async () => (await act({ kind: 'edit', body: editing }, 'Save the description')) && setEditing(null)}>
              Save
            </Button>
          </div>
        </div>
      ) : (
        <div style={{ position: 'relative', padding: '12px 14px', maxHeight: long && !open ? 300 : undefined, overflow: 'hidden' }}>
          {pr.body.trim() ? <Markdown text={pr.body} options={{ onLink: (h) => openWeb(h, task.id) }} /> : <span style={{ font: '12.5px var(--font-ui)', color: 'var(--t4)' }}>No description.</span>}
          {long && !open ? (
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 80, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 10, background: 'linear-gradient(transparent, var(--bg-panel) 70%)' }}>
              <Button size="xs" onClick={() => setOpen(true)}>
                Show all
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Section>
  )
}

/** What happened, in order - and a box to comment. Resolved threads fold away (or hide). */
function Timeline({ pr, task, busy, act, toAgent }: { pr: PrFull; task: Task; busy: string | null; act: Act; toAgent: (text: string, toast: string) => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [hideResolved, setHideResolved] = useState(() => localStorage.getItem('sy.prHideResolved') !== 'off')
  const agent = agentShort(task.agentKind)
  const items = timelineOf(pr)
  const resolvedCount = items.filter((i) => i.kind === 'thread' && i.t.resolved).length
  const shown = hideResolved ? items.filter((i) => !(i.kind === 'thread' && i.t.resolved)) : items
  const comment = async (): Promise<void> => {
    if (text.trim() && (await act({ kind: 'comment', body: text.trim() }, 'Comment'))) setText('')
  }
  return (
    <Section
      title="Timeline"
      count={items.length}
      extra={
        resolvedCount ? (
          <Link
            onClick={() => {
              localStorage.setItem('sy.prHideResolved', hideResolved ? 'off' : 'on')
              setHideResolved(!hideResolved)
            }}
          >
            {hideResolved ? `Show ${resolvedCount} resolved` : 'Hide resolved'}
          </Link>
        ) : null
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', padding: '6px 0' }}>
        {shown.map((it, i) => {
          const k = `${it.kind}${i}`
          switch (it.kind) {
            case 'opened':
              return (
                <EventLine key={k} at={it.at} icon={<Avatar name={pr.author} size={18} />}>
                  <b>{pr.author}</b> opened this pull request
                </EventLine>
              )
            case 'event':
              return (
                <EventLine key={k} at={it.at} icon={<span style={{ color: it.e.kind === 'merged' ? 'var(--c-green)' : it.e.kind === 'closed' ? 'var(--c-red)' : 'var(--t4)' }}>{it.e.kind === 'force' ? '⤴' : it.e.kind === 'merged' ? '⇅' : it.e.kind === 'closed' ? '✕' : '•'}</span>}>
                  <b>{it.e.actor || 'someone'}</b> {EVENT_TEXT[it.e.kind]}
                  {it.e.detail ? <> {it.e.kind === 'force' ? <Mono>{it.e.detail}</Mono> : <b>{it.e.detail}</b>}</> : null}
                </EventLine>
              )
            case 'commits':
              return (
                <div key={k} style={{ padding: '2px 0' }}>
                  <EventLine at={it.at} icon={<Avatar name={it.commits[0].author || pr.author} size={18} />}>
                    <b>{it.commits[0].author || pr.author}</b> pushed {it.commits.length} commit{it.commits.length === 1 ? '' : 's'}
                  </EventLine>
                  <div style={{ display: 'flex', flexDirection: 'column', margin: '0 14px 4px 50px', borderLeft: '1px solid var(--bd-2)', paddingLeft: 12 }}>
                    {it.commits.map((c) => (
                      <CommitLine key={c.oid} commit={c} state={pr.commitChecks[c.oid] ?? null} onOpen={() => openWeb(`${pr.url}/commits/${c.oid}`, task.id)} />
                    ))}
                  </div>
                </div>
              )
            case 'review':
              return (
                <CommentBlock
                  key={k}
                  author={it.r.author}
                  at={it.r.at}
                  body={it.r.body}
                  verb={<span style={{ color: REVIEW_LOOK[it.r.state]?.color ?? 'var(--t3)' }}>{it.r.state === 'APPROVED' ? 'approved' : it.r.state === 'CHANGES_REQUESTED' ? 'requested changes' : 'reviewed'}</span>}
                />
              )
            case 'comment':
              return (
                <CommentBlock
                  key={k}
                  author={it.c.author}
                  at={it.c.at}
                  body={it.c.body}
                  reactions={it.c.reactions}
                  actions={task.agentKind && it.c.author !== pr.author ? <Link onClick={() => toAgent(`${it.c.author} commented on pull request #${pr.number}:\n\n${it.c.body}\n\nAddress it (or say why not), then push.`, `Sent ${it.c.author}'s comment to ${agent}.`)}>Send to {agent}</Link> : null}
                />
              )
            case 'thread':
              return <ThreadCard key={k} pr={pr} task={task} thread={it.t} busy={busy} act={act} toAgent={toAgent} />
          }
        })}
        {pr.state !== 'MERGED' ? (
          <div style={{ padding: '10px 12px 6px', marginTop: 6, borderTop: '1px solid var(--bd-1)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <CommentInput value={text} onChange={setText} placeholder="Leave a comment (Markdown) - Ctrl+Enter to send" onSubmit={() => void comment()} />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button size="sm" variant="primary" disabled={!text.trim() || !!busy} onClick={() => void comment()}>
                {busy === 'Comment' ? 'Commenting…' : 'Comment'}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Section>
  )
}

/** A thread on a line: its file and line, the comments, Reply / Send to the agent / Resolve - folded when resolved. */
export function ThreadCard({ pr, task, thread: t, busy, act, toAgent, compact }: { pr: PrFull; task: Task; thread: Thread; busy: string | null; act: Act; toAgent: (text: string, toast: string) => void; compact?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(!t.resolved)
  const [reply, setReply] = useState<string | null>(null)
  const agent = agentShort(task.agentKind)
  const send = (): void =>
    toAgent(
      `A review comment on pull request #${pr.number}, ${t.root.path}${t.root.line ? `:${t.root.line}` : ''}:\n\n${[t.root, ...t.replies].map((c) => `${c.author}: ${c.body}`).join('\n\n')}\n\nAddress it (or say why not), then push.`,
      `Sent ${t.root.author}'s comment to ${agent}.`
    )
  const sendReply = async (): Promise<void> => {
    if (reply?.trim() && (await act({ kind: 'reply', commentId: t.root.id, body: reply.trim() }, 'Reply'))) setReply(null)
  }
  return (
    <div style={{ margin: compact ? '6px 0' : '6px 14px', border: '1px solid var(--bd-2)', borderRadius: 8, background: 'var(--bg-app)', overflow: 'hidden', fontFamily: 'var(--font-ui)', whiteSpace: 'normal' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 32, padding: '0 8px 0 10px', borderBottom: open ? '1px solid var(--bd-1)' : 'none', font: '11.5px var(--font-mono)', color: 'var(--t3)' }}>
        {t.resolved ? <span style={{ color: 'var(--c-green)', fontFamily: 'var(--font-ui)', flex: 'none' }}>✓ Resolved</span> : null}
        {compact ? null : (
          <span onClick={() => task.worktreePath && wsOpen(task.id, `file:${t.root.path}`)} style={{ cursor: task.worktreePath ? 'pointer' : 'default', color: 'var(--c-blue)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }} title={task.worktreePath ? 'Open the file' : t.root.path}>
            {t.root.path}
            {t.root.line ? `:${t.root.line}` : ''}
          </span>
        )}
        {!open ? (
          <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
            · {1 + t.replies.length} comment{t.replies.length ? 's' : ''} by {t.root.author}
          </span>
        ) : null}
        <span style={{ flex: 1 }} />
        {t.resolved ? <Link onClick={() => setOpen(!open)}>{open ? 'Fold' : 'Show'}</Link> : null}
        {t.id && pr.state === 'OPEN' ? (
          <Button size="xs" disabled={!!busy} onClick={() => void act({ kind: 'resolve', threadId: t.id!, resolved: !t.resolved }, t.resolved ? 'Unresolve' : 'Resolve')}>
            {t.resolved ? 'Unresolve' : 'Resolve'}
          </Button>
        ) : null}
      </div>
      {open ? (
        <>
          {[t.root, ...t.replies].map((c, n) => (
            <CommentBlock key={c.id} author={c.author} at={c.at} body={c.body} indent={n > 0} bordered={false} />
          ))}
          {reply === null ? (
            <div style={{ display: 'flex', gap: 12, padding: '0 14px 10px 50px' }}>
              <Link onClick={() => setReply('')}>Reply</Link>
              {task.agentKind ? <Link onClick={send}>Send to {agent}</Link> : null}
            </div>
          ) : (
            <div style={{ padding: '0 14px 12px 50px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <CommentInput value={reply} onChange={setReply} placeholder="Reply… (Ctrl+Enter)" autoFocus onSubmit={() => void sendReply()} />
              <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                <Button size="xs" onClick={() => setReply(null)}>
                  Cancel
                </Button>
                <Button size="xs" variant="primary" disabled={!reply.trim() || !!busy} onClick={() => void sendReply()}>
                  Reply
                </Button>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}

function EventLine({ at, icon, children }: { at: number; icon: React.ReactNode; children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 30, padding: '0 14px', font: '12.5px var(--font-ui)', color: 'var(--t3)' }}>
      <span style={{ width: 26, display: 'flex', justifyContent: 'center', font: '11px var(--font-ui)', flex: 'none' }}>{icon}</span>
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
      <span style={{ font: '11px var(--font-ui)', color: 'var(--t5)', flex: 'none' }}>{timeAgo(at)} ago</span>
    </div>
  )
}

function CommitLine({ commit: c, state, onOpen }: { commit: PrFull['commitList'][number]; state: string | null; onOpen: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const look = state ? CHECK_LOOK[state] : null
  return (
    <div {...hoverProps} onClick={onOpen} title={look ? `Its checks: ${state} - its changes on GitHub` : 'Its changes on GitHub'} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 26, cursor: 'pointer' }}>
      <span style={{ flex: 1, minWidth: 0, font: '12.5px var(--font-ui)', color: hover ? 'var(--t1)' : 'var(--t2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.headline}</span>
      {look ? <span style={{ color: look.color, font: '11px var(--font-mono)', flex: 'none' }}>{look.glyph}</span> : null}
      <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', flex: 'none' }}>{c.oid.slice(0, 7)}</span>
    </div>
  )
}

// --- details ------------------------------------------------------------------------------------------

/** Who reviews, who's assigned, the labels, the issues it closes - one compact panel. */
function Details({ pr, task, busy, act, cwd }: { pr: PrFull; task: Task; busy: string | null; act: Act; cwd: string }): React.JSX.Element {
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; items: MenuItem[] } | null>(null)
  const open = pr.state === 'OPEN' && !busy
  const lastPush = pr.commitList.reduce((m, c) => Math.max(m, c.at), 0)
  const reviewedAt = (login: string): number => pr.reviewList.filter((r) => r.author === login).reduce((m, r) => Math.max(m, r.at), 0)
  const add = async (el: HTMLElement, kind: 'reviewer' | 'assignee' | 'label'): Promise<void> => {
    const o = await window.api.git.prOptions(cwd).catch(() => ({ people: [] as string[], labels: [] as { name: string; color: string }[] }))
    const have = new Set(kind === 'reviewer' ? pr.reviewers.map((r) => r.login) : kind === 'assignee' ? pr.assignees : pr.labels.map((l) => l.name))
    const items: MenuItem[] =
      kind === 'label'
        ? o.labels.filter((l) => !have.has(l.name)).map((l) => ({ label: l.name, dot: `#${l.color}`, onClick: () => void act({ kind: 'label', name: l.name, add: true }, 'Add the label') }))
        : o.people
            .filter((p) => !have.has(p) && !(kind === 'reviewer' && p === pr.author))
            .map((p) => ({ label: p, onClick: () => void act(kind === 'reviewer' ? { kind: 'reviewer', login: p, add: true } : { kind: 'assignee', login: p, add: true }, kind === 'reviewer' ? 'Request a review' : 'Assign', kind === 'reviewer' ? `Asked ${p} for a review.` : undefined) }))
    setMenu({ anchor: { el, align: 'end' }, items: items.length ? items : [{ label: 'Nothing else to add', disabled: true, onClick: () => {} }] })
  }
  const head = (title: string, kind: 'reviewer' | 'assignee' | 'label'): React.JSX.Element => (
    <div style={{ display: 'flex', alignItems: 'center', height: 26, padding: '0 10px 0 14px', font: '500 11.5px var(--font-ui)', color: 'var(--t3)' }}>
      <span style={{ flex: 1 }}>{title}</span>
      {open ? (
        <Icon title={`Add ${kind === 'label' ? 'a label' : 'someone'}`} onClick={(e) => void add(e.currentTarget as HTMLElement, kind)}>
          +
        </Icon>
      ) : null}
    </div>
  )
  return (
    <Section>
      <div style={{ display: 'flex', flexDirection: 'column', padding: '8px 0' }}>
        {head('Reviewers', 'reviewer')}
        {pr.reviewers.length ? (
          pr.reviewers.map((r) => {
            const at = reviewedAt(r.login)
            const stale = (r.state === 'CHANGES_REQUESTED' || r.state === 'COMMENTED') && at && lastPush > at
            return (
              <PersonRow
                key={r.login}
                name={r.login}
                sub={<span style={{ color: REVIEW_LOOK[r.state]?.color }}>{REVIEW_LOOK[r.state]?.text ?? r.state.toLowerCase()}{at ? <span style={{ color: 'var(--t5)' }}> · {timeAgo(at)}</span> : null}</span>}
                actions={
                  open ? (
                    <>
                      {stale ? (
                        <Icon title="New commits since their review - ask them to look again" onClick={() => void act({ kind: 'reviewer', login: r.login, add: true }, 'Re-request the review', `Asked ${r.login} to review again.`)}>
                          ↻
                        </Icon>
                      ) : null}
                      <Icon title="Remove" onClick={() => void act({ kind: 'reviewer', login: r.login, add: false }, 'Remove the reviewer')}>
                        <XIcon />
                      </Icon>
                    </>
                  ) : null
                }
              />
            )
          })
        ) : (
          <Faint>No reviewers yet</Faint>
        )}
        <Gap />
        {head('Assignees', 'assignee')}
        {pr.assignees.length ? (
          pr.assignees.map((a) => <PersonRow key={a} name={a} actions={open ? <Icon title="Unassign" onClick={() => void act({ kind: 'assignee', login: a, add: false }, 'Unassign')}><XIcon /></Icon> : null} />)
        ) : (
          <Faint>No one</Faint>
        )}
        <Gap />
        {head('Labels', 'label')}
        {pr.labels.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, padding: '2px 14px 4px' }}>
            {pr.labels.map((l) => (
              <span key={l.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 22, padding: '0 6px 0 9px', borderRadius: 11, font: '500 11.5px var(--font-ui)', color: `#${l.color}`, background: `color-mix(in srgb, #${l.color} 16%, transparent)`, border: `1px solid color-mix(in srgb, #${l.color} 35%, transparent)` }}>
                {l.name}
                {open ? (
                  <span onClick={() => void act({ kind: 'label', name: l.name, add: false }, 'Remove the label')} style={{ cursor: 'pointer', opacity: 0.7, display: 'inline-flex' }} title="Remove">
                    <XIcon size={10} strokeWidth={1.5} />
                  </span>
                ) : null}
              </span>
            ))}
          </div>
        ) : (
          <Faint>None</Faint>
        )}
        {pr.issues.length ? (
          <>
            <Gap />
            <div style={{ height: 26, display: 'flex', alignItems: 'center', padding: '0 14px', font: '500 11.5px var(--font-ui)', color: 'var(--t3)' }}>Closes when merged</div>
            {pr.issues.map((i) => (
              <div key={i.number} onClick={() => openWeb(i.url, task.id)} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, padding: '0 14px', cursor: 'pointer' }} title={i.url}>
                <Dot color={i.state === 'OPEN' ? 'var(--c-green)' : 'var(--t4)'} />
                <span style={{ font: '11.5px var(--font-mono)', color: 'var(--t3)', flex: 'none' }}>#{i.number}</span>
                <span style={{ flex: 1, minWidth: 0, font: '12.5px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.title}</span>
              </div>
            ))}
          </>
        ) : null}
      </div>
      {menu ? <Menu anchor={menu.anchor} items={menu.items} width={220} onClose={() => setMenu(null)} /> : null}
    </Section>
  )
}

const Gap = (): React.JSX.Element => <div style={{ height: 1, background: 'var(--bd-1)', margin: '8px 0' }} />
const Faint = ({ children }: { children: React.ReactNode }): React.JSX.Element => <div style={{ padding: '2px 14px 4px', font: '12px var(--font-ui)', color: 'var(--t5)' }}>{children}</div>

function PersonRow({ name, sub, actions }: { name: string; sub?: React.ReactNode; actions?: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div {...hoverProps} style={{ display: 'flex', alignItems: 'center', gap: 9, minHeight: 32, padding: '0 8px 0 14px' }}>
      <Avatar name={name} size={20} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <span style={{ font: '12.5px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
        {sub ? <span style={{ font: '11px var(--font-ui)' }}>{sub}</span> : null}
      </span>
      {hover ? actions : null}
    </div>
  )
}

