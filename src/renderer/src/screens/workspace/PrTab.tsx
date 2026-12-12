import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { PrAction, PrFull, Task } from '@shared/types'
import { useAppSelector, useDispatch } from '../../store/AppStore'
import { Button, Menu, confirm, type MenuAnchor, type MenuItem } from '../../components/ui'
import { Markdown } from '../../lib/markdown'
import { timeAgo } from '../../lib/status'
import { agentShort } from '../../lib/derive'
import { openWeb } from '../../lib/webTabs'
import { wsOpen } from '../../lib/wsStore'
import { useHover } from '../../lib/useHover'
import { every } from '../../lib/ticker'
import { errText } from '../../lib/errors'

/**
 * A pull request as a tab: what matters on GitHub's page - where it stands and what blocks merging, its
 * checks, reviewers, assignees, labels, the conversation and the comments on lines, its files - and the
 * buttons for it (merge, ready, update the branch, re-run failed checks, comment, reply…). Failing checks
 * and comments go to the task's agent in a click. Read with the GitHub CLI, again every minute it shows.
 */

export const PR_PREFIX = 'pr:'
export const isPrTab = (id: string): boolean => id.startsWith(PR_PREFIX)
/** A GitHub pull request's page ("…/pull/42"). */
export const isPrUrl = (url: string): boolean => /^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+/.test(url) && !/gitlab|bitbucket/i.test(url)

/** Opens a pull request in the task's tab for it (the web page when it isn't GitHub's). */
export function openPr(url: string, taskId: string): void {
  if (isPrUrl(url)) wsOpen(taskId, `${PR_PREFIX}${url.replace(/[#?].*$/, '').replace(/\/(files|commits|checks)\/?$/, '')}`)
  else openWeb(url, taskId)
}

// --- the data (kept per pull request, so reopening shows it at once) ---------------------------------

const cache = new Map<string, { pr: PrFull | null; error: string | null; loading: boolean }>()
const listeners = new Set<() => void>()
let version = 0
const changed = (): void => {
  version++
  listeners.forEach((f) => f())
}

function load(cwd: string, url: string): Promise<void> {
  const had = cache.get(url)
  cache.set(url, { pr: had?.pr ?? null, error: null, loading: true })
  changed()
  return window.api.git
    .prFull(cwd, url)
    .then((pr) => void cache.set(url, { pr, error: null, loading: false }))
    .catch((err: unknown) => void cache.set(url, { pr: had?.pr ?? null, error: errText(err), loading: false }))
    .finally(changed)
}

function usePr(cwd: string, url: string, visible: boolean): { pr: PrFull | null; error: string | null; loading: boolean; reload: () => Promise<void> } {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
  const reload = useCallback(() => load(cwd, url), [cwd, url])
  useEffect(() => {
    if (!visible) return
    const c = cache.get(url)
    if (!c || Date.now() - (c.pr?.at ?? 0) > 20_000) void reload()
    return every(60_000, () => void reload())
  }, [visible, url, reload])
  return { ...(cache.get(url) ?? { pr: null, error: null, loading: true }), reload }
}

// --- the tab ------------------------------------------------------------------------------------------

const STATE_LOOK: Record<string, [string, string]> = {
  OPEN: ['Open', 'var(--c-blue)'],
  DRAFT: ['Draft', 'var(--t3)'],
  MERGED: ['Merged', 'var(--c-green)'],
  CLOSED: ['Closed', 'var(--c-red)']
}

