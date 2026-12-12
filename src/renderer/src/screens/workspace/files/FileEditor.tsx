import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { REF_DRAG_TYPE } from '../../../lib/dropPaths'
import { codeTheme } from '../../../lib/codeTheme'
import { editorBasicSetup, editorExtensions } from '../../../lib/editorPrefs'
import { languageFor } from '../../../lib/fileLang'
import { agentShort } from '../../../lib/derive'
import { Button, Menu, TipNote, TipRows, TipTitle, Tooltip, type MenuItem } from '../../../components/ui'
import { errText } from '../../../lib/errors'
import { isMac, keyLabel, revealLabel } from '../../../lib/keys'
import { useAppStore, useDispatch } from '../../../store/AppStore'
import { wsOpen } from '../../../lib/wsStore'
import { useFiles } from './FilesContext'
import { useChangesMaybe } from '../changes/ChangesContext'
import { blameGutter } from '../../../lib/blameGutter'
import { inlineBlame, setInlineBlame, type InlineBlameActions } from '../../../lib/inlineBlame'
import { taskOfCommit } from '../../../lib/commitTask'
import { changeGutter, setChangeBase } from '../../../lib/changeGutter'
import { rememberFile } from '../../../lib/quickOpen'
import { taskRoot } from '../../../lib/multiRepo'
import { annotateImage, viewImage } from '../../../lib/imageViewer'
import type { Blame } from '@shared/types'

/** A file's editor tab. */
/** Blame shown or not, for every file editor (until the app restarts). */
let blameShown = false

