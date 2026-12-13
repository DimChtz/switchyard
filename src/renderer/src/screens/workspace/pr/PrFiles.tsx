import React, { useMemo, useState } from 'react'
import { XIcon } from '../../../components/ui'
import { Chevron } from '../../../components/ui'
import type { DiffLine, FileDiff, PrFull, Task } from '@shared/types'
import { Button } from '../../../components/ui'
import { wsOpen } from '../../../lib/wsStore'
import { useHover } from '../../../lib/useHover'
import { addPending, patchPr, removePending, usePending, usePrDiff, type Pending } from './prData'
import { CommentInput, Diff, DiffBar, Icon, Section } from './parts'
import { ThreadCard, threadsOf, type Act } from './PrConversation'

/**
 * The files it changes: a tree (or a list), each with its change, its comments and whether you've looked at
 * it (kept on GitHub, as its "Viewed"); a click shows its diff right here, with the comments on their lines -
 * and a + on any line adds a comment to your review.
 */

type Filter = 'all' | 'comments' | 'unviewed'
const STATUS_LOOK: Record<string, { text: string; color: string; title: string }> = {
  A: { text: 'A', color: 'var(--c-green)', title: 'Added' },
  M: { text: 'M', color: 'var(--c-amber)', title: 'Changed' },
  D: { text: 'D', color: 'var(--c-red)', title: 'Deleted' },
  R: { text: 'R', color: 'var(--c-blue)', title: 'Renamed' }
}

interface Node {
  name: string
  path: string
  files: PrFull['files']
  dirs: Node[]
}

/** The files as folders: each folder's files and subfolders (a folder with one subfolder and no files is merged with it). */
export function treeOf(files: PrFull['files']): Node {
  const root: Node = { name: '', path: '', files: [], dirs: [] }
  for (const f of files) {
    const parts = f.path.split('/')
    let node = root
    for (const part of parts.slice(0, -1)) {
      let next = node.dirs.find((d) => d.name === part)
      if (!next) {
        next = { name: part, path: node.path ? `${node.path}/${part}` : part, files: [], dirs: [] }
        node.dirs.push(next)
      }
      node = next
    }
    node.files.push(f)
  }
  const squash = (n: Node): Node => {
    n.dirs = n.dirs.map(squash)
    if (n.name && !n.files.length && n.dirs.length === 1) {
      const only = n.dirs[0]
      return { ...only, name: `${n.name}/${only.name}` }
    }
    return n
  }
  return squash(root)
}

