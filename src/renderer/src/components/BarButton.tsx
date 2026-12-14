import React from 'react'
import { useHover } from '../lib/useHover'

/** A status bar icon button: a full-height target with a hover background. */
export function BarButton({ title, active, color, onMouseDown, onClick, children }: { title: string; active?: boolean; color?: string; onMouseDown?: (e: React.MouseEvent) => void; onClick?: () => void; children: React.ReactNode }): React.JSX.Element {
  const [hover, hoverProps] = useHover()
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onMouseDown={onMouseDown}
      onClick={onClick}
      {...hoverProps}
      style={{
        height: 22,
        minWidth: 28,
        padding: '0 6px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        border: 'none',
        borderRadius: 6,
        cursor: 'pointer',
        color: color ?? (hover || active ? 'var(--t1)' : 'var(--t3)'),
        background: hover || active ? 'color-mix(in srgb, var(--ov) 10%, transparent)' : 'transparent'
      }}
    >
      {children}
    </button>
  )
}
