import type { Prefs, Project, Task } from '@shared/types'
import { shareTaskPage } from './sharePage'
import { draftRepeat, openRepeat } from './repeats'
import { openPr } from '../screens/workspace/PrTab'
import { draftTask, quickState } from './quickAgent'
import { askSplit } from '../components/SplitTaskModal'
import { popOutTask, thisSatellite } from './satellites'
import type { Action } from '../store/types'
import { submenu, type MenuItem } from '../components/ui'
import { deleteTaskItems, removeProject } from './taskActions'
import { revealLabel } from './keys'
import { errText } from './errors'
import { shortcut } from './shortcuts'
import { taskRoot } from './multiRepo'
import { cantFork } from './agentSessions'
import { askFork } from '../components/ForkTaskModal'

type Dispatch = (action: Action) => void

/**
 * The right-click menus of a task and of a project - the same wherever the
 * task or project shows up (board, sidebar, dashboard, agents, workspace).
 */

/** A folder's "Open in" items - file manager, terminal, editor - as one submenu (and its path to copy, kept apart). */
function openFolderIn(path: string, dispatch: Dispatch): MenuItem[] {
  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  return submenu('Open folder in', [
    { label: revealLabel.replace(/^Reveal in /, ''), onClick: () => window.api.sys.showItem(path).catch(toastErr) },
    { label: 'External terminal', onClick: () => window.api.sys.openTerminal(path).catch(toastErr) },
    { label: 'Editor', onClick: () => window.api.sys.openInEditor(path).catch(toastErr) }
  ])
}

/** Open-in-the-system items for a folder: file manager, terminal, editor, path. */
export function folderItems(path: string, dispatch: Dispatch): MenuItem[] {
  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  return [
    { label: revealLabel, separatorBefore: true, onClick: () => window.api.sys.showItem(path).catch(toastErr) },
    { label: 'Open in External Terminal', onClick: () => window.api.sys.openTerminal(path).catch(toastErr) },
    { label: 'Open in Editor', onClick: () => window.api.sys.openInEditor(path).catch(toastErr) },
    { label: 'Copy Path', onClick: () => window.api.sys.copy(path) }
  ]
}

