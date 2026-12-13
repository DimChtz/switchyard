import React, { useEffect, useRef, useState } from 'react'
import type { Task } from '@shared/types'
import { forgetRecentPages, hostOf, recentPages, setWebPage, toWebUrl, webPage, webTabUrl } from '../../lib/webTabs'
import { useAgentInsight } from '../../lib/agentInsight'
import { previewPortOf } from './WorkspacePreview'
import { openPr } from './PrTab'

/**
 * A browser tab: any web page beside the task's work - an artifact its agent published, its pull
 * request, docs. On a session of its own (signing in to claude.ai or GitHub here stays here), with no
 * way into Switchyard; a link that opens a new window opens another tab.
 */
export function WebTab({ tabId, task, visible }: { tabId: string; task: Task; visible: boolean }): React.JSX.Element {
  const webview = useRef<Electron.WebviewTag | null>(null)
  // Where it started: the webview is created once, at that address - then follows its page.
  const [src, setSrc] = useState(() => webPage(tabId).url || webTabUrl(tabId))
  const [address, setAddress] = useState(src)
  const [nav, setNav] = useState({ back: false, forward: false, loading: false })
  const input = useRef<HTMLInputElement>(null)

  // An empty tab: straight to its address bar.
  useEffect(() => {
    if (!src && visible) input.current?.focus()
  }, [src, visible])

  useEffect(() => {
    const wv = webview.current
    if (!wv || !src) return
    const sync = (): void => {
      try {
        const url = wv.getURL()
        if (document.activeElement !== input.current) setAddress(url)
        setNav({ back: wv.canGoBack(), forward: wv.canGoForward(), loading: wv.isLoading() })
        setWebPage(tabId, { url })
      } catch {
        // not attached yet
      }
    }
    const title = (e: Event): void => setWebPage(tabId, { title: (e as Electron.PageTitleUpdatedEvent).title })
    const events = ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading'] as const
    for (const ev of events) wv.addEventListener(ev, sync)
    wv.addEventListener('page-title-updated', title)
    return () => {
      for (const ev of events) wv.removeEventListener(ev, sync)
      wv.removeEventListener('page-title-updated', title)
    }
  }, [src, tabId])

  const go = (typed: string): void => {
    const url = toWebUrl(typed)
    if (!url) return
    setAddress(url)
    if (!src) {
      setSrc(url)
      setWebPage(tabId, { url })
    } else webview.current?.loadURL(url).catch(() => {})
    input.current?.blur()
  }

  const btn = (enabled: boolean): React.CSSProperties => ({
    width: 24,
    height: 24,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    cursor: enabled ? 'pointer' : 'default',
    color: enabled ? 'var(--t2)' : 'var(--t5)',
    flex: 'none'
  })
  const current = (): string => {
    try {
      return webview.current?.getURL() || src
    } catch {
      return src
    }
  }

  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg-app)' }}>
      <div style={{ height: 36, flex: 'none', display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px', borderBottom: '1px solid var(--bd-1)' }}>
        <span title="Back" style={btn(nav.back)} onClick={() => nav.back && webview.current?.goBack()}>
          <Icon d="M8.5 3 4.5 7l4 4" />
        </span>
        <span title="Forward" style={btn(nav.forward)} onClick={() => nav.forward && webview.current?.goForward()}>
          <Icon d="M5.5 3l4 4-4 4" />
        </span>
        <span title={nav.loading ? 'Stop' : 'Reload'} style={btn(!!src)} onClick={() => (nav.loading ? webview.current?.stop() : webview.current?.reload())}>
          {nav.loading ? <Icon d="M4 4l6 6M10 4l-6 6" /> : <Icon d="M11 7a4 4 0 1 1-1.2-2.85M10.2 2.2v2.3H7.9" />}
        </span>
        <input
          ref={input}
          value={address}
          placeholder="Search or type a web address"
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            // Typing stays in the bar; the app's Ctrl/⌘ shortcuts (reopen a tab, the palette…) still work.
            if (!e.ctrlKey && !e.metaKey) e.stopPropagation()
            if (e.key === 'Enter') go(address)
            if (e.key === 'Escape') {
              setAddress(current())
              e.currentTarget.blur()
            }
          }}
          onFocus={(e) => e.currentTarget.select()}
          spellCheck={false}
          style={{
            flex: 1,
            minWidth: 0,
            height: 26,
            margin: '0 6px',
            background: 'var(--bg-panel-3)',
            border: '1px solid var(--bd-2)',
            borderRadius: 13,
            padding: '0 12px',
            color: 'var(--t1)',
            font: '12px var(--font-ui)',
            outline: 'none'
          }}
        />
        <span title="Open in your browser" style={btn(!!src)} onClick={() => src && window.api.sys.openExternal(current())}>
          <Icon d="M8 2.5h3.5V6M11.5 2.5 6.5 7.5M10 8.5v3H2.5V4h3" />
        </span>
        <span
          title="Developer tools for this page"
          style={btn(!!src)}
          onClick={() => src && (webview.current?.isDevToolsOpened() ? webview.current.closeDevTools() : webview.current?.openDevTools())}
        >
          <Icon d="M5 4 2 7l3 3M9 4l3 3-3 3" />
        </span>
      </div>
      {src ? (
        <webview ref={webview as never} src={src} partition="persist:web" allowpopups={'true' as never} style={{ flex: 1, border: 'none' }} />
      ) : (
        <StartPage task={task} onGo={go} />
      )}
    </div>
  )
}

