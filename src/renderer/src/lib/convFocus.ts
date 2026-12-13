import { useEffect, useState } from 'react'

/**
 * A message to show in a task's conversation (a search hit): the conversation view scrolls to it and
 * marks it, once it has the conversation - however long opening the task takes.
 */
let pending: { taskId: string; itemId: string } | null = null
const subs = new Set<() => void>()

export function focusConversationItem(taskId: string, itemId: string): void {
  pending = { taskId, itemId }
  subs.forEach((f) => f())
}

/** The message waiting to be shown in this task's conversation (still waiting). */
export function peekConvFocus(taskId: string): string | null {
  return pending?.taskId === taskId ? pending.itemId : null
}

export function clearConvFocus(): void {
  pending = null
}

/** Changes when a message is asked for. */
export function useConvFocusTick(): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    const f = (): void => setN((x) => x + 1)
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  }, [])
  return n
}