export function PrTab({ tabId, task, visible }: { tabId: string; task: Task; visible: boolean }): React.JSX.Element {
  const dispatch = useDispatch()
  const url = tabId.slice(PR_PREFIX.length)
  const project = useAppSelector((s) => s.projects.find((p) => p.id === task.projectId))
  const cwd = task.worktreePath ?? project?.repoPath ?? ''
  const { pr, error, loading, reload } = usePr(cwd, url, visible)
  const [busy, setBusy] = useState<string | null>(null)
  const [wide, setWide] = useState(true)
  const box = useRef<HTMLDivElement>(null)
  const agent = agentShort(task.agentKind)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 860))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /** Does it on GitHub, then reads the pull request again. */
  const act = async (a: PrAction, label: string, done?: string): Promise<boolean> => {
    setBusy(label)
    try {
      await window.api.git.prAct(cwd, url, a)
      if (done) dispatch({ type: 'TOAST', text: done, tone: 'done' })
      await reload()
      return true
    } catch (err) {
      dispatch({ type: 'TOAST', text: `${label}: ${errText(err)}`, tone: 'error' })
      return false
    } finally {
      setBusy(null)
    }
  }
  // The task's own record of its pull request follows what GitHub says (merged here, closed there…).
  const own = task.pr?.url === url
  useEffect(() => {
    if (own && pr && task.pr && pr.state !== task.pr.state) dispatch({ type: 'SET_TASK_PR', taskId: task.id, pr: { ...task.pr, state: pr.state } })
  }, [own, pr?.state]) // eslint-disable-line react-hooks/exhaustive-deps
  const toAgent = (text: string, toast: string): void => dispatch({ type: 'MESSAGE_AGENT', taskId: task.id, text, toast })

  if (!pr) {
    return (
      <div ref={box} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ maxWidth: 380, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
          {error ? (
            <>
              <div style={{ font: '500 13.5px var(--font-ui)', color: 'var(--t1)' }}>Couldn&apos;t read this pull request</div>
              <div style={{ font: '12.5px/1.5 var(--font-ui)', color: 'var(--t3)' }}>{error}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <Button onClick={() => void reload()}>Try again</Button>
                <Button onClick={() => openWeb(url, task.id)}>Open the page</Button>
              </div>
            </>
          ) : (
            <div style={{ font: '13px var(--font-ui)', color: 'var(--t4)' }}>{loading ? 'Reading the pull request…' : ''}</div>
          )}
        </div>
      </div>
    )
  }

  const stateKey = pr.state === 'OPEN' && pr.isDraft ? 'DRAFT' : pr.state
  const [stateLabel, stateColor] = STATE_LOOK[stateKey] ?? STATE_LOOK.OPEN
  const failing = pr.checks.filter((c) => c.state === 'fail')

  const rail = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      <MergeBox pr={pr} busy={busy} act={act} />
      <Section title="Checks" count={pr.checks.length} extra={failing.length ? <span style={{ color: 'var(--c-red)' }}>{failing.length} failing</span> : null}>
        {pr.checks.length ? (
          [...pr.checks]
            .sort((a, b) => order(a.state) - order(b.state))
            .map((c) => <CheckRow key={c.name + (c.url ?? '')} check={c} onOpen={() => c.url && openWeb(c.url, task.id)} />)
        ) : (
          <Empty>No checks on this pull request.</Empty>
        )}
        {failing.length ? (
          <div style={{ display: 'flex', gap: 6, padding: '8px 12px', borderTop: '1px solid var(--bd-1)', flexWrap: 'wrap' }}>
            {failing.some((c) => c.runId) ? (
              <Button size="xs" disabled={!!busy} onClick={() => void act({ kind: 'rerun', runIds: failing.flatMap((c) => (c.runId ? [c.runId] : [])) }, 'Re-run failed checks', 'Re-running the failed checks.')}>
                Re-run failed
              </Button>
            ) : null}
            {task.agentKind ? (
              <Button size="xs" onClick={() => toAgent(`These checks fail on pull request #${pr.number}: ${failing.map((c) => c.name).join(', ')}. Look at their logs (gh pr checks ${pr.number}, gh run view --log-failed), fix the cause, and push.`, `Sent the failing checks to ${agent}.`)}>
                Send failures to {agent}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Section>
      <People
        title="Reviewers"
        cwd={cwd}
        items={pr.reviewers.map((r) => ({ key: r.login, label: r.login, badge: REVIEW_LOOK[r.state] }))}
        disabled={pr.state !== 'OPEN' || !!busy}
        onAdd={(login) => void act({ kind: 'reviewer', login, add: true }, 'Request a review', `Asked ${login} for a review.`)}
        onRemove={(login) => void act({ kind: 'reviewer', login, add: false }, 'Remove the reviewer')}
        kind="people"
      />
      <People
        title="Assignees"
        cwd={cwd}
        items={pr.assignees.map((a) => ({ key: a, label: a }))}
        disabled={pr.state !== 'OPEN' || !!busy}
        onAdd={(login) => void act({ kind: 'assignee', login, add: true }, 'Assign')}
        onRemove={(login) => void act({ kind: 'assignee', login, add: false }, 'Unassign')}
        kind="people"
      />
      <People
        title="Labels"
        cwd={cwd}
        items={pr.labels.map((l) => ({ key: l.name, label: l.name, color: `#${l.color}` }))}
        disabled={pr.state !== 'OPEN' || !!busy}
        onAdd={(name) => void act({ kind: 'label', name, add: true }, 'Add the label')}
        onRemove={(name) => void act({ kind: 'label', name, add: false }, 'Remove the label')}
        kind="labels"
      />
      <Section title="Files" count={pr.files.length} extra={<Diff a={pr.additions} d={pr.deletions} />}>
        {pr.files.map((f) => (
          <FileRow key={f.path} path={f.path} a={f.additions} d={f.deletions} onOpen={task.worktreePath ? () => wsOpen(task.id, `diff:${f.path}`) : undefined} />
        ))}
      </Section>
    </div>
  )

  const main = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
      <Section title="Description">
        <div style={{ padding: '12px 14px' }}>{pr.body.trim() ? <Markdown text={pr.body} options={{ onLink: (h) => openWeb(h, task.id) }} /> : <Empty>No description.</Empty>}</div>
      </Section>
      <Conversation pr={pr} task={task} busy={busy} act={act} toAgent={toAgent} />
    </div>
  )

  return (
    <div ref={box} style={{ flex: 1, minHeight: 0, overflowY: 'auto', background: 'var(--bg-app)' }}>
      <div style={{ maxWidth: 1180, margin: '0 auto', padding: '22px 24px 40px', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <span style={{ flex: 1, minWidth: 0, font: '600 19px/1.35 var(--font-ui)', color: 'var(--t1)' }}>
              {pr.title} <span style={{ color: 'var(--t4)', fontWeight: 400 }}>#{pr.number}</span>
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
              <span title={`Read ${timeAgo(pr.at)} ago - every minute while it shows`} style={{ font: '11px var(--font-mono)', color: 'var(--t5)', marginRight: 4 }}>
                {loading ? 'reading…' : `${timeAgo(pr.at)} ago`}
              </span>
              <Button size="sm" variant="ghost" onClick={() => void reload()} title="Read it again">
                ↻
              </Button>
              <Button size="sm" onClick={() => openWeb(pr.url, task.id)} title="GitHub's page for it, in a browser tab (Shift: your browser)">
                Open on GitHub ↗
              </Button>
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', font: '12.5px var(--font-ui)', color: 'var(--t3)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 22, padding: '0 10px', borderRadius: 11, font: '500 12px var(--font-ui)', color: stateColor, background: `color-mix(in srgb, ${stateColor} 14%, transparent)` }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: stateColor }} />
              {stateLabel}
            </span>
            <span>
              <b style={{ color: 'var(--t2)', fontWeight: 500 }}>{pr.author}</b> {pr.state === 'MERGED' ? 'merged' : 'wants to merge'} {pr.commits} commit{pr.commits === 1 ? '' : 's'} into <Mono>{pr.base}</Mono> from <Mono>{pr.head}</Mono>
            </span>
            <span style={{ color: 'var(--t5)' }}>·</span>
            <span>updated {timeAgo(pr.updatedAt)} ago</span>
          </div>
        </div>
        {wide ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: 20, alignItems: 'start' }}>
            {main}
            {rail}
          </div>
        ) : (
          <>
            {rail}
            {main}
          </>
        )}
      </div>
    </div>
  )
}

