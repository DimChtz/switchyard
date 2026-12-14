import type { ConvItem, Conversation, FileDiff, Project, Task } from '@shared/types'
import { localImages } from '@shared/mdImages'
import { AGENTS } from '@shared/constants'
import { baseOf } from './stack'

/**
 * A task as one web page to send someone: what was asked (and how it's checked), how the agent went
 * about it (the conversation, tool calls folded), and the change it made (the diff) - a single HTML file
 * with its pictures inside, that opens in any browser, light or dark.
 */

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Markdown, enough of it: code blocks, headings, lists, quotes, bold, italics, code, links and images. */
export function mdToHtml(md: string, images: Map<string, string> = new Map()): string {
  const out: string[] = []
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  let list: 'ul' | 'ol' | null = null
  let para: string[] = []
  const flushPara = (): void => {
    if (para.length) out.push(`<p>${inline(para.join('\n'), images)}</p>`)
    para = []
  }
  const closeList = (): void => {
    if (list) out.push(`</${list}>`)
    list = null
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fence = /^\s*(```|~~~)\s*([\w+-]*)/.exec(line)
    if (fence) {
      flushPara()
      closeList()
      const body: string[] = []
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i])
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`)
      continue
    }
    // A table: a row of cells, a |---|---| line under it, and its rows.
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      flushPara()
      closeList()
      const cells = (l: string): string[] => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      const head = cells(line)
      const rows: string[][] = []
      i++
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1])) rows.push(cells(lines[++i]))
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, images)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, images)}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (h) {
      flushPara()
      closeList()
      const n = Math.min(6, h[1].length + 2)
      out.push(`<h${n}>${inline(h[2], images)}</h${n}>`)
    } else if (li) {
      flushPara()
      const kind = /\d/.test(li[1]) ? 'ol' : 'ul'
      if (list !== kind) {
        closeList()
        out.push(`<${kind}>`)
        list = kind
      }
      const box = /^\[( |x|X)\]\s+(.*)$/.exec(li[2])
      out.push(box ? `<li class="task">${box[1].trim() ? '☑' : '☐'} ${inline(box[2], images)}</li>` : `<li>${inline(li[2], images)}</li>`)
    } else if (/^\s*>\s?/.test(line)) {
      flushPara()
      closeList()
      out.push(`<blockquote>${inline(line.replace(/^\s*>\s?/, ''), images)}</blockquote>`)
    } else if (!line.trim()) {
      flushPara()
      closeList()
    } else {
      closeList()
      para.push(line)
    }
  }
  flushPara()
  closeList()
  return out.join('\n')
}

