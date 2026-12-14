import { useEffect, useState } from 'react'
import type { Terminal } from '@xterm/xterm'

/**
 * What a terminal shows right now, as text lines - read from its xterm (each open terminal registers
 * itself). The conversation view uses its agent's: what it's doing this moment (the spinner's line, the
 * text it's writing) and the menus it opens in its terminal (/model and the like) - neither is in its log.
 */

const screens = new Map<string, Terminal>()
const listeners = new Map<string, Set<() => void>>()

function fire(id: string): void {
  listeners.get(id)?.forEach((f) => f())
}

/** A terminal's xterm, while it's open; returns the unregister. */
export function registerScreen(id: string, term: Terminal): () => void {
  screens.set(id, term)
  const d = term.onWriteParsed(() => fire(id))
  fire(id)
  return () => {
    d.dispose()
    if (screens.get(id) === term) screens.delete(id)
    fire(id)
  }
}

/** The lines on screen (a long line the terminal wrapped, one line again); null: not open. */
export function screenLines(id: string): string[] | null {
  const term = screens.get(id)
  if (!term) return null
  const buf = term.buffer.active
  const out: string[] = []
  // (Its bottom page - where it's writing - not wherever its terminal was scrolled to.)
  for (let i = buf.baseY; i < buf.baseY + term.rows; i++) {
    const line = buf.getLine(i)
    const text = line?.translateToString(true) ?? ''
    if (line?.isWrapped && out.length) out[out.length - 1] += text
    else out.push(text)
  }
  while (out.length && !out[out.length - 1].trim()) out.pop()
  return out
}

