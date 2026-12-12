import type { FileDiff, PrAction, PrCheck, PrCheckLog, PrFull } from '@shared/types'
import { gh, hasGh, parseDiffText } from './git'

/**
 * A pull request's tab: what GitHub's page has worth seeing - state, merge readiness, checks, reviewers,
 * assignees, labels, the conversation and the comments on lines, the files - read with the GitHub CLI,
 * and what can be done from there (merge, ready, update the branch, re-run failed checks, comment,
 * reply, reviewers, assignees, labels, close).
 */

const FIELDS = 'number,title,url,state,isDraft,author,headRefName,baseRefName,body,createdAt,updatedAt,mergeable,mergeStateStatus,reviewDecision,reviewRequests,latestReviews,assignees,labels,statusCheckRollup,comments,files,additions,deletions,commits,reviews,autoMergeRequest'

const time = (s: unknown): number => (typeof s === 'string' ? Date.parse(s) || 0 : 0)
const login = (o: unknown): string => (o && typeof o === 'object' ? String((o as { login?: string; name?: string; slug?: string }).login ?? (o as { name?: string }).name ?? (o as { slug?: string }).slug ?? '') : '')

/** A check's state from GitHub's rollup (a check run or a commit status). */
export function checkState(c: { status?: string; conclusion?: string | null; state?: string }): PrCheck['state'] {
  const v = (c.conclusion ?? c.state ?? '').toUpperCase()
  if (c.status && c.status !== 'COMPLETED' && !c.conclusion) return 'pending'
  if (['SUCCESS', 'NEUTRAL'].includes(v)) return 'pass'
  if (['SKIPPED', 'CANCELLED', 'STALE'].includes(v)) return 'skipped'
  if (['PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS', ''].includes(v)) return 'pending'
  return 'fail'
}

/** The Actions run behind a check (its details link), to re-run it. */
export const runIdOf = (url: string | null | undefined): string | null => (url ? (/\/actions\/runs\/(\d+)/.exec(url)?.[1] ?? null) : null)
/** The job in that run (its log). */
export const jobIdOf = (url: string | null | undefined): string | null => (url ? (/\/job\/(\d+)/.exec(url)?.[1] ?? null) : null)

/** What GraphQL adds: the review threads (to resolve) and the timeline's events. */
export interface PrExtras {
  threads: PrFull['threads']
  events: PrFull['events']
  nodeId?: string | null
  viewer?: string | null
  fileMeta?: PrFull['fileMeta']
  commitChecks?: PrFull['commitChecks']
  issues?: PrFull['issues']
  /** The required checks, by name. */
  required?: string[]
}

