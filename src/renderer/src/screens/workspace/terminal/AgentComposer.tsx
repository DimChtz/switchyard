import React, { useEffect, useMemo, useRef, useState } from 'react'
import { XIcon } from '../../../components/ui'
import { Chevron } from '../../../components/ui'
import { Menu, type MenuAnchor, type MenuItem } from '../../../components/ui'
import { useHover } from '../../../lib/useHover'
import { useAgentInsight, contextShare, CONTEXT_WARN, tokens } from '../../../lib/agentInsight'
import { compactNow } from '../../../lib/agentSessions'
import { agentSessionId, canPlanFirst, canSetEffort, EFFORT_LEVELS, MODEL_INFO, MODEL_SUGGESTIONS } from '../../../lib/agentControl'
import { toggleVoice, useVoice } from '../../../lib/voice/voice'
import { voiceOptions } from '../../../components/VoiceInput'
import { useVoiceMode } from '../../../lib/voice/voiceMode'
import { Button } from '../../../components/ui'
import type { EffortLevel, PermMode, Task } from '@shared/types'
import { PERM_MODES, permLabel, setPermMode, usePermMode } from '../../../lib/permMode'
import { useAppSelector, useDispatch, useGetState } from '../../../store/AppStore'
import { addChips, draftOf, editQueued, history, isIdle, messageOf, sendOrQueue, setDraft, useDraft, useQueue, type Chip } from '../../../lib/composer'
import { agentShort } from '../../../lib/derive'
import { FILE_DRAG_TYPE, REF_DRAG_TYPE } from '../../../lib/dropPaths'
import { TASK_DRAG_TYPE } from '../../../lib/taskSplit'
import { matchPath } from '../../../lib/fuzzy'
import { taskRoot } from '../../../lib/multiRepo'
import { useFilesMaybe } from '../files/FilesContext'
import { relIn } from './ConversationView'


/** The agents' own slash commands (the ones worth offering). */
const SLASH: Record<string, [string, string][]> = {
  claude: [
    ['/compact', 'compact the conversation, keeping a summary'],
    ['/clear', 'start the conversation over'],
    ['/context', 'what fills its context window'],
    ['/cost', 'what this session cost'],
    ['/model', 'switch model'],
    ['/review', 'review the changes'],
    ['/rewind', 'go back to an earlier point'],
    ['/memory', 'edit its memory files'],
    ['/init', 'write a CLAUDE.md for the project'],
    ['/agents', 'manage subagents'],
    ['/mcp', 'MCP servers'],
    ['/permissions', 'what it may do without asking'],
    ['/todos', 'its to-do list'],
    ['/status', 'version, model, account'],
    ['/export', 'export the conversation']
  ],
  codex: [
    ['/compact', 'compact the conversation'],
    ['/new', 'start a new conversation'],
    ['/model', 'switch model'],
    ['/approvals', 'what it may do without asking'],
    ['/review', 'review the changes'],
    ['/diff', 'show the changes'],
    ['/undo', 'undo its last turn'],
    ['/status', 'session settings'],
    ['/init', 'write an AGENTS.md for the project']
  ]
}

type Suggest = { kind: 'file' | 'slash'; at: number; query: string }

const IMAGE = /\.(png|jpe?g|gif|webp)$/i

/** The task's chip for a dropped path (inside its folder: relative, as the agent's @mention). */
export function agentFileChip(task: Task, path: string): Omit<Chip, 'id'> {
  const rel = relIn(taskRoot(task), path) ?? path
  const name = rel.split(/[\\/]/).pop() ?? rel
  if (IMAGE.test(path)) return { kind: 'image', label: name, text: path }
  return { kind: 'file', label: name, text: task.agentKind === 'claude' && !/\s/.test(rel) ? `@${rel}` : rel }
}

/** Things dropped on the box (or on the agent's tab): files, a task, something from the app, text. True when it took them. */
export function dropOnAgent(task: Task, e: React.DragEvent | DragEvent, getTask: (id: string) => Task | undefined): boolean {
  const dt = e.dataTransfer
  if (!dt) return false
  const chips: Omit<Chip, 'id'>[] = []
  const ours = dt.getData(FILE_DRAG_TYPE)
  if (ours) {
    try {
      for (const p of JSON.parse(ours) as string[]) chips.push(agentFileChip(task, p))
    } catch {
      // (Not paths.)
    }
  }
  const taskId = dt.getData(TASK_DRAG_TYPE)
  if (taskId) {
    const t = getTask(taskId)
    if (t)
      chips.push({
        kind: 'task',
        label: `${t.key} · ${t.title}`,
        text: `For reference - task ${t.key} ("${t.title}")${t.worktreePath ? ` works in ${t.worktreePath}${t.branch ? ` on branch ${t.branch}` : ''}` : ''}. Look at what it did there before answering.`
      })
  }
  const ref = dt.getData(REF_DRAG_TYPE)
  if (ref) {
    try {
      const r = JSON.parse(ref) as { label: string; text: string }
      chips.push({ kind: 'ref', label: r.label, text: r.text })
    } catch {
      // (Not ours.)
    }
  }
  if (!ours && dt.files?.length) for (const f of [...dt.files]) chips.push(agentFileChip(task, window.api.fs.pathForFile(f)))
  if (!chips.length && !taskId) {
    const text = dt.getData('text/plain')
    if (text?.includes('\n')) chips.push({ kind: 'snippet', label: `${text.split('\n').length} lines`, text: `\`\`\`\n${text}\n\`\`\`` })
    else if (text?.trim()) return false
  }
  const real = chips.filter((c) => c.text)
  if (!real.length) return false
  e.preventDefault()
  addChips(task.id, real)
  return true
}

