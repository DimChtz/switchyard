import React, { createContext, useContext, useEffect, useState } from 'react'
import { XIcon } from '../../components/ui'
import { Button, IconButton, Segmented, SectionLabel, Select as MenuSelect, TextArea as UITextArea, TextInput, Toggle as UIToggle } from '../../components/ui'
import { APP_PREF_KEYS, COLUMN_LABEL, COLUMN_ORDER } from '@shared/constants'
import type { Prefs, Project, SavedCommand } from '@shared/types'

export const MONO = "var(--font-mono)"
export const G = 'var(--c-green)'

export function Head({
  title,
  sub,
  file,
  noSaveNote,
  children
}: {
  title: string
  sub: string
  /** The settings file this page saves to, opened by clicking its name. */
  file?: { label: string; title: string; open: () => void }
  /** A page that isn't a form of settings (Plugins): no "Saved…" note. */
  noSaveNote?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14 }}>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <div style={{ font: '600 20px var(--font-ui)', letterSpacing: '-0.01em' }}>{title}</div>
        <div style={{ font: `12.5px ${MONO}`, color: 'var(--t3)' }}>{sub}</div>
      </div>
      <span style={{ font: `11.5px ${MONO}`, color: 'var(--t5)', whiteSpace: 'nowrap', display: noSaveNote ? 'none' : undefined }}>
        {file ? (
          <>
            Saved to{' '}
            <span onClick={file.open} title={file.title} style={{ color: 'var(--c-blue)', cursor: 'pointer' }}>
              {file.label} ↗
            </span>
          </>
        ) : (
          'Saved automatically'
        )}
      </span>
      {children}
    </div>
  )
}

export function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }): React.JSX.Element | null {
  const scope = useContext(PrefScope)
  // For a project, only what a project can set - a group left empty isn't shown.
  const rows = React.Children.toArray(children).filter((r) => !(scope?.project && React.isValidElement(r) && r.type === Row && !projectCanSet((r.props as { k?: keyof Prefs }).k)))
  if (!rows.length) return null
  return (
    <div data-sy-group={`${title} ${note ?? ''}`} style={{ display: 'flex', flexDirection: 'column' }}>
      <SectionLabel note={note} style={{ paddingBottom: 8 }}>
        <span data-sy-title="">{title}</span>
      </SectionLabel>
      <div style={{ border: '1px solid var(--bd-2)', borderRadius: 10, background: 'var(--bg-panel-2)', display: 'flex', flexDirection: 'column' }}>
        {rows.map((r, i) => (
          <div key={i} data-sy-cell="" style={{ borderTop: `1px solid ${i ? 'var(--bd-1)' : 'transparent'}` }}>
            {r}
          </div>
        ))}
      </div>
    </div>
  )
}

export function Row({ label, sub, k, children }: { label: string; sub?: string; k?: keyof Prefs; children: React.ReactNode }): React.JSX.Element | null {
  const scope = useContext(PrefScope)
  if (scope?.project && !projectCanSet(k)) return null
  return (
    <div data-sy-row={label} data-sy-sub={sub ?? ''} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,340px)', gap: 24, alignItems: 'center', padding: '12px 16px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>{label}</span>
        {sub ? <span style={{ font: '12px/1.45 var(--font-ui)', color: 'var(--t3)', textWrap: 'pretty' } as React.CSSProperties}>{sub}</span> : null}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
        {children}
        {scope && k ? <PrefNote k={k} scope={scope} /> : null}
      </div>
    </div>
  )
}

/* ---------- preferences for one project ---------- */

export interface PrefScopeValue {
  /** The project being edited; null: the user's settings. */
  project: Project | null
  overriddenIn: (k: keyof Prefs) => Project[]
  /** Back to the user's value. */
  reset: (k: keyof Prefs) => void
  move: (k: keyof Prefs, to: 'shared' | 'local') => void
  pick: (projectId: string) => void
}

export const PrefScope = createContext<PrefScopeValue | null>(null)

const projectCanSet = (k: keyof Prefs | undefined): boolean => !!k && !APP_PREF_KEYS.includes(k)

/** User settings or one project's, like VS Code's User / Workspace tabs. */
export function ScopePicker({ scope, projects, onScope }: { scope: Project | null; projects: Project[]; onScope: (id: string) => void }): React.JSX.Element | null {
  if (!projects.length) return null
  return (
    <div style={{ width: 210, flex: 'none' }}>
      <Select value={scope?.id ?? ''} options={[['', 'User - all projects'], ...projects.map((p): [string, string] => [p.id, `Project: ${p.name}`])]} onChange={onScope} />
    </div>
  )
}

