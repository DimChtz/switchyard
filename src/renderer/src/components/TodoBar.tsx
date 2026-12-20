import React from 'react'
import type { InsightTodo } from '@shared/types'

/** More to-dos than this: one bar filled to how many are done, not a step each. */
const MAX_STEPS = 16

/**
 * How far the agent is through its to-do list, a step for each: done (green), on it now (blue,
 * breathing while it works), still to do (faint). Nothing when it hasn't made a list.
 */
export function TodoBar({ todos, working, height = 3 }: { todos: InsightTodo[] | null | undefined; working: boolean; height?: number }): React.JSX.Element | null {
  if (!todos?.length) return null
  const done = todos.filter((t) => t.status === 'completed').length
  const now = todos.find((t) => t.status === 'in_progress')
  const tip = `${done} of ${todos.length} to-dos done${now ? ` · now: ${now.text}` : ''}`
  const step = (st: InsightTodo['status']): React.CSSProperties => ({
    flex: 1,
    minWidth: 2,
    height,
    borderRadius: height,
    background: st === 'completed' ? 'var(--c-green)' : st === 'in_progress' ? 'var(--c-blue)' : 'color-mix(in srgb, var(--ov) 12%, transparent)',
    opacity: st === 'completed' ? 0.8 : 1
  })
  return (
    <span role="progressbar" aria-label="To-dos" aria-valuemin={0} aria-valuemax={todos.length} aria-valuenow={done} title={tip} style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
      {todos.length > MAX_STEPS ? (
        <span style={{ ...step('pending'), position: 'relative', overflow: 'hidden' }}>
          <span style={{ position: 'absolute', inset: 0, width: `${(done / todos.length) * 100}%`, background: 'var(--c-green)', opacity: 0.8 }} />
        </span>
      ) : (
        todos.map((t, i) => <span key={i} className={t.status === 'in_progress' && working ? 'sy-todo-now' : undefined} style={step(t.status)} />)
      )}
    </span>
  )
}