/**
 * The message box under the agent - always there. @ for a file, / for its commands, ↑ for what you sent
 * before; paste or drop images, files, a task, code. While the agent works, Enter queues the message
 * for when its turn ends (Ctrl+Enter sends it now).
 */
export function AgentComposer({ task }: { task: Task }): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const files = useFilesMaybe()
  const draft = useDraft(task.id)
  const queue = useQueue(task.id)
  const ref = useRef<HTMLTextAreaElement>(null)
  const [suggest, setSuggest] = useState<Suggest | null>(null)
  const [pick, setPick] = useState(0)
  const [hist, setHist] = useState<number | null>(null)
  const [over, setOver] = useState(false)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [focused, setFocused] = useState(false)
  const agent = agentShort(task.agentKind) || 'the agent'
  const busy = !isIdle(task)
  // Voice mode: talking with the agent, hands-free.
  const prefs = useAppSelector((s) => s.prefs)
  const [voiceOn, setVoiceOn] = useState(false)
  const vo = voiceOptions(prefs, dispatch)
  const voice = useVoiceMode(voiceOn, {
    taskId: task.id,
    model: vo.model,
    language: vo.language,
    get: () => getState().tasks.find((t) => t.id === task.id),
    send: (t) => {
      const cur = getState().tasks.find((x) => x.id === task.id)
      if (cur) sendOrQueue(cur, t, dispatch)
    },
    dispatch,
    stop: () => setVoiceOn(false),
    toast: (t) => dispatch({ type: 'TOAST', text: t, tone: 'error' })
  })
  const text = draft.text

  const setText = (t: string): void => setDraft(task.id, (d) => ({ ...d, text: t }))

  const options = useMemo((): { label: string; sub: string; insert: string }[] => {
    if (!suggest) return []
    if (suggest.kind === 'slash') {
      const own = (files?.entries ?? []).filter((e) => !e.isDir && /^\.claude\/commands\/.+\.md$/.test(e.path)).map((e) => [`/${e.path.slice(16, -3).replace(/\//g, ':')}`, 'project command'] as [string, string])
      return [...own, ...(SLASH[task.agentKind ?? ''] ?? [])].filter(([c]) => c.slice(1).toLowerCase().startsWith(suggest.query.toLowerCase())).slice(0, 8).map(([c, sub]) => ({ label: c, sub, insert: `${c} ` }))
    }
    const list = (files?.entries ?? []).filter((e) => !e.isDir && !e.ignored)
    const scored = list.flatMap((e) => {
      const m = matchPath(suggest.query, e.path)
      return m ? [{ e, s: m.score }] : []
    })
    scored.sort((a, b) => b.s - a.s || a.e.path.length - b.e.path.length)
    return scored.slice(0, 8).map(({ e }) => ({ label: e.path.split('/').pop() ?? e.path, sub: e.path, insert: `@${e.path} ` }))
  }, [suggest, files?.entries, task.agentKind])

  /** What the caret is in: "@que" or (at the start) "/com". */
  const look = (value: string, caret: number): void => {
    const before = value.slice(0, caret)
    const at = before.match(/(^|\s)@([^\s@]*)$/)
    const slash = before.match(/^\/([\w:-]*)$/)
    if (at) setSuggest({ kind: 'file', at: caret - at[2].length - 1, query: at[2] })
    else if (slash) setSuggest({ kind: 'slash', at: 0, query: slash[1] })
    else setSuggest(null)
    setPick(0)
  }

  const choose = (i: number): void => {
    const o = options[i]
    const el = ref.current
    if (!o || !suggest || !el) return
    const caret = el.selectionStart ?? text.length
    const next = text.slice(0, suggest.at) + o.insert + text.slice(caret)
    setText(next)
    setSuggest(null)
    const pos = suggest.at + o.insert.length
    setTimeout(() => {
      el.focus()
      el.setSelectionRange(pos, pos)
    }, 0)
  }

  const send = (force = false): void => {
    const msg = messageOf(draftOf(task.id))
    if (!msg.trim()) return
    sendOrQueue(task, msg, dispatch, force)
    setDraft(task.id, (d) => ({ text: '', chips: [], plan: d.plan }))
    setHist(null)
    setSuggest(null)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    e.stopPropagation()
    if (suggest && options.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        choose(pick)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setSuggest(null)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send(e.ctrlKey || e.metaKey)
      return
    }
    // ↑ at the start (or an empty box): what you sent before.
    const el = e.currentTarget
    if ((e.key === 'ArrowUp' && el.selectionStart === 0 && el.selectionEnd === 0) || (e.key === 'ArrowDown' && hist !== null && el.selectionStart === text.length)) {
      const h = history()
      if (!h.length) return
      e.preventDefault()
      const next = e.key === 'ArrowUp' ? Math.min((hist ?? -1) + 1, h.length - 1) : (hist ?? 0) - 1
      setHist(next < 0 ? null : next)
      setText(next < 0 ? '' : h[next])
      return
    }
    if (e.key === 'Escape') {
      el.blur()
      // (Back to the agent's terminal, when it shows.)
      document.querySelector<HTMLTextAreaElement>(`[data-ws-tab="agent"] .xterm-helper-textarea`)?.focus()
    }
  }

  const removeChip = (id: string): void => setDraft(task.id, (d) => ({ ...d, chips: d.chips.filter((c) => c.id !== id) }))
  const rows = Math.min(10, Math.max(1, text.split('\n').length))

  return (
    <div
      onDragOver={(e) => {
        const t = e.dataTransfer.types
        if (t.includes('Files') || t.includes(FILE_DRAG_TYPE) || t.includes(TASK_DRAG_TYPE) || t.includes(REF_DRAG_TYPE) || t.includes('text/plain')) {
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'copy'
          setOver(true)
        }
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        setOver(false)
        if (dropOnAgent(task, e, (id) => getState().tasks.find((t) => t.id === id))) e.stopPropagation()
      }}
      // (As wide as the conversation's column above it, and centered like it.)
      style={{ flex: 'none', padding: '6px 12px 12px', display: 'flex', flexDirection: 'column', gap: 6, position: 'relative', width: '100%', maxWidth: 760, margin: '0 auto', alignSelf: 'center', boxSizing: 'border-box' }}
    >
      {voiceOn ? <VoiceModeBar phase={voice.phase} level={voice.level} heard={voice.heard} agent={agent} onEnd={() => setVoiceOn(false)} /> : null}
      {queue.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {queue.map((q, i) => (
            <div key={q.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px 5px 10px', borderRadius: 8, border: '1px dashed var(--bd-4)', font: '12px var(--font-ui)', color: 'var(--t2)' }}>
              <span style={{ font: '10.5px var(--font-mono)', color: 'var(--c-amber)', flex: 'none' }}>{i === 0 ? `queued · sends when ${agent}'s turn ends` : 'then'}</span>
              {editing?.id === q.id ? (
                <input
                  autoFocus
                  value={editing.text}
                  onChange={(e) => setEditing({ id: q.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') {
                      editQueued(task.id, q.id, editing.text)
                      setEditing(null)
                    }
                    if (e.key === 'Escape') setEditing(null)
                  }}
                  onBlur={() => {
                    editQueued(task.id, q.id, editing.text)
                    setEditing(null)
                  }}
                  style={{ flex: 1, minWidth: 0, background: 'transparent', border: 'none', outline: 'none', color: 'var(--t1)', font: '12px var(--font-ui)' }}
                />
              ) : (
                <span onClick={() => setEditing({ id: q.id, text: q.text })} title="Click to edit" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'text' }}>
                  {q.text}
                </span>
              )}
              <ChipButton
                title="Send it now"
                onClick={() => {
                  editQueued(task.id, q.id, null)
                  sendOrQueue(task, q.text, dispatch, true)
                }}
              >
                send now
              </ChipButton>
              <ChipButton title="Drop it" onClick={() => editQueued(task.id, q.id, null)}>
                <XIcon size={10} />
              </ChipButton>
            </div>
          ))}
        </div>
      ) : null}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: '10px 8px 8px 12px',
          borderRadius: 10,
          border: `1px solid ${over ? 'var(--c-blue)' : 'var(--bd-3)'}`,
          background: over ? 'color-mix(in srgb, var(--c-blue) 6%, var(--bg-panel))' : 'var(--bg-panel)',
          boxShadow: '0 1px 0 color-mix(in srgb, var(--sh) 20%, transparent)'
        }}
      >
        {draft.chips.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {draft.chips.map((c) => (
              <span key={c.id} title={c.text} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: 260, height: 22, padding: '0 4px 0 8px', borderRadius: 6, background: 'color-mix(in srgb, var(--ov) 7%, transparent)', border: '1px solid var(--bd-3)', font: '11.5px var(--font-ui)', color: 'var(--t1)' }}>
                <span style={{ color: c.kind === 'task' ? 'var(--c-blue)' : c.kind === 'image' ? 'var(--c-green)' : 'var(--t3)', font: '11px var(--font-mono)' }}>{c.kind === 'task' ? '◆' : c.kind === 'image' ? '▣' : c.kind === 'snippet' || c.kind === 'ref' ? '‹›' : '@'}</span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
                <span onClick={() => removeChip(c.id)} title="Remove" style={{ cursor: 'pointer', color: 'var(--t4)', padding: '0 3px', display: 'inline-flex' }}>
                  <XIcon size={10} />
                </span>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          ref={ref}
          data-composer={task.id}
          value={text}
          rows={rows}
          placeholder={busy ? `Message ${agent} - it gets it when this turn ends` : `Message ${agent}…`}
          onChange={(e) => {
            setText(e.target.value)
            setHist(null)
            look(e.target.value, e.target.selectionStart ?? e.target.value.length)
          }}
          onKeyDown={onKeyDown}
          onPaste={async (e) => {
            const imgs = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
            if (!imgs.length) return
            e.preventDefault()
            addChips(task.id, await keepImages(imgs))
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            setTimeout(() => setSuggest(null), 150)
          }}
          style={{ width: '100%', resize: 'none', background: 'transparent', border: 'none', outline: 'none', color: 'var(--t1)', font: '13px/1.55 var(--font-ui)', padding: '2px 2px 0', maxHeight: 240, boxSizing: 'border-box' }}
        />
        <ComposerToolbar
          voiceOn={voiceOn}
          onVoice={() => setVoiceOn((v) => !v)}
          task={task}
          busy={busy}
          canSend={!!text.trim() || draft.chips.length > 0}
          plan={!!draft.plan}
          onPlan={() => setDraft(task.id, (d) => ({ ...d, plan: !d.plan }))}
          onInsert={(s) => {
            const el = ref.current
            const at = el?.selectionStart ?? text.length
            const next = text.slice(0, at) + s + text.slice(el?.selectionEnd ?? at)
            setText(next)
            setTimeout(() => {
              el?.focus()
              el?.setSelectionRange(at + s.length, at + s.length)
              if (el) look(next, at + s.length)
            }, 0)
          }}
          onSend={() => send(false)}
          files={(files?.entries ?? []).length > 0}
          focused={focused}
        />
      </div>
      {suggest && options.length ? (
        <div style={{ position: 'absolute', left: 12, right: 12, bottom: '100%', marginBottom: -4, maxHeight: 260, overflowY: 'auto', background: 'var(--bg-menu)', border: '1px solid var(--bd-4)', borderRadius: 9, boxShadow: '0 10px 30px color-mix(in srgb, var(--sh) 45%, transparent)', padding: 4, zIndex: 20 }}>
          {options.map((o, i) => (
            <div
              key={o.label + o.sub}
              onMouseDown={(e) => {
                e.preventDefault()
                choose(i)
              }}
              onMouseEnter={() => setPick(i)}
              style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '5px 9px', borderRadius: 6, background: i === pick ? 'color-mix(in srgb, var(--ov) 9%, transparent)' : 'transparent', cursor: 'pointer' }}
            >
              <span style={{ font: suggest.kind === 'slash' ? '12.5px var(--font-mono)' : '12.5px var(--font-ui)', color: 'var(--t1)', flex: 'none' }}>{o.label}</span>
              <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{o.sub}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ChipButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <span onClick={onClick} title={title} style={{ flex: 'none', cursor: 'pointer', font: '11px var(--font-ui)', color: 'var(--t3)', padding: '1px 5px', borderRadius: 4 }}>
      {children}
    </span>
  )
}

/** Pasted or picked images, kept where the agent can open them: chips for the message. */
async function keepImages(files: File[]): Promise<Omit<Chip, 'id'>[]> {
  const out: Omit<Chip, 'id'>[] = []
  for (const f of files) {
    let p = window.api.fs.pathForFile(f)
    if (!p || !IMAGE.test(p)) {
      const data = await new Promise<string>((ok) => {
        const r = new FileReader()
        r.onload = () => ok(String(r.result))
        r.readAsDataURL(f)
      })
      p = await window.api.attachments.save(data)
    }
    out.push({ kind: 'image', label: p.split(/[\\/]/).pop() ?? 'image', text: p })
  }
  return out
}

function Kbd({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <span style={{ color: 'var(--t4)' }}>{children}</span>
}

const HINT_KEYS = new Set(['Enter', 'Shift+Enter', 'Ctrl+Enter', '↑'])

/**
 * While typing: the keys - the longest version that fits whole between the two sides ("Enter send ·
 * Shift+Enter new line · ↑ earlier", then shorter, then none), never cut off.
 */
function KeysHint({ shown, busy }: { shown: boolean; busy: boolean }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const [room, setRoom] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setRoom(el.clientWidth - 12))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const versions = busy
    ? ['Enter queue · Ctrl+Enter now · Shift+Enter new line', 'Enter queue · Ctrl+Enter now', 'Enter queue']
    : ['Enter send · Shift+Enter new line · ↑ earlier', 'Enter send · Shift+Enter new line', 'Enter send']
  const fits = useMemo(() => {
    const el = ref.current
    const ctx = document.createElement('canvas').getContext('2d')
    if (!el || !ctx || room <= 0) return null
    ctx.font = getComputedStyle(el).font
    return versions.find((v) => ctx.measureText(v).width <= room) ?? null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, busy])
  return (
    <span ref={ref} style={{ flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', padding: '0 6px', font: '10.5px var(--font-ui)', color: 'var(--t5)', opacity: shown && fits ? 1 : 0, transition: 'opacity .15s', textAlign: 'right' }}>
        {fits
          ? fits.split(' · ').map((part, i) => {
              const [key, ...rest] = part.split(' ')
              return (
                <React.Fragment key={i}>
                  {i ? ' · ' : ''}
                  {HINT_KEYS.has(key) ? <Kbd>{key}</Kbd> : key} {rest.join(' ')}
                </React.Fragment>
              )
            })
          : null}
    </span>
  )
}

/**
 * The message box's toolbar: attach (files, images, a file or another task to mention), the agent's
 * commands, plan first, its model; on the right how full its context is (click: compact), voice, stop
 * (while it works), and send - or queue.
 */
function ComposerToolbar({ task, busy, canSend, plan, onPlan, onInsert, onSend, files, focused, voiceOn, onVoice }: { task: Task; busy: boolean; canSend: boolean; plan: boolean; onPlan: () => void; onInsert: (s: string) => void; onSend: () => void; files: boolean; focused: boolean; voiceOn: boolean; onVoice: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const prefs = useAppSelector((s) => s.prefs)
  const insight = useAgentInsight(task)
  const voice = useVoice()
  const picker = useRef<HTMLInputElement>(null)
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; items: MenuItem[]; intro?: React.ReactNode } | null>(null)
  const agent = agentShort(task.agentKind) || 'the agent'
  const working = task.st === 'working'
  const stop = (): void => window.api.pty.write(agentSessionId(task.id), '\x1b')
  const stopTitle = `Stop ${agent} (Esc in its terminal) - it stops what it's doing and waits for you`
  const share = contextShare(insight)
  const mode = usePermMode(task)
  const model = insight?.context?.model ?? task.model ?? null
  const models = MODEL_SUGGESTIONS[task.agentKind ?? 'claude'] ?? []
  const show = (e: React.MouseEvent<HTMLElement>, items: MenuItem[]): void => setMenu({ anchor: { el: e.currentTarget }, items })
  // How wide the box is: narrow, the pills keep their icons (their names in their tooltips); tight, less still.
  const bar = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1000)
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const narrow = width < 520
  const tight = width < 380
  const tiny = width < 310

  const attachItems = (): MenuItem[] => {
    const others = getState()
      .tasks.filter((t) => t.id !== task.id && t.projectId === task.projectId && !t.archivedAt && !t.scratch && t.worktreePath && t.col !== 'done')
      .slice(0, 8)
    return [
      { label: 'Files or images…', glyph: '⎘', onClick: () => picker.current?.click() },
      ...(files ? [{ label: 'Mention a file', glyph: '@', shortcut: '@', onClick: () => onInsert('@') }] : []),
      ...(others.length ? [{ label: 'Point it at another task', heading: true, separatorBefore: true, onClick: () => {} }] : []),
      ...others.map((t) => ({
        label: t.title,
        sub: t.key,
        glyph: '◆',
        glyphColor: 'var(--c-blue)',
        onClick: () => addChips(task.id, [{ kind: 'task', label: `${t.key} · ${t.title}`, text: `For reference - task ${t.key} ("${t.title}") works in ${t.worktreePath}${t.branch ? ` on branch ${t.branch}` : ''}. Look at what it did there before answering.` }])
      }))
    ]
  }
  const commandItems = (): MenuItem[] => (SLASH[task.agentKind ?? ''] ?? []).map(([c, sub]) => ({ label: c, sub, onClick: () => onInsert(`${c} `) }))
  const modelItems = (): MenuItem[] =>
    models.map((m, i) => ({
      label: m,
      desc: MODEL_INFO[m],
      checked: !!model && model.includes(m),
      separatorBefore: i === 0 && canSetEffort(task.agentKind),
      onClick: () => sendOrQueue(task, `/model ${m}`, dispatch, true)
    }))
  const modeItems = (): MenuItem[] => [
    ...PERM_MODES.map((m) => ({ label: m.label, desc: m.desc, checked: mode === m.mode, onClick: () => void setPermMode(task, m.mode, mode, dispatch) })),
    ...(mode === 'bypassPermissions' || mode === 'dontAsk' ? [{ label: permLabel(mode), desc: 'as it was started', checked: true, separatorBefore: true, onClick: () => {} }] : [])
  ]

  return (
    <div ref={bar} style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: '0 1 auto', overflow: 'hidden' }}>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={async (e) => {
          const list = [...(e.target.files ?? [])]
          e.target.value = ''
          const imgs = list.filter((f) => IMAGE.test(f.name))
          const rest = list.filter((f) => !IMAGE.test(f.name))
          addChips(task.id, [...(await keepImages(imgs)), ...rest.map((f) => agentFileChip(task, window.api.fs.pathForFile(f)))])
        }}
      />
      <ToolButton title="Attach files or images, mention a file or another task" onClick={(e) => show(e, attachItems())}>
        <path d="M7 2.5v9M2.5 7h9" />
      </ToolButton>
      {SLASH[task.agentKind ?? ''] && !tiny ? (
        <ToolButton title={`${agent}'s commands`} onClick={(e) => show(e, commandItems())}>
          <path d="M9 2.5 5 11.5" />
        </ToolButton>
      ) : null}
      {task.agentKind === 'claude' ? (
        <Pill on={mode !== 'default'} onClick={(e) => show(e, modeItems())} title={`${permLabel(mode)} mode - how much ${agent} may do without asking. Pick another (Shift+Tab in its terminal)`}>
          <ModeIcon mode={mode} />
          {narrow ? null : permLabel(mode)}
          <Chevron size={9} style={{ opacity: 0.7 }} />
        </Pill>
      ) : null}
      {canPlanFirst(task.agentKind) && !tiny ? (
        <Pill on={plan} onClick={onPlan} title={plan ? 'This message asks it to plan first and wait for your go-ahead - click to turn off' : 'Ask it to plan first and wait for your go-ahead before changing files'}>
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 3.5h8M3 7h8M3 10.5h5" />
          </svg>
          {narrow ? null : 'Plan first'}
        </Pill>
      ) : null}
      {models.length || canSetEffort(task.agentKind) ? (
        <Pill
          onClick={(e) =>
            setMenu({
              anchor: { el: e.currentTarget },
              items: canSetEffort(task.agentKind) ? [{ label: 'Model', heading: true, onClick: () => {} }, ...modelItems()] : modelItems(),
              intro: canSetEffort(task.agentKind) ? <EffortDial task={task} /> : undefined
            })
          }
          title={`${agent}'s model${canSetEffort(task.agentKind) ? ' and how hard it thinks' : ''} - pick another (sends /model${canSetEffort(task.agentKind) ? ', /effort' : ''})`}
        >
          {canSetEffort(task.agentKind) ? <EffortBars level={task.effort ?? null} /> : null}
          {tight ? null : (
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {model ? shortModel(model) : 'default model'}
              {task.effort && !narrow ? <span style={{ color: 'var(--t4)' }}> · {task.effort}</span> : null}
            </span>
          )}
          <Chevron size={9} style={{ opacity: 0.7 }} />
        </Pill>
      ) : null}
      </div>
      {/* While typing: the keys, as much as fits between the two sides. */}
      <KeysHint shown={focused} busy={busy} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
      {share !== null ? (
        <span
          onClick={() => compactNow(task, dispatch)}
          title={`Context ${Math.round(share * 100)}% full (${tokens(insight!.context!.used)} of ${tokens(insight!.context!.window!)}) - click to have ${agent} compact it now`}
          style={{ display: 'flex', alignItems: 'center', gap: 5, height: 24, padding: '0 6px', borderRadius: 6, cursor: 'pointer', font: '10.5px var(--font-mono)', color: share >= CONTEXT_WARN ? 'var(--c-red)' : share >= 0.6 ? 'var(--c-amber)' : 'var(--t4)' }}
        >
          <svg width="14" height="14" viewBox="0 0 14 14">
            <circle cx="7" cy="7" r="5.2" fill="none" stroke="var(--bd-4)" strokeWidth="1.6" />
            <circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray={`${share * 32.7} 32.7`} transform="rotate(-90 7 7)" strokeLinecap="round" />
          </svg>
          {tight ? null : `${Math.round(share * 100)}%`}
        </span>
      ) : null}
      <ToolButton
        title={voice.phase === 'idle' ? 'Dictate the message' : 'Stop and type it in'}
        active={voice.phase !== 'idle'}
        onClick={() => {
          document.querySelector<HTMLTextAreaElement>(`[data-composer="${CSS.escape(task.id)}"]`)?.focus()
          if (voice.phase !== 'transcribing') setTimeout(() => toggleVoice(voiceOptions(prefs, dispatch)), 0)
        }}
      >
        <rect x="5" y="1.8" width="4" height="7" rx="2" />
        <path d="M2.8 6.6a4.2 4.2 0 0 0 8.4 0M7 10.8v1.6" />
      </ToolButton>
      {/* While it works, Stop is the main button (as in ChatGPT and Claude) - beside Queue once something's written. */}
      {working && canSend ? (
        <ToolButton title={stopTitle} onClick={stop}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" fill="currentColor" stroke="none" />
        </ToolButton>
      ) : null}
      {working && !canSend ? (
        <button
          onClick={stop}
          title={stopTitle}
          style={{ flex: 'none', width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 7, border: 'none', cursor: 'pointer', color: 'var(--bg-app)', background: 'var(--t1)' }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <rect x="0.5" y="0.5" width="9" height="9" rx="2" fill="currentColor" />
          </svg>
        </button>
      ) : /* Nothing written yet: voice mode in send's place (as ChatGPT and Claude do); something written: send. */
      !canSend ? (
        <button
          onClick={onVoice}
          title={voiceOn ? 'End voice mode' : `Voice mode - talk with ${agent} hands-free: it listens, sends what you say, and reads its answers out`}
          style={{
            flex: 'none',
            width: 26,
            height: 26,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 7,
            border: 'none',
            cursor: 'pointer',
            color: 'var(--bg-app)',
            background: voiceOn ? 'var(--c-blue)' : 'var(--t1)',
            transition: 'background .15s'
          }}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M2 6v2M4.5 4v6M7 2v10M9.5 4v6M12 6v2" />
          </svg>
        </button>
      ) : (
      <button
        onClick={onSend}
        disabled={!canSend}
        title={busy ? 'Queue it for when the turn ends (Ctrl+Enter sends it now)' : 'Send (Enter)'}
        style={{
          flex: 'none',
          height: 26,
          minWidth: 26,
          padding: busy ? '0 10px 0 8px' : 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          borderRadius: 7,
          border: 'none',
          cursor: canSend ? 'pointer' : 'default',
          font: '500 12px var(--font-ui)',
          color: canSend ? 'var(--bg-app)' : 'var(--t4)',
          background: canSend ? (busy ? 'var(--c-amber)' : 'var(--t1)') : 'color-mix(in srgb, var(--ov) 8%, transparent)'
        }}
      >
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {busy ? <path d="M7 3.5V7l2.3 1.6M12 7A5 5 0 1 1 2 7a5 5 0 0 1 10 0z" /> : <path d="M7 11.5v-9M3 6.5l4-4 4 4" />}
        </svg>
        {busy && !tight ? 'Queue' : null}
      </button>
      )}
      </div>
      {menu ? <Menu anchor={menu.anchor} items={menu.items} intro={menu.intro} width={280} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}

/** "claude-opus-5-5-20261101" → "opus 5.5" */
function shortModel(m: string): string {
  const c = /claude-(\w+)-(\d+)-(\d+)/.exec(m)
  return c ? `${c[1]} ${c[2]}.${c[3]}` : m.replace(/^claude-/, '').replace(/-\d{8}$/, '')
}

function ToolButton({ title, onClick, active, children }: { title: string; onClick: (e: React.MouseEvent<HTMLElement>) => void; active?: boolean; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={title}
      style={{ width: 26, height: 26, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 7, cursor: 'pointer', color: active ? 'var(--c-red)' : hover ? 'var(--t1)' : 'var(--t3)', background: hover ? 'color-mix(in srgb, var(--ov) 8%, transparent)' : 'transparent' }}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    </span>
  )
}

function Pill({ on, title, onClick, children }: { on?: boolean; title: string; onClick: (e: React.MouseEvent<HTMLElement>) => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <span
      {...hoverProps}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={title}
      style={{
        height: 24,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        padding: '0 9px',
        borderRadius: 12,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        font: '11.5px var(--font-ui)',
        color: on ? 'var(--c-blue)' : hover ? 'var(--t1)' : 'var(--t3)',
        border: `1px solid ${on ? 'color-mix(in srgb, var(--c-blue) 45%, transparent)' : 'var(--bd-3)'}`,
        background: on ? 'color-mix(in srgb, var(--c-blue) 10%, transparent)' : hover ? 'color-mix(in srgb, var(--ov) 6%, transparent)' : 'transparent'
      }}
    >
      {children}
    </span>
  )
}

const VOICE_PHASE: Record<string, string> = {
  off: '',
  listening: 'Listening…',
  hearing: 'Hearing you…',
  sending: 'Got it - sending',
  waiting: 'is working…',
  speaking: 'Speaking'
}

/** Voice mode's bar: what it's doing (listening, sending, the agent working, speaking), what it heard, and End. */
function VoiceModeBar({ phase, level, heard, agent, onEnd }: { phase: string; level: number; heard: string; agent: string; onEnd: () => void }): React.JSX.Element {
  const listening = phase === 'listening' || phase === 'hearing'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 10px 8px 14px', borderRadius: 10, border: '1px solid color-mix(in srgb, var(--c-blue) 40%, transparent)', background: 'color-mix(in srgb, var(--c-blue) 7%, var(--bg-panel))' }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 2, height: 18, flex: 'none' }}>
        {[0.5, 0.8, 1, 0.8, 0.5].map((f, i) => (
          <span key={i} style={{ width: 3, borderRadius: 2, background: listening ? 'var(--c-blue)' : phase === 'speaking' ? 'var(--c-green)' : 'var(--t4)', height: listening ? 4 + Math.round(level * 14 * f) : phase === 'speaking' ? 6 + ((i * 5) % 9) : 4, transition: 'height .08s', animation: phase === 'speaking' || phase === 'waiting' ? `sy-voice-pulse 1s ${i * 0.12}s ease-in-out infinite` : undefined }} />
        ))}
      </span>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <span style={{ font: '500 12.5px var(--font-ui)', color: 'var(--t1)' }}>{phase === 'waiting' ? `${agent} ${VOICE_PHASE.waiting}` : VOICE_PHASE[phase] || 'Voice mode'}</span>
        <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{heard ? `You: “${heard}”` : 'Speak, then pause - say “stop voice mode” to end'}</span>
      </span>
      <Button size="sm" onClick={onEnd}>
        End
      </Button>
    </div>
  )
}

/** Effort as five little bars, as many lit as the level (none: the default). */
function EffortBars({ level }: { level: EffortLevel | null }): React.JSX.Element {
  const n = level ? EFFORT_LEVELS.findIndex(([l]) => l === level) + 1 : 0
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={0.5 + i * 2.3} y={9 - i * 1.8} width="1.5" height={2.5 + i * 1.8} rx="0.5" fill="currentColor" opacity={i < n ? 1 : 0.3} />
      ))}
    </svg>
  )
}

