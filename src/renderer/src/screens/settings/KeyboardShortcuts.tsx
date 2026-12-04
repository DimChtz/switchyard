import React, { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../../store/AppStore'
import { allKeyCommands, bindings } from '../../lib/shortcuts'
import { isMac } from '../../lib/keys'
import { chordId, eventChord, formatKey, normalizeKey, type ResolvedBinding } from '@shared/keybindings'
import { errText } from '../../lib/errors'
import { TextInput } from '../../components/ui'
import { Group, Head, MONO, Row } from './controls'

/** Every command and its keys - keybindings.json over the defaults, changed here or in the file. */
export function KeyboardShortcuts(): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<string | null>(null)
  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  const all = bindings()
  // Commands keybindings.json changes ("-cmd" entries included).
  const changed = new Set(state.keybindings.map((b) => b.command.replace(/^-/, '')))
  const save = (command: string, key: string | null): void => {
    setRecording(null)
    window.api.keybindings
      .set(command, key)
      .then((k) => dispatch({ type: 'KEYBINDINGS_LOADED', bindings: k.bindings }))
      .catch(toastErr)
  }
  const keysOf = (id: string): ResolvedBinding[] => all.filter((b) => b.command === id)
  const commands = allKeyCommands()
  const title = (id: string): string => commands.find((c) => c.id === id)?.title ?? id
  /** Other commands on the same key that can apply at the same time. */
  const clashes = (b: ResolvedBinding): string[] =>
    all.filter((o) => o.command !== b.command && normalizeKey(o.key) === normalizeKey(b.key) && whenOverlaps(o.when, b.when)).map((o) => title(o.command))

  const q = query.trim().toLowerCase()
  const shown = commands.filter(
    (c) => !q || c.title.toLowerCase().includes(q) || c.id.includes(q) || keysOf(c.id).some((b) => formatKey(b.key, isMac).toLowerCase().includes(q))
  )
  const categories = [...new Set(shown.map((c) => c.category))]
  const link = { color: 'var(--c-blue)', cursor: 'pointer', whiteSpace: 'nowrap', font: `11px ${MONO}` } as const

  return (
    <>
      <Head
        file={{ label: 'keybindings.json', title: 'Open keybindings.json - your shortcuts, as JSON', open: () => window.api.keybindings.openFile().catch(toastErr) }}
        title="Keyboard shortcuts"
        sub={`${commands.length} commands · ${changed.size ? `${changed.size} changed by you` : 'all defaults'}`}
      />
      <TextInput mono value={query} placeholder="Search by name or key" onChange={(e) => setQuery(e.target.value)} />
      {categories.map((cat) => (
        <Group key={cat} title={cat}>
          {shown
            .filter((c) => c.category === cat)
            .map((c) => {
              const keys = keysOf(c.id)
              const clash = [...new Set(keys.flatMap(clashes))]
              return (
                <Row key={c.id} label={c.title} sub={`${c.id}${c.when ? ` · when ${c.when}` : ''}`}>
                  {recording === c.id ? (
                    <KeyRecorder onKey={(key) => save(c.id, key)} onCancel={() => setRecording(null)} />
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {keys.length ? (
                        keys.map((b, i) => (
                          <span key={i} title={b.when ? `when ${b.when}` : undefined} style={KEYCAP}>
                            {formatKey(b.key, isMac)}
                          </span>
                        ))
                      ) : (
                        <span style={{ font: `12px ${MONO}`, color: 'var(--t5)' }}>none</span>
                      )}
                      <span style={{ flex: 1 }} />
                      <span onClick={() => setRecording(c.id)} style={link}>
                        {keys.length ? 'Change' : 'Add'}
                      </span>
                      {keys.length ? (
                        <span onClick={() => save(c.id, null)} title="No key for this command" style={{ ...link, color: 'var(--t3)' }}>
                          Remove
                        </span>
                      ) : null}
                      {changed.has(c.id) ? (
                        <span onClick={() => save(c.id, c.key ?? null)} title={c.key ? `Back to ${formatKey(c.key, isMac)}` : 'Back to no key'} style={link}>
                          Reset
                        </span>
                      ) : null}
                    </div>
                  )}
                  {clash.length ? <div style={{ font: `11px ${MONO}`, color: 'var(--c-amber)' }}>Same key as {clash.join(', ')} - the one set last wins</div> : null}
                </Row>
              )
            })}
        </Group>
      ))}
      {!shown.length ? <div style={{ font: '13px var(--font-ui)', color: 'var(--t3)' }}>No command matches “{query}”.</div> : null}
    </>
  )
}

const KEYCAP: React.CSSProperties = {
  font: `11.5px ${MONO}`,
  color: 'var(--t1)',
  padding: '2px 7px',
  borderRadius: 6,
  border: '1px solid var(--bd-3)',
  background: 'var(--bg-app)',
  whiteSpace: 'nowrap'
}

/** Could both "when" clauses hold at once? (Roughly: they share a screen, or either always holds.) */
function whenOverlaps(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b || a === b) return true
  const names = (w: string): string[] =>
    w
      .split(/\|\||&&/)
      .map((t) => t.trim())
      .filter((t) => t && !t.startsWith('!'))
  const bs = names(b)
  return names(a).some((n) => bs.includes(n))
}

/** Takes the next key pressed (with its modifiers) as the new shortcut; Esc cancels. */
function KeyRecorder({ onKey, onCancel }: { onKey: (key: string) => void; onCancel: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <div
      ref={ref}
      tabIndex={0}
      onBlur={onCancel}
      onKeyDown={(e) => {
        // Not a shortcut of the app while choosing one.
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') return onCancel()
        const chord = eventChord(e.nativeEvent)
        if (chord) onKey(chordId(chord))
      }}
      style={{
        height: 30,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 7,
        border: '1px solid color-mix(in srgb, var(--c-blue) 60%, transparent)',
        background: 'color-mix(in srgb, var(--c-blue) 8%, transparent)',
        font: `12px ${MONO}`,
        color: 'var(--t2)',
        outline: 'none'
      }}
    >
      Press the new key… · Esc cancels
    </div>
  )
}
