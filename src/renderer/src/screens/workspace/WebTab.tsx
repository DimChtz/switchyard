import React, { useEffect, useRef, useState } from 'react'
import type { Task } from '@shared/types'
import { hostOf, setWebPage, toWebUrl, webPage, webTabUrl } from '../../lib/webTabs'
import { useAgentInsight } from '../../lib/agentInsight'
import { previewPortOf } from './WorkspacePreview'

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
            e.stopPropagation()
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

/** What an empty tab offers: the task's pull request, its agent's artifacts, the dev server. */
function StartPage({ task, onGo }: { task: Task; onGo: (url: string) => void }): React.JSX.Element {
  const insight = useAgentInsight(task)
  const port = previewPortOf(task.id)
  const links: { label: string; url: string; kind: string }[] = []
  if (task.pr?.url) links.push({ label: `Pull request #${task.pr.number ?? ''}`.trim(), url: task.pr.url, kind: 'PR' })
  for (const pr of Object.values(task.repoPrs ?? {})) if (pr?.url && pr.url !== task.pr?.url) links.push({ label: `Pull request #${pr.number ?? ''}`.trim(), url: pr.url, kind: 'PR' })
  for (const a of insight?.artifacts ?? []) links.push({ label: a.title || hostOf(a.url), url: a.url, kind: 'Artifact' })
  if (port) links.push({ label: `Dev server · localhost:${port}`, url: `http://localhost:${port}`, kind: 'Preview' })
  if (task.issue?.url) links.push({ label: `Issue #${task.issue.number}`, url: task.issue.url, kind: 'Issue' })
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: 'min(520px, 100%)', padding: '56px 24px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ font: '600 15px var(--font-ui)', color: 'var(--t1)', marginBottom: 4 }}>Open a page</div>
        <div style={{ font: '12.5px/1.5 var(--font-ui)', color: 'var(--t3)', marginBottom: 14 }}>
          Type an address or a search above. Links from the agent's terminal (Ctrl+click), its artifacts and the task's pull request open in tabs like this one.
        </div>
        {links.map((l) => (
          <div
            key={l.url}
            onClick={() => onGo(l.url)}
            title={l.url}
            onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--bd-2)', cursor: 'pointer' }}
          >
            <span style={{ font: '10.5px var(--font-mono)', color: 'var(--t4)', width: 58, flex: 'none' }}>{l.kind}</span>
            <span style={{ flex: 1, minWidth: 0, font: '13px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.label}</span>
            <span style={{ font: '11px var(--font-mono)', color: 'var(--t5)' }}>{hostOf(l.url)}</span>
          </div>
        ))}
      </div>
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
