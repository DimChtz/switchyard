import React, { useEffect, useRef, useState } from 'react'
import type { PrAction, PrFull, Task } from '@shared/types'
import { useAppSelector, useDispatch } from '../../store/AppStore'
import { Button, Chevron, FooterNote, Menu, Modal, ModalFooter, TextArea, TextInput, type MenuAnchor } from '../../components/ui'
import { timeAgo } from '../../lib/status'
import { openWeb } from '../../lib/webTabs'
import { wsOpen } from '../../lib/wsStore'
import { errText } from '../../lib/errors'
import { clearPending, usePending, usePr, type Pending } from './pr/prData'
import { Branch, Diff, Dot } from './pr/parts'
import { PrConversation, threadsOf, type Act } from './pr/PrConversation'
import { PrFiles } from './pr/PrFiles'
import { PrChecks, PrCommits } from './pr/PrChecks'

export { timelineOf } from './pr/PrConversation'

/**
 * A pull request as a tab: a header (its title, where it goes, its size), a bar that stays - where it stands
 * and the one thing to do (merge, merge when ready, review…) - and its Conversation, Files, Checks and
 * Commits, each a view of its own. Read with the GitHub CLI, again every minute while it shows; failing
 * checks and comments go to the task's agent in a click.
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

type View = 'conversation' | 'files' | 'checks' | 'commits'
const views = new Map<string, View>()

const STATE_LOOK: Record<string, [string, string]> = {
  OPEN: ['Open', 'var(--c-blue)'],
  DRAFT: ['Draft', 'var(--t3)'],
  MERGED: ['Merged', 'var(--c-green)'],
  CLOSED: ['Closed', 'var(--c-red)']
}

/** What stands between it and merging - each with the way past it, when there's one. */
function blockersOf(pr: PrFull): { color: string; text: string; fix?: { label: string; action: PrAction; done: string } }[] {
  const out: ReturnType<typeof blockersOf> = []
  if (pr.isDraft) out.push({ color: 'var(--t3)', text: 'Draft', fix: { label: 'Ready for review', action: { kind: 'ready' }, done: 'Marked ready for review.' } })
  if (pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY') out.push({ color: 'var(--c-red)', text: `Conflicts with ${pr.base}` })
  const failing = pr.checks.filter((c) => c.state === 'fail').length
  const pending = pr.checks.filter((c) => c.state === 'pending').length
  if (failing) out.push({ color: 'var(--c-red)', text: `${failing} check${failing > 1 ? 's' : ''} failing` })
  else if (pending) out.push({ color: 'var(--c-amber)', text: `${pending} check${pending > 1 ? 's' : ''} running` })
  if (pr.reviewDecision === 'CHANGES_REQUESTED') out.push({ color: 'var(--c-red)', text: 'Changes requested' })
  else if (pr.reviewDecision === 'REVIEW_REQUIRED') out.push({ color: 'var(--c-amber)', text: 'Needs a review' })
  if (pr.mergeState === 'BEHIND') out.push({ color: 'var(--c-amber)', text: `Behind ${pr.base}`, fix: { label: 'Update', action: { kind: 'updateBranch' }, done: `Brought ${pr.base} into ${pr.head}.` } })
  return out
}

export function PrTab({ tabId, task, visible }: { tabId: string; task: Task; visible: boolean }): React.JSX.Element {
  const dispatch = useDispatch()
  const url = tabId.slice(PR_PREFIX.length)
  const repo = useAppSelector((s) => s.projects.find((p) => p.id === task.projectId)?.repoPath ?? '')
  const cwd = task.worktreePath || repo || '.'
  const { pr, error, loading, reload } = usePr(cwd, url, visible)
  const pending = usePending(url)
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setViewState] = useState<View>(() => views.get(url) ?? 'conversation')
  const [wide, setWide] = useState(true)
  const [scrolled, setScrolled] = useState(false)
  const [dialog, setDialog] = useState<'merge' | 'review' | null>(null)
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  const [title, setTitle] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const setView = (v: View): void => {
    views.set(url, v)
    setViewState(v)
  }

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 900))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The task's own record of its pull request follows what GitHub says (merged here, closed there…).
  const own = task.pr?.url === url
  useEffect(() => {
    if (own && pr && task.pr && pr.state !== task.pr.state) dispatch({ type: 'SET_TASK_PR', taskId: task.id, pr: { ...task.pr, state: pr.state } })
  }, [own, pr?.state]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Does it on GitHub, then reads the pull request again. */
  const act: Act = async (a, label, done) => {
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
  const blockers = blockersOf(pr)
  const ready = pr.state === 'OPEN' && !pr.isDraft && ['CLEAN', 'HAS_HOOKS', 'UNSTABLE'].includes(pr.mergeState)
  const failing = pr.checks.filter((c) => c.state === 'fail').length
  const openThreads = threadsOf(pr).filter((t) => !t.resolved).length
  const unviewed = pr.files.filter((f) => !pr.fileMeta[f.path]?.viewed).length
  const saveTitle = async (): Promise<void> => {
    if (title !== null && title.trim() && title.trim() !== pr.title) await act({ kind: 'edit', title: title.trim() }, 'Rename')
    setTitle(null)
  }

  const tab = (v: View, label: string, count: number, mark?: string): React.JSX.Element => (
    <span
      onClick={() => setView(v)}
      style={{ display: 'flex', alignItems: 'center', gap: 6, height: 38, padding: '0 2px', marginRight: 20, cursor: 'pointer', font: `${view === v ? 500 : 400} 13px var(--font-ui)`, color: view === v ? 'var(--t1)' : 'var(--t3)', borderBottom: `2px solid ${view === v ? 'var(--t1)' : 'transparent'}`, boxSizing: 'border-box', flex: 'none' }}
    >
      {label}
      <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', padding: '0 6px', borderRadius: 8, background: 'color-mix(in srgb, var(--ov) 7%, transparent)' }}>{count}</span>
      {mark ? <Dot color={mark} size={6} /> : null}
    </span>
  )

  return (
    <div ref={box} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 70)} style={{ flex: 1, minHeight: 0, overflowY: 'auto', background: 'var(--bg-app)' }}>
      {/* The header: scrolls away (a one-line title takes its place in the bar). */}
      <div style={{ maxWidth: 1240, margin: '0 auto', padding: '20px 24px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          {title !== null ? (
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') void saveTitle()
                if (e.key === 'Escape') setTitle(null)
              }}
              onBlur={() => void saveTitle()}
              style={{ flex: 1, minWidth: 0, font: '600 19px/1.35 var(--font-ui)', color: 'var(--t1)', background: 'var(--bg-panel)', border: '1px solid var(--bd-4)', borderRadius: 7, padding: '2px 8px', outline: 'none' }}
            />
          ) : (
            <span onDoubleClick={() => pr.state === 'OPEN' && setTitle(pr.title)} title={pr.state === 'OPEN' ? 'Double-click to rename it' : undefined} style={{ flex: 1, minWidth: 0, font: '600 19px/1.35 var(--font-ui)', color: 'var(--t1)' }}>
              {pr.title} <span style={{ color: 'var(--t4)', fontWeight: 400 }}>#{pr.number}</span>
            </span>
          )}
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
            <span title={`Read ${timeAgo(pr.at)} ago - every minute while it shows`} style={{ font: '11px var(--font-mono)', color: 'var(--t5)', marginRight: 2 }}>
              {loading ? 'reading…' : `${timeAgo(pr.at)} ago`}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void reload()} title="Read it again">
              ↻
            </Button>
            <Button size="sm" onClick={() => openWeb(pr.url, task.id)} title="GitHub's page for it, in a browser tab">
              GitHub ↗
            </Button>
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', font: '12.5px var(--font-ui)', color: 'var(--t3)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 22, padding: '0 10px', borderRadius: 11, font: '500 12px var(--font-ui)', color: stateColor, background: `color-mix(in srgb, ${stateColor} 14%, transparent)` }}>
            <Dot color={stateColor} size={6} />
            {stateLabel}
          </span>
          <span>
            <b style={{ color: 'var(--t2)', fontWeight: 500 }}>{pr.author}</b> {pr.state === 'MERGED' ? 'merged' : 'wants to merge'} {pr.commits} commit{pr.commits === 1 ? '' : 's'} into <Branch name={pr.base} /> from <Branch name={pr.head} />
          </span>
          <span style={{ color: 'var(--t5)' }}>·</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Diff a={pr.additions} d={pr.deletions} />
            <span>
              {pr.files.length} file{pr.files.length === 1 ? '' : 's'}
            </span>
          </span>
          <span style={{ color: 'var(--t5)' }}>·</span>
          <span>updated {timeAgo(pr.updatedAt)} ago</span>
        </div>
      </div>

      {/* The bar that stays: where it stands, the one thing to do - and the views. */}
      <div style={{ position: 'sticky', top: 0, zIndex: 3, background: 'var(--bg-app)', paddingTop: 12 }}>
        <div style={{ maxWidth: 1240, margin: '0 auto', padding: '0 24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 50, padding: '7px 10px 7px 14px', borderRadius: 10, border: '1px solid var(--bd-2)', background: 'var(--bg-panel)', flexWrap: 'wrap' }}>
            {scrolled ? (
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, maxWidth: '40%' }}>
                <Dot color={stateColor} />
                <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pr.title}</span>
                <span style={{ font: '12px var(--font-ui)', color: 'var(--t4)', flex: 'none' }}>#{pr.number}</span>
                <span style={{ width: 1, height: 18, background: 'var(--bd-3)', flex: 'none' }} />
              </span>
            ) : null}
            <span style={{ flex: 1, minWidth: 200, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', font: '12.5px var(--font-ui)', color: 'var(--t2)' }}>
              {pr.state === 'MERGED' ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Dot color="var(--c-green)" /> Merged into {pr.base}
                </span>
              ) : pr.state === 'CLOSED' ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Dot color="var(--c-red)" /> Closed without merging
                </span>
              ) : !blockers.length ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Dot color="var(--c-green)" /> Ready to merge{pr.checks.length ? ' · all checks passed' : ''}
                  {pr.reviewDecision === 'APPROVED' ? ' · approved' : ''}
                </span>
              ) : (
                blockers.map((b) => (
                  <span key={b.text} style={{ display: 'flex', alignItems: 'center', gap: 7, whiteSpace: 'nowrap' }}>
                    <Dot color={b.color} />
                    {b.text}
                    {b.fix ? (
                      <Button size="xs" disabled={!!busy} onClick={() => void act(b.fix!.action, b.fix!.label, b.fix!.done)}>
                        {b.fix.label}
                      </Button>
                    ) : null}
                  </span>
                ))
              )}
              {pr.autoMerge && pr.state === 'OPEN' ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--c-blue)', whiteSpace: 'nowrap' }}>
                  ⇅ Merges itself when ready ({pr.autoMerge.method})
                  <Button size="xs" disabled={!!busy} onClick={() => void act({ kind: 'autoOff' }, 'Cancel auto-merge', 'Auto-merge is off.')}>
                    Cancel
                  </Button>
                </span>
              ) : null}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
              {pr.state === 'CLOSED' ? (
                <Button variant="primary" disabled={!!busy} onClick={() => void act({ kind: 'reopen' }, 'Reopen', 'Reopened.')}>
                  Reopen
                </Button>
              ) : pr.state === 'OPEN' ? (
                <>
                  <Button onClick={() => setDialog('review')} title="Approve, request changes or comment - with your comments on lines">
                    Review{pending.length ? ` (${pending.length})` : ''}
                  </Button>
                  {pr.isDraft ? null : ready || pr.autoMerge ? (
                    <Button variant={ready ? 'primary' : 'secondary'} disabled={!!busy} onClick={() => setDialog('merge')}>
                      {busy === 'Merge' ? 'Merging…' : 'Merge…'}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      disabled={!!busy}
                      onClick={() => void act({ kind: 'auto', method: (localStorage.getItem('sy.prMerge') as 'squash' | 'merge' | 'rebase') || 'squash' }, 'Merge when ready', `#${pr.number} merges itself once it's ready.`)}
                      title="GitHub merges it once its checks pass and the reviews it needs approve"
                    >
                      {busy === 'Merge when ready' ? 'Turning on…' : 'Merge when ready'}
                    </Button>
                  )}
                  <Button onClick={(e) => setMenu({ el: e.currentTarget, align: 'end' })} style={{ padding: '0 9px' }} title="More">
                    <Chevron />
                  </Button>
                </>
              ) : null}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', height: 42, borderBottom: '1px solid var(--bd-2)', overflowX: 'auto' }}>
            {tab('conversation', 'Conversation', pr.comments.length + pr.lineComments.length, openThreads ? 'var(--c-amber)' : undefined)}
            {tab('files', 'Files', pr.files.length, pr.files.length && !unviewed ? 'var(--c-green)' : undefined)}
            {tab('checks', 'Checks', pr.checks.length, failing ? 'var(--c-red)' : pr.checks.some((c) => c.state === 'pending') ? 'var(--c-amber)' : undefined)}
            {tab('commits', 'Commits', pr.commits)}
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 1240, margin: '0 auto', padding: '16px 24px 48px' }}>
        {view === 'conversation' ? <PrConversation pr={pr} task={task} wide={wide} busy={busy} act={act} toAgent={toAgent} cwd={cwd} /> : null}
        {view === 'files' ? <PrFiles pr={pr} task={task} cwd={cwd} busy={busy} act={act} toAgent={toAgent} /> : null}
        {view === 'checks' ? <PrChecks pr={pr} task={task} cwd={cwd} busy={busy} act={act} toAgent={toAgent} /> : null}
        {view === 'commits' ? <PrCommits pr={pr} task={task} /> : null}
      </div>

      {menu ? (
        <Menu
          anchor={menu}
          items={[
            ...(pr.isDraft ? [] : [{ label: ready ? 'Merge…' : 'Merge now…', sub: ready ? undefined : 'GitHub may refuse', onClick: () => setDialog('merge') }]),
            ...(pr.isDraft ? [{ label: 'Ready for review', onClick: () => void act({ kind: 'ready' }, 'Ready for review', 'Marked ready for review.') }] : [{ label: 'Back to draft', onClick: () => void act({ kind: 'draft' }, 'Back to draft', 'It is a draft again.') }]),
            { label: 'Rename…', onClick: () => setTitle(pr.title) },
            { label: 'Copy link', onClick: () => window.api.sys.copy(pr.url) },
            { label: 'Close without merging', danger: true, separatorBefore: true, onClick: () => void act({ kind: 'close' }, 'Close', `#${pr.number} closed.`) }
          ]}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {dialog === 'merge' ? <MergeDialog pr={pr} blockers={blockers.map((b) => b.text)} busy={busy} act={act} onClose={() => setDialog(null)} /> : null}
      {dialog === 'review' ? <ReviewDialog pr={pr} pending={pending} busy={busy} act={act} onClose={() => setDialog(null)} /> : null}
    </div>
  )
}