const order = (s: string): number => ({ fail: 0, pending: 1, pass: 2, skipped: 3 })[s] ?? 4

const REVIEW_LOOK: Record<string, { text: string; color: string }> = {
  APPROVED: { text: 'approved', color: 'var(--c-green)' },
  CHANGES_REQUESTED: { text: 'changes requested', color: 'var(--c-red)' },
  COMMENTED: { text: 'commented', color: 'var(--t3)' },
  PENDING: { text: 'waiting', color: 'var(--c-amber)' },
  DISMISSED: { text: 'dismissed', color: 'var(--t4)' }
}

/** Where it stands: what blocks merging (each with the way past it), and the merge button. */
function MergeBox({ pr, busy, act }: { pr: PrFull; busy: string | null; act: (a: PrAction, label: string, done?: string) => Promise<boolean> }): React.JSX.Element {
  const [method, setMethod] = useState<'squash' | 'merge' | 'rebase'>(() => (localStorage.getItem('sy.prMerge') as 'squash' | 'merge' | 'rebase') || 'squash')
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  if (pr.state !== 'OPEN') {
    const merged = pr.state === 'MERGED'
    return (
      <Section title="Merge">
        <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <Dot color={merged ? 'var(--c-green)' : 'var(--c-red)'} />
          <span style={{ flex: 1, font: '13px var(--font-ui)', color: 'var(--t1)' }}>{merged ? `Merged into ${pr.base}` : 'Closed without merging'}</span>
          {!merged ? (
            <Button size="xs" disabled={!!busy} onClick={() => void act({ kind: 'reopen' }, 'Reopen', 'Reopened.')}>
              Reopen
            </Button>
          ) : null}
        </div>
      </Section>
    )
  }
  const failing = pr.checks.filter((c) => c.state === 'fail').length
  const pending = pr.checks.filter((c) => c.state === 'pending').length
  const lines: { color: string; text: string; action?: React.ReactNode }[] = []
  if (pr.isDraft) lines.push({ color: 'var(--t3)', text: 'Draft - not ready for review', action: <Button size="xs" disabled={!!busy} onClick={() => void act({ kind: 'ready' }, 'Ready for review', 'Marked ready for review.')}>Ready for review</Button> })
  if (pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY') lines.push({ color: 'var(--c-red)', text: `Conflicts with ${pr.base} - resolve them in the task` })
  if (failing) lines.push({ color: 'var(--c-red)', text: `${failing} check${failing > 1 ? 's' : ''} failing` })
  else if (pending) lines.push({ color: 'var(--c-amber)', text: `${pending} check${pending > 1 ? 's' : ''} still running` })
  else if (pr.checks.length) lines.push({ color: 'var(--c-green)', text: 'All checks passed' })
  if (pr.reviewDecision === 'CHANGES_REQUESTED') lines.push({ color: 'var(--c-red)', text: 'Changes requested' })
  else if (pr.reviewDecision === 'REVIEW_REQUIRED') lines.push({ color: 'var(--c-amber)', text: 'A review is required' })
  else if (pr.reviewDecision === 'APPROVED') lines.push({ color: 'var(--c-green)', text: 'Approved' })
  if (pr.mergeState === 'BEHIND') lines.push({ color: 'var(--c-amber)', text: `Behind ${pr.base}`, action: <Button size="xs" disabled={!!busy} onClick={() => void act({ kind: 'updateBranch' }, 'Update the branch', `Brought ${pr.base} into ${pr.head}.`)}>Update branch</Button> })
  const ready = pr.mergeState === 'CLEAN' || pr.mergeState === 'HAS_HOOKS' || pr.mergeState === 'UNSTABLE'
  const label = { squash: 'Squash and merge', merge: 'Merge', rebase: 'Rebase and merge' }[method]
  const merge = async (): Promise<void> => {
    const ok = await confirm({ title: `${label} #${pr.number}?`, body: ready ? `Into ${pr.base} on GitHub.` : `GitHub says it isn't ready (${lines.filter((l) => l.color !== 'var(--c-green)').map((l) => l.text.toLowerCase()).join(', ') || 'blocked'}) - it may refuse.`, confirmLabel: label })
    if (ok) await act({ kind: 'merge', method }, 'Merge', `#${pr.number} merged into ${pr.base}.`)
  }
  return (
    <Section title="Merge">
      <div style={{ padding: '6px 0' }}>
        {lines.map((l, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 30, padding: '0 14px' }}>
            <Dot color={l.color} />
            <span style={{ flex: 1, font: '12.5px var(--font-ui)', color: 'var(--t2)' }}>{l.text}</span>
            {l.action}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, padding: '10px 12px 12px', borderTop: '1px solid var(--bd-1)' }}>
        <Button variant={ready ? 'primary' : 'secondary'} disabled={!!busy || pr.isDraft} onClick={() => void merge()} style={{ flex: 1 }}>
          {busy === 'Merge' ? 'Merging…' : label}
        </Button>
        <Button disabled={!!busy} onClick={(e) => setMenu({ el: e.currentTarget, align: 'end' })} title="How to merge - and closing it" style={{ padding: '0 9px' }}>
          ▾
        </Button>
        {menu ? (
          <Menu
            anchor={menu}
            items={[
              ...(['squash', 'merge', 'rebase'] as const).map((m) => ({
                label: { squash: 'Squash and merge', merge: 'Create a merge commit', rebase: 'Rebase and merge' }[m],
                checked: method === m,
                onClick: () => {
                  setMethod(m)
                  localStorage.setItem('sy.prMerge', m)
                }
              })),
              { label: 'Close without merging', danger: true, separatorBefore: true, onClick: () => void act({ kind: 'close' }, 'Close', `#${pr.number} closed.`) }
            ]}
            onClose={() => setMenu(null)}
          />
        ) : null}
      </div>
    </Section>
  )
}