const KIND_LOOK: Record<string, { color: string; d: string; name: string }> = {
  PR: { color: 'var(--c-blue)', d: 'M4 3.5v7M10 10.5V6.4A1.9 1.9 0 0 0 8.1 4.5H6.3M7.6 3.2 6.3 4.5l1.3 1.3', name: 'Pull request' },
  Artifact: { color: 'var(--c-amber)', d: 'M3.5 2.5h5l2.5 2.5v6.5h-7.5zM8.5 2.5V5H11', name: 'Artifact' },
  Preview: { color: 'var(--c-green)', d: 'M2 3h10v8H2zM2 5.2h10', name: 'Dev server' },
  Issue: { color: 'var(--c-red)', d: 'M7 2.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6zM7 4.6v2.8M7 9.3v.1', name: 'Issue' },
  Recent: { color: 'var(--t3)', d: 'M7 2.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6zM7 4.4V7l1.8 1.2', name: '' }
}

/**
 * An empty browser tab: where to type (the address bar above), the task's own pages - its pull request,
 * the artifacts its agent published, the dev server, its issue - and the pages visited lately.
 */
function StartPage({ task, onGo }: { task: Task; onGo: (url: string) => void }): React.JSX.Element {
  const insight = useAgentInsight(task)
  const port = previewPortOf(task.id)
  const [recent, setRecent] = useState(recentPages)
  const links: { label: string; url: string; kind: string }[] = []
  if (task.pr?.url) links.push({ label: `Pull request #${task.pr.number ?? ''}`.trim(), url: task.pr.url, kind: 'PR' })
  for (const pr of Object.values(task.repoPrs ?? {})) if (pr?.url && pr.url !== task.pr?.url) links.push({ label: `Pull request #${pr.number ?? ''}`.trim(), url: pr.url, kind: 'PR' })
  for (const a of insight?.artifacts ?? []) links.push({ label: a.title || hostOf(a.url), url: a.url, kind: 'Artifact' })
  if (port) links.push({ label: `localhost:${port}`, url: `http://localhost:${port}`, kind: 'Preview' })
  if (task.issue?.url) links.push({ label: `Issue #${task.issue.number}`, url: task.issue.url, kind: 'Issue' })
  const shown = recent.filter((r) => !links.some((l) => l.url === r.url)).slice(0, 6)
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: 'min(540px, 100%)', padding: '48px 24px 40px', display: 'flex', flexDirection: 'column', gap: 32, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span style={{ width: 40, height: 40, borderRadius: 10, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-panel)', border: '1px solid var(--bd-2)' }}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--t3)" strokeWidth="1.3" aria-hidden>
              <circle cx="10" cy="10" r="7.5" />
              <path d="M2.5 10h15M10 2.5c2.2 2.1 3 4.7 3 7.5s-.8 5.4-3 7.5c-2.2-2.1-3-4.7-3-7.5s.8-5.4 3-7.5z" />
            </svg>
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
            <span style={{ font: '600 15px var(--font-ui)', color: 'var(--t1)' }}>New tab</span>
            <span style={{ font: '12.5px/1.45 var(--font-ui)', color: 'var(--t3)' }}>Type an address or a search in the bar above.</span>
          </span>
        </div>

        <Section title={`${task.key}'s pages`} count={links.length}>
          {links.length ? (
            links.map((l) => <PageRow key={l.url} kind={l.kind} title={l.label} sub={KIND_LOOK[l.kind]?.name ?? ''} url={l.url} onClick={() => (l.kind === 'PR' ? openPr(l.url, task.id) : onGo(l.url))} />)
          ) : (
            <div style={{ padding: '14px 16px', font: '12.5px/1.55 var(--font-ui)', color: 'var(--t4)' }}>Its pull request, the artifacts its agent publishes and its dev server show up here.</div>
          )}
        </Section>

        {shown.length ? (
          <Section
            title="Recent"
            action={
              <span
                onClick={() => {
                  forgetRecentPages()
                  setRecent([])
                }}
                style={{ cursor: 'pointer' }}
              >
                Clear
              </span>
            }
          >
            {shown.map((r) => (
              <PageRow key={r.url} kind="Recent" title={r.title} sub={hostOf(r.url)} url={r.url} onClick={() => onGo(r.url)} />
            ))}
          </Section>
        ) : null}

        <div style={{ font: '12px/1.6 var(--font-ui)', color: 'var(--t4)' }}>
          Links you Ctrl+click in a terminal or the conversation open in tabs like this one - with Shift, in your browser. Sign-ins here stay here.
        </div>
      </div>
    </div>
  )
}

