import { IMAGES_NOTE, PLAN_ASK } from './sentPhrases'

/**
 * A message you sent, split back into what you typed and what the message box added to it (lib/composer's
 * messageOf): the files, tasks, pieces of code and quotes you attached, "Plan first", the images - so the
 * conversation shows them as you saw them in the box, not as the long text the agent got.
 */

export type SentPart =
  | { kind: 'file'; label: string; text: string }
  | { kind: 'task'; label: string; text: string }
  | { kind: 'snippet'; label: string; text: string }
  | { kind: 'quote'; label: string; text: string }

export interface SentMessage {
  /** What you typed. */
  text: string
  parts: SentPart[]
  plan: boolean
  images: string[]
}

const TASK = /^For reference - task (\S+) \("(.*)"\)/
const FILE = /^@\S+$/

export function splitSent(message: string): SentMessage {
  let s = message.replace(/\r\n/g, '\n').trimEnd()
  let images: string[] = []
  // Its images: the last paragraph (or, from a description, the end of its last line).
  const img = s.lastIndexOf(IMAGES_NOTE)
  if (img >= 0 && !s.slice(img).includes('\n') && (img === 0 || s[img - 1] === '\n' || s[img - 1] === ' ')) {
    images = s
      .slice(img + IMAGES_NOTE.length)
      .split(', ')
      .map((x) => x.trim())
      .filter(Boolean)
    s = s.slice(0, img).trimEnd()
  }
  let plan = false
  if (s.endsWith(PLAN_ASK)) {
    plan = true
    s = s.slice(0, -PLAN_ASK.length).trimEnd()
  }
  // What was attached, from the end: each its own paragraph.
  const parts: SentPart[] = []
  for (;;) {
    const cut = s.lastIndexOf('\n\n')
    const last = cut < 0 ? s : s.slice(cut + 2)
    if (s.endsWith('```')) {
      // A piece of code: back to its opening fence.
      const open = s.lastIndexOf('\n\n```', s.length - 4)
      const from = open >= 0 ? open + 2 : s.startsWith('```') ? 0 : -1
      if (from < 0 || from === s.length - 3) break
      const block = s.slice(from)
      const lang = block.slice(3, block.indexOf('\n')).trim()
      const n = block.split('\n').length - 2
      parts.unshift({ kind: 'snippet', label: `${lang || 'code'} · ${n} line${n === 1 ? '' : 's'}`, text: block })
      s = s.slice(0, Math.max(0, from - 2)).trimEnd()
      continue
    }
    if (!last || cut < 0) {
      // (The whole message is one paragraph: what you typed - unless it's only an attachment.)
      if (last && (TASK.test(last) || (FILE.test(last) && !last.includes('\n')))) {
        parts.unshift(partOf(last))
        s = ''
      }
      break
    }
    if (last.split('\n').every((l) => l.startsWith('>'))) {
      parts.unshift({ kind: 'quote', label: last.replace(/^>\s?/gm, '').replace(/\s+/g, ' ').slice(0, 60), text: last })
    } else if (TASK.test(last) || (FILE.test(last) && !last.includes('\n'))) parts.unshift(partOf(last))
    else break
    s = s.slice(0, cut).trimEnd()
  }
  return { text: s.trim(), parts, plan, images }
}

function partOf(p: string): SentPart {
  const t = TASK.exec(p)
  if (t) return { kind: 'task', label: `${t[1]} · ${t[2]}`, text: p }
  return { kind: 'file', label: p.slice(1).split('/').pop() ?? p, text: p }
}
