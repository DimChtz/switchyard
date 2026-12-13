import React from 'react'

/** A pinned task's mark (a push pin), in the color it's given - amber where it says "pinned". */
export function PinIcon({ size = 11, color = 'var(--c-amber)', title, style }: { size?: number; color?: string; title?: string; style?: React.CSSProperties }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" aria-label={title ?? 'Pinned'} style={{ flex: 'none', ...style }}>
      {title ? <title>{title}</title> : null}
      <path d="M4 1.5h4L7.4 5l2 1.8H2.6l2-1.8L4 1.5Z" />
      <path d="M6 6.8V10.8" fill="none" strokeLinecap="round" strokeWidth="1.3" />
    </svg>
  )
}