/** A permission mode's mark: Manual a hand up, Accept edits a pencil, Plan lines, Auto (and the rest) ⏵⏵. */
function ModeIcon({ mode }: { mode: PermMode }): React.JSX.Element {
  const d =
    mode === 'default'
      ? 'M5 7V3.2a1 1 0 0 1 2 0V6.5M7 6V2.6a1 1 0 0 1 2 0V6.5M9 6.2V3.6a1 1 0 0 1 2 0V8.5c0 2.2-1.6 3.8-3.7 3.8H7c-1.2 0-2.1-.6-2.8-1.6L2.6 8.4a1 1 0 0 1 1.6-1.1L5 8.3'
      : mode === 'acceptEdits'
        ? 'M9.6 2.6l1.8 1.8L5 10.8l-2.4.6.6-2.4z'
        : mode === 'plan'
          ? 'M3 3.5h8M3 7h8M3 10.5h5'
          : 'M2.5 3.5 6 7l-3.5 3.5M7.5 3.5 11 7l-3.5 3.5'
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}

/** Each effort level's look: its name, what it's for, its color. Default first (the model's own). */
const EFFORT_LOOK: { level: EffortLevel | null; name: string; desc: string; color: string }[] = [
  { level: null, name: 'Default', desc: "the model's own level", color: 'var(--t3)' },
  ...EFFORT_LEVELS.map(([level, desc], i) => ({
    level,
    name: level === 'xhigh' ? 'Extra high' : level[0].toUpperCase() + level.slice(1),
    desc,
    color: ['var(--c-green)', 'var(--c-blue)', 'color-mix(in srgb, var(--c-blue) 50%, var(--c-red))', 'var(--c-amber)', 'var(--c-red)'][i]
  }))
]

