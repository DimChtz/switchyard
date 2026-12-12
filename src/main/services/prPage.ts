import type { PrAction, PrCheck, PrFull } from '@shared/types'
import { gh, hasGh } from './git'

/**
 * A pull request's tab: what GitHub's page has worth seeing - state, merge readiness, checks, reviewers,
 * assignees, labels, the conversation and the comments on lines, the files - read with the GitHub CLI,
 * and what can be done from there (merge, ready, update the branch, re-run failed checks, comment,
 * reply, reviewers, assignees, labels, close).
 */

const FIELDS = 'number,title,url,state,isDraft,author,headRefName,baseRefName,body,createdAt,updatedAt,mergeable,mergeStateStatus,reviewDecision,reviewRequests,latestReviews,assignees,labels,statusCheckRollup,comments,files,additions,deletions,commits'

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

/** `gh pr view --json …` (and the line comments) as the tab shows them. */
export function toPrFull(j: Record<string, unknown>, lines: Record<string, unknown>[]): PrFull {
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
    return { name: String(c.name ?? c.context ?? 'check'), workflow: (c.workflowName as string) || null, state: checkState(c as never), url, startedAt: time(c.startedAt) || null, completedAt: time(c.completedAt) || null, runId: runIdOf(url) }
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
    comments: arr(j.comments).map((c, i) => ({ id: String(c.id ?? i), author: login(c.author), body: String(c.body ?? ''), at: time(c.createdAt) })),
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
  return toPrFull(j, Array.isArray(lines) ? lines : [])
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
        await gh(['pr', 'merge', ref, `--${a.method}`], cwd)
        return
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
    }
  } catch (err) {
    // GitHub's own words (a failing check, a missing permission) - not the command line.
    const e = err as { stderr?: string; message?: string }
    throw new Error((e.stderr || e.message || String(err)).trim().split('\n').slice(-2).join(' '), { cause: err })
  }
}
