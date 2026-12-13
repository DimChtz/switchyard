import React from 'react'

/**
 * The close / remove mark, drawn (a "×" character is too small at text sizes): 12 px in buttons, as the
 * workspace's tabs have it; smaller inside chips and text.
 */
export function XIcon({ size = 12, strokeWidth = 1.3 }: { size?: number; strokeWidth?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" aria-hidden style={{ flex: 'none', display: 'block' }}>
      <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
    </svg>
  )
}
