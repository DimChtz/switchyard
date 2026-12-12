import React, { useState } from 'react'
import { Markdown, type MdOptions } from '../../../lib/markdown'
import { timeAgo } from '../../../lib/status'
import { useHover } from '../../../lib/useHover'

/** The pull request tab's small parts: boxes, avatars, comments, links. */

export const REVIEW_LOOK: Record<string, { text: string; color: string }> = {
  APPROVED: { text: 'approved', color: 'var(--c-green)' },
  CHANGES_REQUESTED: { text: 'changes requested', color: 'var(--c-red)' },
  COMMENTED: { text: 'commented', color: 'var(--t3)' },
  PENDING: { text: 'waiting', color: 'var(--c-amber)' },
  DISMISSED: { text: 'dismissed', color: 'var(--t4)' }
}

export const CHECK_LOOK: Record<string, { glyph: string; color: string }> = {
  pass: { glyph: '✓', color: 'var(--c-green)' },
  fail: { glyph: '✕', color: 'var(--c-red)' },
  pending: { glyph: '●', color: 'var(--c-amber)' },
  skipped: { glyph: '–', color: 'var(--t4)' }
}

export function Section({ title, count, extra, children, flush }: { title?: string; count?: number; extra?: React.ReactNode; children: React.ReactNode; flush?: boolean }): React.JSX.Element {
  return (
    <div style={{ borderRadius: 10, border: '1px solid var(--bd-2)', background: 'var(--bg-panel)', overflow: 'hidden', minWidth: 0 }}>
      {title ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 36, padding: '0 12px 0 14px', borderBottom: flush ? 'none' : '1px solid var(--bd-1)' }}>
          <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t2)' }}>{title}</span>
          {count ? <span style={{ font: '11px var(--font-mono)', color: 'var(--t5)' }}>{count}</span> : null}
          <span style={{ flex: 1 }} />
          {extra ? <span style={{ display: 'flex', alignItems: 'center', gap: 8, font: '11.5px var(--font-ui)' }}>{extra}</span> : null}
        </div>
      ) : null}
      {children}
    </div>
  )
}

/** Their GitHub picture (their initial on a colour of their own, offline or when there's none). */
export function Avatar({ name, size = 26 }: { name: string; size?: number }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  const box: React.CSSProperties = { width: size, height: size, borderRadius: '50%', flex: 'none' }
  if (name && !failed && !name.includes(' ')) return <img src={`https://avatars.githubusercontent.com/${encodeURIComponent(name)}?s=${size * 2}`} alt="" onError={() => setFailed(true)} style={{ ...box, background: 'var(--bd-2)' }} />
  return (
    <span style={{ ...box, display: 'flex', alignItems: 'center', justifyContent: 'center', font: `600 ${Math.round(size * 0.42)}px var(--font-ui)`, color: `hsl(${hue} 60% 75%)`, background: `hsl(${hue} 35% 22%)` }}>{(name || '?').slice(0, 1).toUpperCase()}</span>
  )
}

export const Dot = ({ color, size = 8 }: { color: string; size?: number }): React.JSX.Element => <span style={{ width: size, height: size, borderRadius: '50%', background: color, flex: 'none' }} />
export const Mono = ({ children }: { children: React.ReactNode }): React.JSX.Element => <code style={{ font: '11.5px var(--font-mono)', color: 'var(--t2)', padding: '1px 5px', borderRadius: 4, background: 'color-mix(in srgb, var(--ov) 7%, transparent)' }}>{children}</code>
export const Empty = ({ children }: { children: React.ReactNode }): React.JSX.Element => <div style={{ padding: '12px 14px', font: '12.5px var(--font-ui)', color: 'var(--t4)' }}>{children}</div>
export const Diff = ({ a, d }: { a: number; d: number }): React.JSX.Element => (
  <span style={{ font: '11px var(--font-mono)', flex: 'none', whiteSpace: 'nowrap' }}>
    <span style={{ color: 'var(--c-green)' }}>+{a}</span> <span style={{ color: 'var(--c-red)' }}>−{d}</span>
  </span>
)

