import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { IPC } from '@shared/ipc'
import type { TextSearchOptions, TextSearchResult } from '@shared/textSearch'
import type { Theme } from '@shared/themes'
import type { UsageEntry } from '@shared/usage'
import type { DiskFree, LeftoverFolder, WorktreeSize } from '@shared/diskSpace'
import type { WorktreeEnvInfo } from '@shared/worktreeEnv'
import type { LocalModel, LocalProvider } from '@shared/localModels'
import type { PackagePreview, PluginCommandContext, PluginInfo, PluginUiEvent } from '@shared/plugins'
import type {
  ActivityEvent,
  ProcessSnapshot,
  BaseStatus,
  PrDetails,
  FileDoc,
  EditorConfigProps,
  ActivityLog,
  OutsideItem,
  MapActivity,
  MapTree,
  AgentKind,
  AgentStatusUpdate,
  BranchInfo,
  BranchResult,
  CliRequest,
  Issue,
  Note,
  NoteDraft,
  NoteImportResult,
  Notice,
  ThemesState,
  TranscriptSummary,
  PullRequest,
  RemoteInfo,
  PtyInfo,
  DiffLine,
  DiffOptions,
  DiffScope,
  DiffStat,
  SyncState,
  Blame,
  FileCommit,
  StashEntry,
  DepShare,
  OpenPr,
  FileDiff,
  FileEntry,
  CaptureClip,
  CaptureShow,
  CaptureSubmit,
  FilesPatch,
  CheckoutFiles,
  BrowseEntry,
  BrowsePlace,
  EditorOption,
  GitWorktreeInfo,
  MenuModel,
  MenuRole,
  Prefs,
  KeybindingsState,
  RepoScan,
  SettingsFileError,
  ShellOption,
  NotifyAction,
  Project,
  ProjectMeta,
  PtySpawnOptions,
  RepoInfo,
  ReviewComment,
  CommentsChange,
  Checkpoint,
  ConflictReport,
  AgentLimit,
  TeamMessage,
  AgentToolRequest,
  RewindResult,
  Task,
  UpdateState,
  WorktreeStatus, AgentInsight, Conversation, ConvHit, ConvItem, RepeatRule, SatelliteSpec, PrFull, PrAction, PrCheckLog } from '@shared/types'

// In development, every call to the main process is timed (window.api.perf, and slow ones logged).
const DEV = !!process.env['ELECTRON_RENDERER_URL']
const ipcStats = new Map<string, { n: number; ms: number; max: number }>()
const SLOW_MS = 150
function invoke<T = never>(channel: string, ...args: unknown[]): Promise<T> {
  if (!DEV) return ipcRenderer.invoke(channel, ...args)
  const t0 = performance.now()
  const done = (): void => {
    const ms = performance.now() - t0
    const st = ipcStats.get(channel) ?? { n: 0, ms: 0, max: 0 }
    st.n++
    st.ms += ms
    st.max = Math.max(st.max, ms)
    ipcStats.set(channel, st)
    if (ms > SLOW_MS) console.warn(`[perf] slow IPC ${channel}: ${Math.round(ms)}ms`)
  }
  const p = ipcRenderer.invoke(channel, ...args)
  p.then(done, done)
  return p
}

