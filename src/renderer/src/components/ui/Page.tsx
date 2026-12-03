import type React from 'react'

/** The reading width of a page (Projects, Agents, Summary…): a centred column, as Claude's. */
export const PAGE_WIDTH = 1040

/** A page's padding that keeps its content in the centred column (at least `side` from the edges). */
export function pagePadding(top: number, bottom = top, side = 40): string {
  return `${top}px max(${side}px, calc((100% - ${PAGE_WIDTH}px) / 2)) ${bottom}px`
}

/** A page's title and the line beside or under it. */
export const PAGE_TITLE: React.CSSProperties = { font: '600 22px var(--font-ui)', letterSpacing: '-0.015em', color: 'var(--t1)' }
export const PAGE_META: React.CSSProperties = { font: '13px var(--font-ui)', color: 'var(--t3)' }