export function PrFiles({ pr, task, cwd, busy, act, toAgent }: { pr: PrFull; task: Task; cwd: string; busy: string | null; act: Act; toAgent: (text: string, toast: string) => void }): React.JSX.Element {
  const head = pr.commitList[pr.commitList.length - 1]?.oid ?? null
  const { files: diffs, error } = usePrDiff(cwd, pr.url, head, true)
  const pending = usePending(pr.url)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [tree, setTree] = useState(() => localStorage.getItem('sy.prFilesTree') !== 'off')
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [folded, setFolded] = useState<Set<string>>(() => new Set())
  const threads = useMemo(() => threadsOf(pr), [pr])
  const talk = (path: string): { all: number; open: number } => {
    const t = threads.filter((x) => x.root.path === path)
    return { all: t.length, open: t.filter((x) => !x.resolved).length }
  }
  const viewed = (path: string): boolean => !!pr.fileMeta[path]?.viewed
  const viewedCount = pr.files.filter((f) => viewed(f.path)).length
  const q = query.trim().toLowerCase()
  const shown = pr.files.filter((f) => (!q || f.path.toLowerCase().includes(q)) && (filter === 'all' || (filter === 'comments' ? talk(f.path).all > 0 : !viewed(f.path))))
  const toggleViewed = (path: string): void => {
    if (!pr.nodeId) return
    const next = !viewed(path)
    patchPr(pr.url, (p) => ({ ...p, fileMeta: { ...p.fileMeta, [path]: { status: p.fileMeta[path]?.status ?? 'M', viewed: next } } }))
    // (Looked at: it folds away.)
    if (next) setOpen((s) => new Set([...s].filter((x) => x !== path)))
    void act({ kind: 'viewed', prId: pr.nodeId, path, viewed: next }, next ? 'Mark it viewed' : 'Mark it not viewed')
  }
  const toggle = (path: string): void => setOpen((s) => (s.has(path) ? new Set([...s].filter((x) => x !== path)) : new Set(s).add(path)))
  const fileRow = (f: PrFull['files'][number], depth: number): React.JSX.Element => (
    <FileBlock
      key={f.path}
      file={f}
      depth={tree ? depth : 0}
      flat={!tree}
      status={pr.fileMeta[f.path]?.status ?? 'M'}
      viewed={viewed(f.path)}
      talk={talk(f.path)}
      open={open.has(f.path)}
      onToggle={() => toggle(f.path)}
      onViewed={pr.nodeId ? () => toggleViewed(f.path) : undefined}
      onOpenTab={task.worktreePath ? () => wsOpen(task.id, `diff:${f.path}`) : undefined}
    >
      {open.has(f.path) ? (
        <InlineDiff diff={diffs?.find((d) => d.path === f.path) ?? null} loading={!diffs && !error} error={error} pr={pr} task={task} threads={threads.filter((t) => t.root.path === f.path)} pending={pending.filter((p) => p.path === f.path)} busy={busy} act={act} toAgent={toAgent} />
      ) : null}
    </FileBlock>
  )
  const dirRow = (n: Node, depth: number): React.ReactNode => {
    const files = n.files.filter((f) => shown.includes(f))
    const kids = n.dirs.map((d) => [d, dirRow(d, depth + 1)] as const).filter(([, r]) => r)
    if (!files.length && !kids.length) return null
    const closed = folded.has(n.path)
    return (
      <React.Fragment key={`d:${n.path}`}>
        {n.name ? (
          <div
            onClick={() => setFolded((s) => (s.has(n.path) ? new Set([...s].filter((x) => x !== n.path)) : new Set(s).add(n.path)))}
            style={{ display: 'flex', alignItems: 'center', gap: 6, height: 28, padding: `0 12px 0 ${12 + depth * 16}px`, cursor: 'pointer', font: '12px var(--font-ui)', color: 'var(--t3)', borderTop: '1px solid var(--bd-1)' }}
          >
            <span style={{ width: 10, display: 'flex', color: 'var(--t4)' }}><Chevron dir={closed ? 'right' : 'down'} size={9} /></span>
            <span style={{ color: 'var(--t4)' }}>▤</span>
            {n.name}
          </div>
        ) : null}
        {closed ? null : (
          <>
            {kids.map(([, r]) => r)}
            {files.map((f) => fileRow(f, n.name ? depth + 1 : depth))}
          </>
        )}
      </React.Fragment>
    )
  }
  const seg = (v: Filter, label: string): React.JSX.Element => (
    <span onClick={() => setFilter(v)} style={{ padding: '3px 10px', borderRadius: 6, cursor: 'pointer', font: '12px var(--font-ui)', color: filter === v ? 'var(--t1)' : 'var(--t3)', background: filter === v ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : 'transparent' }}>
      {label}
    </span>
  )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="Filter files…"
          style={{ height: 28, width: 220, boxSizing: 'border-box', padding: '0 10px', borderRadius: 7, border: '1px solid var(--bd-3)', background: 'var(--bg-panel)', color: 'var(--t1)', font: '12.5px var(--font-ui)', outline: 'none' }}
        />
        <span style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 8, border: '1px solid var(--bd-2)' }}>
          {seg('all', 'All')}
          {seg('comments', 'With comments')}
          {seg('unviewed', 'Not viewed')}
        </span>
        <span style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 8, border: '1px solid var(--bd-2)' }}>
          {(['tree', 'list'] as const).map((m) => (
            <span
              key={m}
              onClick={() => {
                setTree(m === 'tree')
                localStorage.setItem('sy.prFilesTree', m === 'tree' ? 'on' : 'off')
              }}
              style={{ padding: '3px 10px', borderRadius: 6, cursor: 'pointer', font: '12px var(--font-ui)', color: tree === (m === 'tree') ? 'var(--t1)' : 'var(--t3)', background: tree === (m === 'tree') ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : 'transparent' }}
            >
              {m === 'tree' ? 'Tree' : 'List'}
            </span>
          ))}
        </span>
        <span style={{ flex: 1 }} />
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12px var(--font-ui)', color: 'var(--t3)' }}>
          <span style={{ width: 90, height: 5, borderRadius: 3, background: 'var(--bd-3)', overflow: 'hidden' }}>
            <span style={{ display: 'block', height: '100%', width: `${pr.files.length ? (viewedCount / pr.files.length) * 100 : 0}%`, background: 'var(--c-green)' }} />
          </span>
          {viewedCount}/{pr.files.length} viewed
        </span>
        <Button size="xs" variant="ghost" onClick={() => setOpen(open.size ? new Set() : new Set(shown.filter((f) => !viewed(f.path)).map((f) => f.path)))}>
          {open.size ? 'Collapse all' : 'Expand all'}
        </Button>
      </div>
      <Section
        title={`${pr.files.length} file${pr.files.length === 1 ? '' : 's'}`}
        extra={
          <>
            <Diff a={pr.additions} d={pr.deletions} />
            {pending.length ? <span style={{ color: 'var(--c-amber)' }}>{pending.length} pending comment{pending.length > 1 ? 's' : ''}</span> : null}
          </>
        }
        flush
      >
        {shown.length ? (tree ? dirRow(treeOf(pr.files), 0) : shown.map((f) => fileRow(f, 0))) : <div style={{ padding: '14px', font: '12.5px var(--font-ui)', color: 'var(--t4)', borderTop: '1px solid var(--bd-1)' }}>No files match.</div>}
      </Section>
    </div>
  )
}