const api = {
  /** Development only: the main-process calls made, by channel - count, total and slowest ms. */
  perf: {
    ipcStats: (): { channel: string; n: number; ms: number; max: number }[] => [...ipcStats].map(([channel, s]) => ({ channel, ...s })).sort((a, b) => b.ms - a.ms),
    resetIpc: (): void => ipcStats.clear()
  },
  store: {
    getProjects: (): Promise<Project[]> => invoke(IPC.storeGetProjects),
    addProject: (project: Project): Promise<Project[]> => invoke(IPC.storeAddProject, project),
    updateProject: (id: string, patch: Partial<Project>): Promise<Project | null> =>
      invoke(IPC.storeUpdateProject, id, patch),
    removeProject: (id: string): Promise<Project[]> => invoke(IPC.storeRemoveProject, id),
    getTasks: (): Promise<Task[]> => invoke(IPC.storeGetTasks),
    addTask: (task: Task): Promise<Task[]> => invoke(IPC.storeAddTask, task),
    updateTask: (id: string, patch: Partial<Task>): Promise<Task | null> =>
      invoke(IPC.storeUpdateTask, id, patch),
    deleteTask: (id: string): Promise<Task[]> => invoke(IPC.storeDeleteTask, id),
    setTasks: (tasks: Task[]): Promise<Task[]> => invoke(IPC.storeSetTasks, tasks),
    /** Saves the tasks before this returns (the window is closing). */
    setTasksNow: (tasks: Task[]): void => void ipcRenderer.sendSync(IPC.storeSetTasksNow, tasks),
    /** The highest task number each project has used (keys are never given out twice). */
    keyHigh: (): Promise<Record<string, number>> => invoke(IPC.storeKeyHigh),
    getComments: (): Promise<ReviewComment[]> => invoke(IPC.storeGetComments),
    addComment: (comment: ReviewComment): Promise<ReviewComment[]> => invoke(IPC.storeAddComment, comment),
    deleteComment: (id: string): Promise<void> => invoke(IPC.storeDeleteComment, id),
    getNotices: (): Promise<Notice[]> => invoke(IPC.storeGetNotices),
    /** Repeating tasks (their schedules). */
    getRepeats: (): Promise<RepeatRule[]> => invoke(IPC.storeGetRepeats),
    setRepeats: (rules: RepeatRule[]): Promise<void> => invoke(IPC.storeSetRepeats, rules),
    setNotices: (notices: Notice[]): Promise<void> => invoke(IPC.storeSetNotices, notices),
    updateComments: (patches: { id: string; patch: Partial<ReviewComment> }[]): Promise<ReviewComment[]> => invoke(IPC.storeUpdateComments, patches),
    clearTaskData: (taskIds: string[]): Promise<void> => invoke(IPC.storeClearTaskData, taskIds),
    getViewedFiles: (taskId: string): Promise<string[]> => invoke(IPC.storeGetViewedFiles, taskId),
    setFileViewed: (taskId: string, path: string, viewed: boolean): Promise<void> =>
      invoke(IPC.storeSetFileViewed, taskId, path, viewed),
    /** An agent answered review comments (they're in the comments' threads). */
    onCommentsChanged: (cb: (change: CommentsChange) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, change: CommentsChange): void => cb(change)
      ipcRenderer.on(IPC.commentsChanged, handler)
      return () => ipcRenderer.removeListener(IPC.commentsChanged, handler)
    }
  },
  /** Switchyard's log file (Help → Open Logs Folder). */
  log: {
    error: (scope: string, message: string, detail?: string): void => ipcRenderer.send(IPC.logWrite, 'error', scope, message, detail),
    openDir: (): Promise<void> => invoke(IPC.logOpenDir)
  },
  /** App updates (the installed app, with a release channel). */
  /** Images shown full size and annotated (the viewer): where one is, and saving an annotation over it. */
  images: {
    /** Where an image reference (a path, or one in the notes folder) is, and whether an annotation may be saved over it. */
    info: (ref: string): Promise<{ path: string | null; editable: boolean }> => invoke(IPC.imagesInfo, ref),
    save: (ref: string, dataUrl: string): Promise<void> => invoke(IPC.imagesSave, ref, dataUrl)
  },
  /** Quick capture: the small box a global shortcut opens over any app (see main's capture.ts). */
  capture: {
    /** Opens it - with what's on the clipboard, or `clip`. */
    open: (clip?: CaptureClip): Promise<void> => invoke(IPC.captureOpen, clip),
    hide: (): Promise<void> => invoke(IPC.captureHide),
    /** What it shows now (asked once the page is up). */
    current: (): Promise<CaptureShow | null> => invoke(IPC.captureCurrent),
    /** Its height, to fit what it shows. */
    resize: (height: number): Promise<void> => invoke(IPC.captureResize, height),
    /** Its size (bigger to annotate the screenshot, back after), centred on its screen. */
    size: (width: number, height: number): Promise<void> => invoke(IPC.captureSize, width, height),
    /** The shortcut, and whether the system let Switchyard have it. */
    status: (): Promise<{ key: string; ok: boolean }> => invoke(IPC.captureStatus),
    submit: (s: CaptureSubmit): Promise<void> => invoke(IPC.captureSubmit, s),
    onShow: (cb: (s: CaptureShow) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, s: CaptureShow): void => cb(s)
      ipcRenderer.on(IPC.captureShow, handler)
      return () => ipcRenderer.removeListener(IPC.captureShow, handler)
    }
  },
  /** `switchyard new …` from a terminal, and switchyard:// links. */
  cli: {
    /** What came in before the window listened (once). */
    take: (): Promise<CliRequest[]> => invoke(IPC.cliTake),
    onRequest: (cb: (req: CliRequest) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, req: CliRequest): void => cb(req)
      ipcRenderer.on(IPC.cliRequest, handler)
      return () => ipcRenderer.removeListener(IPC.cliRequest, handler)
    },
    /** Puts a `switchyard` command on the PATH. */
    install: (): Promise<{ path: string; note: string }> => invoke(IPC.cliInstall)
  },
  updates: {
    check: (): Promise<{ message: string }> => invoke(IPC.updatesCheck),
    install: (): Promise<void> => invoke(IPC.updatesInstall),
    /** What there is: an update ready to install, or one to download by hand; null when there's none (yet). */
    status: (): Promise<UpdateState | null> => invoke(IPC.updatesStatus),
    /** An update was downloaded (it installs on quit, or now), or is out to download by hand. */
    onState: (cb: (state: UpdateState) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, s: UpdateState): void => cb(s)
      ipcRenderer.on(IPC.updatesState, handler)
      return () => ipcRenderer.removeListener(IPC.updatesState, handler)
    }
  },
  /** Plugins (<userData>/plugins; Settings → Plugins). */
  plugins: {
    list: (): Promise<PluginInfo[]> => invoke(IPC.pluginsList),
    setEnabled: (id: string, on: boolean): Promise<PluginInfo[]> => invoke(IPC.pluginsSetEnabled, id, on),
    reload: (): Promise<PluginInfo[]> => invoke(IPC.pluginsReload),
    /** A new plugin from the example; resolves with its folder. */
    scaffold: (): Promise<string> => invoke(IPC.pluginsScaffold),
    openFolder: (): Promise<string> => invoke(IPC.pluginsOpenFolder),
    open: (dir: string): Promise<string> => invoke(IPC.pluginsOpen, dir),
    /** Install from file: the package picked, looked at (null: cancelled). */
    pickPackage: (): Promise<PackagePreview | null> => invoke(IPC.pluginsPickPackage),
    previewFile: (path: string): Promise<PackagePreview> => invoke(IPC.pluginsPreviewFile, path),
    previewUrl: (url: string): Promise<PackagePreview> => invoke(IPC.pluginsPreviewUrl, url),
    install: (token: string, turnOn: boolean): Promise<PluginInfo[]> => invoke(IPC.pluginsInstall, token, turnOn),
    discard: (token: string): Promise<void> => invoke(IPC.pluginsDiscard, token),
    uninstall: (id: string): Promise<PluginInfo[]> => invoke(IPC.pluginsUninstall, id),
    /** Load from folder (development): null when cancelled. */
    linkFolder: (): Promise<PluginInfo[] | null> => invoke(IPC.pluginsLinkFolder),
    /** The packager: this plugin's folder (null: pick one); null when cancelled. */
    package: (dir: string | null): Promise<{ path: string; files: number; bytes: number } | null> => invoke(IPC.pluginsPackage, dir),
    /** Packages opened with the app (a double-click) before the window was ready. */
    takeOpened: (): Promise<PackagePreview[]> => invoke(IPC.pluginsTakeOpened),
    /** A package was opened with the app (or couldn't be). */
    onInstallRequest: (cb: (p: PackagePreview | { error: string }) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, p: PackagePreview | { error: string }): void => cb(p)
      ipcRenderer.on(IPC.pluginsInstallRequest, handler)
      return () => ipcRenderer.removeListener(IPC.pluginsInstallRequest, handler)
    },
    run: (command: string, ctx: PluginCommandContext): Promise<void> => invoke(IPC.pluginsRun, command, ctx),
    onChanged: (cb: (list: PluginInfo[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, list: PluginInfo[]): void => cb(list)
      ipcRenderer.on(IPC.pluginsChanged, handler)
      return () => ipcRenderer.removeListener(IPC.pluginsChanged, handler)
    },
    /** What a plugin asks the window to do (a toast, a badge, a message to an agent…). */
    onUi: (cb: (e: PluginUiEvent) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, e: PluginUiEvent): void => cb(e)
      ipcRenderer.on(IPC.pluginsUi, handler)
      return () => ipcRenderer.removeListener(IPC.pluginsUi, handler)
    }
  },
  dialog: {
    pickFolder: (): Promise<string | null> => invoke(IPC.dialogPickFolder),
    /** Save as: the text to a file the user picks; resolves with its path, null when cancelled. */
    saveText: (name: string, text: string, filter: { name: string; extensions: string[] }): Promise<string | null> => invoke(IPC.dialogSaveText, name, text, filter),
    /** Asks for image files; resolves with their paths (none when cancelled). */
    pickImages: (): Promise<string[]> => invoke(IPC.dialogPickImages)
  },
  attachments: {
    /** Keeps a pasted image (a data: URL) as a file for an agent to open; resolves with its path. */
    save: (dataUrl: string): Promise<string> => invoke(IPC.attachmentsSave, dataUrl),
    /** Keeps any file (a path on disk, or a pasted one's data) for a task's description; resolves with its path. */
    addFile: (from: { path?: string | null; dataUrl?: string | null; name?: string | null }): Promise<string> => invoke(IPC.attachmentsAddFile, from),
    /** Opens a file a link names with its app (a program: shown in its folder). */
    open: (ref: string): Promise<void> => invoke(IPC.attachmentsOpen, ref)
  },
  git: {
    checkRepo: (path: string): Promise<boolean> => invoke(IPC.gitCheckRepo, path),
    repoInfo: (path: string): Promise<RepoInfo> => invoke(IPC.gitRepoInfo, path),
    suggestWorktreePath: (repoRoot: string, branch: string): Promise<string> =>
      invoke(IPC.gitSuggestWorktreePath, repoRoot, branch),
    /** The folder of a task in several repositories (one worktree per repository inside). */
    suggestTaskDir: (homeRepoRoot: string, key: string): Promise<string> => invoke(IPC.gitSuggestTaskDir, homeRepoRoot, key),
    moveWorktree: (repoPath: string, from: string, to: string): Promise<void> => invoke(IPC.gitMoveWorktree, repoPath, from, to),
    /** Removes a task's folder when it's empty. */
    removeTaskDir: (dir: string): Promise<void> => invoke(IPC.gitRemoveTaskDir, dir),
    detectProjectMeta: (repoRoot: string): Promise<ProjectMeta> => invoke(IPC.gitDetectProjectMeta, repoRoot),
    listWorktrees: (repoPath: string): Promise<GitWorktreeInfo[]> => invoke(IPC.gitListWorktrees, repoPath),
    addWorktree: (repoPath: string, worktreePath: string, branch: string, baseRef?: string): Promise<void> =>
      invoke(IPC.gitAddWorktree, repoPath, worktreePath, branch, baseRef),
    removeWorktree: (repoPath: string, worktreePath: string, force?: boolean): Promise<void> =>
      invoke(IPC.gitRemoveWorktree, repoPath, worktreePath, force),
    pruneWorktrees: (repoPath: string): Promise<void> => invoke(IPC.gitPruneWorktrees, repoPath),
    /** Whether a folder is (still) a git checkout - a task's worktree can be deleted outside Switchyard. */
    isCheckout: (path: string): Promise<boolean> => invoke(IPC.gitIsCheckout, path),
    /** A copy of a worktree (its uncommitted changes too) on a new branch; the new worktree and its branch (made unique). */
    forkWorktree: (repoPath: string, fromPath: string, branch: string): Promise<{ path: string; branch: string }> => invoke(IPC.gitForkWorktree, repoPath, fromPath, branch),
    worktreeStatus: (worktreePath: string, baseBranch: string): Promise<WorktreeStatus> =>
      invoke(IPC.gitWorktreeStatus, worktreePath, baseBranch),
    log: (worktreePath: string, limit?: number): Promise<{ hash: string; message: string; date: string }[]> =>
      invoke(IPC.gitLog, worktreePath, limit),
    diffFiles: (worktreePath: string, baseBranch: string, scope?: DiffScope, opts?: DiffOptions): Promise<FileDiff[]> =>
      invoke(IPC.gitDiffFiles, worktreePath, baseBranch, scope, opts),
    /** Commits the picked files - whole, or (lines, include) only some of their changed lines. */
    commitSelection: (worktreePath: string, picks: { path: string; oldPath?: string; lines?: DiffLine[]; include?: number[] }[], message: string): Promise<string> =>
      invoke(IPC.gitCommitSelection, worktreePath, picks, message),
    commitFiles: (worktreePath: string, paths: string[], message: string): Promise<string> => invoke(IPC.gitCommitFiles, worktreePath, paths, message),
    revertFile: (worktreePath: string, baseBranch: string, scope: DiffScope, path: string, oldPath?: string): Promise<void> =>
      invoke(IPC.gitRevertFile, worktreePath, baseBranch, scope, path, oldPath),
    revertHunk: (worktreePath: string, path: string, lines: DiffLine[], oldPath?: string): Promise<void> => invoke(IPC.gitRevertHunk, worktreePath, path, lines, oldPath),
    diffImage: (worktreePath: string, baseBranch: string, scope: DiffScope, path: string, side: 'old' | 'new', oldPath?: string): Promise<string | null> =>
      invoke(IPC.gitDiffImage, worktreePath, baseBranch, scope, path, side, oldPath),
    diffStat: (worktreePath: string, baseBranch: string): Promise<DiffStat> =>
      invoke(IPC.gitDiffStat, worktreePath, baseBranch),
    /** Brings the branch up to date with the base. `keepConflicts`: on conflicts, leave them to resolve (else it backs out). */
    rebase: (worktreePath: string, baseBranch: string, keepConflicts?: boolean): Promise<void> => invoke(IPC.gitRebase, worktreePath, baseBranch, keepConflicts),
    /** The main checkout's installed dependencies into a new worktree (see shareDependencies). */
    shareDeps: (repoPath: string, worktreePath: string, folders: string[]): Promise<DepShare[]> => invoke(IPC.gitShareDeps, repoPath, worktreePath, folders),
    /** The repository's open pull requests (GitHub CLI). */
    openPrs: (repoPath: string): Promise<OpenPr[]> => invoke(IPC.gitOpenPrs, repoPath),
    /** The stashes - only a branch's, given one. */
    stashList: (worktreePath: string, branch?: string): Promise<StashEntry[]> => invoke(IPC.gitStashList, worktreePath, branch),
    /** `keep`: the changes stay in the worktree too (a copy put aside). */
    stashPush: (worktreePath: string, message: string, paths?: string[], keep?: boolean): Promise<void> => invoke(IPC.gitStashPush, worktreePath, message, paths, keep),
    stashApply: (worktreePath: string, ref: string, pop: boolean): Promise<void> => invoke(IPC.gitStashApply, worktreePath, ref, pop),
    stashDrop: (worktreePath: string, ref: string): Promise<void> => invoke(IPC.gitStashDrop, worktreePath, ref),
    /** One file of a stash (by its commit) back into the worktree, as the stash has it. */
    stashRestoreFile: (worktreePath: string, sha: string, path: string): Promise<void> => invoke(IPC.gitStashRestoreFile, worktreePath, sha, path),
    fileHistory: (worktreePath: string, path: string): Promise<FileCommit[]> => invoke(IPC.gitFileHistory, worktreePath, path),
    blame: (worktreePath: string, path: string): Promise<Blame> => invoke(IPC.gitBlame, worktreePath, path),
    /** A file's link on origin's website (at the branch, or the commit for a permalink), and why it might not open yet. */
    remoteFileUrl: (repoPath: string, rel: string, opts: { permalink: boolean; lines?: [number, number] | null }): Promise<{ url: string; warning: string | null }> => invoke(IPC.gitRemoteFileUrl, repoPath, rel, opts),
    remoteCommitUrl: (repoPath: string, sha: string): Promise<string | null> => invoke(IPC.gitRemoteCommitUrl, repoPath, sha),
    peekCommit: (repoPath: string, sha: string): Promise<{ sha: string; subject: string; author: string; when: string; files: { path: string; added: number; deleted: number }[] } | null> => invoke(IPC.gitPeekCommit, repoPath, sha),
    remoteIssueUrl: (repoPath: string, n: number): Promise<string | null> => invoke(IPC.gitRemoteIssueUrl, repoPath, n),
    /** A pull request's tab: all of it, people and labels to add, and what's done to it. */
    prFull: (cwd: string, ref: string): Promise<PrFull> => invoke(IPC.prFull, cwd, ref),
    prOptions: (cwd: string): Promise<{ people: string[]; labels: { name: string; color: string }[] }> => invoke(IPC.prOptions, cwd),
    prAct: (cwd: string, ref: string, action: PrAction): Promise<void> => invoke(IPC.prAct, cwd, ref, action),
    prCheckLog: (cwd: string, runId: string, jobId: string | null): Promise<PrCheckLog> => invoke(IPC.prCheckLog, cwd, runId, jobId),
    prDiff: (cwd: string, ref: string): Promise<FileDiff[]> => invoke(IPC.prDiff, cwd, ref),
    /** A file as the last commit has it - null when it isn't in that commit or isn't text. */
    headText: (worktreePath: string, path: string): Promise<string | null> => invoke(IPC.gitHeadText, worktreePath, path),
    syncState: (worktreePath: string): Promise<SyncState | null> => invoke(IPC.gitSyncState, worktreePath),
    markResolved: (worktreePath: string, path: string): Promise<void> => invoke(IPC.gitMarkResolved, worktreePath, path),
    takeSide: (worktreePath: string, path: string, side: 'ours' | 'theirs'): Promise<void> => invoke(IPC.gitTakeSide, worktreePath, path, side),
    continueSync: (worktreePath: string): Promise<SyncState | null> => invoke(IPC.gitContinueSync, worktreePath),
    abortSync: (worktreePath: string): Promise<void> => invoke(IPC.gitAbortSync, worktreePath),
    mergeAndPrune: (repoPath: string, worktreePath: string, branch: string, baseBranch: string, prune?: boolean, message?: string): Promise<{ merged: boolean }> =>
      invoke(IPC.gitMergeAndPrune, repoPath, worktreePath, branch, baseBranch, prune, message),
    issues: (repoPath: string): Promise<Issue[]> => invoke(IPC.gitIssues, repoPath),
    shortSha: (repoPath: string, ref: string): Promise<string | null> => invoke(IPC.gitShortSha, repoPath, ref),
    discardWorktree: (repoPath: string, worktreePath: string, branch: string): Promise<void> =>
      invoke(IPC.gitDiscardWorktree, repoPath, worktreePath, branch),
    copyIntoWorktree: (repoPath: string, worktreePath: string, paths: string[]): Promise<string[]> =>
      invoke(IPC.gitCopyIntoWorktree, repoPath, worktreePath, paths),
    copySuggestions: (repoPath: string): Promise<string[]> => invoke(IPC.gitCopySuggestions, repoPath),
    createBranch: (repoPath: string, branch: string, baseBranch: string): Promise<BranchResult> =>
      invoke(IPC.gitCreateBranch, repoPath, branch, baseBranch),
    commitAll: (worktreePath: string, message: string): Promise<string> => invoke(IPC.gitCommitAll, worktreePath, message),
    discardFile: (worktreePath: string, path: string): Promise<void> => invoke(IPC.gitDiscardFile, worktreePath, path),
    remoteInfo: (repoPath: string): Promise<RemoteInfo | null> => invoke(IPC.gitRemoteInfo, repoPath),
    push: (worktreePath: string, branch: string): Promise<void> => invoke(IPC.gitPush, worktreePath, branch),
    createPr: (worktreePath: string, repoPath: string, branch: string, baseBranch: string, title: string, body: string): Promise<PullRequest> =>
      invoke(IPC.gitCreatePr, worktreePath, repoPath, branch, baseBranch, title, body),
    prStatus: (worktreePath: string, ref: string): Promise<PullRequest | null> => invoke(IPC.gitPrStatus, worktreePath, ref),
    /** The pull request with its checks, review decision and comments (GitHub CLI). */
    prDetails: (worktreePath: string, ref: string): Promise<PrDetails | null> => invoke(IPC.gitPrDetails, worktreePath, ref),
    unpushed: (worktreePath: string, branch: string, baseBranch: string): Promise<number> =>
      invoke(IPC.gitUnpushed, worktreePath, branch, baseBranch),
    closeWithPr: (repoPath: string, worktreePath: string, branch: string, baseBranch: string, merged: boolean, prRef?: string): Promise<{ leftFolder: string | null }> =>
      invoke(IPC.gitCloseWithPr, repoPath, worktreePath, branch, baseBranch, merged, prRef),
    /** A pull request opened for the branch elsewhere (its agent, github.com) since `since`; null without one. */
    findPr: (worktreePath: string, branch: string, since: number): Promise<PullRequest | null> => invoke(IPC.gitFindPr, worktreePath, branch, since),
    /** How the repository lets pull requests be merged (its GitHub settings). */
    prMergeMethods: (cwd: string): Promise<('squash' | 'merge' | 'rebase')[]> => invoke(IPC.gitPrMergeMethods, cwd),
    /** Merges the pull request on GitHub. */
    mergePr: (cwd: string, ref: string, method: 'squash' | 'merge' | 'rebase'): Promise<void> => invoke(IPC.gitMergePr, cwd, ref, method),
    /** Why the task can't close through its pull request without losing work, or null when it can. */
    closeCheck: (worktreePath: string, branch: string, baseBranch: string, prRef?: string): Promise<string | null> =>
      invoke(IPC.gitCloseCheck, worktreePath, branch, baseBranch, prRef),
    /** Branches a task could start on (local, or only on origin), newest first, with where each is checked out. */
    listBranches: (repoPath: string, baseBranch: string): Promise<BranchInfo[]> => invoke(IPC.gitListBranches, repoPath, baseBranch),
    branchLeft: (repoPath: string, branch: string, baseBranch: string): Promise<number | null> => invoke(IPC.gitBranchLeft, repoPath, branch, baseBranch),
    pruneStaleNow: (): Promise<string[]> => invoke(IPC.worktreesPruneNow),
    onPruned: (cb: (pruned: string[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, pruned: string[]): void => cb(pruned)
      ipcRenderer.on(IPC.worktreesPruned, handler)
      return () => ipcRenderer.removeListener(IPC.worktreesPruned, handler)
    }
  },
  /** A worktree's own slot: its port block and name ({port}, {task} in project env). */
  /** Models Ollama and LM Studio have on this machine. */
  localModels: {
    list: (fresh?: boolean): Promise<{ models: LocalModel[]; running: LocalProvider[] }> => invoke(IPC.localModelsList, fresh)
  },
  worktreeEnv: {
    info: (cwd: string): Promise<WorktreeEnvInfo> => invoke(IPC.worktreeEnvInfo, cwd)
  },
  /** The room worktrees take, and giving it back. */
  disk: {
    /** A worktree's size - code, dependencies, builds, caches (measured again after 10 minutes, or with fresh). */
    measure: (path: string, fresh?: boolean): Promise<WorktreeSize> => invoke(IPC.diskMeasure, path, fresh),
    /** Folders in the worktree homes that git no longer knows. */
    leftovers: (): Promise<LeftoverFolder[]> => invoke(IPC.diskLeftovers),
    deleteLeftover: (path: string): Promise<void> => invoke(IPC.diskDeleteLeftover, path),
    /** Deletes generated folders (ignored by git) in a worktree; the bytes freed. */
    clearGenerated: (path: string, rels: string[]): Promise<number> => invoke(IPC.diskClearGenerated, path, rels),
    free: (): Promise<DiskFree[]> => invoke(IPC.diskFree),
    onLow: (cb: (d: DiskFree) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, d: DiskFree): void => cb(d)
      ipcRenderer.on(IPC.diskLow, handler)
      return () => ipcRenderer.removeListener(IPC.diskLow, handler)
    }
  },
  /** Each project's base branch against origin, fetched in the background. */
  base: {
    list: (): Promise<BaseStatus[]> => invoke(IPC.baseList),
    fetch: (projectId?: string): Promise<BaseStatus[]> => invoke(IPC.baseFetch, projectId),
    /** Fast-forwards the project's base branch to origin's. */
    pull: (projectId: string): Promise<BaseStatus | null> => invoke(IPC.basePull, projectId),
    onChanged: (cb: (s: BaseStatus[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, s: BaseStatus[]): void => cb(s)
      ipcRenderer.on(IPC.baseChanged, handler)
      return () => ipcRenderer.removeListener(IPC.baseChanged, handler)
    }
  },
  menu: {
    set: (model: MenuModel[]): void => ipcRenderer.send(IPC.menuSet, model),
    role: (role: MenuRole): void => ipcRenderer.send(IPC.menuRole, role),
    onCommand: (cb: (id: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, id: string): void => cb(id)
      ipcRenderer.on(IPC.menuCommand, handler)
      return () => ipcRenderer.removeListener(IPC.menuCommand, handler)
    }
  },
  prefs: {
    get: (): Promise<Prefs> => invoke(IPC.prefsGet),
    set: (patch: Partial<Prefs>): Promise<Prefs> => invoke(IPC.prefsSet, patch),
    /** settings.json was edited outside the app. */
    onChanged: (cb: (prefs: Prefs) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, prefs: Prefs): void => cb(prefs)
      ipcRenderer.on(IPC.prefsChanged, handler)
      return () => ipcRenderer.removeListener(IPC.prefsChanged, handler)
    }
  },
  settings: {
    /** Opens this machine's settings.json in the external editor (creating it if needed). */
    openUserFile: (): Promise<string> => invoke(IPC.settingsOpenUser),
    /** settings.json's current error, if it has one. */
    userError: (): Promise<SettingsFileError | null> => invoke(IPC.settingsUserError),
    onError: (cb: (err: SettingsFileError) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, err: SettingsFileError): void => cb(err)
      ipcRenderer.on(IPC.settingsError, handler)
      return () => ipcRenderer.removeListener(IPC.settingsError, handler)
    }
  },
  keybindings: {
    get: (): Promise<KeybindingsState> => invoke(IPC.keybindingsGet),
    /** Gives a command a key (null: none), replacing its entries in keybindings.json. */
    set: (command: string, key: string | null): Promise<KeybindingsState> => invoke(IPC.keybindingsSet, command, key),
    /** Opens keybindings.json in the external editor (creating it if needed). */
    openFile: (): Promise<string> => invoke(IPC.keybindingsOpen),
    /** keybindings.json was edited outside the app. */
    onChanged: (cb: (state: KeybindingsState) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, state: KeybindingsState): void => cb(state)
      ipcRenderer.on(IPC.keybindingsChanged, handler)
      return () => ipcRenderer.removeListener(IPC.keybindingsChanged, handler)
    }
  },
  projects: {
    /** Saves project settings where they're kept: Switchyard ("machine"), or the repo's shared/local file. */
    setSettings: (id: string, scope: 'machine' | 'shared' | 'local', patch: Partial<Project>): Promise<Project | null> =>
      invoke(IPC.projectsSetSettings, id, scope, patch),
    /** Opens .switchyard/settings(.local).json in the external editor (creating it if needed). */
    openSettingsFile: (id: string, scope: 'shared' | 'local'): Promise<string> => invoke(IPC.projectsOpenSettings, id, scope),
    /** Trusts what the repository's shared settings file asks for (commands, environment, permissions) - this version of it. */
    trust: (id: string, hash: string): Promise<void> => invoke(IPC.projectsTrust, id, hash),
    /** A project's settings file changed on disk. */
    onChanged: (cb: () => void): (() => void) => {
      const handler = (): void => cb()
      ipcRenderer.on(IPC.projectsChanged, handler)
      return () => ipcRenderer.removeListener(IPC.projectsChanged, handler)
    }
  },
  repos: {
    scan: (path: string): Promise<RepoScan> => invoke(IPC.reposScan, path),
    browse: (dir: string): Promise<BrowseEntry[]> => invoke(IPC.reposBrowse, dir),
    places: (): Promise<BrowsePlace[]> => invoke(IPC.reposPlaces),
    recent: (): Promise<string[]> => invoke(IPC.reposRecent),
    clone: (url: string): Promise<string> => invoke(IPC.reposClone, url),
    init: (path: string, branch: string): Promise<void> => invoke(IPC.reposInit, path, branch),
    isUrl: (s: string): Promise<boolean> => invoke(IPC.reposIsUrl, s),
    cloneDir: (): Promise<string> => invoke(IPC.reposCloneDir),
    userName: (): Promise<string | null> => invoke(IPC.reposUserName)
  },
  sys: {
    homeDir: ipcRenderer.sendSync(IPC.sysHomeDir) as string,
    shells: (): Promise<ShellOption[]> => invoke(IPC.sysShells),
    editors: (): Promise<EditorOption[]> => invoke(IPC.sysEditors),
    openInEditor: (path: string): Promise<string> => invoke(IPC.sysOpenInEditor, path),
    /** Opens a folder in the file manager, or a file with its default app. */
    reveal: (path: string): Promise<void> => invoke(IPC.sysReveal, path),
    /** The file manager at the item's folder, the item selected. */
    showItem: (path: string): Promise<void> => invoke(IPC.sysShowItem, path),
    openTerminal: (path: string): Promise<void> => invoke(IPC.sysOpenTerminal, path),
    copy: (text: string): void => ipcRenderer.send(IPC.sysCopy, text),
    openExternal: (url: string): Promise<void> => invoke(IPC.sysOpenExternal, url),
    notify: (title: string, body: string, taskId: string | null, actions?: NotifyAction[]): void => ipcRenderer.send(IPC.sysNotify, title, body, taskId, actions),
    /** A notice to the phone or chat set in Settings (main decides: its kinds, only while you're away). */
    push: (n: Pick<Notice, 'kind' | 'taskKey' | 'taskTitle' | 'text' | 'detail'>): void => ipcRenderer.send(IPC.sysPush, n),
    /** A test notification there; rejects with why when it doesn't get through. */
    pushTest: (): Promise<void> => invoke(IPC.sysPushTest),
    /** May the app use the microphone (macOS asks the first time). */
    micAccess: (): Promise<boolean> => invoke(IPC.sysMicAccess),
    /** How many agents need you, on the app's icon (shown or not); and flash it when that grows. */
    badge: (count: number, show: boolean, overlay: string | null, flash: boolean): void => ipcRenderer.send(IPC.sysBadge, count, show, overlay, flash),
    /** A notification's button was clicked (see notify's `actions`). */
    /** A browser tab's page opened a link in a new tab. */
    /** Windows beside the main one (a task popped out, the agents window): open one, close one, and the state and actions between them. */
    satellite: {
      open: (spec: SatelliteSpec): void => ipcRenderer.send(IPC.satOpen, spec),
      close: (spec: SatelliteSpec): void => ipcRenderer.send(IPC.satClose, spec),
      /** (Main window) its state, for them. */
      publish: (state: unknown): void => ipcRenderer.send(IPC.satState, state),
      /** (A satellite) the state now, then each change. */
      hello: (): Promise<unknown> => invoke(IPC.satHello),
      onState: (cb: (state: unknown) => void): (() => void) => {
        const handler = (_e: Electron.IpcRendererEvent, state: unknown): void => cb(state)
        ipcRenderer.on(IPC.satState, handler)
        return () => ipcRenderer.removeListener(IPC.satState, handler)
      },
      /** (A satellite) an action for the main window; `focus` brings it to the front. */
      dispatch: (action: unknown, focus?: boolean): void => ipcRenderer.send(IPC.satDispatch, action, focus),
      /** (Main window) the satellites' actions. */
      onDispatch: (cb: (action: unknown) => void): (() => void) => {
        const handler = (_e: Electron.IpcRendererEvent, action: unknown): void => cb(action)
        ipcRenderer.on(IPC.satDispatch, handler)
        return () => ipcRenderer.removeListener(IPC.satDispatch, handler)
      },
      /** (A satellite) back into the main window - and this one closes. */
      dock: (spec: SatelliteSpec): void => ipcRenderer.send(IPC.satDock, spec),
      onDock: (cb: (spec: SatelliteSpec) => void): (() => void) => {
        const handler = (_e: Electron.IpcRendererEvent, spec: SatelliteSpec): void => cb(spec)
        ipcRenderer.on(IPC.satDock, handler)
        return () => ipcRenderer.removeListener(IPC.satDock, handler)
      },
      onClosed: (cb: (spec: SatelliteSpec) => void): (() => void) => {
        const handler = (_e: Electron.IpcRendererEvent, spec: SatelliteSpec): void => cb(spec)
        ipcRenderer.on(IPC.satClosed, handler)
        return () => ipcRenderer.removeListener(IPC.satClosed, handler)
      }
    },
    onWebOpenTab: (cb: (url: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, url: string): void => cb(url)
      ipcRenderer.on(IPC.webOpenTab, handler)
      return () => ipcRenderer.removeListener(IPC.webOpenTab, handler)
    },
    onNotifyAction: (cb: (taskId: string, actionId: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, taskId: string, actionId: string): void => cb(taskId, actionId)
      ipcRenderer.on(IPC.appNotifyAction, handler)
      return () => ipcRenderer.removeListener(IPC.appNotifyAction, handler)
    },
    onOpenTask: (cb: (taskId: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, taskId: string): void => cb(taskId)
      ipcRenderer.on(IPC.appOpenTask, handler)
      return () => ipcRenderer.removeListener(IPC.appOpenTask, handler)
    }
  },
  net: {
    /** A free port - in a task's worktree (cwd), its own one when that's free. */
    freePort: (cwd?: string): Promise<number> => invoke(IPC.netFreePort, cwd),
    portOpen: (port: number): Promise<boolean> => invoke(IPC.netPortOpen, port)
  },
  team: {
    /** The Team channel's messages, oldest first. */
    list: (): Promise<TeamMessage[]> => invoke(IPC.teamList),
    /** A message from you to a task's agent (by task id or key). */
    send: (to: string, text: string): Promise<TeamMessage> => invoke(IPC.teamSend, to, text),
    /** Lets a message the loop guard held go through. */
    release: (id: string): Promise<void> => invoke(IPC.teamRelease, id),
    onChanged: (cb: (messages: TeamMessage[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, m: TeamMessage[]): void => cb(m)
      ipcRenderer.on(IPC.teamChanged, handler)
      return () => ipcRenderer.removeListener(IPC.teamChanged, handler)
    }
  },
  /** The repository map: a project's files, and where each task's agent works in them. */
  map: {
    tree: (projectId: string): Promise<MapTree> => invoke(IPC.mapTree, projectId),
    activity: (projectId: string): Promise<MapActivity[]> => invoke(IPC.mapActivity, projectId)
  },
  /** Work in a project no task holds: worktrees, branches, agent conversations (or all projects'). */
  outside: (projectId?: string): Promise<OutsideItem[]> => invoke(IPC.outsideScan, projectId),
  /** The activity log behind the daily summary. */
  activity: {
    list: (): Promise<ActivityLog> => invoke(IPC.activityList),
    add: (event: ActivityEvent): Promise<void> => invoke(IPC.activityAdd, event),
    /** The summary was looked at. */
    seen: (at: number): Promise<void> => invoke(IPC.activitySeen, at),
    /** The day's summary was announced (YYYY-MM-DD). */
    announced: (day: string): Promise<void> => invoke(IPC.activityAnnounced, day),
    onChanged: (cb: (log: ActivityLog) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, log: ActivityLog): void => cb(log)
      ipcRenderer.on(IPC.activityChanged, handler)
      return () => ipcRenderer.removeListener(IPC.activityChanged, handler)
    }
  },
  /** An acceptance criterion's screenshot, as a data: URL. */
  evidenceImage: (path: string): Promise<string | null> => invoke(IPC.evidenceImage, path),
  conflicts: {
    /** The last check of which running tasks collide. */
    get: (): Promise<ConflictReport> => invoke(IPC.conflictsGet),
    scan: (): Promise<ConflictReport> => invoke(IPC.conflictsScan),
    /** The file as merging the two would leave it (conflict markers where they clash). */
    preview: (repoId: string, a: string, b: string | null, file: string): Promise<string> => invoke(IPC.conflictsPreview, repoId, a, b, file),
    onChanged: (cb: (r: ConflictReport) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, r: ConflictReport): void => cb(r)
      ipcRenderer.on(IPC.conflictsChanged, handler)
      return () => ipcRenderer.removeListener(IPC.conflictsChanged, handler)
    }
  },
  preview: {
    /** Keeps a screenshot (PNG data URL) in the task's folder for its agent: .switchyard/shots, kept out of git. */
    saveShot: (root: string, dataUrl: string): Promise<{ path: string; rel: string }> => invoke(IPC.previewSaveShot, root, dataUrl)
  },
  checkpoints: {
    /** The task's checkpoints, oldest first: session starts, turns, rewinds. */
    list: (taskId: string): Promise<Checkpoint[]> => invoke(IPC.checkpointsList, taskId),
    /** What a checkpoint changed (from the one before it, or `fromId`). */
    diff: (taskId: string, id: string, fromId?: string): Promise<FileDiff[]> => invoke(IPC.checkpointsDiff, taskId, id, fromId),
    /** Puts the task's files back as they were at the checkpoint (saving them first). */
    rewind: (taskId: string, id: string): Promise<RewindResult> => invoke(IPC.checkpointsRewind, taskId, id),
    onChanged: (cb: (taskId: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, taskId: string): void => cb(taskId)
      ipcRenderer.on(IPC.checkpointsChanged, handler)
      return () => ipcRenderer.removeListener(IPC.checkpointsChanged, handler)
    }
  },
  usage: {
    /** Agents' token use per session, by day and model (Claude Code sessions). */
    list: (): Promise<UsageEntry[]> => invoke(IPC.usageList),
    onChanged: (cb: (entries: UsageEntry[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, entries: UsageEntry[]): void => cb(entries)
      ipcRenderer.on(IPC.usageChanged, handler)
      return () => ipcRenderer.removeListener(IPC.usageChanged, handler)
    }
  },
  themes: {
    get: (): Promise<ThemesState> => invoke(IPC.themesGet),
    /** The window's own parts (background, title bar buttons, native menus) follow the theme. */
    chrome: (c: { type: 'dark' | 'light'; system: boolean; background: string; chrome: string; symbols: string }): void => ipcRenderer.send(IPC.themesChrome, c),
    /** A copy of the theme as a new file in the themes folder; resolves with its path. */
    duplicate: (theme: Theme, name: string): Promise<string> => invoke(IPC.themesDuplicate, theme, name),
    /** Asks for theme files and copies them into the themes folder. */
    install: (): Promise<{ count: number; problems: string[] } | null> => invoke(IPC.themesImport),
    openDir: (): Promise<void> => invoke(IPC.themesOpenDir),
    onChanged: (cb: (state: ThemesState) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, s: ThemesState): void => cb(s)
      ipcRenderer.on(IPC.themesChanged, handler)
      return () => ipcRenderer.removeListener(IPC.themesChanged, handler)
    }
  },
  notes: {
    list: (): Promise<Note[]> => invoke(IPC.notesList),
    save: (draft: NoteDraft): Promise<Note> => invoke(IPC.notesSave, draft),
    delete: (id: string): Promise<void> => invoke(IPC.notesDelete, id),
    dir: (): Promise<string> => invoke(IPC.notesDir),
    /** An image a note shows (a path, or relative to the notes folder) as a data: URL; null if it can't be read. */
    image: (ref: string): Promise<string | null> => invoke(IPC.notesImage, ref),
    /** An image put into a note (a screenshot's data, or a file), kept in the notes folder's attachments; its path from there. */
    addImage: (from: { dataUrl?: string; path?: string }): Promise<string> => invoke(IPC.notesAddImage, from),
    /** Any file put into a note, kept in the notes folder's attachments; its path from there. */
    addFile: (from: { path?: string | null; dataUrl?: string | null; name?: string | null }): Promise<string> => invoke(IPC.notesAddFile, from),
    /** Opens a file a note links to (a path, or relative to the notes folder) with its app. */
    openFile: (ref: string): Promise<void> => invoke(IPC.notesOpenFile, ref),
    /** Asks for Markdown files or a folder (an Obsidian vault, a Notion export) and imports them; null when cancelled. */
    importPick: (kind: 'files' | 'folder', link?: { projectId: string | null; taskId: string | null }): Promise<NoteImportResult | null> =>
      invoke(IPC.notesImportPick, kind, link),
    /** Imports dropped files and folders. */
    importPaths: (paths: string[], link?: { projectId: string | null; taskId: string | null }): Promise<NoteImportResult> => invoke(IPC.notesImportPaths, paths, link),
    /** Save as: one note's Markdown to a file the user picks; resolves with its path, null when cancelled. */
    exportOne: (body: string): Promise<string | null> => invoke(IPC.notesExportOne, body),
    /** Notes into a folder the user picks, one "Title.md" each. */
    exportMany: (ids: string[]): Promise<{ dir: string; count: number } | null> => invoke(IPC.notesExportMany, ids),
    onChanged: (cb: () => void): (() => void) => {
      const handler = (): void => cb()
      ipcRenderer.on(IPC.notesChanged, handler)
      return () => ipcRenderer.removeListener(IPC.notesChanged, handler)
    }
  },
  fs: {
    /** A checkout's files with their git status; a task folder's, per repository (`bases`: each one's base branch). */
    list: (root: string, baseBranch?: string, bases?: Record<string, string>): Promise<FileEntry[]> => invoke(IPC.fsList, root, baseBranch, bases),
    /** One folder git ignores whole, opened in the explorer. */
    listDir: (root: string, rel: string): Promise<FileEntry[]> => invoke(IPC.fsListDir, root, rel),
    /** Format on save: the file's formatter run on it (`lines`: your rules; none - the repository's own). */
    format: (file: string, lines: string[]): Promise<{ ran: boolean; name: string | null }> => invoke(IPC.fsFormat, file, lines),
    /** The formatters that apply where a file is: yours, or the ones its repository has. */
    formatters: (file: string, lines: string[]): Promise<{ root: string; rules: { patterns: string[]; cmd: string; name?: string }[]; detected: boolean }> => invoke(IPC.fsFormatters, file, lines),
    /** What some paths are now (the explorer, kept up to date as files change). */
    patch: (root: string, paths: string[], baseBranch?: string, bases?: Record<string, string>): Promise<FilesPatch> => invoke(IPC.fsPatch, root, paths, baseBranch, bases),
    read: (path: string): Promise<string> => invoke(IPC.fsRead, path),
    write: (path: string, content: string): Promise<void> => invoke(IPC.fsWrite, path, content),
    /** A file as the editor opens it (text with "\n", its real line ends, BOM, modified time; binary/large without text). */
    readDoc: (path: string): Promise<FileDoc> => invoke(IPC.fsReadDoc, path),
    /** Saves editor text the file's way; "CHANGED_ON_DISK" when it changed since `expectMtime`. Resolves with the new modified time. */
    writeDoc: (path: string, text: string, o: { eol: '\n' | '\r\n'; bom: boolean; expectMtime?: number | null }): Promise<number> => invoke(IPC.fsWriteDoc, path, text, o),
    /** What .editorconfig files say for this file. */
    editorConfig: (path: string): Promise<EditorConfigProps> => invoke(IPC.fsEditorConfig, path),
    /** Live changes under a folder (batched); returns a function that stops them. */
    watch: (root: string, cb: (change: { paths: string[]; git: boolean }) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, c: { root: string; paths: string[]; git: boolean }): void => {
        if (c.root === root) cb(c)
      }
      ipcRenderer.on(IPC.fsChanged, handler)
      const id = invoke(IPC.fsWatch, root) as Promise<number>
      return () => {
        ipcRenderer.removeListener(IPC.fsChanged, handler)
        id.then((n) => n && invoke(IPC.fsUnwatch, n))
      }
    },
    create: (path: string, isDir: boolean): Promise<void> => invoke(IPC.fsCreate, path, isDir),
    /** Moves the file or folder to the system trash. */
    delete: (path: string): Promise<void> => invoke(IPC.fsDelete, path),
    rename: (oldPath: string, newPath: string): Promise<void> => invoke(IPC.fsRename, oldPath, newPath),
    /** Copies into a folder ("name copy.ext" when taken); resolves with the new path. */
    copy: (src: string, destDir: string): Promise<string> => invoke(IPC.fsCopy, src, destDir),
    /** Moves into a folder; resolves with the new path. */
    move: (src: string, destDir: string): Promise<string> => invoke(IPC.fsMove, src, destDir),
    /** Search in files: the matching lines of a checkout. */
    searchText: (root: string, o: TextSearchOptions): Promise<TextSearchResult> => invoke(IPC.fsSearchText, root, o),
    /** Replaces the matches in these files (worktree-relative) and saves them. */
    replaceText: (root: string, o: TextSearchOptions, replacement: string, paths: string[]): Promise<{ files: number; count: number }> =>
      invoke(IPC.fsReplaceText, root, o, replacement, paths),
    /** Every file of a checkout, for Go to file. */
    listAll: (root: string): Promise<CheckoutFiles> => invoke(IPC.fsListAll, root),
    /** Where a file dropped from the system's file manager lives ("" if it isn't a file on disk). */
    pathForFile: (file: File): string => webUtils.getPathForFile(file)
  },
  pty: {
    spawn: (opts: PtySpawnOptions): Promise<void> => invoke(IPC.ptySpawn, opts),
    exists: (id: string): Promise<boolean> => invoke(IPC.ptyExists, id),
    info: (id: string): Promise<PtyInfo | null> => invoke(IPC.ptyInfo, id),
    sendText: (id: string, text: string): void => ipcRenderer.send(IPC.ptySendText, id, text),
    getBuffer: (id: string): Promise<string> => invoke(IPC.ptyGetBuffer, id),
    write: (id: string, data: string): void => ipcRenderer.send(IPC.ptyWrite, id, data),
    resize: (id: string, cols: number, rows: number): void => ipcRenderer.send(IPC.ptyResize, id, cols, rows),
    kill: (id: string): Promise<void> => invoke(IPC.ptyKill, id),
    /** Every running terminal's processes, their ports and memory, and what was left running. */
    processes: (): Promise<ProcessSnapshot> => invoke(IPC.ptyProcesses),
    /** Ends a listed process and everything it started. */
    stopProcess: (pid: number): Promise<void> => invoke(IPC.ptyStopProcess, pid),
    /** Ends a terminal's processes (the terminal shows it exited). */
    stopSession: (id: string): Promise<void> => invoke(IPC.ptyStopSession, id),
    list: (prefix: string): Promise<string[]> => invoke(IPC.ptyList, prefix),
    killPrefix: (prefix: string): Promise<void> => invoke(IPC.ptyKillPrefix, prefix),
    onData: (cb: (id: string, data: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, payload: { id: string; data: string }): void =>
        cb(payload.id, payload.data)
      ipcRenderer.on(IPC.ptyData, handler)
      return () => ipcRenderer.removeListener(IPC.ptyData, handler)
    },
    onExit: (cb: (id: string, exitCode: number) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, payload: { id: string; exitCode: number }): void =>
        cb(payload.id, payload.exitCode)
      ipcRenderer.on(IPC.ptyExit, handler)
      return () => ipcRenderer.removeListener(IPC.ptyExit, handler)
    }
  },
  agents: {
    detectInstalled: (): Promise<Record<AgentKind, boolean>> => invoke(IPC.agentsDetectInstalled),
    resolveBin: (kind: AgentKind): Promise<string | null> => invoke(IPC.agentsResolveBin, kind),
    version: (kind: AgentKind): Promise<string | null> => invoke(IPC.agentsVersion, kind),
    currentStatus: (): Promise<AgentStatusUpdate[]> => invoke(IPC.agentsCurrentStatus),
    hookSettings: (taskId: string, tools?: boolean): Promise<string> => invoke(IPC.agentsHookSettings, taskId, tools),
    /** What gives the agent Switchyard's tools (MCP) at launch: arguments, and environment variables. */
    toolLaunch: (taskId: string, kind: AgentKind): Promise<{ args: string[]; env: Record<string, string> }> => invoke(IPC.agentsToolArgs, taskId, kind),
    /** Types a message into the task's agent once it waits for input (agents that can't take one at launch). */
    typeWhenReady: (taskId: string, text: string): Promise<void> => invoke(IPC.agentsTypeWhenReady, taskId, text),
    /** An agent's terminal said it hit a usage limit (and when it resets, if it did). */
    onLimit: (cb: (limit: AgentLimit) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, limit: AgentLimit): void => cb(limit)
      ipcRenderer.on(IPC.agentLimit, handler)
      return () => ipcRenderer.removeListener(IPC.agentLimit, handler)
    },
    /** Something an agent asked Switchyard for (id 0: nothing to answer); answer with toolReply. */
    onToolRequest: (cb: (id: number, req: AgentToolRequest) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, id: number, req: AgentToolRequest): void => cb(id, req)
      ipcRenderer.on(IPC.agentToolsRequest, handler)
      return () => ipcRenderer.removeListener(IPC.agentToolsRequest, handler)
    },
    toolReply: (id: number, result: unknown, error?: string): Promise<void> => invoke(IPC.agentToolsReply, id, result, error),
    transcript: (path: string): Promise<TranscriptSummary> => invoke(IPC.agentsTranscript, path),
    /** The task's agent's to-dos, plan, context window and artifacts (Claude Code, Codex); null otherwise. */
    insight: (taskId: string): Promise<AgentInsight | null> => invoke(IPC.agentsInsight, taskId),
    conversation: (taskId: string): Promise<Conversation | null> => invoke(IPC.agentsConversation, taskId),
    /** The entries before index `from` (oldest 0) - `count` of them - for the conversation view's "Load earlier". */
    conversationEarlier: (taskId: string, from: number, count: number): Promise<ConvItem[]> => invoke(IPC.agentsConversationEarlier, taskId, from, count),
    /** Every task's conversation searched for all of the words, newest first. */
    searchConversations: (query: string): Promise<ConvHit[]> => invoke(IPC.agentsSearchConversations, query),
    /** A quick read-only run (draft a task, split one, Ask the repo): its answer, and what it's doing as it goes. */
    quick: (r: { id: string; kind: 'claude' | 'codex'; cwd: string; prompt: string; model?: string | null; resume?: string | null }): Promise<{ text: string; session: string | null; error: string | null }> => invoke(IPC.quickRun, r),
    quickCancel: (id: string): void => ipcRenderer.send(IPC.quickCancel, id),
    onQuickProgress: (cb: (id: string, what: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, id: string, what: string): void => cb(id, what)
      ipcRenderer.on('quickAgent:progress', handler)
      return () => ipcRenderer.removeListener('quickAgent:progress', handler)
    },
    /** Copies a Claude Code transcript to a forked task's folder (for --resume … --fork-session there); the copy's path. */
    forkSession: (transcript: string, cwd: string): Promise<string> => invoke(IPC.agentsForkSession, transcript, cwd),
    /** Where the task's agent writes its handoff for a fresh session (any earlier one removed). */
    handoffFile: (taskId: string): Promise<string> => invoke(IPC.agentsHandoffFile, taskId),
    handoffReady: (path: string): Promise<boolean> => invoke(IPC.agentsHandoffReady, path),
    onStatus: (cb: (update: AgentStatusUpdate) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, update: AgentStatusUpdate): void => cb(update)
      ipcRenderer.on(IPC.agentStatus, handler)
      return () => ipcRenderer.removeListener(IPC.agentStatus, handler)
    }
  }
}

export type SwitchyardApi = typeof api

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // Without context isolation the page shares this window (the types are in window.d.ts).
  Object.assign(window, { electron: electronAPI, api })
}