/** The description's comments and the ones on lines (in threads), oldest first - and a box to comment. */
function Conversation({ pr, task, busy, act, toAgent }: { pr: PrFull; task: Task; busy: string | null; act: (a: PrAction, label: string, done?: string) => Promise<boolean>; toAgent: (text: string, toast: string) => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [replying, setReplying] = useState<number | null>(null)
  const [reply, setReply] = useState('')
  const agent = agentShort(task.agentKind)
  type Item = { kind: 'comment'; at: number; c: PrFull['comments'][number] } | { kind: 'thread'; at: number; root: PrFull['lineComments'][number]; replies: PrFull['lineComments'] }
  const roots = pr.lineComments.filter((c) => !c.replyTo)
  const items: Item[] = [
    ...pr.comments.map((c) => ({ kind: 'comment' as const, at: c.at, c })),
    ...roots.map((r) => ({ kind: 'thread' as const, at: r.at, root: r, replies: pr.lineComments.filter((c) => c.replyTo === r.id).sort((a, b) => a.at - b.at) }))
  ].sort((a, b) => a.at - b.at)
  const sendThread = (root: PrFull['lineComments'][number], replies: PrFull['lineComments']): void =>
    toAgent(
      `A review comment on pull request #${pr.number}, ${root.path}${root.line ? `:${root.line}` : ''}:\n\n${[root, ...replies].map((c) => `${c.author}: ${c.body}`).join('\n\n')}\n\nAddress it (or say why not), then push.`,
      `Sent ${root.author}'s comment to ${agent}.`
    )
  return (
    <Section title="Conversation" count={pr.comments.length + pr.lineComments.length}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {!items.length ? <Empty>No comments yet.</Empty> : null}
        {items.map((it) =>
          it.kind === 'comment' ? (
            <CommentBlock
              key={`c${it.c.id}`}
              author={it.c.author}
              at={it.c.at}
              body={it.c.body}
              actions={task.agentKind && it.c.author !== pr.author ? <Link onClick={() => toAgent(`${it.c.author} commented on pull request #${pr.number}:\n\n${it.c.body}\n\nAddress it (or say why not), then push.`, `Sent ${it.c.author}'s comment to ${agent}.`)}>Send to {agent}</Link> : null}
            />
          ) : (
            <div key={`t${it.root.id}`} style={{ borderTop: '1px solid var(--bd-1)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 0', font: '11.5px var(--font-mono)', color: 'var(--t3)' }}>
                <span
                  onClick={() => task.worktreePath && wsOpen(task.id, `file:${it.root.path}`)}
                  style={{ cursor: task.worktreePath ? 'pointer' : 'default', color: 'var(--c-blue)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  title={task.worktreePath ? 'Open the file' : it.root.path}
                >
                  {it.root.path}
                  {it.root.line ? `:${it.root.line}` : ''}
                </span>
              </div>
              {[it.root, ...it.replies].map((c, k) => (
                <CommentBlock key={c.id} author={c.author} at={c.at} body={c.body} indent={k > 0} first={false} />
              ))}
              <div style={{ display: 'flex', gap: 12, padding: '0 14px 10px 50px' }}>
                {replying === it.root.id ? null : <Link onClick={() => (setReplying(it.root.id), setReply(''))}>Reply</Link>}
                {task.agentKind ? <Link onClick={() => sendThread(it.root, it.replies)}>Send to {agent}</Link> : null}
              </div>
              {replying === it.root.id ? (
                <div style={{ padding: '0 14px 12px 50px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <CommentInput value={reply} onChange={setReply} placeholder="Reply…" autoFocus />
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <Button size="xs" onClick={() => setReplying(null)}>
                      Cancel
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={!reply.trim() || !!busy}
                      onClick={async () => {
                        if (await act({ kind: 'reply', commentId: it.root.id, body: reply.trim() }, 'Reply')) setReplying(null)
                      }}
                    >
                      Reply
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          )
        )}
        {pr.state !== 'MERGED' ? (
          <div style={{ padding: 12, borderTop: '1px solid var(--bd-1)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <CommentInput value={text} onChange={setText} placeholder="Leave a comment (Markdown)…" />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button
                size="sm"
                variant="primary"
                disabled={!text.trim() || !!busy}
                onClick={async () => {
                  if (await act({ kind: 'comment', body: text.trim() }, 'Comment')) setText('')
                }}
              >
                {busy === 'Comment' ? 'Commenting…' : 'Comment'}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Section>
  )
}

function CommentBlock({ author, at, body, actions, indent, first = true }: { author: string; at: number; body: string; actions?: React.ReactNode; indent?: boolean; first?: boolean }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', gap: 10, padding: `${first ? 12 : 8}px 14px ${actions ? 8 : 6}px ${indent ? 32 : 14}px`, borderTop: first ? '1px solid var(--bd-1)' : 'none' }}>
      <Avatar name={author} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{author}</span>
          <span style={{ font: '11px var(--font-ui)', color: 'var(--t5)' }}>{timeAgo(at)} ago</span>
          <span style={{ flex: 1 }} />
          {actions}
        </div>
        <Markdown text={body} style={{ fontSize: 12.5 }} />
      </div>
    </div>
  )
}

function CommentInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean }): React.JSX.Element {
  return (
    <textarea
      autoFocus={autoFocus}
      value={value}
      rows={Math.min(8, Math.max(2, value.split('\n').length))}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => e.stopPropagation()}
      placeholder={placeholder}
      style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', background: 'var(--bg-app)', color: 'var(--t1)', border: '1px solid var(--bd-3)', borderRadius: 7, padding: '7px 9px', font: '12.5px/1.5 var(--font-ui)', outline: 'none' }}
    />
  )
}

/** Reviewers, assignees or labels: the ones there (× to remove), and + to add from the repository's. */
function People({ title, cwd, items, disabled, onAdd, onRemove, kind }: { title: string; cwd: string; items: { key: string; label: string; badge?: { text: string; color: string }; color?: string }[]; disabled: boolean; onAdd: (v: string) => void; onRemove: (v: string) => void; kind: 'people' | 'labels' }): React.JSX.Element {
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; items: MenuItem[] } | null>(null)
  const add = async (el: HTMLElement): Promise<void> => {
    const o = await window.api.git.prOptions(cwd).catch(() => ({ people: [] as string[], labels: [] as { name: string; color: string }[] }))
    const have = new Set(items.map((i) => i.key))
    const list: MenuItem[] =
      kind === 'people'
        ? o.people.filter((p) => !have.has(p)).map((p) => ({ label: p, onClick: () => onAdd(p) }))
        : o.labels.filter((l) => !have.has(l.name)).map((l) => ({ label: l.name, dot: `#${l.color}`, onClick: () => onAdd(l.name) }))
    setMenu({ anchor: { el, align: 'end' }, items: list.length ? list : [{ label: kind === 'people' ? 'No one else to add' : 'No other labels', disabled: true, onClick: () => {} }] })
  }
  return (
    <Section
      title={title}
      count={items.length}
      extra={
        disabled ? null : (
          <span onClick={(e) => void add(e.currentTarget)} style={{ cursor: 'pointer', color: 'var(--t3)', font: '15px var(--font-ui)', lineHeight: 1 }} title={`Add ${kind === 'labels' ? 'a label' : 'someone'}`}>
            +
          </span>
        )
      }
    >
      {items.length ? (
        kind === 'labels' ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '10px 12px' }}>
            {items.map((i) => (
              <span key={i.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 22, padding: '0 6px 0 9px', borderRadius: 11, font: '500 11.5px var(--font-ui)', color: i.color, background: `color-mix(in srgb, ${i.color} 16%, transparent)`, border: `1px solid color-mix(in srgb, ${i.color} 35%, transparent)` }}>
                {i.label}
                {disabled ? null : (
                  <span onClick={() => onRemove(i.key)} style={{ cursor: 'pointer', opacity: 0.7 }} title="Remove">
                    ×
                  </span>
                )}
              </span>
            ))}
          </div>
        ) : (
          items.map((i) => <PersonRow key={i.key} label={i.label} badge={i.badge} onRemove={disabled ? undefined : () => onRemove(i.key)} />)
        )
      ) : (
        <Empty>None yet.</Empty>
      )}
      {menu ? <Menu anchor={menu.anchor} items={menu.items} width={220} onClose={() => setMenu(null)} /> : null}
    </Section>
  )
}

function PersonRow({ label, badge, onRemove }: { label: string; badge?: { text: string; color: string }; onRemove?: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <div {...hoverProps} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 34, padding: '0 12px' }}>
      <Avatar name={label} size={20} />
      <span style={{ flex: 1, minWidth: 0, font: '12.5px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      {badge ? <span style={{ font: '11.5px var(--font-ui)', color: badge.color }}>{badge.text}</span> : null}
      {onRemove && hover ? (
        <span onClick={onRemove} style={{ cursor: 'pointer', color: 'var(--t4)' }} title="Remove">
          ×
        </span>
      ) : null}
    </div>
  )
}

function CheckRow({ check: c, onOpen }: { check: PrFull['checks'][number]; onOpen: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const color = c.state === 'pass' ? 'var(--c-green)' : c.state === 'fail' ? 'var(--c-red)' : c.state === 'pending' ? 'var(--c-amber)' : 'var(--t4)'
  const glyph = c.state === 'pass' ? '✓' : c.state === 'fail' ? '✕' : c.state === 'pending' ? '●' : '–'
  const took = c.startedAt && c.completedAt ? Math.max(1, Math.round((c.completedAt - c.startedAt) / 60000)) : null
  return (
    <div {...hoverProps} onClick={onOpen} title={c.url ? 'Its log, in a tab' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 32, padding: '0 12px', cursor: c.url ? 'pointer' : 'default', background: hover && c.url ? 'color-mix(in srgb, var(--ov) 4%, transparent)' : 'transparent' }}>
      <span style={{ width: 14, textAlign: 'center', color, font: '12px var(--font-mono)', flex: 'none' }}>{glyph}</span>
      <span style={{ flex: 1, minWidth: 0, font: '12.5px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {c.name}
        {c.workflow ? <span style={{ color: 'var(--t4)' }}> · {c.workflow}</span> : null}
      </span>
      <span style={{ font: '11px var(--font-mono)', color: 'var(--t5)', flex: 'none' }}>{c.state === 'pending' ? 'running' : took ? `${took}m` : ''}</span>
    </div>
  )
}

function FileRow({ path, a, d, onOpen }: { path: string; a: number; d: number; onOpen?: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const name = path.split('/').pop()
  return (
    <div {...hoverProps} onClick={onOpen} title={onOpen ? `${path} - its changes` : path} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 30, padding: '0 12px', cursor: onOpen ? 'pointer' : 'default', background: hover && onOpen ? 'color-mix(in srgb, var(--ov) 4%, transparent)' : 'transparent' }}>
      <span style={{ flex: 1, minWidth: 0, font: '12px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', textAlign: 'left' }}>
        <bdi>
          <span style={{ color: 'var(--t4)' }}>{path.slice(0, path.length - (name?.length ?? 0))}</span>
          {name}
        </bdi>
      </span>
      <Diff a={a} d={d} />
    </div>
  )
}

function Section({ title, count, extra, children }: { title: string; count?: number; extra?: React.ReactNode; children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ borderRadius: 10, border: '1px solid var(--bd-2)', background: 'var(--bg-panel)', overflow: 'hidden', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 36, padding: '0 12px 0 14px', borderBottom: '1px solid var(--bd-1)' }}>
        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t2)' }}>{title}</span>
        {count ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t5)' }}>{count}</span> : null}
        <span style={{ flex: 1 }} />
        {extra ? <span style={{ font: '11.5px var(--font-ui)' }}>{extra}</span> : null}
      </div>
      {children}
    </div>
  )
}

