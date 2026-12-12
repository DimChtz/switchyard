import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { FileDiff, PrFull } from '@shared/types'
import { every } from '../../../lib/ticker'
import { errText } from '../../../lib/errors'

/**
 * A pull request tab's data: the pull request (kept per URL - reopening shows it at once, read again every
 * minute while it shows), its diff (read when its Files are first looked at), and your review being written
 * (the comments on lines, until you submit it).
 */

const listeners = new Set<() => void>()
let version = 0
const changed = (): void => {
  version++
  listeners.forEach((f) => f())
}
const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const useVersion = (): number => useSyncExternalStore(subscribe, () => version)

// --- the pull request ---------------------------------------------------------------------------------

const prs = new Map<string, { pr: PrFull | null; error: string | null; loading: boolean }>()

function load(cwd: string, url: string): Promise<void> {
  const had = prs.get(url)
  prs.set(url, { pr: had?.pr ?? null, error: null, loading: true })
  changed()
  return window.api.git
    .prFull(cwd, url)
    .then((pr) => void prs.set(url, { pr, error: null, loading: false }))
    .catch((err: unknown) => void prs.set(url, { pr: had?.pr ?? null, error: errText(err), loading: false }))
    .finally(changed)
}

export function usePr(cwd: string, url: string, visible: boolean): { pr: PrFull | null; error: string | null; loading: boolean; reload: () => Promise<void> } {
  useVersion()
  const reload = useCallback(() => load(cwd, url), [cwd, url])
  useEffect(() => {
    if (!visible) return
    const c = prs.get(url)
    if (!c || Date.now() - (c.pr?.at ?? 0) > 20_000) void reload()
    return every(60_000, () => void reload())
  }, [visible, url, reload])
  return { ...(prs.get(url) ?? { pr: null, error: null, loading: true }), reload }
}

/** Changes the pull request as shown, before GitHub's answer comes back (a file marked viewed). */
export function patchPr(url: string, fn: (pr: PrFull) => PrFull): void {
  const c = prs.get(url)
  if (!c?.pr) return
  prs.set(url, { ...c, pr: fn(c.pr) })
  changed()
}

// --- its diff -----------------------------------------------------------------------------------------

const diffs = new Map<string, { files: FileDiff[] | null; error: string | null; at: number; head: string | null }>()

/** The pull request's changes, file by file - read again when it has new commits. */
export function usePrDiff(cwd: string, url: string, head: string | null, on: boolean): { files: FileDiff[] | null; error: string | null } {
  useVersion()
  useEffect(() => {
    if (!on) return
    const d = diffs.get(url)
    if (d && d.head === head && (d.files || d.error)) return
    diffs.set(url, { files: d?.files ?? null, error: null, at: Date.now(), head })
    window.api.git
      .prDiff(cwd, url)
      .then((files) => void diffs.set(url, { files, error: null, at: Date.now(), head }))
      .catch((err: unknown) => void diffs.set(url, { files: null, error: errText(err), at: Date.now(), head }))
      .finally(changed)
  }, [on, cwd, url, head])
  const d = diffs.get(url)
  return { files: d?.files ?? null, error: d?.error ?? null }
}

// --- your review, being written ------------------------------------------------------------------------

export interface Pending {
  id: string
  path: string
  line: number
  side: 'LEFT' | 'RIGHT'
  body: string
}

const reviews = new Map<string, Pending[]>()
let seq = 0

export function usePending(url: string): Pending[] {
  useVersion()
  return reviews.get(url) ?? []
}

export function addPending(url: string, c: Omit<Pending, 'id'>): void {
  reviews.set(url, [...(reviews.get(url) ?? []), { ...c, id: `p${++seq}` }])
  changed()
}

export function removePending(url: string, id: string): void {
  reviews.set(url, (reviews.get(url) ?? []).filter((c) => c.id !== id))
  changed()
}

export function clearPending(url: string): void {
  reviews.delete(url)
  changed()
}
