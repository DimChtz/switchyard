import React, { useEffect, useMemo, useRef } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { EditorView } from '@codemirror/view'
import { Prec } from '@codemirror/state'
import { useAppStore, useDispatch } from '../store/AppStore'
import { keyLabel } from '../lib/keys'
import { noteTitle } from '../lib/noteText'
import { prefixLines, wrapWith, type MdEdit } from '../lib/mdEdit'
import { refreshLive, type LiveLinks } from './notes/livePreview'
import { applyEdit, liveEditing, liveReading } from './notes/liveSetup'
import { HoverBox } from './notes/NoteEditor'
import { AttachIcon, ImageIcon } from './ImageIcon'
import { filesEdit, isWebLink, readFiles, splitFiles, type FileSource } from '../lib/attachFiles'
import { errText } from '../lib/errors'
import { annotateImage } from '../lib/imageViewer'

const MONO = 'var(--font-mono)'

/**
 * What links in rendered Markdown do outside the Notes screen: [[note]]
 * opens the note, a task key its task, a web address the browser, an
 * attached file the app it belongs to.
 * `leave` runs first (to close a sheet that's in the way).
 */
export function useLiveLinks(leave?: () => void): { current: LiveLinks } {
  const { state, dispatch } = useAppStore()
  const links: LiveLinks = {
    findNote: (name) => state.notes.find((x) => noteTitle(x).toLowerCase() === name.trim().toLowerCase()),
    openNote: (name) => {
      const hit = links.findNote(name)
      if (!hit) return dispatch({ type: 'TOAST', text: `No note titled “${name.trim()}”` })
      leave?.()
      dispatch({ type: 'OPEN_NOTE', id: hit.id })
    },
    findTask: (key) => state.tasks.find((t) => t.key === key),
    openTask: (t) => {
      leave?.()
      if (t.worktreePath) dispatch({ type: 'OPEN_TASK', taskId: t.id })
      else {
        dispatch({ type: 'NAV', view: 'board', projectId: t.projectId })
        dispatch({ type: 'SET_BOARD_FOCUS', id: t.id })
      }
    },
    openUrl: (url) => {
      if (isWebLink(url)) window.api.sys.openExternal(url)
      else window.api.attachments.open(url).catch((err: unknown) => dispatch({ type: 'TOAST', text: `Could not open it: ${errText(err)}` }))
    }
  }
  const ref = useRef(links)
  ref.current = links
  return ref
}

/** Redraws the links when the notes or tasks they point at change. */
function useRefresh(view: React.RefObject<EditorView | null>): void {
  const { state } = useAppStore()
  useEffect(() => {
    view.current?.dispatch({ effects: refreshLive.of(null) })
  }, [state.notes, state.tasks, view])
}

