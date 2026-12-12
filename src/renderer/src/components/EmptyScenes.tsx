import React from 'react'

/**
 * Small looping pictures for the empty screens - what each screen is for, shown rather than told: a
 * card moving across the board, agents working and waiting, an inbox emptying, a branch merging.
 * Drawn in the theme's colours; still when the system asks for reduced motion.
 */

export type SceneName = 'board' | 'agents' | 'inbox' | 'processes' | 'prs' | 'summary' | 'team' | 'worktrees' | 'notes'

const frame = { stroke: 'var(--bd-5)', fill: 'none', strokeWidth: 1 }
const faint = { fill: 'color-mix(in srgb, var(--ov) 7%, transparent)' }

function Board(): React.JSX.Element {
  return (
    <>
      {[8, 60, 112].map((x) => (
        <rect key={x} x={x} y={8} width={44} height={68} rx={5} {...frame} />
      ))}
      <rect x={13} y={18} width={34} height={12} rx={3} {...faint} />
      <rect x={117} y={18} width={34} height={12} rx={3} {...faint} />
      <rect x={117} y={34} width={34} height={12} rx={3} {...faint} />
      <g className="sy-scene-board-card">
        <rect x={13} y={36} width={34} height={14} rx={3} fill="var(--bg-panel)" stroke="var(--c-blue)" strokeWidth={1} />
        <circle cx={19} cy={43} r={2} fill="var(--c-green)" className="sy-scene-pulse" />
        <rect x={24} y={41.5} width={18} height={3} rx={1.5} fill="var(--t4)" />
      </g>
    </>
  )
}

function Agents(): React.JSX.Element {
  const rows: [number, string, string][] = [
    [14, 'var(--c-green)', 'sy-scene-pulse'],
    [38, 'var(--c-amber)', 'sy-scene-blink'],
    [62, 'var(--c-green)', 'sy-scene-pulse sy-scene-late']
  ]
  return (
    <>
      {rows.map(([y, c, cls]) => (
        <g key={y}>
          <rect x={10} y={y - 8} width={140} height={16} rx={4} {...frame} />
          <circle cx={20} cy={y} r={3} fill={c} className={cls} />
          <rect x={30} y={y - 2} width={70} height={4} rx={2} fill="var(--t5)" className={y === 38 ? undefined : 'sy-scene-grow'} />
        </g>
      ))}
    </>
  )
}

function Inbox(): React.JSX.Element {
  return (
    <>
      <rect x={30} y={6} width={100} height={72} rx={6} {...frame} />
      {[0, 1, 2].map((i) => (
        <g key={i} className={`sy-scene-inbox sy-scene-inbox-${i}`}>
          <rect x={38} y={14 + i * 20} width={84} height={14} rx={3} {...faint} />
          <circle cx={46} cy={21 + i * 20} r={2.5} fill={i === 1 ? 'var(--c-red)' : 'var(--c-amber)'} />
          <rect x={53} y={19.5 + i * 20} width={50} height={3} rx={1.5} fill="var(--t4)" />
        </g>
      ))}
      <path d="M72 44l6 6 12-13" stroke="var(--c-green)" strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" className="sy-scene-check" />
    </>
  )
}

function Processes(): React.JSX.Element {
  return (
    <>
      {[18, 44].map((y, i) => (
        <g key={y}>
          <rect x={14} y={y} width={132} height={18} rx={4} {...frame} />
          <rect x={20} y={y + 7} width={60} height={4} rx={2} fill="var(--t5)" />
          <rect x={100} y={y + 4} width={38} height={10} rx={3} fill="color-mix(in srgb, var(--c-green) 18%, transparent)" />
          <rect x={104} y={y + 7.5} width={30} height={3} rx={1.5} fill="var(--c-green)" className={`sy-scene-grow${i ? ' sy-scene-late' : ''}`} />
        </g>
      ))}
    </>
  )
}