/** Merging: how (squash, merge, rebase), the commit it makes (its title and message), and whether its branch goes. */
function MergeDialog({ pr, blockers, busy, act, onClose }: { pr: PrFull; blockers: string[]; busy: string | null; act: Act; onClose: () => void }): React.JSX.Element {
  const [method, setMethod] = useState<'squash' | 'merge' | 'rebase'>(() => (localStorage.getItem('sy.prMerge') as 'squash' | 'merge' | 'rebase') || 'squash')
  const subjectFor = (m: string): string => (m === 'merge' ? `Merge pull request #${pr.number} from ${pr.head}` : `${pr.title} (#${pr.number})`)
  const bodyFor = (m: string): string => (m === 'squash' ? pr.commitList.map((c) => `* ${c.headline}`).join('\n') : pr.title)
  const [subject, setSubject] = useState(subjectFor(method))
  const [body, setBody] = useState(bodyFor(method))
  const [deleteBranch, setDeleteBranch] = useState(() => localStorage.getItem('sy.prDeleteBranch') !== 'off')
  const pick = (m: 'squash' | 'merge' | 'rebase'): void => {
    setMethod(m)
    localStorage.setItem('sy.prMerge', m)
    setSubject(subjectFor(m))
    setBody(bodyFor(m))
  }
  const merge = async (): Promise<void> => {
    localStorage.setItem('sy.prDeleteBranch', deleteBranch ? 'on' : 'off')
    const ok = await act({ kind: 'merge', method, ...(method === 'rebase' ? {} : { subject, body }), deleteBranch }, 'Merge', `#${pr.number} merged into ${pr.base}.`)
    if (ok) onClose()
  }
  const seg = (m: 'squash' | 'merge' | 'rebase', label: string): React.JSX.Element => (
    <span onClick={() => pick(m)} style={{ flex: 1, textAlign: 'center', padding: '6px 0', borderRadius: 6, cursor: 'pointer', font: '12.5px var(--font-ui)', color: method === m ? 'var(--t1)' : 'var(--t3)', background: method === m ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : 'transparent' }}>
      {label}
    </span>
  )
  return (
    <Modal width={560} top={90} kicker={`Merge #${pr.number}`} title={`Into ${pr.base}`} onClose={onClose}>
      <div style={{ padding: '14px 22px 18px', display: 'flex', flexDirection: 'column', gap: 12 }} onKeyDown={(e) => e.stopPropagation()}>
        {blockers.length ? (
          <div style={{ padding: '8px 12px', borderRadius: 8, background: 'color-mix(in srgb, var(--c-amber) 9%, transparent)', border: '1px solid color-mix(in srgb, var(--c-amber) 30%, transparent)', font: '12.5px/1.5 var(--font-ui)', color: 'var(--t2)' }}>
            GitHub may refuse: {blockers.join(', ').toLowerCase()}.
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 8, border: '1px solid var(--bd-2)' }}>
          {seg('squash', 'Squash and merge')}
          {seg('merge', 'Merge commit')}
          {seg('rebase', 'Rebase and merge')}
        </div>
        {method === 'rebase' ? (
          <div style={{ font: '12.5px/1.5 var(--font-ui)', color: 'var(--t3)' }}>
            Its {pr.commits} commit{pr.commits === 1 ? '' : 's'} go onto {pr.base} as they are - no new commit to write.
          </div>
        ) : (
          <>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, font: '12px var(--font-ui)', color: 'var(--t3)' }}>
              Commit title
              <TextInput value={subject} onChange={(e) => setSubject(e.target.value)} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, font: '12px var(--font-ui)', color: 'var(--t3)' }}>
              Message
              <TextArea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
          </>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12.5px var(--font-ui)', color: 'var(--t2)', cursor: 'pointer' }}>
          <input type="checkbox" checked={deleteBranch} onChange={(e) => setDeleteBranch(e.target.checked)} />
          Delete <code style={{ font: '12px var(--font-mono)' }}>{pr.head}</code> on GitHub after merging
        </label>
      </div>
      <ModalFooter>
        <FooterNote>On GitHub - the task finishes once it&apos;s merged</FooterNote>
        <Button size="lg" hint="esc" onClick={onClose}>
          Cancel
        </Button>
        <Button size="lg" variant="primary" disabled={!!busy || (method !== 'rebase' && !subject.trim())} onClick={() => void merge()}>
          {busy === 'Merge' ? 'Merging…' : method === 'squash' ? 'Squash and merge' : method === 'merge' ? 'Merge' : 'Rebase and merge'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}