function Avatar({ name, size = 26 }: { name: string; size?: number }): React.JSX.Element {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return (
    <span style={{ width: size, height: size, borderRadius: '50%', flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', font: `600 ${Math.round(size * 0.42)}px var(--font-ui)`, color: `hsl(${hue} 60% 75%)`, background: `hsl(${hue} 35% 22%)` }}>{name.slice(0, 1).toUpperCase()}</span>
  )
}

const Dot = ({ color }: { color: string }): React.JSX.Element => <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, flex: 'none' }} />
const Mono = ({ children }: { children: React.ReactNode }): React.JSX.Element => <code style={{ font: '11.5px var(--font-mono)', color: 'var(--t2)', padding: '1px 5px', borderRadius: 4, background: 'color-mix(in srgb, var(--ov) 7%, transparent)' }}>{children}</code>
const Empty = ({ children }: { children: React.ReactNode }): React.JSX.Element => <div style={{ padding: '12px 14px', font: '12.5px var(--font-ui)', color: 'var(--t4)' }}>{children}</div>
const Diff = ({ a, d }: { a: number; d: number }): React.JSX.Element => (
  <span style={{ font: '11px var(--font-mono)', flex: 'none' }}>
    <span style={{ color: 'var(--c-green)' }}>+{a}</span> <span style={{ color: 'var(--c-red)' }}>−{d}</span>
  </span>
)
function Link({ onClick, children }: { onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span {...hoverProps} onClick={onClick} style={{ font: '11.5px var(--font-ui)', color: hover ? 'var(--t1)' : 'var(--t3)', cursor: 'pointer' }}>
      {children}
    </span>
  )
}
