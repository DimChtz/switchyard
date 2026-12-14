import type { ConvItem } from '@shared/types'

/**
 * A conversation as Markdown - to copy or save: your messages and its answers in full, its plans, to-do
 * lists and thinking; each tool call on a line (with its command), not its output.
 */
export function convToMarkdown(items: ConvItem[], agent: string, title: string): string {
  const when = (at: number): string => (at ? new Date(at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
  const out: string[] = [`# ${title}`, '']
  let inTools = false
  for (const it of items) {
    if (it.kind === 'tool') {
      if (!inTools) out.push('')
      inTools = true
      const change = it.added || it.removed ? ` (+${it.added} −${it.removed})` : ''
      const cmd = it.command && !it.what.includes(it.command) ? ` - \`${it.command.replace(/`/g, "'")}\`` : ''
      out.push(`- ${it.status === 'error' ? '✕ ' : ''}${it.what}${change}${cmd}`)
      continue
    }
    if (inTools) out.push('')
    inTools = false
    switch (it.kind) {
      case 'user':
        out.push(`## You · ${when(it.at)}`, '', it.text + (it.images ? `\n\n_${it.images} image${it.images > 1 ? 's' : ''}_` : ''), '')
        break
      case 'assistant':
        out.push(`## ${agent}${it.at ? ` · ${when(it.at)}` : ''}`, '', it.text, '')
        break
      case 'thinking':
        out.push('<details><summary>Thinking</summary>', '', it.text, '', '</details>', '')
        break
      case 'plan':
        out.push(`### Plan · ${when(it.at)}`, '', it.text, '')
        break
      case 'todos':
        out.push(...it.todos.map((t) => `- [${t.status === 'completed' ? 'x' : ' '}] ${t.text}${t.status === 'in_progress' ? ' _(in progress)_' : ''}`), '')
        break
      case 'command':
        out.push(`> \`${it.text}\`${it.output ? ` - ${it.output}` : ''}`, '')
        break
      case 'compact':
        out.push('---', '', `_Context compacted · ${when(it.at)}_`, '')
        break
      case 'note':
        out.push(`> ${it.tone === 'error' ? '⚠ ' : ''}${it.text}`, '')
        break
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}