/** Under a field: where a project's own value is kept (or, for the user's, which projects override it). */
function PrefNote({ k, scope }: { k: keyof Prefs; scope: PrefScopeValue }): React.JSX.Element | null {
  const link = { color: 'var(--c-blue)', cursor: 'pointer', whiteSpace: 'nowrap' } as const
  const line = { display: 'flex', alignItems: 'center', gap: 6, font: `11px ${MONO}`, color: 'var(--t3)', whiteSpace: 'nowrap', minWidth: 0 } as const
  const p = scope.project
  if (!p) {
    const over = scope.overriddenIn(k)
    if (!over.length) return null
    return (
      <div style={line}>
        <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--c-amber)', flex: 'none' }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          Overridden in{' '}
          {over.map((o, i) => (
            <React.Fragment key={o.id}>
              {i ? ', ' : ''}
              <span onClick={() => scope.pick(o.id)} title={`Show ${o.name}'s settings`} style={link}>
                {o.name}
              </span>
            </React.Fragment>
          ))}
        </span>
      </div>
    )
  }
  const from = p.sources?.[k]
  if (!p.prefs || !(k in p.prefs) || !from) return null
  // (No moving while a file has an error - it couldn't be written.)
  const movable = !p.settingsError
  return (
    <div style={{ ...line, flexWrap: 'wrap', columnGap: 10, rowGap: 2 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ width: 5, height: 5, borderRadius: '50%', background: from === 'shared' ? 'var(--c-blue)' : 'var(--t3)', flex: 'none' }} />
        <span title={from === 'shared' ? '.switchyard/settings.json - committed, the same for the whole team' : '.switchyard/settings.local.json - this checkout only, never committed'}>
          {from === 'shared' ? 'Shared with team' : 'This checkout only'}
        </span>
      </span>
      {movable ? (
        <span
          onClick={() => scope.move(k, from === 'shared' ? 'local' : 'shared')}
          title={from === 'shared' ? 'Move it to settings.local.json - not committed' : 'Move it to settings.json - committed, for the whole team'}
          style={{ ...link, marginLeft: 'auto' }}
        >
          {from === 'shared' ? 'Only here' : 'Share'}
        </span>
      ) : null}
      {movable ? (
        <span onClick={() => scope.reset(k)} title="Remove it from the project's file - your user setting applies again" style={link}>
          Reset
        </span>
      ) : null}
    </div>
  )
}

export function Toggle({ on, disabled, onChange }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <UIToggle on={on} disabled={disabled} onChange={onChange} />
    </div>
  )
}

export function Seg({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <Segmented value={value} options={options} onChange={onChange} style={{ justifyContent: 'flex-end' }} />
    </div>
  )
}

/** Saves as you type (debounced), like the rest of the page. */
/** Settings → Board's columns: shown or not, their names, their card limits. */
export function ColumnsEditor({ prefs, set }: { prefs: Prefs; set: (patch: Partial<Prefs>) => void }): React.JSX.Element {
  const hidden = new Set(prefs.boardHidden ?? [])
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '18px minmax(0,1fr) 64px', gap: '6px 8px', alignItems: 'center' }}>
      <span />
      <span style={{ font: `10.5px ${MONO}`, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '.06em' }}>Name</span>
      <span style={{ font: `10.5px ${MONO}`, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '.06em' }}>Limit</span>
      {COLUMN_ORDER.map((col) => (
        <React.Fragment key={col}>
          <input
            type="checkbox"
            title={col === 'progress' ? 'In Progress always shows' : `Show ${COLUMN_LABEL[col]}`}
            disabled={col === 'progress'}
            checked={!hidden.has(col)}
            onChange={(e) => set({ boardHidden: e.target.checked ? [...hidden].filter((c) => c !== col) : [...hidden, col] })}
          />
          <TextField value={prefs.boardNames?.[col] ?? ''} placeholder={COLUMN_LABEL[col]} onChange={(v) => set({ boardNames: { ...prefs.boardNames, [col]: v.trim() || undefined } })} />
          <TextField
            value={prefs.wipLimits?.[col] ? String(prefs.wipLimits[col]) : ''}
            placeholder="-"
            onChange={(v) => {
              const n = Math.max(0, Math.floor(Number(v.replace(/[^\d]/g, '')) || 0))
              set({ wipLimits: { ...prefs.wipLimits, [col]: n || undefined } })
            }}
          />
        </React.Fragment>
      ))}
    </div>
  )
}