/** GitHub's five squares: how much of a file's change is added (green) and removed (red). */
export function DiffBar({ a, d }: { a: number; d: number }): React.JSX.Element {
  const total = a + d
  const green = total ? Math.round((a / total) * 5) : 0
  const red = total ? Math.min(5 - green, Math.max(d ? 1 : 0, Math.round((d / total) * 5))) : 0
  return (
    <span style={{ display: 'flex', gap: 1.5, flex: 'none' }}>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} style={{ width: 6, height: 6, borderRadius: 1.5, background: i < green ? 'var(--c-green)' : i < green + red ? 'var(--c-red)' : 'var(--bd-3)' }} />
      ))}
    </span>
  )
}

export function Link({ onClick, children, title }: { onClick: () => void; children: React.ReactNode; title?: string }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span {...hoverProps} onClick={onClick} title={title} style={{ font: '11.5px var(--font-ui)', color: hover ? 'var(--t1)' : 'var(--t3)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
      {children}
    </span>
  )
}

/** A small icon button (copy, open, re-run…). */
export function Icon({ title, onClick, children, size = 22 }: { title: string; onClick: (e: React.MouseEvent) => void; children: React.ReactNode; size?: number }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onClick={(e) => {
        e.stopPropagation()
        onClick(e)
      }}
      title={title}
      style={{ width: size, height: size, flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 5, cursor: 'pointer', color: hover ? 'var(--t1)' : 'var(--t4)', background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent', font: '12px var(--font-ui)' }}
    >
      {children}
    </span>
  )
}

export const COPY_ICON = (
  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
    <rect x="4.5" y="4.5" width="7.5" height="7.5" rx="1.5" />
    <path d="M9.5 4.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v5.5a1 1 0 0 0 1 1h1.5" />
  </svg>
)

/** A branch name with a copy button. */
export function Branch({ name }: { name: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, padding: '0 2px 0 6px', borderRadius: 5, background: 'color-mix(in srgb, var(--ov) 7%, transparent)', font: '11.5px var(--font-mono)', color: 'var(--t2)', verticalAlign: 'middle' }}>
      {name}
      <Icon
        size={18}
        title={copied ? 'Copied' : 'Copy the branch name'}
        onClick={() => {
          window.api.sys.copy(name)
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        }}
      >
        {copied ? '✓' : COPY_ICON}
      </Icon>
    </span>
  )
}

/** One comment: who, when, what (formatted), its reactions - and what can be done with it. */
export function CommentBlock({
  author,
  at,
  body,
  actions,
  verb,
  reactions,
  indent,
  bordered = true,
  md
}: {
  author: string
  at: number
  body: string
  actions?: React.ReactNode
  verb?: React.ReactNode
  reactions?: { emoji: string; count: number }[]
  indent?: boolean
  bordered?: boolean
  md?: MdOptions
}): React.JSX.Element {
  return (
    <div style={{ display: 'flex', gap: 10, padding: `${bordered ? 12 : 8}px 14px 8px ${indent ? 32 : 14}px`, borderTop: bordered ? '1px solid var(--bd-1)' : 'none' }}>
      <Avatar name={author} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minHeight: 20 }}>
          <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{author}</span>
          {verb ? <span style={{ font: '12.5px var(--font-ui)' }}>{verb}</span> : null}
          <span style={{ font: '11px var(--font-ui)', color: 'var(--t5)' }}>{timeAgo(at)} ago</span>
          <span style={{ flex: 1 }} />
          {actions}
        </div>
        {body.trim() ? <Markdown text={body} options={md} style={{ fontSize: 12.5 }} /> : null}
        {reactions?.length ? (
          <div style={{ display: 'flex', gap: 5, marginTop: 2 }}>
            {reactions.map((r) => (
              <span key={r.emoji} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 22, padding: '0 8px', borderRadius: 11, border: '1px solid var(--bd-3)', font: '11.5px var(--font-ui)', color: 'var(--t2)' }}>
                {r.emoji} {r.count}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function CommentInput({ value, onChange, placeholder, autoFocus, onSubmit, rows = 2 }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean; onSubmit?: () => void; rows?: number }): React.JSX.Element {
  return (
    <textarea
      autoFocus={autoFocus}
      value={value}
      rows={Math.min(10, Math.max(rows, value.split('\n').length))}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onSubmit) {
          e.preventDefault()
          onSubmit()
        }
      }}
      placeholder={placeholder}
      style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', background: 'var(--bg-app)', color: 'var(--t1)', border: '1px solid var(--bd-3)', borderRadius: 7, padding: '7px 9px', font: '12.5px/1.5 var(--font-ui)', outline: 'none' }}
    />
  )
}