function Prs(): React.JSX.Element {
  return (
    <>
      <path d="M14 60H146" stroke="var(--t4)" strokeWidth={1.6} fill="none" />
      <path d="M40 60C52 60 52 24 66 24H104C118 24 118 60 130 60" stroke="var(--c-blue)" strokeWidth={1.6} fill="none" className="sy-scene-draw" />
      <circle cx={40} cy={60} r={3.5} fill="var(--t3)" />
      <circle r={3.5} fill="var(--c-blue)" className="sy-scene-travel" style={{ offsetPath: "path('M40 60C52 60 52 24 66 24H104C118 24 118 60 130 60')" } as React.CSSProperties} />
      <circle cx={130} cy={60} r={4.5} fill="var(--c-green)" className="sy-scene-pop" />
    </>
  )
}

function Summary(): React.JSX.Element {
  const bars = [30, 52, 22, 64, 40, 56]
  return (
    <>
      <path d="M14 74H146" stroke="var(--bd-5)" strokeWidth={1} />
      {bars.map((h, i) => (
        <rect key={i} x={22 + i * 21} y={74 - h} width={12} height={h} rx={2} fill={i === 3 ? 'var(--c-green)' : 'var(--t5)'} className="sy-scene-bar" style={{ animationDelay: `${i * 0.12}s`, transformOrigin: `${28 + i * 21}px 74px` } as React.CSSProperties} />
      ))}
    </>
  )
}

function Team(): React.JSX.Element {
  return (
    <>
      <g className="sy-scene-msg sy-scene-msg-0">
        <rect x={14} y={10} width={86} height={20} rx={8} {...faint} stroke="var(--bd-4)" />
        <circle cx={24} cy={20} r={3} fill="var(--c-blue)" />
        <rect x={32} y={18.5} width={56} height={3} rx={1.5} fill="var(--t4)" />
      </g>
      <g className="sy-scene-msg sy-scene-msg-1">
        <rect x={60} y={36} width={86} height={20} rx={8} {...faint} stroke="var(--bd-4)" />
        <circle cx={136} cy={46} r={3} fill="var(--c-green)" />
        <rect x={70} y={44.5} width={56} height={3} rx={1.5} fill="var(--t4)" />
      </g>
      <g className="sy-scene-msg sy-scene-msg-2">
        <rect x={14} y={62} width={60} height={16} rx={7} {...faint} stroke="var(--bd-4)" />
        <rect x={22} y={68.5} width={40} height={3} rx={1.5} fill="var(--t4)" />
      </g>
    </>
  )
}

function Worktrees(): React.JSX.Element {
  return (
    <>
      <path d="M20 70V14" stroke="var(--t4)" strokeWidth={1.6} />
      {[24, 44].map((y, i) => (
        <g key={y}>
          <path d={`M20 ${y + 26}C20 ${y + 8} 40 ${y} 60 ${y}H120`} stroke={i ? 'var(--c-green)' : 'var(--c-blue)'} strokeWidth={1.6} fill="none" className={`sy-scene-draw${i ? ' sy-scene-late' : ''}`} />
          <rect x={122} y={y - 7} width={26} height={14} rx={3} {...frame} />
        </g>
      ))}
      <circle cx={20} cy={70} r={3.5} fill="var(--t3)" />
    </>
  )
}

function Notes(): React.JSX.Element {
  return (
    <>
      <rect x={44} y={6} width={72} height={74} rx={5} {...frame} />
      <rect x={52} y={16} width={36} height={5} rx={2} fill="var(--t3)" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={52} y={30 + i * 10} width={i === 3 ? 30 : 56} height={3} rx={1.5} fill="var(--t5)" className="sy-scene-type" style={{ animationDelay: `${i * 0.5}s`, transformOrigin: '52px 0' } as React.CSSProperties} />
      ))}
    </>
  )
}

const SCENES: Record<SceneName, () => React.JSX.Element> = { board: Board, agents: Agents, inbox: Inbox, processes: Processes, prs: Prs, summary: Summary, team: Team, worktrees: Worktrees, notes: Notes }

export function EmptyScene({ name }: { name: SceneName }): React.JSX.Element {
  const S = SCENES[name]
  return (
    <svg width={160} height={84} viewBox="0 0 160 84" aria-hidden style={{ display: 'block', marginBottom: 6, overflow: 'visible' }}>
      <S />
    </svg>
  )
}