/** `gh pr view --json …` (and the line comments) as the tab shows them. */
export function toPrFull(j: Record<string, unknown>, lines: Record<string, unknown>[], extras: PrExtras = { threads: {}, events: [] }): PrFull {
  const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : [])
  // Reviewers: each one's latest review, and those asked who haven't reviewed yet.
  const reviewers: PrFull['reviewers'] = []
  for (const r of arr(j.latestReviews)) {
    const who = login(r.author)
    if (who && !reviewers.some((x) => x.login === who)) reviewers.push({ login: who, state: String(r.state ?? 'COMMENTED') as PrFull['reviewers'][number]['state'] })
  }
  for (const r of arr(j.reviewRequests)) {
    const who = login(r)
    if (who && !reviewers.some((x) => x.login === who)) reviewers.push({ login: who, state: 'PENDING' })
  }
  const checks = arr(j.statusCheckRollup).map((c) => {
    const url = (c.detailsUrl ?? c.targetUrl ?? null) as string | null
    const name = String(c.name ?? c.context ?? 'check')
    return { name, workflow: (c.workflowName as string) || null, state: checkState(c as never), url, startedAt: time(c.startedAt) || null, completedAt: time(c.completedAt) || null, runId: runIdOf(url), jobId: jobIdOf(url), required: !!extras.required?.includes(name) }
  })
  return {
    number: Number(j.number),
    title: String(j.title ?? ''),
    url: String(j.url ?? ''),
    state: (String(j.state ?? 'OPEN').toUpperCase() as PrFull['state']) || 'OPEN',
    isDraft: !!j.isDraft,
    author: login(j.author),
    head: String(j.headRefName ?? ''),
    base: String(j.baseRefName ?? ''),
    body: String(j.body ?? ''),
    createdAt: time(j.createdAt),
    updatedAt: time(j.updatedAt),
    mergeable: String(j.mergeable ?? 'UNKNOWN'),
    mergeState: String(j.mergeStateStatus ?? 'UNKNOWN'),
    reviewDecision: (j.reviewDecision as string) || null,
    reviewers,
    assignees: arr(j.assignees).map(login).filter(Boolean),
    labels: arr(j.labels).map((l) => ({ name: String(l.name ?? ''), color: String(l.color ?? '888888') })),
    checks,
    comments: arr(j.comments).map((c, i) => ({ id: String(c.id ?? i), author: login(c.author), body: String(c.body ?? ''), at: time(c.createdAt), reactions: reactionsOf(c.reactionGroups) })),
    lineComments: lines.map((c) => ({
      id: Number(c.id),
      author: login(c.user),
      body: String(c.body ?? ''),
      at: time(c.created_at),
      path: String(c.path ?? ''),
      line: typeof c.line === 'number' ? c.line : typeof c.original_line === 'number' ? c.original_line : null,
      replyTo: typeof c.in_reply_to_id === 'number' ? c.in_reply_to_id : null,
      url: (c.html_url as string) || null
    })),
    files: arr(j.files).map((f) => ({ path: String(f.path ?? ''), additions: Number(f.additions ?? 0), deletions: Number(f.deletions ?? 0) })),
    additions: Number(j.additions ?? 0),
    deletions: Number(j.deletions ?? 0),
    commits: Array.isArray(j.commits) ? j.commits.length : Number(j.commits ?? 0),
    threads: extras.threads,
    autoMerge: j.autoMergeRequest && typeof j.autoMergeRequest === 'object' ? { method: String((j.autoMergeRequest as { mergeMethod?: string }).mergeMethod ?? 'SQUASH').toLowerCase(), by: login((j.autoMergeRequest as { enabledBy?: unknown }).enabledBy) || null } : null,
    commitList: arr(j.commits).map((c) => ({ oid: String(c.oid ?? ''), headline: String(c.messageHeadline ?? ''), at: time(c.committedDate ?? c.authoredDate), author: login(arr(c.authors)[0]) })),
    reviewList: arr(j.reviews).map((r) => ({ author: login(r.author), state: String(r.state ?? 'COMMENTED'), body: String(r.body ?? ''), at: time(r.submittedAt) })),
    events: extras.events,
    nodeId: extras.nodeId ?? null,
    viewer: extras.viewer ?? null,
    fileMeta: extras.fileMeta ?? {},
    commitChecks: extras.commitChecks ?? {},
    issues: extras.issues ?? [],
    at: Date.now()
  }
}

export async function prFull(cwd: string, ref: string): Promise<PrFull> {
  if (!(await hasGh())) throw new Error('Showing a pull request needs the GitHub CLI - install it and run `gh auth login`.')
  const j = JSON.parse(await gh(['pr', 'view', ref, '--json', FIELDS], cwd)) as Record<string, unknown>
  // The comments on lines (GitHub's REST API - `gh pr view` doesn't have them).
  const lines = await gh(['api', `repos/{owner}/{repo}/pulls/${j.number}/comments?per_page=100`], cwd)
    .then((s) => JSON.parse(s) as Record<string, unknown>[])
    .catch(() => [])
  const extras = await prExtras(cwd, Number(j.number)).catch(() => undefined)
  return toPrFull(j, Array.isArray(lines) ? lines : [], extras)
}