/** A titled list in a card. */
function Section({ title, count, action, children }: { title: string; count?: number; action?: React.ReactNode; children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '0 2px' }}>
        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t2)' }}>{title}</span>
        {count ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t5)' }}>{count}</span> : null}
        <span style={{ flex: 1 }} />
        {action ? <span style={{ font: '12px var(--font-ui)', color: 'var(--t4)' }}>{action}</span> : null}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', borderRadius: 10, border: '1px solid var(--bd-2)', background: 'var(--bg-panel)', overflow: 'hidden' }}>{children}</div>
    </div>
  )
}

function PageRow({ kind, title, sub, url, onClick }: { kind: string; title: string; sub: string; url: string; onClick: () => void }): React.JSX.Element {
  const [hover, setHover] = useState(false)
  const look = KIND_LOOK[kind] ?? KIND_LOOK.Recent
  return (
    <div
      onClick={onClick}
      title={url}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 52, padding: '0 14px', cursor: 'pointer', background: hover ? 'color-mix(in srgb, var(--ov) 5%, transparent)' : 'transparent', borderTop: '1px solid var(--bd-1)', marginTop: -1 }}
    >
      <span style={{ width: 28, height: 28, borderRadius: 7, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: `color-mix(in srgb, ${look.color} 13%, transparent)`, color: look.color }}>
        <Icon d={look.d} />
      </span>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ font: '13px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
        <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {sub}
          {kind !== 'Recent' ? ` · ${hostOf(url)}` : ''}
        </span>
      </span>
      <span style={{ flex: 'none', color: hover ? 'var(--t2)' : 'var(--t5)', display: 'flex' }}>
        <Icon d="M5 3.5 8.5 7 5 10.5" />
      </span>
    </div>
  )
}

function Icon({ d }: { d: string }): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}