export function FileEditor({ path, visible }: { path: string; visible: boolean }): React.JSX.Element {
  const dispatch = useDispatch()
  const f = useFiles()
  const { task } = f
  const viewRef = useRef<EditorView | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [, setRecheck] = useState(0)
  // Blame: who last changed each line (of the file as saved), in a gutter. On or off for every file.
  const { state } = useAppStore()
  const changes = useChangesMaybe()
  const repo = changes?.repoOf(path) ?? null
  const [blameOn, setBlameOnState] = useState(blameShown)
  const setBlameOn = (on: boolean): void => {
    blameShown = on
    setBlameOnState(on)
  }
  const [blame, setBlame] = useState<Blame | null>(null)
  const savedAt = f.meta(path)?.mtime
  // Settings → File editor: blame on the cursor's line, as VS Code has it (the gutter is the Blame button).
  const inline = f.prefsOf(path).editorInlineBlame
  useEffect(() => {
    if ((!blameOn && !inline) || !repo) return setBlame(null)
    let live = true
    window.api.git
      .blame(repo.path, repo.rel)
      .then((b) => live && setBlame(b))
      .catch(() => live && setBlame(null))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blameOn, inline, repo?.path, repo?.rel, savedAt, changes?.commits.length])
  // The inline blame: what its card does goes through a ref (the extension is made once).
  const blameActions = useRef<InlineBlameActions>(null as unknown as InlineBlameActions)
  blameActions.current = {
    taskOf: (subject) => taskOfCommit(subject, state.tasks)?.key ?? null,
    open: (sha) => changes?.showCommit(sha, path, blame?.commits[sha]?.subject),
    webUrl: (sha) => (repo ? window.api.git.remoteCommitUrl(repo.path, sha) : Promise.resolve(null))
  }
  const inlineExt = useMemo(
    () => (inline ? inlineBlame({ taskOf: (s) => blameActions.current.taskOf(s), open: (sha) => blameActions.current.open(sha), webUrl: (sha) => blameActions.current.webUrl(sha) }) : null),
    [inline]
  )
  // Given to the editor once its text is the file as saved (blame is of that); edits after are followed.
  const dirtyNow = f.isDirty(path)
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setInlineBlame.of(blame && !dirtyNow ? blame : null) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blame, inlineExt])
  const blameExt = useMemo(
    () =>
      blame && blameOn
        ? blameGutter(
            blame,
            (subject) => blameActions.current.taskOf(subject),
            (sha) => blameActions.current.open(sha)
          )
        : null,
    // (Through the ref: the tasks change all the time, and a new gutter would reconfigure the editor.)
    [blame, blameOn]
  )
  const waited = useRef(0)
  // Change markers: the file as the last commit has it, compared with the editor's text as it changes.
  // (Read again after a commit, or when the file's status changes.)
  const headRef = useRef<string | null>(null)
  const status = f.entries?.find((e) => e.path === path)?.status
  useEffect(() => {
    let live = true
    const set = (t: string | null): void => {
      headRef.current = t
      viewRef.current?.dispatch({ effects: setChangeBase.of(t) })
    }
    if (!repo) set(null)
    else
      window.api.git
        .headText(repo.path, repo.rel)
        .then((t) => live && set(t))
        .catch(() => live && set(null))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo?.path, repo?.rel, changes?.commits.length, status])

  useEffect(() => f.ensureLoaded(path), [path, f.ensureLoaded]) // eslint-disable-line react-hooks/exhaustive-deps
  // Shown: one of this task's recent files (Ctrl+E, and first in Go to file).
  useEffect(() => {
    const root = taskRoot(task)
    if (visible && root) rememberFile(root, path)
  }, [visible, path, task])

  const text = f.text(path)
  const meta = f.meta(path)
  const loading = f.loading(path) || text === undefined
  const prefs = f.prefsOf(path)
  // (What editorExtensions reads: the same settings, the same extensions - CodeMirror isn't reconfigured.)
  const extKey = [prefs.editorFont, prefs.editorFontSize, prefs.editorLigatures, prefs.editorLineHeight, prefs.editorTabSize, prefs.editorUseTabs, prefs.editorWhitespace, prefs.editorWordWrap].join('|')
  const extensions = useMemo(() => editorExtensions(prefs), [extKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // Everything CodeMirror reconfigures on when it changes (by identity): made once per real change, or a
  // re-render (a toast, an agent's output) would reconfigure it and drop the syntax highlighting till re-parsed.
  const allExtensions = useMemo(
    () => [...languageFor(path), changeGutter, dragToAgent(path), ...extensions, ...(blameExt ? [blameExt] : []), ...(inlineExt ? [inlineExt] : [])],
    [path, extensions, blameExt, inlineExt]
  )
  const setupKey = [prefs.editorLineNumbers, prefs.editorActiveLine, prefs.editorBracketMatching, prefs.editorTabSize].join('|')
  const basicSetup = useMemo(() => editorBasicSetup(prefs), [setupKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const onEdit = useRef<(value: string) => void>(() => {})
  onEdit.current = (value) => {
    f.setEdit(path, value)
    f.scheduleAutoSave(path)
  }
  const onChange = useCallback((value: string) => onEdit.current(value), [])
  const ec = f.editorConfig(path)
  const entry = f.entries?.find((e) => e.path === path) ?? null
  const dirty = f.isDirty(path)
  const disk = f.disk[path]
  const agent = agentShort(task.agentKind)
  const lines = text === undefined ? 0 : text.split('\n').length
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
  const name = path.split('/').pop() ?? path

  // A search result's match, selected once the file shows (checked after every render: the editor
  // view appears on its own schedule; the jump is cleared once done, so it runs once).
  useEffect(() => {
    const view = viewRef.current
    const jump = f.jump
    if (!jump || jump.path !== path || !visible || loading || !view) return
    const doc = view.state.doc
    // The editor takes the text on its own schedule (after this render): until it has it, look again shortly.
    if (doc.lines !== lines && waited.current < 40) {
      const t = setTimeout(() => {
        waited.current++
        setRecheck((n) => n + 1)
      }, 50)
      return () => clearTimeout(t)
    }
    waited.current = 0
    if (jump.line >= doc.lines) return f.jumped()
    const from = Math.min(doc.line(jump.line + 1).from + jump.col, doc.length)
    const to = Math.min(from + jump.len, doc.length)
    view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
    // (A tab that was just shown isn't laid out yet: scroll again once it is.)
    requestAnimationFrame(() => view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'center' }) }))
    view.focus()
    f.jumped()
  })

  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  const menuItems = (): MenuItem[] => {
    const view = viewRef.current
    const sel = view?.state.selection.main
    const hasSelection = !!sel && !sel.empty
    const items: MenuItem[] = [
      {
        label: 'Cut',
        shortcut: keyLabel('⌘X'),
        disabled: !hasSelection,
        onClick: () => {
          if (!view || !sel) return
          navigator.clipboard.writeText(view.state.sliceDoc(sel.from, sel.to)).catch(() => {})
          view.dispatch(view.state.replaceSelection(''))
          view.focus()
        }
      },
      {
        label: 'Copy',
        shortcut: keyLabel('⌘C'),
        disabled: !hasSelection,
        onClick: () => {
          if (view && sel) navigator.clipboard.writeText(view.state.sliceDoc(sel.from, sel.to)).catch(() => {})
        }
      },
      {
        label: 'Paste',
        shortcut: keyLabel('⌘V'),
        onClick: () => {
          if (!view) return
          navigator.clipboard
            .readText()
            .then((t) => {
              view.dispatch(view.state.replaceSelection(t))
              view.focus()
            })
            .catch(() => {})
        }
      },
      {
        label: 'Select All',
        shortcut: keyLabel('⌘A'),
        separatorBefore: true,
        onClick: () => {
          if (!view) return
          view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
          view.focus()
        }
      }
    ]
    if (dirty) items.push({ label: 'Save', shortcut: keyLabel('⌘S'), separatorBefore: true, onClick: () => f.save(path) })
    // Saved, then its formatter run on it (the repository's own, or yours - Settings → File editor).
    items.push({ label: 'Format Document', shortcut: isMac ? '⇧⌥F' : 'Shift+Alt+F', separatorBefore: !dirty, onClick: () => f.save(path, true, false, 'now') })
    items.push({ label: 'Copy Path', separatorBefore: true, onClick: () => window.api.sys.copy(f.abs(path)) })
    items.push({ label: 'Copy Relative Path', onClick: () => window.api.sys.copy(path) })
    // Its link on origin's website (GitHub, GitLab, Bitbucket), with the selected lines - as VS Code's.
    if (repo) {
      const lines = ((): [number, number] | null => {
        if (!view || !sel) return null
        const a = view.state.doc.lineAt(sel.from).number
        const b = view.state.doc.lineAt(sel.empty ? sel.from : Math.max(sel.from, sel.to - 1)).number
        return [a, b]
      })()
      const copyLink = (permalink: boolean): void => {
        window.api.git
          .remoteFileUrl(repo.path, repo.rel, { permalink, lines })
          .then(({ url, warning }) => {
            window.api.sys.copy(url)
            dispatch({ type: 'TOAST', text: warning ? `Copied the link - ${warning}` : `Copied ${url}`, tone: warning ? 'waiting' : 'done' })
          })
          .catch(toastErr)
      }
      items.push({ label: 'Copy Remote URL', onClick: () => copyLink(false) })
      items.push({ label: 'Copy Permalink', onClick: () => copyLink(true) })
    }
    items.push({ label: 'Reveal in Explorer View', separatorBefore: true, onClick: () => f.reveal(path) })
    items.push({ label: revealLabel, onClick: () => window.api.sys.showItem(f.abs(path)).catch(toastErr) })
    items.push({ label: 'Open in Editor', onClick: () => window.api.sys.openInEditor(f.abs(path)).catch(toastErr) })
    return items
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ height: 36, flex: 'none', display: 'flex', alignItems: 'center', gap: 12, padding: '0 16px', borderBottom: '1px solid var(--bd-1)', background: 'var(--bg-input)', minWidth: 0 , overflow: 'hidden' }}>
        <span title={f.abs(path)} style={{ font: '12.5px var(--font-mono)', color: 'var(--t3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 56, flex: '0 0 auto', maxWidth: '60%', direction: 'rtl', textAlign: 'left' }}>
          <bdi>
            {dir}
            <span style={{ color: 'var(--t1)' }}>{name}</span>
          </bdi>
        </span>
        {entry ? (
          <span style={{ font: '11.5px var(--font-ui)', color: entry.status === 'added' ? 'var(--c-green)' : entry.status === 'unchanged' ? 'var(--t3)' : 'var(--c-amber)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 10 auto' }}>
            {entry.status === 'unchanged' ? 'unchanged' : `${entry.status} by ${agent || 'you'}`}
          </span>
        ) : null}
        <span style={{ flex: 1 }} />
        {meta?.kind === 'text' ? (
          <Tooltip
            content={
              ec && Object.keys(ec).length ? (
                <>
                  <TipTitle>From .editorconfig</TipTitle>
                  <TipRows rows={Object.entries(ec).map(([k, v]) => [k, String(v)])} />
                  <TipNote>Applied when editing and on save.</TipNote>
                </>
              ) : (
                <>
                  <TipTitle>No .editorconfig applies</TipTitle>
                  <TipRows
                    rows={[
                      ['Indentation', prefs.editorUseTabs ? 'tabs' : `${prefs.editorTabSize} spaces`],
                      ['Line endings', meta.eol === '\r\n' ? 'CRLF (as the file has)' : 'LF (as the file has)']
                    ]}
                  />
                  <TipNote>Indentation from Settings → File editor.</TipNote>
                </>
              )
            }
          >
            <span style={{ font: '11px var(--font-mono)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 1000 auto' }}>
              {prefs.editorUseTabs ? 'tabs' : `spaces ${prefs.editorTabSize}`} · {(ec?.end_of_line ?? (meta.eol === '\r\n' ? 'crlf' : 'lf')).toUpperCase()}
              {meta.bom ? ' · BOM' : ''}
              {ec && Object.keys(ec).length ? ' · .editorconfig' : ''}
            </span>
          </Tooltip>
        ) : null}
        {text !== undefined && meta?.kind === 'text' ? <span style={{ font: '11.5px var(--font-mono)', color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', minWidth: 0, flex: '0 100 auto' }}>{lines} lines</span> : null}
        {entry && entry.status !== 'unchanged' ? (
          <Button size="xs" onClick={() => wsOpen(task.id, `diff:${path}`)}>
            View diff
          </Button>
        ) : null}
        {repo && meta?.kind === 'text' ? (
          <>
            <Button size="xs" tone={blameOn ? 'success' : undefined} onClick={() => setBlameOn(!blameOn)} title={blameOn ? 'Hide who changed each line' : 'Who last changed each line, when, and in which task'}>
              Blame
            </Button>
            <Button size="xs" onClick={() => wsOpen(task.id, `history:${path}`)} title="The commits that changed this file">
              History
            </Button>
          </>
        ) : null}
        {dirty ? (
          <Button variant="primary" size="xs" hint="⌘S" onClick={() => f.save(path)}>
            Save
          </Button>
        ) : null}
      </div>
      {disk ? (
        <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 12, padding: '7px 16px', borderBottom: '1px solid var(--bd-1)', background: 'color-mix(in srgb, var(--c-amber) 10%, transparent)', font: '12.5px var(--font-ui)', color: 'var(--t1)' }}>
          <span style={{ flex: 1 }}>
            {disk === 'deleted'
              ? 'This file was deleted on disk - your edits are only here.'
              : disk === 'refused'
                ? `It changed on disk since you opened it (${agent || 'something'} edited it) - saving would overwrite that.`
                : `${agent || 'Something'} changed this file on disk while you were editing it.`}
          </span>
          {disk !== 'deleted' ? (
            <Button size="xs" onClick={() => f.resolveDisk(path, 'disk')}>
              Reload theirs
            </Button>
          ) : null}
          <Button size="xs" variant="primary" onClick={() => f.resolveDisk(path, 'mine')}>
            {disk === 'deleted' ? 'Save mine' : 'Keep mine (overwrite)'}
          </Button>
        </div>
      ) : null}
      <div
        style={{ flex: 1, minHeight: 0, overflow: 'auto', background: 'var(--bg-code, var(--bg-console))' }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            f.save(path)
          } else if (e.shiftKey && e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyF') {
            // Format Document, as VS Code's key.
            e.preventDefault()
            f.save(path, true, false, 'now')
          }
        }}
        onContextMenu={(e) => {
          if (loading) return
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY })
        }}
      >
        {loading ? (
          <div style={{ padding: 40, font: '13px var(--font-ui)', color: 'var(--t3)' }}>Loading…</div>
        ) : meta && meta.kind !== 'text' && IMAGE_FILE.test(path) ? (
          // An image: shown, a click away from full size (and annotating a copy).
          <ImagePreview file={f.abs(path)} taskId={task.id} />
        ) : meta && meta.kind !== 'text' ? (
          <div style={{ padding: 40, font: '13px/1.5 var(--font-ui)', color: 'var(--t3)' }}>
            {meta.kind === 'binary' ? 'A binary file' : `A large file (${(meta.size / 1_000_000).toFixed(1)} MB)`} - not opened here, so it can't be saved over by accident.{' '}
            <span style={{ color: 'var(--c-blue)', cursor: 'pointer' }} onClick={() => window.api.sys.reveal(f.abs(path))}>
              Open it with its app
            </span>
          </div>
        ) : (
          <CodeMirror
            value={text}
            height="100%"
            // The editor scrolls itself (both bars always in view), not the box around it.
            style={{ height: '100%' }}
            theme={codeTheme}
            extensions={allExtensions}
            onChange={onChange}
            onBlur={() => {
              if (prefs.editorAutoSave === 'blur' && f.isDirty(path)) f.save(path, true)
            }}
            onCreateEditor={(view) => {
              viewRef.current = view
              if (headRef.current !== null) view.dispatch({ effects: setChangeBase.of(headRef.current) })
              if (blame && inlineExt && !f.isDirty(path)) view.dispatch({ effects: setInlineBlame.of(blame) })
            }}
            basicSetup={basicSetup}
          />
        )}
      </div>
      {menu ? <Menu anchor={menu} items={menuItems()} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i

/** An image file's tab: the picture, fitted - a click shows it full size, to annotate a copy for the agent. */
function ImagePreview({ file, taskId }: { file: string; taskId: string }): React.JSX.Element {
  const [src, setSrc] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    window.api.notes
      .image(file)
      .then((s) => live && setSrc(s))
      .catch(() => live && setSrc(null))
    return () => {
      live = false
    }
  }, [file])
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, boxSizing: 'border-box' }}>
      {src === undefined ? (
        <span style={{ font: '13px var(--font-ui)', color: 'var(--t3)' }}>Loading…</span>
      ) : src === null ? (
        <span style={{ font: '13px var(--font-ui)', color: 'var(--t3)' }}>Can&apos;t show this image (over 15 MB, or unreadable).</span>
      ) : (
        <img src={src} alt="" onClick={() => viewImage(file, taskId)} title="Click to see it full size, or annotate a copy" style={{ maxWidth: '100%', maxHeight: 'calc(100% - 50px)', objectFit: 'contain', cursor: 'zoom-in', boxShadow: '0 6px 24px color-mix(in srgb, var(--sh) 40%, transparent)' }} />
      )}
      <span style={{ display: 'flex', gap: 8 }}>
        <Button size="sm" onClick={() => viewImage(file, taskId)}>
          View full size
        </Button>
        <Button size="sm" onClick={() => annotateImage(file, taskId)} title="Draw on a copy - for the agent; the file stays as it is">
          Annotate a copy
        </Button>
      </span>
    </div>
  )
}

/** A selection dragged out of the editor (onto the agent's message box): the code with its file and lines. */
function dragToAgent(path: string): Extension {
  return EditorView.domEventHandlers({
    dragstart: (e, view) => {
      const sel = view.state.selection.main
      if (sel.empty || !e.dataTransfer) return false
      const from = view.state.doc.lineAt(sel.from).number
      const to = view.state.doc.lineAt(sel.to).number
      const where = from === to ? `line ${from}` : `lines ${from}-${to}`
      const fence = '```'
      e.dataTransfer.setData(REF_DRAG_TYPE, JSON.stringify({ label: `${path.split('/').pop()} ${from === to ? from : `${from}-${to}`}`, text: `${path}, ${where}:\n${fence}\n${view.state.sliceDoc(sel.from, sel.to)}\n${fence}` }))
      return false
    }
  })
}