function FileBlock({
  file: f,
  depth,
  flat,
  status,
  viewed,
  talk,
  open,
  onToggle,
  onViewed,
  onOpenTab,
  children
}: {
  file: PrFull['files'][number]
  depth: number
  flat: boolean
  status: string
  viewed: boolean
  talk: { all: number; open: number }
  open: boolean
  onToggle: () => void
  onViewed?: () => void
  onOpenTab?: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const name = f.path.split('/').pop() ?? f.path
  const dir = f.path.slice(0, f.path.length - name.length)
  const look = STATUS_LOOK[status] ?? STATUS_LOOK.M
  return (
    <div style={{ borderTop: '1px solid var(--bd-1)' }}>
      <div
        {...hoverProps}
        onClick={onToggle}
        style={{ position: open ? 'sticky' : 'static', top: 104, zIndex: 1, display: 'flex', alignItems: 'center', gap: 8, height: 34, padding: `0 10px 0 ${12 + depth * 16}px`, cursor: 'pointer', background: open ? 'var(--bg-panel)' : hover ? 'color-mix(in srgb, var(--ov) 4%, transparent)' : 'transparent', opacity: viewed && !open ? 0.6 : 1 }}
      >
        <span style={{ width: 10, display: 'flex', color: 'var(--t4)', flex: 'none' }}><Chevron dir={open ? 'down' : 'right'} size={9} /></span>
        <span title={look.title} style={{ width: 14, textAlign: 'center', font: '600 11px var(--font-mono)', color: look.color, flex: 'none' }}>
          {look.text}
        </span>
        <span style={{ flex: 1, minWidth: 0, font: '12.5px var(--font-ui)', color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.path}>
          {flat ? <span style={{ color: 'var(--t4)' }}>{dir}</span> : null}
          {name}
        </span>
        {talk.all ? (
          <span title={`${talk.all} thread${talk.all > 1 ? 's' : ''}${talk.open ? `, ${talk.open} open` : ', all resolved'}`} style={{ font: '11px var(--font-ui)', color: talk.open ? 'var(--c-amber)' : 'var(--t4)', flex: 'none' }}>
            💬 {talk.all}
          </span>
        ) : null}
        <Diff a={f.additions} d={f.deletions} />
        <DiffBar a={f.additions} d={f.deletions} />
        {onOpenTab ? (
          <Icon title="Open its changes in a tab (the task's own diff)" onClick={onOpenTab}>
            ↗
          </Icon>
        ) : null}
        {onViewed ? (
          <span
            onClick={(e) => {
              e.stopPropagation()
              onViewed()
            }}
            title={viewed ? 'Viewed - click to unmark' : 'Mark it viewed (on GitHub too)'}
            style={{ display: 'flex', alignItems: 'center', gap: 5, height: 22, padding: '0 7px', borderRadius: 6, border: `1px solid ${viewed ? 'color-mix(in srgb, var(--c-green) 40%, transparent)' : 'var(--bd-3)'}`, font: '11px var(--font-ui)', color: viewed ? 'var(--c-green)' : 'var(--t4)', flex: 'none' }}
          >
            {viewed ? '✓' : '○'} Viewed
          </span>
        ) : null}
      </div>
      {children}
    </div>
  )
}

const MAX_LINES = 500

/** A file's diff, with the threads on their lines and your pending comments - and a + to add one. */
function InlineDiff({ diff, loading, error, pr, task, threads, pending, busy, act, toAgent }: { diff: FileDiff | null; loading: boolean; error: string | null; pr: PrFull; task: Task; threads: ReturnType<typeof threadsOf>; pending: Pending[]; busy: string | null; act: Act; toAgent: (text: string, toast: string) => void }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const [writing, setWriting] = useState<{ line: number; side: 'LEFT' | 'RIGHT'; text: string } | null>(null)
  if (error) return <Note>{error}</Note>
  if (loading) return <Note>Reading the changes…</Note>
  if (!diff) return <Note>No changes to show for this file.</Note>
  if (diff.binary) return <Note>A binary file - its changes can&apos;t be shown as text.</Note>
  const lines = all ? diff.lines : diff.lines.slice(0, MAX_LINES)
  const at = (l: DiffLine): { line: number; side: 'LEFT' | 'RIGHT' } | null => (l.newLine != null ? { line: l.newLine, side: 'RIGHT' } : l.oldLine != null ? { line: l.oldLine, side: 'LEFT' } : null)
  const save = async (now: boolean): Promise<void> => {
    if (!writing?.text.trim()) return
    const c = { path: diff.path, line: writing.line, side: writing.side, body: writing.text.trim() }
    if (now) {
      if (await act({ kind: 'review', event: 'COMMENT', body: '', comments: [c] }, 'Comment', 'Commented.')) setWriting(null)
    } else {
      addPending(pr.url, c)
      setWriting(null)
    }
  }
  return (
    <div style={{ borderTop: '1px solid var(--bd-1)', background: 'var(--bg-console)', overflowX: 'auto' }}>
      <div style={{ minWidth: 'fit-content', font: '12px/1.6 var(--font-mono)' }}>
        {lines.map((l, i) => {
          if (l.kind === '@') {
            return (
              <div key={i} style={{ padding: '3px 12px', color: 'var(--t4)', background: 'color-mix(in srgb, var(--c-blue) 6%, transparent)', borderTop: i ? '1px solid var(--bd-1)' : 'none', borderBottom: '1px solid var(--bd-1)' }}>
                {l.text}
              </div>
            )
          }
          const pos = at(l)
          const here = threads.filter((t) => pos && t.root.line === pos.line && pos.side === 'RIGHT')
          const mine = pending.filter((p) => pos && p.line === pos.line && p.side === pos.side)
          return (
            <React.Fragment key={i}>
              <DiffRow line={l} onAdd={pr.state === 'OPEN' && pos ? () => setWriting({ ...pos, text: '' }) : undefined} />
              {here.length || mine.length || (writing && pos && writing.line === pos.line && writing.side === pos.side) ? (
                <div style={{ padding: '4px 12px 4px 92px', background: 'var(--bg-app)', borderTop: '1px solid var(--bd-1)', borderBottom: '1px solid var(--bd-1)', whiteSpace: 'normal' }}>
                  {here.map((t) => (
                    <ThreadCard key={t.root.id} pr={pr} task={task} thread={t} busy={busy} act={act} toAgent={toAgent} compact />
                  ))}
                  {mine.map((p) => (
                    <div key={p.id} style={{ margin: '6px 0', padding: '8px 10px', borderRadius: 8, border: '1px dashed color-mix(in srgb, var(--c-amber) 50%, transparent)', display: 'flex', gap: 10, alignItems: 'flex-start', font: '12.5px/1.5 var(--font-ui)', color: 'var(--t1)' }}>
                      <span style={{ font: '500 10.5px var(--font-ui)', color: 'var(--c-amber)', flex: 'none', marginTop: 2 }}>PENDING</span>
                      <span style={{ flex: 1, whiteSpace: 'pre-wrap' }}>{p.body}</span>
                      <Icon title="Remove it from your review" onClick={() => removePending(pr.url, p.id)}>
                        <XIcon />
                      </Icon>
                    </div>
                  ))}
                  {writing && pos && writing.line === pos.line && writing.side === pos.side ? (
                    <div style={{ margin: '6px 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <CommentInput value={writing.text} onChange={(t) => setWriting({ ...writing, text: t })} placeholder={`Comment on line ${writing.line}… (Ctrl+Enter adds it to your review)`} autoFocus onSubmit={() => void save(false)} />
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        <Button size="xs" onClick={() => setWriting(null)}>
                          Cancel
                        </Button>
                        <Button size="xs" disabled={!writing.text.trim() || !!busy} onClick={() => void save(true)}>
                          Comment now
                        </Button>
                        <Button size="xs" variant="primary" disabled={!writing.text.trim()} onClick={() => void save(false)}>
                          Add to review
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </React.Fragment>
          )
        })}
        {diff.lines.length > MAX_LINES && !all ? (
          <div style={{ padding: '8px 12px', borderTop: '1px solid var(--bd-1)', font: '12px var(--font-ui)' }}>
            <Button size="xs" onClick={() => setAll(true)}>
              Show all {diff.lines.length} lines
            </Button>
          </div>
        ) : null}
        {diff.truncated ? <Note>The rest of this file&apos;s changes are too long to show here.</Note> : null}
      </div>
    </div>
  )
}

function DiffRow({ line: l, onAdd }: { line: DiffLine; onAdd?: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const bg = l.kind === '+' ? 'color-mix(in srgb, var(--c-green) 10%, transparent)' : l.kind === '-' ? 'color-mix(in srgb, var(--c-red) 10%, transparent)' : 'transparent'
  const num: React.CSSProperties = { width: 40, flex: 'none', textAlign: 'right', paddingRight: 8, color: 'var(--t5)', userSelect: 'none' }
  return (
    <div {...hoverProps} style={{ display: 'flex', background: hover ? `color-mix(in srgb, var(--ov) 5%, ${bg === 'transparent' ? 'transparent' : bg})` : bg, whiteSpace: 'pre' }}>
      <span style={{ width: 20, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {hover && onAdd ? (
          <span onClick={onAdd} title="Comment on this line" style={{ width: 16, height: 16, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--c-blue)', color: 'var(--bg-app)', font: '600 12px var(--font-ui)', cursor: 'pointer' }}>
            +
          </span>
        ) : null}
      </span>
      <span style={num}>{l.oldLine ?? ''}</span>
      <span style={num}>{l.newLine ?? ''}</span>
      <span style={{ width: 14, flex: 'none', color: l.kind === '+' ? 'var(--c-green)' : l.kind === '-' ? 'var(--c-red)' : 'var(--t5)' }}>{l.kind === ' ' ? '' : l.kind}</span>
      <span style={{ paddingRight: 16, color: l.kind === ' ' ? 'var(--t2)' : 'var(--t1)' }}>{l.text || ' '}</span>
    </div>
  )
}

const Note = ({ children }: { children: React.ReactNode }): React.JSX.Element => <div style={{ padding: '10px 14px', font: '12.5px var(--font-ui)', color: 'var(--t4)', borderTop: '1px solid var(--bd-1)' }}>{children}</div>