const EXTRAS_QUERY = `query($owner: String!, $repo: String!, $n: Int!) {
  viewer { login }
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $n) {
      id
      files(first: 100) { nodes { path changeType viewerViewedState } }
      closingIssuesReferences(first: 10) { nodes { number title state url } }
      all: commits(first: 100) { nodes { commit { oid statusCheckRollup { state } } } }
      last: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { name isRequired(pullRequestNumber: $n) } ... on StatusContext { context isRequired(pullRequestNumber: $n) } } } } } } }
      reviewThreads(first: 100) { nodes { id isResolved comments(first: 1) { nodes { databaseId } } } }
      timelineItems(first: 100, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT, READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT, REVIEW_REQUESTED_EVENT, MERGED_EVENT, CLOSED_EVENT, REOPENED_EVENT]) {
        nodes {
          __typename
          ... on HeadRefForcePushedEvent { createdAt actor { login } beforeCommit { abbreviatedOid } afterCommit { abbreviatedOid } }
          ... on ReadyForReviewEvent { createdAt actor { login } }
          ... on ConvertToDraftEvent { createdAt actor { login } }
          ... on ReviewRequestedEvent { createdAt actor { login } requestedReviewer { ... on User { login } ... on Team { name } } }
          ... on MergedEvent { createdAt actor { login } }
          ... on ClosedEvent { createdAt actor { login } }
          ... on ReopenedEvent { createdAt actor { login } }
        }
      }
    }
  }
}`

const EVENT_KIND: Record<string, PrFull['events'][number]['kind']> = {
  HeadRefForcePushedEvent: 'force',
  ReadyForReviewEvent: 'ready',
  ConvertToDraftEvent: 'draft',
  ReviewRequestedEvent: 'requested',
  MergedEvent: 'merged',
  ClosedEvent: 'closed',
  ReopenedEvent: 'reopened'
}

/** GraphQL's answer as the review threads and the events. */
export function toExtras(data: unknown): PrExtras {
  const pr = (data as { data?: { repository?: { pullRequest?: Record<string, { nodes?: Record<string, unknown>[] }> } } })?.data?.repository?.pullRequest
  const threads: PrExtras['threads'] = {}
  for (const t of pr?.reviewThreads?.nodes ?? []) {
    const first = (t.comments as { nodes?: { databaseId?: number }[] } | undefined)?.nodes?.[0]?.databaseId
    if (typeof first === 'number') threads[first] = { id: String(t.id), resolved: !!t.isResolved }
  }
  const events: PrExtras['events'] = []
  for (const e of pr?.timelineItems?.nodes ?? []) {
    const kind = EVENT_KIND[String(e.__typename)]
    if (!kind) continue
    const before = (e.beforeCommit as { abbreviatedOid?: string } | null)?.abbreviatedOid
    const after = (e.afterCommit as { abbreviatedOid?: string } | null)?.abbreviatedOid
    const who = e.requestedReviewer as { login?: string; name?: string } | null
    events.push({ kind, at: time(e.createdAt), actor: login(e.actor), detail: kind === 'force' ? `${before ?? '?'} → ${after ?? '?'}` : kind === 'requested' ? (who?.login ?? who?.name ?? null) : null })
  }
  const nodes = (k: string): Record<string, unknown>[] => ((pr as Record<string, { nodes?: Record<string, unknown>[] }> | undefined)?.[k]?.nodes ?? []) as Record<string, unknown>[]
  const fileMeta: PrFull['fileMeta'] = {}
  for (const f of nodes('files')) {
    const t = String(f.changeType ?? '')
    fileMeta[String(f.path)] = { status: t === 'ADDED' ? 'A' : t === 'DELETED' ? 'D' : t === 'RENAMED' ? 'R' : 'M', viewed: f.viewerViewedState === 'VIEWED' }
  }
  const rollup = (s: unknown): PrCheck['state'] | null => {
    const v = String(s ?? '')
    return !v ? null : v === 'SUCCESS' ? 'pass' : v === 'PENDING' || v === 'EXPECTED' ? 'pending' : 'fail'
  }
  const commitChecks: PrFull['commitChecks'] = {}
  for (const c of nodes('all')) {
    const commit = c.commit as { oid?: string; statusCheckRollup?: { state?: string } | null } | undefined
    if (commit?.oid) commitChecks[commit.oid] = rollup(commit.statusCheckRollup?.state)
  }
  const required: string[] = []
  for (const c of nodes('last')) {
    const ctx = (c.commit as { statusCheckRollup?: { contexts?: { nodes?: { name?: string; context?: string; isRequired?: boolean }[] } } | null } | undefined)?.statusCheckRollup?.contexts?.nodes ?? []
    for (const x of ctx) if (x.isRequired) required.push(String(x.name ?? x.context ?? ''))
  }
  const issues = nodes('closingIssuesReferences').map((i) => ({ number: Number(i.number), title: String(i.title ?? ''), state: String(i.state ?? ''), url: String(i.url ?? '') }))
  const root = (data as { data?: { viewer?: { login?: string } } })?.data
  return { threads, events, nodeId: ((pr as { id?: string } | undefined)?.id as string) ?? null, viewer: root?.viewer?.login ?? null, fileMeta, commitChecks, issues, required }
}