export function taskMenuItems(
  task: Task,
  project: Project | undefined,
  prefs: Prefs,
  dispatch: Dispatch,
  opts: { rename?: () => void; editDesc?: () => void; inWorkspace?: boolean; projects?: Project[]; /** Open it beside the open task (only offered when there's one to be beside). */ beside?: () => void } = {}
): MenuItem[] {
  // The scratchpad: just the folder it's in.
  if (task.scratch) return [...(opts.inWorkspace ? [] : [{ label: 'Open scratchpad', onClick: () => dispatch({ type: 'OPEN_SCRATCH', projectId: task.projectId }) }]), ...folderItems(task.worktreePath ?? project?.repoPath ?? '', dispatch)]
  const startable = !task.worktreePath && (task.col === 'backlog' || task.col === 'ready')
  const finishes = task.finishOnMerge ?? prefs.finishOnPrMerge
  const newWindow: MenuItem[] = task.worktreePath && !thisSatellite ? [{ label: 'Open in new window', onClick: () => popOutTask(task, dispatch) }] : []
  const open: MenuItem[] = opts.inWorkspace
    ? newWindow
    : [
        task.worktreePath
          ? { label: 'Open workspace', onClick: () => dispatch({ type: 'OPEN_TASK', taskId: task.id }) }
          : startable
            ? { label: 'Start with agent…', shortcut: shortcut('start-task'), onClick: () => dispatch({ type: 'OPEN_START_MODAL', taskId: task.id }) }
            : { label: 'Open', onClick: () => dispatch({ type: 'OPEN_TASK', taskId: task.id }) },
        ...(opts.beside && task.worktreePath ? [{ label: 'Open to the side', shortcut: 'Alt+Click', onClick: opts.beside }] : []),
        ...newWindow
      ]
  const sleep: MenuItem[] = task.sleeping
    ? [
        { label: 'Wake now', onClick: () => dispatch({ type: 'WAKE_TASK', taskId: task.id }) },
        { label: 'Don’t wake it', onClick: () => dispatch({ type: 'CANCEL_SLEEP', taskId: task.id }) }
      ]
    : []
  const queue: MenuItem[] = task.queued
    ? [{ label: 'Remove from queue', onClick: () => dispatch({ type: 'UNQUEUE_TASK', taskId: task.id }) }]
    : startable
      ? [{ label: prefs.maxAgents ? 'Add to queue' : 'Start in background', onClick: () => dispatch({ type: 'QUEUE_TASKS', taskIds: [task.id] }) }]
      : []
  // Its pull request (and issue): one entry, opening onto where to see it.
  const issue: MenuItem[] = task.issue ? [{ label: `Open issue #${task.issue.number}`, onClick: () => window.api.sys.openExternal(task.issue!.url) }] : []
  const links: MenuItem[] = task.pr
    ? submenu(`Pull request${task.pr.number ? ` #${task.pr.number}` : ''}`, [
        {
          label: 'Open in Switchyard',
          onClick: () => {
            if (!opts.inWorkspace) dispatch({ type: 'OPEN_TASK', taskId: task.id })
            openPr(task.pr!.url, task.id)
          }
        },
        { label: 'Open in browser', onClick: () => window.api.sys.openExternal(task.pr!.url) },
        ...issue.map((it) => ({ ...it, separatorBefore: true }))
      ])
    : issue
  const edits: MenuItem[] = [
    { label: task.pinnedAt ? 'Unpin' : 'Pin', onClick: () => dispatch({ type: 'PIN_TASK', taskId: task.id, pinned: !task.pinnedAt }) },
    // Set aside (its agent paused, out of the other tasks' sight) - and back.
    ...(task.col === 'parked'
      ? [{ label: 'Unpark (back to In Progress)', onClick: () => dispatch({ type: 'MOVE_TASK', id: task.id, col: 'progress' }) }]
      : task.col === 'progress' || task.col === 'review'
        ? [{ label: 'Park', onClick: () => dispatch({ type: 'MOVE_TASK', id: task.id, col: 'parked' }) }]
        : []),
    ...(opts.rename ? [{ label: 'Rename', onClick: opts.rename }] : []),
    // What its pull request's merge does to it: finish it, or keep it (its own choice - else the project's setting).
    ...(task.branch && !task.inPlace && task.col !== 'done'
      ? submenu('When its PR is merged', [
          { label: 'Finish the task', desc: 'to Done, its worktree removed', checked: finishes, onClick: () => dispatch({ type: 'SET_TASK_FINISH_ON_MERGE', taskId: task.id, finish: true }) },
          { label: 'Keep it open', desc: 'it stays where it is', checked: !finishes, onClick: () => dispatch({ type: 'SET_TASK_FINISH_ON_MERGE', taskId: task.id, finish: false }) }
        ])
      : []),
    ...(opts.editDesc ? [{ label: 'Edit description', onClick: opts.editDesc }] : []),
    // Not started yet: an agent reads the code and writes it up.
    ...(!task.worktreePath && (task.col === 'backlog' || task.col === 'ready') && project?.repoPath
      ? [{ label: 'Write it up with the agent', onClick: () => void draftTask(task.id, quickState, dispatch) }]
      : [])
  ]
  // New tasks from this one: one that builds on it, a fork, smaller ones, the same again on a schedule.
  const spawn: MenuItem[] = [
    // A next step that needs this one's changes: its branch starts from this one's (one in the project folder has none).
    ...(task.col !== 'done' && !task.inPlace
      ? [
          {
            label: 'New task building on this',
            onClick: () => {
              dispatch({ type: 'NAV', view: 'board', projectId: task.projectId })
              dispatch({ type: 'BEGIN_ADD_TASK', after: task.id })
            }
          }
        ]
      : []),
    // Another way from here: its work and conversation copied to a new task (beside it).
    ...(task.col !== 'done' && !cantFork(task) ? [{ label: 'Fork…', onClick: () => askFork(task.id) }] : []),
    ...(!task.worktreePath && (task.col === 'backlog' || task.col === 'ready') && project?.repoPath ? [{ label: 'Split into smaller tasks…', onClick: () => askSplit(task.id) }] : []),
    { label: 'Repeat on a schedule…', onClick: () => openRepeat({ kind: 'edit', rule: draftRepeat(task.projectId, { title: task.title.replace(/ · [A-Z][a-z]{2} \d{1,2}$/, ''), desc: task.desc }) }) }
  ]
  // Copy what names it (or where it is), or share it as a page.
  const root = task.worktreePath ? taskRoot(task) : null
  const copies: MenuItem[] = [
    { label: 'Key', sub: task.key, onClick: () => window.api.sys.copy(task.key) },
    ...(task.branch ? [{ label: 'Branch name', sub: task.branch, onClick: () => window.api.sys.copy(task.branch!) }] : []),
    ...(root ? [{ label: 'Folder path', onClick: () => window.api.sys.copy(root) }] : []),
    ...(task.agentKind ? [{ label: 'Share as a page…', separatorBefore: true, onClick: () => void shareTaskPage(task, project, dispatch) }] : [])
  ]
  const del = deleteTaskItems(task, project, dispatch, opts.projects)
  return [
    ...open,
    ...sleep,
    ...queue,
    ...links,
    ...sep(edits),
    ...sep([...submenu('New task from this', spawn), ...submenu('Copy', copies), ...(root ? openFolderIn(root, dispatch) : [])]),
    // (Two ways to delete: one entry opening onto both.)
    ...(del.length > 1
      ? submenu(
          'Delete',
          [
            { ...del[0], separatorBefore: false, label: 'Task only - keep its worktree…' },
            { ...del[1], separatorBefore: false, label: 'Task and its worktree…' }
          ],
          { danger: true, separatorBefore: true }
        )
      : del)
  ]
}

