import { useSyncExternalStore } from 'react'
import { wsOpen } from './wsStore'

/**
 * Browser tabs in a task's workspace (as Claude's desktop app shows a page beside the conversation): any
 * web page - an artifact, a pull request, docs, the dev server. A tab's id is 'web:<the address it was
 * opened at>' (opening that address again shows the same tab); 'web:new:<n>' is an empty one, waiting for
 * an address. What it shows now (it may have moved on) and its page's title are kept here.
 */

export const WEB_PREFIX = 'web:'
const NEW = 'new:'

export const isWebTab = (id: string): boolean => id.startsWith(WEB_PREFIX)
/** The address the tab was opened at ('' for an empty one). */
export const webTabUrl = (id: string): string => (id.startsWith(WEB_PREFIX + NEW) ? '' : id.slice(WEB_PREFIX.length))

/** What a typed address means: a URL, a host ("github.com/x"), or a search. */
export function toWebUrl(input: string): string | null {
  const t = input.trim()
  if (!t) return null
  if (/^https?:\/\//i.test(t)) return t
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(t)) return `http://${t}`
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t) && !/\s/.test(t)) return `https://${t}`
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`
}

interface PageState {
  url: string
  title: string
}
const pages = new Map<string, PageState>()
const listeners = new Set<() => void>()
let version = 0

export function setWebPage(tabId: string, patch: Partial<PageState>): void {
  const cur = pages.get(tabId) ?? { url: webTabUrl(tabId), title: '' }
  const next = { ...cur, ...patch }
  if (next.url === cur.url && next.title === cur.title && pages.has(tabId)) return
  pages.set(tabId, next)
  if (next.url && next.title && /^https?:/.test(next.url)) recordVisit(next.url, next.title)
  version++
  listeners.forEach((f) => f())
}

export function webPage(tabId: string): PageState {
  return pages.get(tabId) ?? { url: webTabUrl(tabId), title: '' }
}

/** Re-renders when a tab's page changes (its title in the tab bar). */
export function useWebPages(): number {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => version
  )
}

/** "github.com" */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

let blank = 0
/** An empty browser tab in the task's workspace (its address bar waits). */
export function openBlankWeb(taskId: string, inGroup?: string): void {
  wsOpen(taskId, `${WEB_PREFIX}${NEW}${Date.now().toString(36)}${blank++}`, inGroup)
}

// Which task's workspace links open in (the focused one), set by the app.
let hostTask: () => string | null = () => null
export function setWebHost(get: () => string | null): void {
  hostTask = get
}

/**
 * Opens a web page in a browser tab of the open task's workspace (or of `taskId`) - in your browser when
 * no task is open, and for what isn't a web page.
 */
export function openWeb(url: string, taskId?: string | null): void {
  const id = taskId ?? hostTask()
  if (!id || !/^https?:\/\//i.test(url)) {
    window.api.sys.openExternal(url)
    return
  }
  wsOpen(id, WEB_PREFIX + url)
}

// Pages visited in browser tabs (the newest first), for the empty tab's "Recent".
const HISTORY_KEY = 'sy.webHistory'
const HISTORY_MAX = 30

export function recentPages(): PageState[] {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => x && typeof x.url === 'string') : []
  } catch {
    return []
  }
}

function recordVisit(url: string, title: string): void {
  const key = url.replace(/#.*$/, '')
  const next = [{ url, title }, ...recentPages().filter((p) => p.url.replace(/#.*$/, '') !== key)].slice(0, HISTORY_MAX)
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
  } catch {
    // (Only the history.)
  }
}

export function forgetRecentPages(): void {
  localStorage.removeItem(HISTORY_KEY)
}