/** Your review: comment, approve or ask for changes - with the comments you added on lines. */
function ReviewDialog({ pr, pending, busy, act, onClose }: { pr: PrFull; pending: Pending[]; busy: string | null; act: Act; onClose: () => void }): React.JSX.Element {
  const mine = !!pr.viewer && pr.viewer === pr.author
  const [event, setEvent] = useState<'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'>('COMMENT')
  const [body, setBody] = useState('')
  const submit = async (): Promise<void> => {
    const ok = await act(
      { kind: 'review', event, body, comments: pending.map(({ path, line, side, body: b }) => ({ path, line, side, body: b })) },
      'Review',
      event === 'APPROVE' ? `Approved #${pr.number}.` : event === 'REQUEST_CHANGES' ? 'Asked for changes.' : 'Review sent.'
    )
    if (ok) {
      clearPending(pr.url)
      onClose()
    }
  }
  const option = (v: typeof event, label: string, sub: string, disabled = false): React.JSX.Element => (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px', borderRadius: 8, border: `1px solid ${event === v ? 'var(--bd-5)' : 'var(--bd-2)'}`, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.45 : 1 }}>
      <input type="radio" checked={event === v} disabled={disabled} onChange={() => setEvent(v)} style={{ marginTop: 3 }} />
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>{label}</span>
        <span style={{ font: '12px var(--font-ui)', color: 'var(--t4)' }}>{sub}</span>
      </span>
    </label>
  )
  const empty = !body.trim() && !pending.length && event !== 'APPROVE'
  return (
    <Modal width={560} top={90} kicker={`Review #${pr.number}`} title={pr.title} onClose={onClose}>
      <div style={{ padding: '14px 22px 18px', display: 'flex', flexDirection: 'column', gap: 12 }} onKeyDown={(e) => e.stopPropagation()}>
        <TextArea rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What you think - Markdown (optional when you approve)" />
        {pending.length ? (
          <div style={{ font: '12.5px var(--font-ui)', color: 'var(--c-amber)' }}>
            With your {pending.length} comment{pending.length > 1 ? 's' : ''} on lines ({[...new Set(pending.map((p) => p.path.split('/').pop()))].join(', ')})
          </div>
        ) : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {option('COMMENT', 'Comment', 'Feedback without approving or blocking')}
          {option('APPROVE', 'Approve', mine ? "It's your pull request - GitHub doesn't let its author approve it" : 'It can be merged', mine)}
          {option('REQUEST_CHANGES', 'Request changes', mine ? "It's your pull request - GitHub doesn't let its author block it" : 'It needs changes before it can be merged', mine)}
        </div>
      </div>
      <ModalFooter>
        <FooterNote>{empty ? 'Write something, or add comments on lines in Files' : 'Sent to GitHub as one review'}</FooterNote>
        <Button size="lg" hint="esc" onClick={onClose}>
          Cancel
        </Button>
        <Button size="lg" variant="primary" disabled={!!busy || empty} onClick={() => void submit()}>
          {busy === 'Review' ? 'Sending…' : 'Submit review'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
