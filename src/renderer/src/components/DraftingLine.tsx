import React from 'react'
import { cancelDraft, useDrafting, useQuickProgress } from '../lib/quickAgent'

/** An agent writing the task up: what it's reading now, and a way to stop it. */
export function DraftingLine({ taskId }: { taskId: string }): React.JSX.Element | null {
  const run = useDrafting(taskId)
  const what = useQuickProgress(run)
  if (!run) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '12px var(--font-ui)', color: 'var(--c-blue)', minWidth: 0 }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--c-blue)', flex: 'none', animation: 'sy-scene-pulse 1.2s ease-in-out infinite' }} />
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        Writing it up<span style={{ color: 'var(--t4)' }}>{what ? ` · ${what}` : '…'}</span>
      </span>
      <span
        onClick={(e) => {
          e.stopPropagation()
          cancelDraft(taskId)
        }}
        style={{ color: 'var(--t4)', cursor: 'pointer', flex: 'none' }}
      >
        stop
      </span>
    </div>
  )
}