/** An image put into some Markdown: a file (dropped, picked) or a screenshot's data (pasted). */
export interface ImageSource {
  name: string
  /** Its data, as a data: URL (always there). */
  dataUrl: string
  /** The file on disk, when it is one. */
  path: string | null
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i
/** The images among some files (a paste's, a drop's, a picker's). */
export const imageFiles = (files: FileList | File[]): File[] => [...files].filter((f) => f.type.startsWith('image/') || IMAGE_FILE.test(f.name))

/** Files read for putting into Markdown (their data; a file's path too). */
export async function readImages(files: File[]): Promise<ImageSource[]> {
  return Promise.all(
    files.map(async (f) => ({
      name: f.name || 'pasted.png',
      path: window.api.fs.pathForFile(f) || null,
      dataUrl: await new Promise<string>((ok, no) => {
        const r = new FileReader()
        r.onload = () => ok(String(r.result))
        r.onerror = () => no(r.error)
        r.readAsDataURL(f)
      })
    }))
  )
}

/** The Markdown for images (`refs`: where each is kept), on a line of its own - the cursor on the next. */
export function imagesEdit(sources: ImageSource[], refs: string[]): MdEdit {
  const md = refs.map((ref, i) => `![${sources[i].name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '')}](${encodeURI(ref)})`).join('\n')
  return (v, a, b) => {
    const before = a > 0 && v[a - 1] !== '\n' ? '\n' : ''
    const after = v[b] === '\n' ? '' : '\n'
    const ins = `${before}${md}${after}`
    const at = a + before.length + md.length + 1
    return [v.slice(0, a) + ins + v.slice(b), at, at]
  }
}

const TOOLS: [string, string, string, MdEdit][] = [
  ['H', 'Heading', '600 12.5px var(--font-ui)', prefixLines('## ')],
  ['B', `Bold ${keyLabel('⌘B')}`, '700 12.5px var(--font-ui)', wrapWith('**', '**', 'bold')],
  ['I', `Italic ${keyLabel('⌘I')}`, 'italic 500 13px var(--font-ui)', wrapWith('*', '*', 'italic')],
  ['‹›', `Inline code ${keyLabel('⌘E')}`, `500 12px ${MONO}`, wrapWith('`', '`', 'code')],
  ['•', 'Bulleted list', '600 15px var(--font-ui)', prefixLines('- ')],
  ['1.', 'Numbered list', `500 11.5px ${MONO}`, prefixLines('1. ')],
  ['[ ]', 'Checklist', `500 11px ${MONO}`, prefixLines('- [ ] ')],
  ['“', 'Quote', '600 16px var(--font-ui)', prefixLines('> ')],
  ['{ }', 'Code block', `500 11px ${MONO}`, wrapWith('```\n', '\n```', 'code')]
]

/**
 * A Markdown text field: written and rendered in one, as in Notes (the line
 * being edited shows its Markdown), with a formatting bar. ⌘↵ is `onSubmit`.
 */
export function MarkdownField({
  value,
  onChange,
  placeholder,
  autoFocus,
  onSubmit,
  links,
  hint,
  onImage,
  onFile
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  autoFocus?: boolean
  onSubmit?: () => void
  links: { current: LiveLinks }
  /** On the right of the formatting bar. */
  hint?: React.ReactNode
  /** Images can go in (pasted, dropped, picked): keeps one, and says where (its path or URL, for the Markdown). */
  onImage?: (s: ImageSource) => Promise<string>
  /** Other files can go in too (a PDF, a log): keeps one, and says where - linked as [name](path). */
  onFile?: (s: FileSource) => Promise<string>
}): React.JSX.Element {
  const viewRef = useRef<EditorView | null>(null)
  const pickRef = useRef<HTMLInputElement>(null)
  const attachRef = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = React.useState<string | null>(null)
  const dispatch = useDispatch()
  const addImages = async (files: File[]): Promise<void> => {
    if (!onImage || !files.length) return
    setAdding('Adding the image…')
    try {
      const sources = await readImages(files)
      const refs: string[] = []
      for (const s of sources) refs.push(await onImage(s))
      edit.current(imagesEdit(sources, refs))
      viewRef.current?.focus()
      if (refs.length === 1) dispatch({ type: 'TOAST', text: 'Image added.', action: { label: 'Annotate', run: () => annotateImage(refs[0]) } })
    } catch (err) {
      dispatch({ type: 'TOAST', text: `Could not add the image: ${errText(err)}` })
    } finally {
      setAdding(null)
    }
  }
  const addFiles = async (files: File[]): Promise<void> => {
    if (!onFile || !files.length) return
    setAdding(files.length > 1 ? `Attaching ${files.length} files…` : 'Attaching the file…')
    try {
      const sources = await readFiles(files)
      const refs: string[] = []
      for (const s of sources) refs.push(await onFile(s))
      edit.current(filesEdit(sources, refs))
      viewRef.current?.focus()
      dispatch({ type: 'TOAST', text: refs.length === 1 ? `Attached ${sources[0].name}.` : `Attached ${refs.length} files.` })
    } catch (err) {
      dispatch({ type: 'TOAST', text: `Could not attach it: ${errText(err)}` })
    } finally {
      setAdding(null)
    }
  }
  /** Files pasted, dropped or picked: pictures go in as pictures, the rest as links - false when none can go in here. */
  const take = (list: FileList | File[]): boolean => {
    const { images, others } = splitFiles(list)
    const pics = onImage ? images : []
    const rest = onFile ? (onImage ? others : [...images, ...others]) : []
    if (!pics.length && !rest.length) return false
    void (async () => {
      await addImages(pics)
      await addFiles(rest)
    })()
    return true
  }
  const edit = useRef((fn: MdEdit) => viewRef.current && applyEdit(viewRef.current, fn))
  const submit = useRef<(() => void) | null>(onSubmit ?? null)
  submit.current = onSubmit ?? null
  const setup = useMemo(() => liveEditing({ placeholder, links, edit, submit }), [placeholder, links])
  useRefresh(viewRef)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 2, padding: '0 0 6px', margin: '0 -5px', borderBottom: '1px solid var(--bg-hover)' }}>
        {TOOLS.map(([l, tip, font, fn]) => (
          <HoverBox
            key={l}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => edit.current(fn)}
            title={tip}
            style={{ minWidth: 26, height: 24, padding: '0 5px', boxSizing: 'border-box', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t-icon)', cursor: 'pointer', font, userSelect: 'none' }}
            hover={{ background: 'var(--bg-hover)', color: 'var(--t1)' }}
          >
            {l}
          </HoverBox>
        ))}
        {onImage ? (
          <>
            <HoverBox
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pickRef.current?.click()}
              title="Image - or paste a screenshot, or drop image files in"
              style={{ minWidth: 26, height: 24, padding: '0 5px', boxSizing: 'border-box', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t-icon)', cursor: 'pointer', userSelect: 'none' }}
              hover={{ background: 'var(--bg-hover)', color: 'var(--t1)' }}
            >
              <ImageIcon />
            </HoverBox>
            <input
              ref={pickRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = imageFiles(e.target.files ?? [])
                e.target.value = ''
                void addImages(files)
              }}
            />
          </>
        ) : null}
        {onFile ? (
          <>
            <HoverBox
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => attachRef.current?.click()}
              title="Attach a file - a PDF, a log, a spreadsheet… (or drop files in)"
              style={{ minWidth: 26, height: 24, padding: '0 5px', boxSizing: 'border-box', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t-icon)', cursor: 'pointer', userSelect: 'none' }}
              hover={{ background: 'var(--bg-hover)', color: 'var(--t1)' }}
            >
              <AttachIcon />
            </HoverBox>
            <input
              ref={attachRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                e.target.value = ''
                take(files)
              }}
            />
          </>
        ) : null}
        <span style={{ flex: 1 }} />
        {adding ? <span style={{ font: `11px ${MONO}`, color: 'var(--t4)', paddingRight: 8 }}>{adding}</span> : null}
        {hint ? <span style={{ font: `11px ${MONO}`, color: 'var(--t5)', whiteSpace: 'nowrap', paddingRight: 5 }}>{hint}</span> : null}
      </div>
      <div
        onPasteCapture={(e) => {
          if (!e.clipboardData.files.length || !take(e.clipboardData.files)) return
          e.preventDefault()
          e.stopPropagation()
        }}
        onDragOverCapture={(e) => {
          if ((onImage || onFile) && e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDropCapture={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          e.stopPropagation()
          // (Where it was dropped.)
          const view = viewRef.current
          const at = view?.posAtCoords({ x: e.clientX, y: e.clientY })
          if (view && at != null) view.dispatch({ selection: { anchor: at } })
          take(e.dataTransfer.files)
        }}
        onMouseDown={(e) => {
          // Below the text: put the cursor at the end.
          const view = viewRef.current
          if (!view || e.target !== e.currentTarget) return
          e.preventDefault()
          view.focus()
          view.dispatch({ selection: { anchor: view.state.doc.length } })
        }}
        style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', cursor: 'text' }}
      >
        <CodeMirror
          value={value}
          onChange={onChange}
          extensions={setup}
          basicSetup={false}
          theme="none"
          autoFocus={autoFocus}
          onCreateEditor={(view) => {
            viewRef.current = view
            // The cursor at the end of what's there.
            if (autoFocus) view.dispatch({ selection: { anchor: view.state.doc.length } })
          }}
        />
      </div>
    </div>
  )
}

