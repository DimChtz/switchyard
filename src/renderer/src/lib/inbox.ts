import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useAppStore, useAppSelector } from '../store/AppStore'
import { useNotices } from './notices'
import { useTeam } from './team'
import { useConflicts } from './conflicts'
import type { ReviewComment } from '@shared/types'
import { buildInbox, type InboxItem } from './inboxItems'
import { useContextAlerts } from './agentInsight'

export { buildInbox, type InboxItem, type InboxKind } from './inboxItems'

// The review comments, kept current for the Inbox (and refreshed after it changes some).
let comments: ReviewComment[] = []
let started = false
const listeners = new Set<() => void>()
export function refreshComments(): void {
  window.api.store
    .getComments()
    .then((c) => {
      comments = c
      listeners.forEach((l) => l())
    })
    .catch(() => {})
}
export function useComments(): ReviewComment[] {
  useEffect(() => {
    if (started) return
    started = true
    refreshComments()
    window.api.store.onCommentsChanged(refreshComments)
  }, [])
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => comments
  )
}

/** The Inbox's items, live. */
/** How many things wait on you (the activity bar's badge) - re-renders when the count changes, not on every task change. */
export function useInboxCount(): number {
  const c = useComments()
  const notices = useNotices()
  const team = useTeam()
  const conflicts = useConflicts()
  const contexts = useContextAlerts()
  return useAppSelector((s) => buildInbox({ tasks: s.tasks, comments: c, notices, team, conflicts, contexts }).length)
}

export function useInboxItems(): InboxItem[] {
  const { state } = useAppStore()
  const c = useComments()
  const notices = useNotices()
  const team = useTeam()
  const conflicts = useConflicts()
  const contexts = useContextAlerts()
  return useMemo(() => buildInbox({ tasks: state.tasks, comments: c, notices, team, conflicts, contexts }), [state.tasks, c, notices, team, conflicts, contexts])
}
