import React from 'react'
import { Tooltip } from '../components/ui'
import { shellCommands } from './shellCommands'

/**
 * A small Markdown renderer for agents' messages and plans: headings, paragraphs, lists (and task
 * lists), quotes, code blocks, tables, rules; inline code, bold, italic, strikethrough and links. It
 * builds React elements - never HTML - so nothing in the text can run.
 */

export interface MdOptions {
  /** A link was clicked (its href). */
  onLink?: (href: string, e: React.MouseEvent) => void
  /** Inline code that looks like a file path was clicked. */
  onPath?: (path: string, line: number | null) => void
  /** A preview for a link or a path, shown on hover. */
  peek?: (what: { href: string } | { path: string; line: number | null }) => React.ReactNode
  /** A shell block's "Run": in a new terminal (its commands, as written). */
  onRunCode?: (code: string) => void
  /** A code block's "Add to message": into the message being written. */
  onUseCode?: (code: string, lang: string) => void
}

/** A code block, with Copy (and, where the reader can, Run in a terminal and Add to message) on hover. */
function CodeBlock({ code, lang, options: o }: { code: string; lang: string; options: MdOptions }): React.JSX.Element {
  const [copied, setCopied] = React.useState(false)
  const run = o.onRunCode ? shellCommands(code, lang) : null
  return (
    <div className="md-codeblock">
      <pre className="md-pre" data-lang={lang || undefined}>
        <code>{code}</code>
      </pre>
      <div className="md-codebar">
        {run ? (
          <button type="button" className="md-codebtn" title={`Run in a new terminal:\n${run}`} onClick={() => o.onRunCode!(run)}>
            ▶ Run
          </button>
        ) : null}
        {o.onUseCode ? (
          <button type="button" className="md-codebtn" title="Add it to the message you're writing" onClick={() => o.onUseCode!(code, lang)}>
            Add to message
          </button>
        ) : null}
        <button
          type="button"
          className={`md-codebtn${copied ? ' done' : ''}`}
          title="Copy the code"
          onClick={() => {
            window.api.sys.copy(code)
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          }}
        >
          {copied ? '✓ Copied' : 'Copy'}
        </button>
      </div>
    </div>
  )
}

function peeked(o: MdOptions, what: { href: string } | { path: string; line: number | null }, el: React.ReactElement<React.HTMLAttributes<HTMLElement>>): React.ReactElement {
  const content = o.peek?.(what)
  return content ? (
    <Tooltip key={el.key} content={content} maxWidth={560}>
      {el}
    </Tooltip>
  ) : (
    el
  )
}

const PATHISH = /^(?:\.{0,2}[\\/])?(?:[\w@.-]+[\\/])*[\w@.-]+\.[a-z0-9]{1,8}(?::(\d+))?(?::\d+)?$/i

function inline(text: string, o: MdOptions, key = ''): React.ReactNode[] {
  const out: React.ReactNode[] = []
  // code | link | bold | italic | strike | bare url
  const re = /(`+)([^`]+?)\1|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*([^*]+)\*\*|__([^_]+)__|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<![\w_])_([^_\n]+)_(?![\w_])|~~([^~]+)~~|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${key}i${i++}`
    if (m[2] !== undefined) {
      const code = m[2]
      const pm = o.onPath ? code.trim().match(PATHISH) : null
      const path = code.trim().replace(/(:\d+)+$/, '')
      const line = pm?.[1] ? Number(pm[1]) : null
      out.push(
        pm ? (
          peeked(
            o,
            { path, line },
            <code key={k} className="md-code md-path" onClick={() => o.onPath!(path, line)}>
              {code}
            </code>
          )
        ) : (
          <code key={k} className="md-code">
            {code}
          </code>
        )
      )
    } else if (m[3] !== undefined) {
      const href = m[4]
      out.push(
        peeked(
          o,
          { href },
          <a key={k} href={href} onClick={(e) => (e.preventDefault(), o.onLink?.(href, e))}>
            {inline(m[3], o, k)}
          </a>
        )
      )
    } else if (m[5] !== undefined || m[6] !== undefined) out.push(<strong key={k}>{inline(m[5] ?? m[6], o, k)}</strong>)
    else if (m[7] !== undefined || m[8] !== undefined) out.push(<em key={k}>{inline(m[7] ?? m[8], o, k)}</em>)
    else if (m[9] !== undefined) out.push(<s key={k}>{inline(m[9], o, k)}</s>)
    else if (m[10] !== undefined) {
      const href = m[10]
      out.push(
        peeked(
          o,
          { href },
          <a key={k} href={href} onClick={(e) => (e.preventDefault(), o.onLink?.(href, e))}>
            {href}
          </a>
        )
      )
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const isTableSep = (l: string): boolean => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l)
const cells = (l: string): string[] => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

export function Markdown({ text, options = {}, style }: { text: string; options?: MdOptions; style?: React.CSSProperties }): React.JSX.Element {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: React.ReactNode[] = []
  let i = 0
  let b = 0
  const o = options
  while (i < lines.length) {
    const line = lines[i]
    const key = `b${b++}`
    // Code block.
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++])
      i++
      blocks.push(<CodeBlock key={key} code={body.join('\n')} lang={fence[2] ?? ''} options={o} />)
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      const level = Math.min(h[1].length, 4)
      blocks.push(React.createElement(`h${level}`, { key, className: 'md-h' }, inline(h[2].replace(/\s+#+\s*$/, ''), o, key)))
      i++
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={key} className="md-hr" />)
      i++
      continue
    }
    // Table.
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]))
      blocks.push(
        <div key={key} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {head.map((c, j) => (
                  <th key={j}>{inline(c, o, `${key}h${j}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, j) => (
                    <td key={j}>{inline(c, o, `${key}r${ri}c${j}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push(
        <blockquote key={key} className="md-quote">
          <Markdown text={body.join('\n')} options={o} />
        </blockquote>
      )
      continue
    }
    // List (one level of nesting, by indentation).
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
    if (li) {
      const ordered = /\d/.test(li[2])
      const items: { text: string; sub: string[] }[] = []
      const base = li[1].length
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
        if (m && m[1].length <= base + 1) {
          items.push({ text: m[3], sub: [] })
          i++
        } else if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) {
          items[items.length - 1].sub.push(lines[i].replace(new RegExp(`^\\s{0,${base + 4}}`), ''))
          i++
        } else break
      }
      const Tag = ordered ? 'ol' : 'ul'
      blocks.push(
        <Tag key={key} className="md-list">
          {items.map((it, j) => {
            const task = it.text.match(/^\[([ xX])\]\s+(.*)$/)
            return (
              <li key={j} className={task ? 'md-task' : undefined}>
                {task ? <span className={`md-check${task[1] !== ' ' ? ' on' : ''}`}>{task[1] !== ' ' ? '✓' : ''}</span> : null}
                {inline(task ? task[2] : it.text, o, `${key}l${j}`)}
                {it.sub.length ? <Markdown text={it.sub.join('\n')} options={o} /> : null}
              </li>
            )
          })}
        </Tag>
      )
      continue
    }
    // Paragraph: until a blank line or another block.
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*(```|~~~)|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) para.push(lines[i++])
    if (!para.length) para.push(lines[i++])
    blocks.push(
      <p key={key} className="md-p">
        {para.flatMap((l, j) => (j ? [<br key={`br${j}`} />, ...inline(l, o, `${key}p${j}`)] : inline(l, o, `${key}p${j}`)))}
      </p>
    )
  }
  return (
    <div className="md" style={style}>
      {blocks}
    </div>
  )
}