function inline(s: string, images: Map<string, string>): string {
  // Code first (nothing inside it is Markdown), then the rest of the line.
  return s
    .split(/(`[^`]+`)/)
    .map((part, k) => {
      if (k % 2) return `<code>${esc(part.slice(1, -1))}</code>`
      return esc(part)
        .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, src: string) => {
          const data = images.get(decodeURI(src.replace(/&amp;/g, '&')))
          return data ? `<img src="${data}" alt="${alt}">` : /^https?:/.test(src) ? `<img src="${src}" alt="${alt}">` : `<span class="muted">[image: ${alt || 'picture'}]</span>`
        })
        .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
        .replace(/\n/g, '<br>')
    })
    .join('')
}

function when(t: number | null | undefined): string {
  return t ? new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
}

function convHtml(items: ConvItem[], agent: string, images: Map<string, string>): string {
  const out: string[] = []
  let tools: string[] = []
  const flush = (): void => {
    if (tools.length) out.push(`<div class="tools">${tools.join('')}</div>`)
    tools = []
  }
  for (const it of items) {
    if (it.kind === 'tool') {
      const head = `<span class="glyph">${it.status === 'error' ? '✕' : '›'}</span> ${esc(it.what)}${it.added || it.removed ? ` <span class="add">+${it.added}</span> <span class="del">−${it.removed}</span>` : ''}`
      const body = it.diff ? diffBlock(it.diff.split('\n')) : it.output ? `<pre>${esc(it.output)}</pre>` : it.command ? `<pre>${esc(it.command)}</pre>` : ''
      tools.push(body ? `<details class="tool${it.status === 'error' ? ' err' : ''}"><summary>${head}</summary>${it.command && body.indexOf(esc(it.command)) < 0 ? `<pre class="cmd">$ ${esc(it.command)}</pre>` : ''}${body}</details>` : `<div class="tool">${head}</div>`)
      continue
    }
    flush()
    if (it.kind === 'user') out.push(`<div class="msg you"><div class="who">You · ${esc(when(it.at))}</div><div class="bubble">${esc(it.text).replace(/\n/g, '<br>')}${it.images ? ` <span class="muted">· ${it.images} image${it.images > 1 ? 's' : ''}</span>` : ''}</div></div>`)
    else if (it.kind === 'assistant') out.push(`<div class="msg agent"><div class="who">${esc(agent)}</div>${mdToHtml(it.text, images)}</div>`)
    else if (it.kind === 'plan') out.push(`<div class="card"><div class="kicker">Plan · ${esc(when(it.at))}</div>${mdToHtml(it.text, images)}</div>`)
    else if (it.kind === 'todos') out.push(`<div class="card todos">${it.todos.map((t) => `<div class="todo ${t.status}">${t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '◐' : '☐'} ${esc(t.text)}</div>`).join('')}</div>`)
    else if (it.kind === 'compact') out.push(`<div class="sep">context compacted</div>`)
    else if (it.kind === 'command') out.push(`<div class="sep">${esc(it.text)}${it.output ? ` · ${esc(it.output)}` : ''}</div>`)
    else if (it.kind === 'thinking') out.push(`<details class="tool"><summary>Thinking</summary><pre>${esc(it.text)}</pre></details>`)
    else if (it.kind === 'note') out.push(`<div class="sep">${it.tone === 'error' ? '⚠ ' : ''}${esc(it.text)}</div>`)
  }
  flush()
  return out.join('\n')
}

function diffBlock(lines: string[]): string {
  return `<pre class="diff">${lines.map((l) => `<span class="${l.startsWith('+') ? 'a' : l.startsWith('-') ? 'd' : l.startsWith('@') ? 'h' : ''}">${esc(l)}</span>`).join('\n')}</pre>`
}

const MAX_LINES = 600

function filesHtml(files: FileDiff[]): string {
  if (!files.length) return '<p class="muted">No changes against its base branch.</p>'
  return files
    .map((f) => {
      const lines = f.lines.slice(0, MAX_LINES).map((l) => (l.kind === '@' ? l.text : `${l.kind}${l.text}`))
      const cut = f.lines.length > MAX_LINES || f.truncated
      return `<details class="file"${files.length <= 6 ? ' open' : ''}><summary><span class="st ${f.status}">${f.status === 'added' ? 'A' : f.status === 'deleted' ? 'D' : 'M'}</span> ${esc(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)} <span class="add">+${f.added}</span> <span class="del">−${f.deleted}</span></summary>${f.binary ? '<p class="muted">Binary file.</p>' : diffBlock(lines)}${cut ? '<p class="muted">… the rest of this file’s diff is left out.</p>' : ''}</details>`
    })
    .join('\n')
}

const CSS = `
:root{color-scheme:light dark;--bg:#fff;--panel:#f6f7f9;--bd:#e3e5e9;--t1:#1b1d22;--t2:#40444c;--t3:#6b7078;--blue:#2f6fdb;--green:#1f8a4c;--red:#c9372c;--amber:#b7791f}
@media (prefers-color-scheme:dark){:root{--bg:#141518;--panel:#1c1e22;--bd:#2c2f35;--t1:#e9eaec;--t2:#c3c6cc;--t3:#8b9099;--blue:#6ea0ff;--green:#4cc38a;--red:#ff6b61;--amber:#e5b453}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--t1);font:14px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 24px 80px}
code,pre{font:12.5px/1.5 ui-monospace,"Cascadia Code",Menlo,Consolas,monospace}
p code,li code{background:var(--panel);border:1px solid var(--bd);border-radius:4px;padding:0 4px}
pre{background:var(--panel);border:1px solid var(--bd);border-radius:8px;padding:10px 12px;overflow:auto;white-space:pre-wrap;word-break:break-word;margin:8px 0}
a{color:var(--blue)}img{max-width:100%;border-radius:8px;border:1px solid var(--bd)}
.kicker{font:500 11px/1 ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--t3);margin-bottom:8px}
h1{font-size:26px;line-height:1.25;margin:4px 0 10px;letter-spacing:-.01em}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--t3);margin:44px 0 14px;padding-bottom:8px;border-bottom:1px solid var(--bd)}
h3,h4,h5,h6{margin:18px 0 6px}
.meta{display:flex;flex-wrap:wrap;gap:6px 16px;color:var(--t3);font-size:13px}.meta b{color:var(--t2);font-weight:500}
.muted{color:var(--t3)}.add{color:var(--green)}.del{color:var(--red)}
.crit{display:flex;gap:10px;padding:8px 0;border-top:1px solid var(--bd)}.crit:first-child{border-top:none}.crit .s{flex:none;width:18px}.crit .passed{color:var(--green)}.crit .failed{color:var(--red)}
.crit img{max-width:320px;display:block;margin-top:6px}
.msg{margin:18px 0}.who{font-size:12px;color:var(--t3);margin-bottom:4px}
.you{display:flex;flex-direction:column;align-items:flex-end}.you .bubble{max-width:85%;background:var(--panel);border:1px solid var(--bd);border-radius:12px;padding:8px 12px}
.tools{border-left:2px solid var(--bd);padding-left:12px;margin:10px 0}
.tool{font:12.5px/1.7 ui-monospace,monospace;color:var(--t2)}.tool summary{cursor:pointer;list-style:none}.tool summary::-webkit-details-marker{display:none}
.tool.err{color:var(--red)}.glyph{color:var(--t3)}
.card{border:1px solid var(--bd);border-radius:10px;padding:12px 14px;margin:14px 0;background:var(--panel)}
.todo{font-size:13px}.todo.completed{color:var(--t3);text-decoration:line-through}
.sep{text-align:center;color:var(--t3);font-size:12px;margin:20px 0}
.file{border:1px solid var(--bd);border-radius:10px;margin:10px 0;overflow:hidden}
.file summary{cursor:pointer;padding:8px 12px;background:var(--panel);font:12.5px ui-monospace,monospace}
.file pre{margin:0;border:none;border-radius:0}
.st{display:inline-block;width:16px;font-weight:600}.st.added{color:var(--green)}.st.deleted{color:var(--red)}.st.modified{color:var(--amber)}
.diff .a{color:var(--green)}.diff .d{color:var(--red)}.diff .h{color:var(--blue)}
blockquote{margin:8px 0;padding-left:12px;border-left:3px solid var(--bd);color:var(--t2)}
li.task{list-style:none;margin-left:-18px}
table{border-collapse:collapse;margin:10px 0;font-size:13px}th,td{border:1px solid var(--bd);padding:5px 10px;text-align:left}th{background:var(--panel);font-weight:600}
footer{margin-top:56px;color:var(--t3);font-size:12px;text-align:center}
`

/** The task's page (its conversation and diff read now). */
export async function buildTaskPage(task: Task, project: Project): Promise<string> {
  const agent = AGENTS.find((a) => a.kind === task.agentKind)?.name ?? 'The agent'
  const [conv, files] = await Promise.all([
    window.api.agents.conversation(task.id).catch((): Conversation | null => null),
    task.worktreePath ? window.api.git.diffFiles(task.worktreePath, baseOf(task, project), 'branch').catch((): FileDiff[] => []) : Promise.resolve<FileDiff[]>([])
  ])
  // The description's own pictures, inside the page.
  const images = new Map<string, string>()
  for (const p of localImages(task.desc ?? '')) {
    const data = await window.api.notes.image(p).catch(() => null)
    if (data) images.set(p, data)
  }
  const criteria = task.criteria ?? []
  const evidence = new Map<string, string>()
  for (const c of criteria) if (c.image) {
    const data = await window.api.evidenceImage(c.image).catch(() => null)
    if (data) evidence.set(c.id, data)
  }
  const added = files.reduce((n, f) => n + f.added, 0)
  const removed = files.reduce((n, f) => n + f.deleted, 0)
  const meta = [
    `<span><b>${esc(project.name)}</b></span>`,
    task.agentKind ? `<span>${esc(agent)}${task.model ? ` · ${esc(task.model)}` : ''}</span>` : '',
    task.branch ? `<span>branch <code>${esc(task.branch)}</code></span>` : '',
    task.pr?.url ? `<span><a href="${esc(task.pr.url)}">Pull request${task.pr.number ? ` #${task.pr.number}` : ''}</a>${task.pr.state ? ` · ${esc(task.pr.state.toLowerCase())}` : ''}</span>` : '',
    files.length ? `<span>${files.length} file${files.length > 1 ? 's' : ''} <span class="add">+${added}</span> <span class="del">−${removed}</span></span>` : '',
    `<span>started ${esc(when(task.startedAt ?? task.createdAt))}</span>`
  ].filter(Boolean)

  const body = [
    `<div class="kicker">${esc(task.key)}</div>`,
    `<h1>${esc(task.title)}</h1>`,
    `<div class="meta">${meta.join('')}</div>`,
    `<h2>What was asked</h2>`,
    task.desc?.trim() ? mdToHtml(task.desc, images) : '<p class="muted">No description - just the title.</p>',
    criteria.length
      ? `<div class="card"><div class="kicker">Done when</div>${criteria
          .map((c) => `<div class="crit"><span class="s ${c.status}">${c.status === 'passed' ? '✓' : c.status === 'failed' ? '✕' : '○'}</span><div>${esc(c.text)}${c.note ? `<div class="muted">${esc(c.note)}</div>` : ''}${evidence.get(c.id) ? `<img src="${evidence.get(c.id)}" alt="Evidence">` : ''}</div></div>`)
          .join('')}</div>`
      : '',
    `<h2>How it went</h2>`,
    conv?.items.length
      ? `${conv.total > conv.items.length ? `<p class="muted">${conv.total - conv.items.length} earlier entries are left out.</p>` : ''}${convHtml(conv.items, agent, images)}`
      : `<p class="muted">${task.agentKind === 'claude' || task.agentKind === 'codex' ? 'No conversation yet.' : `${esc(agent)}’s conversation can’t be read.`}</p>`,
    `<h2>The change</h2>`,
    filesHtml(files),
    `<footer>Shared from Switchyard · ${esc(when(Date.now()))}</footer>`
  ]
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(task.key)} · ${esc(task.title)}</title><style>${CSS}</style></head>
<body><main>
${body.join('\n')}
</main></body></html>
`
}

/** Saves the task's page where you pick; shows it in the folder (or opens it) after. */
export async function shareTaskPage(task: Task, project: Project | undefined, dispatch: (a: { type: 'TOAST'; text: string; action?: { label: string; run: () => void } }) => void): Promise<void> {
  if (!project) return
  try {
    const html = await buildTaskPage(task, project)
    const slug = task.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
    const path = await window.api.dialog.saveText(`${task.key}-${slug || 'task'}.html`, html, { name: 'Web page', extensions: ['html'] })
    if (path) dispatch({ type: 'TOAST', text: `Saved ${task.key}'s page - open it in a browser, or send the file.`, action: { label: 'Show', run: () => void window.api.sys.showItem(path) } })
  } catch (err) {
    dispatch({ type: 'TOAST', text: `Could not make the page: ${err instanceof Error ? err.message : String(err)}` })
  }
}