// Smaller, for a side panel: the text size of the panel around it, no padding.
const compactTheme = Prec.highest(EditorView.theme({
  '&': { fontSize: '13px', lineHeight: '1.55', color: 'var(--t2)' },
  '.cm-scroller': { lineHeight: '1.55' },
  '.cm-content': { padding: '0' },
  '.cm-lp-h1': { fontSize: '15px', paddingTop: '6px !important' },
  '.cm-lp-h2': { fontSize: '14px', paddingTop: '6px !important' },
  '.cm-lp-h3': { fontSize: '13px', paddingTop: '4px !important' },
  '.cm-lp-fence': { fontSize: '11.5px', padding: '0 10px !important' },
  '.cm-lp-fence-top': { paddingTop: '6px !important' },
  '.cm-lp-fence-bottom': { paddingBottom: '6px !important' }
}))

/** Markdown, rendered (read-only; ticking a checkbox calls `onChange`). */
export function MarkdownView({ value, onChange, links, compact }: { value: string; onChange?: (v: string) => void; links: { current: LiveLinks }; compact?: boolean }): React.JSX.Element {
  const viewRef = useRef<EditorView | null>(null)
  const setup = useMemo(() => [liveReading(links), compact ? compactTheme : []], [links, compact])
  useRefresh(viewRef)
  return (
    <CodeMirror
      value={value}
      onChange={(v) => v !== value && onChange?.(v)}
      extensions={setup}
      basicSetup={false}
      theme="none"
      onCreateEditor={(view) => {
        viewRef.current = view
      }}
    />
  )
}