export function projectMenuItems(project: Project, tasks: Task[], dispatch: Dispatch, opts: { github?: boolean; muted?: string[] } = {}): MenuItem[] {
  const muted = opts.muted?.includes(project.id)
  return [
    { label: 'Open board', onClick: () => dispatch({ type: 'NAV', view: 'board', projectId: project.id }) },
    { label: 'Open scratchpad', onClick: () => dispatch({ type: 'OPEN_SCRATCH', projectId: project.id }) },
    {
      label: 'New task',
      onClick: () => {
        dispatch({ type: 'NAV', view: 'board', projectId: project.id })
        dispatch({ type: 'BEGIN_ADD_TASK' })
      }
    },
    ...(opts.github ? [{ label: 'Import GitHub issues…', onClick: () => dispatch({ type: 'OPEN_ISSUES', projectId: project.id }) }] : []),
    { label: 'Repeating tasks…', onClick: () => openRepeat({ kind: 'list', projectId: project.id }) },
    { label: 'Project settings', shortcut: shortcut('project-settings'), onClick: () => dispatch({ type: 'OPEN_SETTINGS', section: `project:${project.id}` }) },
    ...(opts.muted
      ? [
          {
            label: muted ? 'Unmute notifications' : 'Mute notifications',
            onClick: () => {
              const next = muted ? opts.muted!.filter((id) => id !== project.id) : [...opts.muted!, project.id]
              dispatch({ type: 'SET_PREFS', patch: { mutedProjects: next } })
              dispatch({ type: 'TOAST', text: muted ? `${project.name} notifies again.` : `${project.name} is muted - no notifications from its tasks.` })
            }
          }
        ]
      : []),
    ...folderItems(project.repoPath, dispatch),
    { label: 'Remove project…', danger: true, separatorBefore: true, onClick: () => removeProject(project, tasks, dispatch) }
  ]
}

/** A group that starts after a separator (when it has anything). */
function sep(items: MenuItem[]): MenuItem[] {
  return items.map((it, i) => (i === 0 ? { ...it, separatorBefore: true } : it))
}