/** A terminal's lines on screen, kept current (at most every 150ms) while `on`. */
export function useScreen(id: string, on = true): string[] | null {
  const [lines, setLines] = useState<string[] | null>(null)
  useEffect(() => {
    if (!on) {
      setLines(null)
      return
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    const read = (): void => {
      timer = null
      const next = screenLines(id)
      setLines((cur) => (cur && next && cur.length === next.length && cur.every((l, i) => l === next[i]) ? cur : next))
    }
    const f = (): void => {
      if (!timer) timer = setTimeout(read, 150)
    }
    let set = listeners.get(id)
    if (!set) listeners.set(id, (set = new Set()))
    set.add(f)
    read()
    return () => {
      set.delete(f)
      if (timer) clearTimeout(timer)
    }
  }, [id, on])
  return lines
}

// ── What Claude Code's screen says ──────────────────────────────────

const BOX = /[│┃╭╮╰╯─━┌┐└┘├┤]/g
const clean = (l: string): string => l.replace(BOX, ' ').replace(/\s+$/, '')

/** Its spinner's line: "✻ Pondering… (12s · ↓ 1.2k tokens · esc to interrupt)". */
const SPINNER = /^\s*[·✢✳✶✻✽*∗✦]?\s*([A-Z][\w' -]{1,40}…)\s*(?:\((.*)\))?\s*$/
/** A message or a tool call starts with a bullet. */
const BULLET = /^\s*[⏺●]\s/
/** Your message, as it shows in its history. */
const USER_LINE = /^\s*>\s+\S/

/** What it said back to a slash command, under it on its screen ("⎿  Set effort level to max"); null: nothing yet. */
export function commandReplyIn(lines: string[], cmd: string): string | null {
  const tail = lines.slice(-60)
  for (let i = tail.length - 1; i >= 0; i--) {
    if (!USER_LINE.test(tail[i]) || tail[i].replace(/^\s*>\s+/, '').trim() !== cmd.trim()) continue
    const reply = tail[i + 1]?.match(/^\s*⎿\s+(.+?)\s*$/)
    return reply ? reply[1] : null
  }
  return null
}

export interface LiveWork {
  /** "Pondering…" */
  verb: string
  /** "12s · ↓ 1.2k tokens" (no "esc to interrupt"). */
  meta: string
  /** What it's writing (or doing) right now: the lines since its last bullet. */
  text: string[]
}

/** What the agent is doing this moment, from its screen (null: no spinner on it). */
export function liveWorkIn(lines: string[]): LiveWork | null {
  const tail = lines.slice(-40)
  let at = -1
  for (let i = tail.length - 1; i >= 0; i--) {
    const m = SPINNER.exec(tail[i])
    if (m && (/esc to interrupt|tokens|\d+s\b/i.test(m[2] ?? '') || /^\s*[·✢✳✶✻✽*∗✦]/.test(tail[i]))) {
      at = i
      break
    }
  }
  if (at < 0) return null
  const m = SPINNER.exec(tail[at])!
  const meta = (m[2] ?? '')
    .split('·')
    .map((s) => s.trim())
    .filter((s) => s && !/esc to interrupt|ctrl\+/i.test(s))
    .join(' · ')
  // Back to its last bullet - not past your message ("> …"): above that is what it said before.
  let from = at - 1
  while (from >= 0 && !BULLET.test(tail[from]) && !USER_LINE.test(tail[from])) from--
  if (from >= 0 && USER_LINE.test(tail[from])) from = -1
  const text = from >= 0 ? tail.slice(from, at).map(clean) : []
  text[0] = text[0]?.replace(BULLET, '') ?? ''
  while (text.length && !text[text.length - 1].trim()) text.pop()
  return { verb: m[1], meta, text: text.filter((l, i) => l.trim() || i > 0) }
}

export interface ScreenMenu {
  /** What it asks ("Select model"), when it says. */
  title: string | null
  /** Its numbered choices (none: a menu Switchyard can't read - the terminal has it). */
  options: { n: number; label: string; desc: string; current: boolean }[]
  /** Where its cursor is (an index into options). */
  at: number
}

const OPTION = /^\s*(❯|>)?\s*(\d{1,2})\.\s+(.+?)\s*$/
const FOOTER = /enter to (confirm|select|continue|choose)|esc to (cancel|exit|go back|close)|↑\s*\/?\s*↓|to navigate/i

/** A menu it shows at the bottom of its screen, waiting for a choice (null: none). */
export function menuIn(lines: string[]): ScreenMenu | null {
  const tail = lines.slice(-24).map(clean)
  const footer = tail.findLastIndex((l) => FOOTER.test(l))
  const cursor = tail.findLastIndex((l) => /^\s*❯\s*\d{1,2}\.\s/.test(l))
  if (footer < 0 && cursor < 0) return null
  // The numbered run around its cursor (or above its footer).
  const end = cursor >= 0 ? cursor : footer
  let first = end
  for (let i = end; i >= 0; i--) {
    if (OPTION.test(tail[i])) first = i
    else if (tail[i].trim() && !/^\s{3,}\S/.test(tail[i])) break
  }
  const options: ScreenMenu['options'] = []
  let at = 0
  for (let i = first; i < tail.length; i++) {
    const m = OPTION.exec(tail[i])
    if (!m) continue
    if (options.length && Number(m[2]) !== options[options.length - 1].n + 1) break
    if (m[1] === '❯') at = options.length
    // (Its columns - "Sonnet      Sonnet 5.5 · Best for everyday tasks": the name, then the rest.)
    const [label, ...rest] = m[3]
      .replace(/\s*✔\s*/g, '  ')
      .trim()
      .split(/\s{2,}|\s+·\s+/)
    options.push({ n: Number(m[2]), label, desc: rest.join(' · '), current: /✔/.test(m[3]) })
  }
  const above = tail.slice(Math.max(0, first - 4), first).map((l) => l.trim()).filter(Boolean)
  const title = options.length ? (above.find((l) => !OPTION.test(l) && !l.startsWith('>')) ?? null) : null
  return { title: title ? title.slice(0, 160) : null, options: OPTION.test(tail[first] ?? '') ? options : [], at }
}

// (A slash command just went to a task's agent: a menu it opens is that command's.)
const slashAt = new Map<string, number>()
export function noteSlash(taskId: string): void {
  slashAt.set(taskId, Date.now())
}
export function slashedLately(taskId: string, ms = 8000): boolean {
  return Date.now() - (slashAt.get(taskId) ?? 0) < ms
}
