import React, { useEffect, useRef, useState } from 'react'
import type { Task } from '@shared/types'
import { Button, FooterNote, Modal, ModalFooter, TextArea, TextInput } from './ui'
import { useDispatch, useGetState } from '../store/AppStore'
import { cantFork, forkTask } from '../lib/agentSessions'
import { AGENTS } from '@shared/constants'

let show: ((taskId: string) => void) | null = null

/** Asks what the fork is for, then forks the task (see forkTask). */
export function askFork(taskId: string): void {
  show?.(taskId)
}

/** Mounted once (App). */
export function ForkTaskHost(): React.JSX.Element | null {
  const [taskId, setTaskId] = useState<string | null>(null)
  useEffect(() => {
    show = setTaskId
    return () => {
      show = null
    }
  }, [])
  const getState = useGetState()
  const task = taskId ? getState().tasks.find((t) => t.id === taskId) : undefined
  if (!task) return null
  return <ForkTaskModal key={task.id} task={task} onClose={() => setTaskId(null)} />
}

function ForkTaskModal({ task, onClose }: { task: Task; onClose: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const getState = useGetState()
  const [title, setTitle] = useState(`${task.title} (fork)`)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)
  const why = cantFork(task)
  const agent = AGENTS.find((a) => a.kind === task.agentKind)
  const sameConversation = task.agentKind === 'claude' && !!task.session?.id

  useEffect(() => titleRef.current?.select(), [])

  const fork = async (): Promise<void> => {
    if (why || busy) return
    setBusy(true)
    const made = await forkTask(task.id, { title, instruction }, getState, dispatch)
    setBusy(false)
    if (made) onClose()
  }

  return (
    <Modal width={520} top={120} kicker={`Fork ${task.key}`} title="Try another way, from here" onClose={onClose}>
      <div
        style={{ padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: 12 }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') onClose()
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (e.target as HTMLElement).tagName === 'INPUT')) {
            e.preventDefault()
            fork()
          }
        }}
      >
        <div style={{ font: '13px/1.5 var(--font-ui)', color: 'var(--t3)' }}>
          A new task on a new branch, starting from {task.key}'s work as it is now - uncommitted changes too.{' '}
          {sameConversation
            ? `Its ${agent?.name ?? 'agent'} continues the same conversation as a copy; ${task.key}'s carries on untouched.`
            : `A new ${agent?.name ?? 'agent'} session picks up from the work (only Claude Code's conversation can be copied).`}{' '}
          It opens beside {task.key}.
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, font: '12px var(--font-ui)', color: 'var(--t3)' }}>
          Title
          <TextInput ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, font: '12px var(--font-ui)', color: 'var(--t3)' }}>
          What should the fork try? (optional - empty: it waits for you)
          <TextArea rows={4} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. Use a reducer instead of the event bus, and compare." />
        </label>
      </div>
      <ModalFooter>
        {why ? <FooterNote tone="danger">{why}</FooterNote> : <FooterNote>Ctrl+Enter forks</FooterNote>}
        <Button size="lg" hint="esc" onClick={onClose}>
          Cancel
        </Button>
        <Button size="lg" variant="primary" disabled={!!why || busy} onClick={fork}>
          {busy ? 'Forking…' : 'Fork task'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
