import React from 'react'

/** The kit's chevron: a dropdown's (down), or a fold's (right when closed, down when open) - a thin stroke, not a solid triangle. */
export function Chevron({ dir = 'down', size = 10, style }: { dir?: 'down' | 'right' | 'up'; size?: number; style?: React.CSSProperties }): React.JSX.Element {
  const rot = dir === 'right' ? -90 : dir === 'up' ? 180 : 0
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden style={{ flex: 'none', transform: rot ? `rotate(${rot}deg)` : undefined, transition: 'transform .12s', ...style }}>
      <path d="M2.5 3.8 5 6.3l2.5-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