const EMOJI: Record<string, string> = { THUMBS_UP: '👍', THUMBS_DOWN: '👎', LAUGH: '😄', HOORAY: '🎉', CONFUSED: '😕', HEART: '❤️', ROCKET: '🚀', EYES: '👀' }

/** A comment's reactions ("👍 2"), the ones anybody gave. */
export function reactionsOf(groups: unknown): { emoji: string; count: number }[] {
  if (!Array.isArray(groups)) return []
  return groups
    .map((g: { content?: string; users?: { totalCount?: number } }) => ({ emoji: EMOJI[String(g.content)] ?? '', count: Number(g.users?.totalCount ?? 0) }))
    .filter((r) => r.emoji && r.count > 0)
}

/** The pull request's changes, file by file (`gh pr diff`). */
export async function prDiff(cwd: string, ref: string): Promise<FileDiff[]> {
  return parseDiffText(await gh(['pr', 'diff', ref, '--color', 'never'], cwd))
}

async function prExtras(cwd: string, n: number): Promise<PrExtras> {
  const out = await gh(['api', 'graphql', '-f', `query=${EXTRAS_QUERY}`, '-F', 'owner={owner}', '-F', 'repo={repo}', '-F', `n=${n}`], cwd)
  return toExtras(JSON.parse(out))
}

const ERROR_LINE = /\b(error|errors|failed|failure|fail|exception|panic|fatal|assert(ion)?|expected|received|not ok|traceback)\b|✕|✗|×/i
const MAX_LOG = 160

