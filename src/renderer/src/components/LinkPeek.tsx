import React, { useEffect, useState } from 'react'
import type { Task } from '@shared/types'
import { prSummary } from '@shared/pr'
import { fileIcon } from '../lib/fileLang'

/**
 * What a link is, before you click it - the preview that shows when you hover a file path, a commit, a
 * pull request or issue number, or a web address (in a terminal, an agent's conversation): the file's
 * lines there, the commit's subject and files, the pull request's state and checks.
 */

export type Peek =
  | { kind: 'file'; abs: string; rel: string; line: number | null }
  | { kind: 'commit'; sha: string; repo: string }
  | { kind: 'number'; n: number; repo: string; task?: Task | null }
  | { kind: 'url'; url: string }

const box: React.CSSProperties = { whiteSpace: 'normal', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 260, maxWidth: 520 }
const head: React.CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 8, font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }
const hint: React.CSSProperties = { font: '11px var(--font-ui)', color: 'var(--t4)' }

const fileCache = new Map<string, Promise<string>>()
const commitCache = new Map<string, Promise<Awaited<ReturnType<typeof window.api.git.peekCommit>>>>()

function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): T | undefined | null {
  const [v, setV] = useState<T | undefined | null>(undefined)
  useEffect(() => {
    let live = true
    fn()
      .then((r) => live && setV(r))
      .catch(() => live && setV(null))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return v
}

export function LinkPeek({ peek }: { peek: Peek }): React.JSX.Element {
  switch (peek.kind) {
    case 'file':
      return <FilePeek {...peek} />
    case 'commit':
      return <CommitPeek {...peek} />
    case 'number':
      return <NumberPeek {...peek} />
    case 'url':
      return <UrlPeek url={peek.url} />
  }
}

function FilePeek({ abs, rel, line }: { abs: string; rel: string; line: number | null }): React.JSX.Element {
  const text = useAsync(() => {
    if (!fileCache.has(abs)) fileCache.set(abs, window.api.fs.read(abs))
    const p = fileCache.get(abs)!
    // (Read again next time: it may change while the agent works.)
    setTimeout(() => fileCache.delete(abs), 5000)
    return p
  }, [abs])
  const lines = typeof text === 'string' ? text.replace(/\r\n/g, '\n').split('\n') : []
  const at = line ? Math.max(0, line - 1) : 0
  const from = Math.max(0, at - (line ? 5 : 0))
  const shown = lines.slice(from, from + 12)
  const [ic, icColor] = fileIcon(rel.split('/').pop() ?? rel)
  return (
    <div style={box}>
      <div style={head}>
        <span style={{ color: icColor, font: '11px var(--font-mono)' }}>{ic}</span>
        <span style={{ font: '12px var(--font-mono)' }}>
          {rel}
          {line ? <span style={{ color: 'var(--t3)' }}>:{line}</span> : null}
        </span>
        <span style={{ flex: 1 }} />
        {lines.length ? <span style={hint}>{lines.length} lines</span> : null}
      </div>
      {text === null ? <span style={hint}>Can&apos;t be read.</span> : text === undefined ? <span style={hint}>Reading…</span> : (
        <pre style={{ margin: 0, padding: '6px 0', borderRadius: 6, background: 'var(--bg-console)', border: '1px solid var(--bd-2)', font: '11.5px/1.5 var(--font-mono)', overflow: 'hidden' }}>
          {shown.map((l, i) => {
            const n = from + i + 1
            const hit = line === n
            return (
              <div key={i} style={{ display: 'flex', background: hit ? 'color-mix(in srgb, var(--c-amber) 14%, transparent)' : 'transparent', paddingRight: 8 }}>
                <span style={{ width: 38, flex: 'none', textAlign: 'right', paddingRight: 10, color: hit ? 'var(--c-amber)' : 'var(--t5)' }}>{n}</span>
                <span style={{ color: 'var(--t2)', whiteSpace: 'pre', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l || ' '}</span>
              </div>
            )
          })}
        </pre>
      )}
      <span style={hint}>Ctrl+click opens it{line ? ` at line ${line}` : ''}</span>
    </div>
  )
}

function CommitPeek({ sha, repo }: { sha: string; repo: string }): React.JSX.Element {
  const c = useAsync(() => {
    const k = `${repo}|${sha}`
    if (!commitCache.has(k)) commitCache.set(k, window.api.git.peekCommit(repo, sha))
    return commitCache.get(k)!
  }, [repo, sha])
  if (c === undefined) return <div style={hint}>Reading commit {sha.slice(0, 8)}…</div>
  if (!c) return <div style={hint}>{sha.slice(0, 12)} - not a commit here.</div>
  const added = c.files.reduce((n, f) => n + f.added, 0)
  const deleted = c.files.reduce((n, f) => n + f.deleted, 0)
  return (
    <div style={box}>
      <div style={head}>
        <span style={{ font: '11.5px var(--font-mono)', color: 'var(--c-amber)' }}>{c.sha.slice(0, 8)}</span>
        <span>{c.subject}</span>
      </div>
      <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t3)' }}>
        {c.author} · {c.when} · {c.files.length} file{c.files.length === 1 ? '' : 's'} <span style={{ color: 'var(--c-green)', fontFamily: 'var(--font-mono)' }}>+{added}</span> <span style={{ color: 'var(--c-red)', fontFamily: 'var(--font-mono)' }}>−{deleted}</span>
      </span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {c.files.slice(0, 8).map((f) => (
          <span key={f.path} style={{ display: 'flex', gap: 8, font: '11.5px var(--font-mono)', color: 'var(--t2)' }}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.path}</span>
            <span style={{ color: 'var(--c-green)' }}>+{f.added}</span>
            <span style={{ color: 'var(--c-red)' }}>−{f.deleted}</span>
          </span>
        ))}
        {c.files.length > 8 ? <span style={hint}>+{c.files.length - 8} more</span> : null}
      </div>
      <span style={hint}>Ctrl+click opens it on the repository&apos;s website</span>
    </div>
  )
}

function NumberPeek({ n, task }: { n: number; repo: string; task?: Task | null }): React.JSX.Element {
  const pr = task?.pr?.number === n ? task.pr : Object.values(task?.repoPrs ?? {}).find((p) => p.number === n)
  const d = task?.pr?.number === n ? task.prDetails : null
  const sum = d ? prSummary(d) : null
  return (
    <div style={box}>
      <div style={head}>
        <span style={{ font: '12px var(--font-mono)', color: 'var(--c-blue)' }}>#{n}</span>
        <span>{pr ? `${task!.key}'s pull request` : 'Issue or pull request'}</span>
        {pr?.state ? <span style={{ font: '11px var(--font-mono)', color: pr.state === 'MERGED' ? 'var(--c-green)' : pr.state === 'CLOSED' ? 'var(--c-red)' : 'var(--c-blue)' }}>{pr.state.toLowerCase()}</span> : null}
      </div>
      {sum ? <span style={{ font: '12px var(--font-ui)', color: sum.tone === 'fail' ? 'var(--c-red)' : sum.tone === 'pending' ? 'var(--c-amber)' : sum.tone === 'pass' ? 'var(--c-green)' : 'var(--t2)' }}>{sum.text}</span> : null}
      <span style={hint}>Ctrl+click opens it in a tab here</span>
    </div>
  )
}

function UrlPeek({ url }: { url: string }): React.JSX.Element {
  let host = url
  let path = ''
  try {
    const u = new URL(url)
    host = u.host
    path = `${u.pathname}${u.search}`.replace(/^\/$/, '')
  } catch {
    // (Shown as it is.)
  }
  return (
    <div style={box}>
      <div style={head}>
        <span style={{ color: 'var(--c-blue)' }}>◍</span>
        <span>{host}</span>
      </div>
      {path ? <span style={{ font: '11.5px var(--font-mono)', color: 'var(--t3)', overflowWrap: 'anywhere' }}>{path.length > 160 ? `${path.slice(0, 160)}…` : path}</span> : null}
      <span style={hint}>Ctrl+click opens it in a tab here · with Shift, in your browser</span>
    </div>
  )
}
