import React from 'react'
import { useAppStore } from '../../store/AppStore'
import { errText } from '../../lib/errors'
import { useHover } from '../../lib/useHover'
import { useActiveTheme, useThemes } from '../../lib/theme'
import type { Theme } from '@shared/themes'
import { Button, SectionLabel } from '../../components/ui'
import { Group, Head, MONO, Row } from './controls'

/** Themes: the built-in ones and the user's (JSON files in the themes folder), picked here. */
export function Appearance(): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const { themes, problems, dir } = useThemes()
  const active = useActiveTheme()
  const pref = state.prefs.theme || 'dark'
  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  const pick = (id: string): void => dispatch({ type: 'SET_PREFS', patch: { theme: id } })
  const duplicate = async (): Promise<void> => {
    try {
      const path = await window.api.themes.duplicate(active, `My ${active.name}`)
      const id = (path.split(/[\\/]/).pop() ?? '').replace(/\.json$/, '')
      dispatch({ type: 'TOAST', text: `Made ${path} - edit it and save to see the changes at once.`, tone: 'done' })
      // The folder's watcher reports the new file; pick it once it's there.
      setTimeout(() => pick(id), 500)
    } catch (err) {
      toastErr(err)
    }
  }
  const install = async (): Promise<void> => {
    try {
      const r = await window.api.themes.install()
      if (r) dispatch({ type: 'TOAST', text: [`Installed ${r.count} theme${r.count === 1 ? '' : 's'}`, ...r.problems].join(' · '), tone: r.count ? 'done' : undefined })
    } catch (err) {
      toastErr(err)
    }
  }
  const home = window.api.sys.homeDir
  const shownDir = dir.toLowerCase().startsWith(home.toLowerCase()) ? '~' + dir.slice(home.length).replace(/\\/g, '/') : dir
  const light = themes.find((t) => t.id === 'light')
  const dark = themes.find((t) => t.id === 'dark')
  return (
    <>
      <Head title="Appearance" sub="Themes color the whole app - the terminal and code editors too" />
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <SectionLabel style={{ paddingBottom: 10 }}>Theme</SectionLabel>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 12 }}>
          {dark && light ? <ThemeCard name="Match system" note="Light or dark, as the OS is" selected={pref === 'system'} left={dark} right={light} onClick={() => pick('system')} /> : null}
          {themes.map((t) => (
            <ThemeCard
              key={t.id}
              name={t.name}
              note={t.source === 'builtin' ? 'Built in' : t.source === 'override' ? `Built in · changed by ${t.file}` : (t.file ?? 'Custom')}
              selected={pref === t.id}
              left={t}
              onClick={() => pick(t.id)}
            />
          ))}
        </div>
      </div>
      {problems.length ? (
        <div
          style={{
            border: '1px solid color-mix(in srgb, var(--c-red) 40%, transparent)',
            background: 'color-mix(in srgb, var(--c-red) 6%, transparent)',
            borderRadius: 10,
            padding: '10px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 4
          }}
        >
          <div style={{ font: '500 12.5px var(--font-ui)', color: 'var(--c-red-soft)' }}>Some theme files have problems - what&apos;s wrong is left out, the rest applies</div>
          {problems.map((p) => (
            <div key={p} style={{ font: `12px ${MONO}`, color: 'var(--t2)', wordBreak: 'break-word' }}>
              {p}
            </div>
          ))}
        </div>
      ) : null}
      <Group title="Your themes" note="JSON files; saving one applies it at once">
        <Row label="Themes folder" sub={`${shownDir || 'themes'} - a theme with the id dark, light or retro replaces that one; README.md there lists every color`}>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => window.api.themes.openDir().catch(toastErr)} title={dir}>
              Open folder
            </Button>
          </div>
        </Row>
        <Row label="Start a theme" sub={`A copy of ${active.name} with every color spelled out, to change`}>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={duplicate}>Duplicate {active.name}</Button>
          </div>
        </Row>
        <Row label="Install a theme" sub="Copies .json theme files into the folder">
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={install}>Install…</Button>
          </div>
        </Row>
      </Group>
    </>
  )
}

/** A theme as a small picture of the app in its colors (two halves: "system"). */
function ThemeCard({ name, note, selected, left, right, onClick }: { name: string; note: string; selected: boolean; left: Theme; right?: Theme; onClick: () => void }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  const half = (t: Theme, clip?: string): React.JSX.Element => {
    const c = t.colors
    return (
      <div style={{ position: 'absolute', inset: 0, display: 'flex', background: c['bg-app'], clipPath: clip, fontFamily: t.fonts.ui }}>
        <div style={{ width: 38, background: c['bg-chrome'], borderRight: `1px solid ${c['bd-1']}`, padding: '8px 6px', display: 'flex', flexDirection: 'column', gap: 5 }}>
          {[0.9, 0.6, 0.7].map((w, i) => (
            <div key={i} style={{ height: 4, width: `${w * 100}%`, borderRadius: 2, background: i === 0 ? c.t2 : c.t4 }} />
          ))}
        </div>
        <div style={{ flex: 1, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: c.t1, whiteSpace: 'nowrap' }}>Aa</div>
          <div style={{ background: c['bg-panel'], border: `1px solid ${c['bd-2']}`, borderRadius: 6, padding: 5, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <span style={{ width: 5, height: 5, borderRadius: '50%', background: c['c-green'] }} />
              <div style={{ height: 3, flex: 1, borderRadius: 2, background: c.t2 }} />
            </div>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <span style={{ width: 5, height: 5, borderRadius: '50%', background: c['c-amber'] }} />
              <div style={{ height: 3, width: '60%', borderRadius: 2, background: c.t3 }} />
            </div>
          </div>
          <div style={{ height: 8, width: 34, borderRadius: 4, background: c['c-blue'] }} />
        </div>
        {t.effects.scanlines ? <div style={{ position: 'absolute', inset: 0, background: `repeating-linear-gradient(to bottom, transparent 0, transparent 2px, color-mix(in srgb, ${c.sh} 25%, transparent) 3px, transparent 4px)` }} /> : null}
      </div>
    )
  }
  return (
    <div onClick={onClick} {...hoverProps} style={{ display: 'flex', flexDirection: 'column', gap: 8, cursor: 'pointer' }}>
      <div
        style={{
          position: 'relative',
          height: 96,
          borderRadius: 10,
          overflow: 'hidden',
          border: `1.5px solid ${selected ? 'var(--c-blue)' : hover ? 'var(--bd-5)' : 'var(--bd-3)'}`,
          boxShadow: selected ? '0 0 0 3px color-mix(in srgb, var(--c-blue) 22%, transparent)' : 'none'
        }}
      >
        {half(left)}
        {right ? half(right, 'polygon(62% 0, 100% 0, 100% 100%, 38% 100%)') : null}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ font: '500 13px var(--font-ui)', color: selected ? 'var(--t1)' : 'var(--t2)' }}>{name}</span>
        <span style={{ font: `11px ${MONO}`, color: 'var(--t4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={note}>
          {note}
        </span>
      </div>
    </div>
  )
}

/* ---------- keyboard shortcuts ---------- */