/** A failed job's log (gh run view --log-failed): each line's step and text, the timestamps and colours gone; its last lines. */
export function parseFailedLog(raw: string): PrCheckLog {
  const out: PrCheckLog['lines'] = []
  // eslint-disable-next-line no-control-regex
  const ansi = /\x1b\[[0-9;]*m/g
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    const step = parts.length >= 3 ? parts[1] : ''
    const text = (parts.length >= 3 ? parts.slice(2).join('\t') : line).replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(ansi, '')
    if (/^##\[(group|endgroup)\]/.test(text)) continue
    out.push({ step, text: text.replace(/^##\[error\]/, ''), error: ERROR_LINE.test(text) || text.startsWith('##[error]') })
  }
  const skipped = Math.max(0, out.length - MAX_LOG)
  return { lines: out.slice(skipped), skipped }
}

/** The failing steps' log of a check's job (or its whole run's, when the job isn't known). */
export async function prCheckLog(cwd: string, runId: string, jobId: string | null): Promise<PrCheckLog> {
  const raw = await gh(jobId ? ['run', 'view', '--job', jobId, '--log-failed'] : ['run', 'view', runId, '--log-failed'], cwd)
  return parseFailedLog(raw)
}

/** People and labels to add (the repository's collaborators and labels). */
export async function prOptions(cwd: string): Promise<{ people: string[]; labels: { name: string; color: string }[] }> {
  const [people, labels] = await Promise.all([
    gh(['api', 'repos/{owner}/{repo}/collaborators?per_page=100'], cwd)
      .then((s) => (JSON.parse(s) as { login: string }[]).map((x) => x.login))
      .catch(() => [] as string[]),
    gh(['label', 'list', '--limit', '100', '--json', 'name,color'], cwd)
      .then((s) => JSON.parse(s) as { name: string; color: string }[])
      .catch(() => [] as { name: string; color: string }[])
  ])
  return { people, labels }
}

export async function prAct(cwd: string, ref: string, a: PrAction): Promise<void> {
  try {
    switch (a.kind) {
      case 'merge':
        await gh(['pr', 'merge', ref, `--${a.method}`, ...(a.subject ? ['--subject', a.subject] : []), ...(a.body !== undefined && a.method !== 'rebase' ? ['--body', a.body] : []), ...(a.deleteBranch ? ['--delete-branch'] : [])], cwd)
        return
      case 'review': {
        const n = JSON.parse(await gh(['pr', 'view', ref, '--json', 'number'], cwd)).number
        const args = ['api', '--method', 'POST', `repos/{owner}/{repo}/pulls/${n}/reviews`, '-f', `event=${a.event}`]
        if (a.body.trim()) args.push('-f', `body=${a.body}`)
        for (const c of a.comments) args.push('-f', `comments[][path]=${c.path}`, '-F', `comments[][line]=${c.line}`, '-f', `comments[][side]=${c.side}`, '-f', `comments[][body]=${c.body}`)
        await gh(args, cwd)
        return
      }
      case 'rerunJob':
        await gh(['run', 'rerun', '--job', a.jobId], cwd)
        return
      case 'edit':
        await gh(['pr', 'edit', ref, ...(a.title !== undefined ? ['--title', a.title] : []), ...(a.body !== undefined ? ['--body', a.body] : [])], cwd)
        return
      case 'draft':
        await gh(['pr', 'ready', ref, '--undo'], cwd)
        return
      case 'viewed': {
        const m = a.viewed ? 'markFileAsViewed' : 'unmarkFileAsViewed'
        await gh(['api', 'graphql', '-f', `query=mutation($id: ID!, $path: String!) { ${m}(input: { pullRequestId: $id, path: $path }) { clientMutationId } }`, '-F', `id=${a.prId}`, '-f', `path=${a.path}`], cwd)
        return
      }
      case 'ready':
        await gh(['pr', 'ready', ref], cwd)
        return
      case 'updateBranch':
        await gh(['pr', 'update-branch', ref], cwd)
        return
      case 'rerun':
        for (const id of [...new Set(a.runIds)]) await gh(['run', 'rerun', id, '--failed'], cwd)
        return
      case 'comment':
        await gh(['pr', 'comment', ref, '--body', a.body], cwd)
        return
      case 'reply': {
        const n = JSON.parse(await gh(['pr', 'view', ref, '--json', 'number'], cwd)).number
        await gh(['api', '--method', 'POST', `repos/{owner}/{repo}/pulls/${n}/comments/${a.commentId}/replies`, '-f', `body=${a.body}`], cwd)
        return
      }
      case 'reviewer':
        await gh(['pr', 'edit', ref, a.add ? '--add-reviewer' : '--remove-reviewer', a.login], cwd)
        return
      case 'assignee':
        await gh(['pr', 'edit', ref, a.add ? '--add-assignee' : '--remove-assignee', a.login], cwd)
        return
      case 'label':
        await gh(['pr', 'edit', ref, a.add ? '--add-label' : '--remove-label', a.name], cwd)
        return
      case 'close':
        await gh(['pr', 'close', ref], cwd)
        return
      case 'reopen':
        await gh(['pr', 'reopen', ref], cwd)
        return
      case 'auto':
        await gh(['pr', 'merge', ref, '--auto', `--${a.method}`], cwd)
        return
      case 'autoOff':
        await gh(['pr', 'merge', ref, '--disable-auto'], cwd)
        return
      case 'resolve': {
        const m = a.resolved ? 'resolveReviewThread' : 'unresolveReviewThread'
        await gh(['api', 'graphql', '-f', `query=mutation($id: ID!) { ${m}(input: { threadId: $id }) { thread { isResolved } } }`, '-F', `id=${a.threadId}`], cwd)
        return
      }
    }
  } catch (err) {
    // GitHub's own words (a failing check, a missing permission) - not the command line.
    const e = err as { stderr?: string; message?: string }
    throw new Error((e.stderr || e.message || String(err)).trim().split('\n').slice(-2).join(' '), { cause: err })
  }
}