/**
 * How hard it thinks, as one big button: a click turns it up a level (Shift+click or right-click: down),
 * the dots under it show where it is (a click on one goes there). Its color and bars follow the level.
 * /effort is sent once you stop turning it (or the menu closes) - not once per click.
 */
function EffortDial({ task }: { task: Task }): React.JSX.Element {
  const dispatch = useDispatch()
  const [at, setAt] = useState(() => Math.max(0, EFFORT_LOOK.findIndex((l) => l.level === (task.effort ?? null))))
  const btn = useRef<HTMLButtonElement>(null)
  const sent = useRef(task.effort ?? null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pending = useRef<EffortLevel | null | undefined>(undefined)
  const commit = (): void => {
    clearTimeout(timer.current)
    const level = pending.current
    pending.current = undefined
    if (level === undefined || level === sent.current) return
    sent.current = level
    dispatch({ type: 'SET_TASK_EFFORT', taskId: task.id, effort: level })
    sendOrQueue(task, `/effort ${level ?? 'auto'}`, dispatch, true)
  }
  const commitRef = useRef(commit)
  commitRef.current = commit
  // (The menu closing: what was picked is sent then.)
  useEffect(() => () => commitRef.current(), [])
  const go = (i: number): void => {
    const n = (i + EFFORT_LOOK.length) % EFFORT_LOOK.length
    setAt(n)
    pending.current = EFFORT_LOOK[n].level
    clearTimeout(timer.current)
    timer.current = setTimeout(commit, 700)
    btn.current?.animate([{ transform: 'scale(0.97)' }, { transform: 'scale(1.015)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' })
  }
  const look = EFFORT_LOOK[at]
  const lit = at // 0 (Default) … 5 (max)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 0 4px' }}>
      <span style={{ font: '500 10.5px var(--font-mono)', letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t4)' }}>Thinking effort</span>
      <button
        ref={btn}
        type="button"
        title="Click: more effort · Shift+click or right-click: less"
        onClick={(e) => go(at + (e.shiftKey ? -1 : 1))}
        onContextMenu={(e) => {
          e.preventDefault()
          go(at - 1)
        }}
        style={{
          position: 'relative',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          width: '100%',
          padding: '10px 12px',
          borderRadius: 10,
          border: `1px solid color-mix(in srgb, ${look.color} 45%, transparent)`,
          background: 'var(--bg-app)',
          cursor: 'pointer',
          textAlign: 'left',
          transition: 'border-color .25s'
        }}
      >
        {/* The fill: as far as the level goes. */}
        <span
          aria-hidden
          style={{
            position: 'absolute',
            inset: 0,
            width: `${(lit / (EFFORT_LOOK.length - 1)) * 100}%`,
            background: `linear-gradient(90deg, color-mix(in srgb, ${look.color} 6%, transparent), color-mix(in srgb, ${look.color} 20%, transparent))`,
            // Its end fades out, no hard edge (at the top level it fills the button, so it doesn't).
            maskImage: lit < EFFORT_LOOK.length - 1 ? 'linear-gradient(90deg, black calc(100% - 48px), transparent)' : 'none',
            WebkitMaskImage: lit < EFFORT_LOOK.length - 1 ? 'linear-gradient(90deg, black calc(100% - 48px), transparent)' : 'none',
            transition: 'width .35s cubic-bezier(.2,.8,.2,1), background .3s'
          }}
        />
        <svg width="26" height="22" viewBox="0 0 26 22" aria-hidden style={{ position: 'relative', flex: 'none', filter: lit >= 5 ? `drop-shadow(0 0 4px ${look.color})` : 'none', transition: 'filter .3s' }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <rect
              key={i}
              x={1 + i * 5}
              y={21 - (5 + i * 4)}
              width="3.4"
              height={5 + i * 4}
              rx="1.2"
              style={{ fill: i < lit ? look.color : 'var(--bd-4)', transition: `fill .25s ${i * 40}ms` }}
            />
          ))}
        </svg>
        <span style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, flex: 1 }}>
          <span style={{ font: '600 13.5px var(--font-ui)', color: lit ? look.color : 'var(--t1)', transition: 'color .25s' }}>{look.name}</span>
          <span style={{ font: '11.5px var(--font-ui)', color: 'var(--t3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{look.desc}</span>
          {/* Every level, a dot - the one it's on, wider; a click on one goes there. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
            {EFFORT_LOOK.map((l, i) => (
              <span
                key={l.name}
                title={l.name}
                onClick={(e) => {
                  e.stopPropagation()
                  go(i)
                }}
                style={{
                  width: i === at ? 16 : 5,
                  height: 5,
                  borderRadius: 3,
                  cursor: 'pointer',
                  background: i === at ? look.color : 'color-mix(in srgb, var(--ov) 22%, transparent)',
                  transition: 'width .3s cubic-bezier(.2,.8,.2,1), background .25s'
                }}
              />
            ))}
          </span>
        </span>
      </button>
    </div>
  )
}