/** A project's saved commands: a name and a command per row. */
export function SavedCommands({ value, onChange }: { value: SavedCommand[]; onChange: (v: SavedCommand[]) => void }): React.JSX.Element {
  // Rows being typed in stay, even before they have a command.
  const [rows, setRows] = useState<SavedCommand[]>(value)
  const key = JSON.stringify(value)
  useEffect(() => {
    setRows((r) => (JSON.stringify(r.filter((c) => c.cmd.trim())) === key ? r : value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const set = (next: SavedCommand[]): void => {
    setRows(next)
    onChange(next.filter((c) => c.cmd.trim()).map((c) => ({ name: c.name.trim() || c.cmd.trim(), cmd: c.cmd.trim() })))
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {rows.map((c, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr) 24px', gap: 6, alignItems: 'center' }}>
          <TextField value={c.name} placeholder="name" onChange={(name) => set(rows.map((r, j) => (j === i ? { ...r, name } : r)))} />
          <TextField value={c.cmd} placeholder="npm run lint" onChange={(cmd) => set(rows.map((r, j) => (j === i ? { ...r, cmd } : r)))} />
          <IconButton title="Remove" onClick={() => set(rows.filter((_, j) => j !== i))}>
            <XIcon />
          </IconButton>
        </div>
      ))}
      <div>
        <Button size="xs" onClick={() => setRows([...rows, { name: '', cmd: '' }])}>
          Add command
        </Button>
      </div>
    </div>
  )
}

export function TextField({ value, placeholder, onChange }: { value: string; placeholder?: string; onChange: (v: string) => void }): React.JSX.Element {
  const [local, setLocal] = useState(value)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setLocal(value)
  }, [value, focused])
  useEffect(() => {
    if (local === value) return
    const t = setTimeout(() => onChange(local), 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local])
  return (
    <TextInput
      mono
      value={local}
      placeholder={placeholder}
      onChange={(e) => setLocal(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        if (local !== value) onChange(local)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
    />
  )
}

/** A dollar amount typed in ("$5", "12.5"): 0 when it's empty; nothing when it isn't a number. */
export function dollars(v: string, apply: (n: number) => void): void {
  const n = Number(v.replace(/[$\s,]/g, ''))
  if (!v.trim()) apply(0)
  else if (Number.isFinite(n) && n >= 0) apply(n)
}

export function splitList(v: string): string[] | undefined {
  const list = v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
  return list.length ? list : undefined
}

/** Multi-line field; saves as you type (debounced) like TextField. */
export function TextArea({ value, placeholder, rows, onChange }: { value: string; placeholder?: string; rows: number; onChange: (v: string) => void }): React.JSX.Element {
  const [local, setLocal] = useState(value)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setLocal(value)
  }, [value, focused])
  useEffect(() => {
    if (local === value) return
    const t = setTimeout(() => onChange(local), 500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local])
  return (
    <UITextArea
      mono
      value={local}
      placeholder={placeholder}
      rows={rows}
      onChange={(e) => setLocal(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        if (local !== value) onChange(local)
      }}
    />
  )
}

export function Select({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }): React.JSX.Element {
  return (
    <MenuSelect
      value={value}
      options={options}
      onChange={onChange}
      style={{
        height: 30,
        width: '100%',
        background: 'var(--bg-app)',
        border: '1px solid var(--bd-3)',
        borderRadius: 7,
        padding: '0 10px',
        color: 'var(--t1)',
        font: '12.5px var(--font-ui)'
      }}
    />
  )
}

export function ReadValue({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div
      title={typeof children === 'string' ? children : undefined}
      style={{ height: 30, display: 'flex', alignItems: 'center', padding: '0 10px', font: `12.5px ${MONO}`, color: 'var(--t2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
    >
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{children}</span>
    </div>
  )
}

export function NavHeading({ first, children }: { first?: boolean; children: React.ReactNode }): React.JSX.Element {
  return <SectionLabel style={{ padding: first ? '0 10px 8px' : '20px 10px 8px' }}>{children}</SectionLabel>
}

export function NavRow({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }): React.JSX.Element {
  return (
    <HoverText
      onClick={onClick}
      active={active}
      style={{ height: 28, padding: '0 10px', borderRadius: 7, display: 'flex', alignItems: 'center', background: active ? 'color-mix(in srgb, var(--ov) 7%, transparent)' : 'transparent', fontSize: 13 }}
    >
      {label}
    </HoverText>
  )
}

export function HoverText({ onClick, active, style, children }: { onClick: () => void; active?: boolean; style: React.CSSProperties; children: React.ReactNode }): React.JSX.Element {
  const [hover, setHover] = useState(false)
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ ...style, color: active || hover ? 'var(--t1)' : active === undefined ? 'var(--t3)' : 'var(--t2)', cursor: 'pointer' }}
    >
      {children}
    </div>
  )
}
