import React, { useState } from 'react'
import { Menu, type MenuAnchor } from './ui'
import { PRESETS, autoReview, setAutoReview, usePreset, type Preset } from '../lib/wsPresets'
import { requestWorkspace } from '../lib/workspaceBus'
import { shortcut } from '../lib/shortcuts'

const ICON: Record<Preset, React.JSX.Element> = {
  // Two side by side, the left wider.
  build: (
    <>
      <rect x="1.5" y="2.5" width="11" height="9" rx="1.3" />
      <path d="M8 2.5v9" />
    </>
  ),
  // The left wide, a narrow right.
  review: (
    <>
      <rect x="1.5" y="2.5" width="11" height="9" rx="1.3" />
      <path d="M9.6 2.5v9M3.6 5.4h3.6M3.6 7.4h3.6M3.6 9.4h2.2" />
    </>
  ),
  // One over two.
  debug: (
    <>
      <rect x="1.5" y="2.5" width="11" height="9" rx="1.3" />
      <path d="M1.5 7.4h11M7 7.4v4.1" />
    </>
  )
}

/** Build · Review · Debug - the task's workspace layout, in its header. */
export function LayoutSwitch({ taskId }: { taskId: string }): React.JSX.Element {
  const current = usePreset(taskId)
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  return (
    <span
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      style={{ display: 'flex', alignItems: 'center', gap: 1, padding: 2, borderRadius: 7, border: '1px solid var(--bd-2)', flex: 'none' }}
    >
      {PRESETS.map((p) => {
        const key = shortcut(`ws-layout-${p.id}`)
        return (
          <span
            key={p.id}
            onClick={(e) => requestWorkspace('layout', taskId, { preset: p.id, fresh: e.altKey })}
            title={`${p.label} - ${p.tip}. Alt-click: as the preset is, not as you left it${key ? ` (${key})` : ''}`}
            style={{ width: 24, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 5, cursor: 'pointer', color: current === p.id ? 'var(--t1)' : 'var(--t4)', background: current === p.id ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : 'transparent' }}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round">
              {ICON[p.id]}
            </svg>
          </span>
        )
      })}
      {menu ? (
        <Menu
          anchor={menu}
          items={[
            ...PRESETS.map((p) => ({ label: `Reset ${p.label} to the preset`, onClick: () => requestWorkspace('layout', taskId, { preset: p.id, fresh: true }) })),
            { label: 'Switch to Review when a task moves to Review', checked: autoReview(), separatorBefore: true, onClick: () => setAutoReview(!autoReview()) }
          ]}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </span>
  )
}
