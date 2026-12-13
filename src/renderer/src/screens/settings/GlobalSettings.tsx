import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { codeTheme } from '../../lib/codeTheme'
import CodeMirror from '@uiw/react-codemirror'
import { EditorState } from '@codemirror/state'
import { editorBasicSetup, editorExtensions, installedEditorFonts } from '../../lib/editorPrefs'
import { languageFor } from '../../lib/fileLang'
import { useAppStore } from '../../store/AppStore'
import { prefsFor } from '../../lib/projectPrefs'
import { shortcut } from '../../lib/shortcuts'
import { isMac } from '../../lib/keys'
import { errText } from '../../lib/errors'
import { priceOf, type ModelPrice } from '@shared/usage'
import { useUsage } from '../../lib/usage'
import { preloadVoice, useVoice, voiceModelReady } from '../../lib/voice/voice'
import { SOUND_NAMES, playSound, soundsOf } from '../../lib/sounds'
import { Button, IconButton, TextArea as UITextArea, XIcon } from '../../components/ui'
import { PORTS_PER_SLOT } from '@shared/worktreeEnv'
import { DEFAULT_URL, PROVIDER_LABEL, type LocalModel, type LocalProvider } from '@shared/localModels'
import { AGENTS, DEFAULT_PREFS } from '@shared/constants'
import type { AgentKind, EditorOption, NoticeKind, Prefs, Project, ShellOption, SoundEvent, SoundName, TaskTemplate } from '@shared/types'
import { DetectedFormatters } from './ProjectSettings'
import { ColumnsEditor, Group, Head, MONO, PrefScope, type PrefScopeValue, ReadValue, Row, ScopePicker, Seg, Select, TextArea, TextField, Toggle, dollars } from './controls'

export function GlobalSettings({ section, scope, onScope }: { section: string; scope: Project | null; onScope: (id: string) => void }): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  // For a project: its own values over the user's, saved in its settings file.
  const pf = scope ? prefsFor(state, scope.id) : state.prefs
  const saveToProject = (p: Project, patch: Partial<Prefs>, targets: (k: keyof Prefs) => 'shared' | 'local' | undefined): void => {
    const groups: Record<'shared' | 'local', Record<string, unknown>> = { shared: {}, local: {} }
    const prefs: Record<string, unknown> = { ...p.prefs }
    const sources = { ...p.sources }
    for (const [k, v] of Object.entries(patch) as [keyof Prefs, unknown][]) {
      const to = targets(k)
      if (to) {
        groups[to][k] = v
        prefs[k] = v
        sources[k] = to
      } else {
        // Removed: back to the user's value.
        const from = p.sources?.[k]
        if (from) groups[from][k] = undefined
        delete prefs[k]
        delete sources[k]
      }
    }
    dispatch({ type: 'UPDATE_PROJECT', id: p.id, patch: { prefs: Object.keys(prefs).length ? (prefs as Partial<Prefs>) : undefined, sources } })
    ;(async () => {
      let latest: Project | null = null
      for (const to of ['shared', 'local'] as const) if (Object.keys(groups[to]).length) latest = await window.api.projects.setSettings(p.id, to, groups[to])
      if (latest) dispatch({ type: 'UPDATE_PROJECT', id: p.id, patch: latest })
    })().catch((err: unknown) => {
      toastErr(err)
      window.api.store.getProjects().then((projects) => dispatch({ type: 'PROJECTS_LOADED', projects }))
    })
  }
  const set = (patch: Partial<Prefs>): void => {
    if (!scope) return dispatch({ type: 'SET_PREFS', patch })
    // A value stays in the file it's in; a new one goes to the shared file, like .vscode/settings.json.
    saveToProject(scope, patch, (k) => scope.sources?.[k] ?? 'shared')
  }
  const scopeValue: PrefScopeValue = {
    project: scope,
    overriddenIn: (k) => state.projects.filter((p) => p.prefs && k in p.prefs),
    reset: (k) => scope && saveToProject(scope, { [k]: undefined } as Partial<Prefs>, () => undefined),
    move: (k, to) => {
      if (!scope) return
      const from = scope.sources?.[k]
      if (!from || from === to) return
      ;(async () => {
        await window.api.projects.setSettings(scope.id, to, { [k]: scope.prefs?.[k] })
        const latest = await window.api.projects.setSettings(scope.id, from, { [k]: undefined })
        if (latest) dispatch({ type: 'UPDATE_PROJECT', id: scope.id, patch: latest })
      })().catch(toastErr)
    },
    pick: onScope
  }
  // Everything here is kept in settings.json - or, for a project, its .switchyard/settings.json.
  const userFile = scope
    ? {
        label: '.switchyard/settings.json',
        title: `Open ${scope.name}'s shared settings file`,
        open: () => window.api.projects.openSettingsFile(scope.id, 'shared').catch(toastErr)
      }
    : {
        label: 'settings.json',
        title: 'Open settings.json - the settings of this machine, as JSON',
        open: () => window.api.settings.openUserFile().catch(toastErr)
      }
  const scopePicker = (
    <ScopePicker scope={scope} projects={state.projects} onScope={onScope} />
  )
  const scopeSub = `For ${scope?.name}, over your user settings`
  const wrap = (page: React.JSX.Element): React.JSX.Element => <PrefScope.Provider value={scopeValue}>{page}</PrefScope.Provider>
  const tog = (label: string, sub: string, key: keyof Prefs): React.JSX.Element => (
    <Row label={label} sub={sub} k={key}>
      <Toggle on={!!pf[key]} onChange={(v) => set({ [key]: v } as Partial<Prefs>)} />
    </Row>
  )

  const [installed, setInstalled] = useState<Partial<Record<AgentKind, boolean>>>({})
  const [versions, setVersions] = useState<Partial<Record<AgentKind, string | null>>>({})
  const [shells, setShells] = useState<ShellOption[]>([])
  const [editors, setEditors] = useState<EditorOption[]>([])
  const [cloneDir, setCloneDir] = useState('')
  // The default notes folder, shown while none is set.
  const [notesDir, setNotesDir] = useState('')
  useEffect(() => {
    if (!pf.notesDir) window.api.notes.dir().then(setNotesDir)
  }, [pf.notesDir])

  useEffect(() => {
    window.api.agents.detectInstalled().then((inst) => {
      setInstalled(inst)
      for (const a of AGENTS) if (inst[a.kind]) window.api.agents.version(a.kind).then((v) => setVersions((cur) => ({ ...cur, [a.kind]: v })))
    })
    window.api.sys.shells().then(setShells)
    window.api.sys.editors().then(setEditors)
    window.api.repos.cloneDir().then(setCloneDir)
  }, [])

  const enabledAgents = AGENTS.filter((a) => !pf.agentsOff.includes(a.kind))
  const installedAgents = AGENTS.filter((a) => installed[a.kind])

  if (section === 'agents') {
    return wrap(
      <>
        <Head file={userFile} title="Agents" sub={scope ? scopeSub : `${installedAgents.length} installed · detected on PATH`}>
          {scopePicker}
        </Head>
        <Group title="Installed">
          {AGENTS.map((a) => (
            <Row
              key={a.kind}
              label={a.name}
              sub={installed[a.kind] === false ? `Not found on PATH · install the ${a.bin} CLI to use it` : `${versions[a.kind] ? versions[a.kind] + ' · ' : ''}${a.note}`}
            >
              <Toggle
                on={!!installed[a.kind] && !pf.agentsOff.includes(a.kind)}
                disabled={!installed[a.kind]}
                onChange={(v) => set({ agentsOff: v ? pf.agentsOff.filter((k) => k !== a.kind) : [...pf.agentsOff, a.kind] })}
              />
            </Row>
          ))}
        </Group>
        <Group
          title="Queue"
          note="Agents working or waiting on an approval take a slot; one that finished its turn doesn't. Queue tasks from a card's menu or Ready's “queue all”."
        >
          <Row k="maxAgents" label="Working at once" sub={pf.maxAgents ? `A start beyond ${pf.maxAgents} waits in the queue and launches when one is free` : 'Every start launches right away'}>
            <Seg
              value={String(pf.maxAgents)}
              options={[['0', 'No limit'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['6', '6']]}
              onChange={(v) => set({ maxAgents: Number(v) })}
            />
          </Row>
        </Group>
        <Group
          title="Permissions"
          note="Claude Code gets these as they are. Codex maps them to its sandbox and approval policy (it has no allowlist - listed commands still ask), Gemini CLI to its approval mode."
        >
          <Row k="editPerm" label="File edits" sub="Agent default keeps the CLI's own setting. Auto accepts edits inside the task's worktree">
            <Seg value={pf.editPerm} options={[['agent', 'Agent default'], ['ask', 'Ask'], ['auto', 'Auto in worktree']]} onChange={(v) => set({ editPerm: v as Prefs['editPerm'] })} />
          </Row>
          <Row k="shellPerm" label="Shell commands" sub="With Allowlist, anything outside the list asks first">
            <Seg
              value={pf.shellPerm}
              options={[['agent', 'Agent default'], ['ask', 'Ask'], ['allowlist', 'Allowlist'], ['auto', 'Auto']]}
              onChange={(v) => set({ shellPerm: v as Prefs['shellPerm'] })}
            />
          </Row>
          <Row k="allowlist" label="Command allowlist" sub="Comma-separated command prefixes">
            <TextField value={pf.allowlist} onChange={(v) => set({ allowlist: v })} />
          </Row>
        </Group>
        {!scope ? (
          <Group
            title="Switchyard tools"
            note="An MCP server for the agents Switchyard starts that can take one (Claude Code, Codex, OpenCode, Copilot CLI), about their own task: preview_screenshot, start_dev_server, run_tests, check_conflicts, acceptance_criteria, verify_criterion, list_active_tasks, send_message, read_messages, review_comments, reply_to_review_comment, create_task, ask_user and task_info. Claude Code may use them without asking. Applies from the next start."
          >
            <Row k="agentTools" label="Give agents Switchyard's tools" sub="So an agent can look at the running app, run the tests and see other tasks' conflicts itself">
              <Toggle on={pf.agentTools} onChange={(v) => set({ agentTools: v })} />
            </Row>
            <Row k="teamIntroduce" label="Introduce agents whose changes clash" sub="When the conflict radar finds two running tasks clashing, both agents hear about each other on the Team channel">
              <Toggle on={pf.teamIntroduce} onChange={(v) => set({ teamIntroduce: v })} />
            </Row>
          </Group>
        ) : null}
        <Group title="Launch arguments" note="Added to every start, e.g. --model opus. Applies from the next start.">
          {(installedAgents.length ? installedAgents : AGENTS).map((a) => (
            <Row key={a.kind} k="agentArgs" label={a.name} sub={`${a.bin} <message> …`}>
              <TextField value={pf.agentArgs[a.kind] ?? ''} placeholder="none" onChange={(v) => set({ agentArgs: { ...pf.agentArgs, [a.kind]: v } })} />
            </Row>
          ))}
        </Group>
        {!scope ? <LocalModels ollamaUrl={pf.ollamaUrl} lmStudioUrl={pf.lmStudioUrl} onChange={set} /> : null}
        {!scope ? <ModelPrices prices={pf.modelPrices} onChange={(modelPrices) => set({ modelPrices })} /> : null}
        {!scope ? (
          <Group title="Spending" note="At API prices, from Claude Code sessions (see Usage). Each alert is said once in its period; weeks start on Monday.">
            {(
              [
                ['spendAlert', 'Daily alert', "A notice once a day's agent cost reaches this - empty for none", '$ per day'],
                ['spendAlertWeek', 'Weekly alert', "The same for the week's cost", '$ per week'],
                ['spendAlertMonth', 'Monthly alert', "The same for the month's cost", '$ per month']
              ] as const
            ).map(([k, label, sub, placeholder]) => (
              <Row key={k} label={label} sub={sub}>
                <TextField value={pf[k] ? String(pf[k]) : ''} placeholder={placeholder} onChange={(v) => dollars(v, (n) => set({ [k]: n }))} />
              </Row>
            ))}
          </Group>
        ) : null}
        {!scope && state.projects.length ? (
          <Group title="Project budgets" note="A monthly budget for a project's agents: a notice once its cost this month reaches it, and a bar in Usage. Empty for none.">
            {state.projects.map((p) => (
              <Row key={p.id} label={p.name} sub={p.repo}>
                <TextField
                  value={pf.projectBudgets[p.id] ? String(pf.projectBudgets[p.id]) : ''}
                  placeholder="$ per month"
                  onChange={(v) =>
                    dollars(v, (n) => {
                      const next = { ...pf.projectBudgets }
                      if (n) next[p.id] = n
                      else delete next[p.id]
                      set({ projectBudgets: next })
                    })
                  }
                />
              </Row>
            ))}
          </Group>
        ) : null}
      </>
    )
  }

  if (section === 'git') {
    return wrap(
      <>
        <Head file={userFile} title="Git & worktrees" sub={scope ? scopeSub : 'How tasks map to branches and folders'}>
          {scopePicker}
        </Head>
        <Group title="Worktrees">
          <Row k="worktreeRoot" label="Worktree root" sub={pf.worktreeRoot ? 'Each task gets its own folder here, under the project name' : 'Each task gets its own folder in .worktrees inside the repository'}>
            <TextField value={pf.worktreeRoot} placeholder="<repo>/.worktrees" onChange={(v) => set({ worktreeRoot: v })} />
          </Row>
          <Row k="worktreePortBase" label="Worktree ports start at" sub={`Your own checkout gets this port; each open task the next block of ${PORTS_PER_SLOT} - {port} in a project's environment variables`}>
            <Seg value={String(pf.worktreePortBase)} options={['3100', '4100', '5100', '8100'].map((n): [string, string] => [n, n])} onChange={(v) => set({ worktreePortBase: Number(v) })} />
          </Row>
          <Row k="branchPattern" label="Branch name pattern" sub="{slug} and {key} come from the task">
            <TextField value={pf.branchPattern} placeholder="feature/{slug}" onChange={(v) => set({ branchPattern: v })} />
          </Row>
          {tog('Prune worktree after merge', 'Off keeps the folder and branch after Merge & finish', 'pruneAfterMerge')}
          {tog('Delete the local branch when a task is done', 'Once its work is in main (merged here, or its pull request merged on GitHub). Off keeps the branch - the worktree folder still goes', 'deleteBranchOnFinish')}
          {tog('Finish tasks when their pull request is merged', "Merged on GitHub: the task goes to Done and its worktree is removed - not while its agent is working, and never with work that isn't in the PR", 'finishOnPrMerge')}
          <Row k="prMergeMethod" label="Merge pull requests with" sub="When Done merges a task's pull request on GitHub (it asks first; the repository may allow fewer)">
            <Seg value={pf.prMergeMethod} options={[['squash', 'Squash'], ['merge', 'Merge commit'], ['rebase', 'Rebase']]} onChange={(v) => set({ prMergeMethod: v as Prefs['prMergeMethod'] })} />
          </Row>
          {tog('Confirm before removing a worktree', '', 'confirmRemove')}
        </Group>
        <Group title="Keeping up with main">
          <Row k="syncMode" label="Update branches with" sub="Used by Rebase in Worktrees">
            <Seg value={pf.syncMode} options={[['rebase', 'Rebase'], ['merge', 'Merge']]} onChange={(v) => set({ syncMode: v as Prefs['syncMode'] })} />
          </Row>
          {tog('Warn when 10+ commits behind', '', 'warnBehind')}
          <Row k="fetchMinutes" label="Fetch origin every" sub="In the background, so the board says when main is behind - new tasks would start from old code">
            <Seg value={String(pf.fetchMinutes)} options={[['0', 'Never'], ['5', '5 min'], ['10', '10 min'], ['30', '30 min'], ['60', '1 hour']]} onChange={(v) => set({ fetchMinutes: Number(v) })} />
          </Row>
          {tog('Pull main automatically', "After a fetch, fast-forward the base branch when that's all it needs - never a merge, and not while its checkout has changes", 'autoPullBase')}
        </Group>
        <Group title="Clean up" note="Worktrees no open task uses.">
          <Row k="staleDays" label="Stale after" sub="With no task, a worktree is stale once its branch has nothing new, or no commits for this long">
            <Seg value={String(pf.staleDays)} options={['3', '7', '14', '30'].map((d): [string, string] => [d, `${d} days`])} onChange={(v) => set({ staleDays: Number(v) })} />
          </Row>
          {tog(
            'Prune stale worktrees automatically',
            'Checks hourly. Skips any with uncommitted changes, and keeps branches that have commits - nothing is lost',
            'autoPrune'
          )}
          <Row k="lowDiskGb" label="Warn when disk space is low" sub="When a drive with your projects or worktrees has less free than this - Worktrees shows what can go">
            <Seg value={String(pf.lowDiskGb)} options={[['0', 'Never'], ['5', '5 GB'], ['10', '10 GB'], ['20', '20 GB'], ['50', '50 GB']]} onChange={(v) => set({ lowDiskGb: Number(v) })} />
          </Row>
          <Row label="Clean up now" sub="The same check, once, whether or not it's automatic">
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button
                onClick={() =>
                  window.api.git.pruneStaleNow().then((pruned) => {
                    if (!pruned.length) dispatch({ type: 'TOAST', text: 'Nothing to clean up.' })
                  })
                }
              >
                Run now
              </Button>
            </div>
          </Row>
        </Group>
        <Group title="Cloning">
          <Row k="cloneDir" label="Clone new repositories into" sub="Where New project puts a Git URL">
            <TextField value={pf.cloneDir} placeholder={cloneDir} onChange={(v) => set({ cloneDir: v })} />
          </Row>
        </Group>
      </>
    )
  }

  if (section === 'editor') {
    const fonts = installedEditorFonts()
    return wrap(
      <>
        <Head file={userFile} title="File editor" sub={scope ? scopeSub : "The editor in each workspace's Files tab"}>
          {scopePicker}
        </Head>
        <EditorPreview prefs={pf} />
        <Group title="Text">
          <Row k="editorFont" label="Font" sub={`${fonts.length} monospace fonts found on this machine`}>
            <Select value={pf.editorFont || 'Geist Mono'} options={fonts.map((f): [string, string] => [f, f])} onChange={(v) => set({ editorFont: v === 'Geist Mono' ? '' : v })} />
          </Row>
          <Row k="editorFontSize" label="Font size">
            <Seg
              value={String(pf.editorFontSize)}
              options={['12', '12.5', '13', '14', '15', '16'].map((v): [string, string] => [v, v])}
              onChange={(v) => set({ editorFontSize: Number(v) })}
            />
          </Row>
          <Row k="editorLineHeight" label="Line height">
            <Seg value={String(pf.editorLineHeight)} options={['1.4', '1.5', '1.6', '1.8'].map((v): [string, string] => [v, v])} onChange={(v) => set({ editorLineHeight: Number(v) })} />
          </Row>
          {tog('Font ligatures', 'For fonts that have them, like Fira Code and Cascadia Code', 'editorLigatures')}
        </Group>
        <Group title="Indentation">
          <Row k="editorTabSize" label="Tab size">
            <Seg value={String(pf.editorTabSize)} options={['2', '4', '8'].map((v): [string, string] => [v, v])} onChange={(v) => set({ editorTabSize: Number(v) })} />
          </Row>
          <Row k="editorUseTabs" label="Indent with" sub="What Tab and auto-indent insert">
            <Seg value={pf.editorUseTabs ? 'tabs' : 'spaces'} options={[['spaces', 'Spaces'], ['tabs', 'Tabs']]} onChange={(v) => set({ editorUseTabs: v === 'tabs' })} />
          </Row>
          {tog('Follow .editorconfig', "A repository's .editorconfig wins over these for its files: indentation, line endings, trimming, final newline", 'editorConfig')}
        </Group>
        <Group title="Display">
          {tog('Word wrap', 'Wrap long lines instead of scrolling sideways', 'editorWordWrap')}
          {tog('Line numbers', '', 'editorLineNumbers')}
          {tog('Highlight current line', '', 'editorActiveLine')}
          {tog('Highlight matching brackets', '', 'editorBracketMatching')}
          {tog('Show whitespace', 'Dots for spaces, arrows for tabs', 'editorWhitespace')}
          {tog('Blame on the current line', 'Who last changed the line the cursor is on, and when - after it, as VS Code shows it. Point at it for the commit (the Blame button shows every line)', 'editorInlineBlame')}
        </Group>
        <Group title="Diffs">
          <Row k="changesScope" label="Changes shows" sub="What a task's Changes lists when it opens - switch it there any time">
            <Seg
              value={pf.changesScope}
              options={[
                ['uncommitted', 'Uncommitted'],
                ['unpushed', 'Not pushed'],
                ['branch', 'Whole branch']
              ]}
              onChange={(v) => set({ changesScope: v as Prefs['changesScope'] })}
            />
          </Row>
          <Row k="diffLayout" label="Layout" sub="How the Changes tab shows a file's diff">
            <Seg value={pf.diffLayout} options={[['unified', 'Unified'], ['split', 'Side by side']]} onChange={(v) => set({ diffLayout: v === 'split' ? 'split' : 'unified' })} />
          </Row>
          {tog('Wrap long lines', 'Instead of scrolling sideways', 'diffWrap')}
          {tog('Hide whitespace changes', 'Lines that only changed indentation or spacing are left out', 'diffIgnoreSpace')}
        </Group>
        <Group title="Saving">
          <Row k="editorAutoSave" label="Auto save" sub="Off saves with Ctrl+S or the Save button">
            <Seg
              value={pf.editorAutoSave}
              options={[['off', 'Off'], ['delay', 'After a second'], ['blur', 'When leaving the editor']]}
              onChange={(v) => set({ editorAutoSave: v as Prefs['editorAutoSave'] })}
            />
          </Row>
          {tog('Trim trailing whitespace', 'On every save', 'editorTrimOnSave')}
          {tog('End files with a newline', 'On every save', 'editorFinalNewline')}
        </Group>
        <Group title="Formatting" note="Shift+Alt+F (Format Document) formats a file any time">
          {tog('Format on save', "The file's formatter runs when you save it (not the every-second auto save) - the repository's own, unless you set yours below", 'editorFormatOnSave')}
          <Row k="editorFormatters" label="Formatters" sub="One per line: patterns, then the command - {file} is the file's path from the repository's top. Empty: each repository's own">
            <UITextArea
              mono
              rows={3}
              value={(pf.editorFormatters ?? []).join('\n')}
              placeholder={'*.rb, Gemfile: bundle exec rubocop -a {file}\n*.{ts,tsx,css}: npx prettier --write {file}'}
              onChange={(e) => set({ editorFormatters: e.target.value ? e.target.value.split('\n') : [] })}
              style={{ fontSize: 12 }}
            />
            <DetectedFormatters project={scope} mine={(pf.editorFormatters ?? []).some((l) => l.trim() && !l.trim().startsWith('#'))} />
          </Row>
        </Group>
        <Group title="Explorer" note="The task's files, in the side bar">
          {tog('Compact folders', 'A folder holding only one folder shares its row - “app/models/concerns”', 'explorerCompact')}
          {tog('Show ignored files', 'What git ignores, dimmed - folders such as node_modules or tmp list their files when opened', 'explorerShowIgnored')}
          {tog('Follow the open file', 'The file in the editor is selected in the tree, its folders opened', 'explorerFollow')}
          {tog('Open editors', "The files open in this task's editor tabs, listed above the tree - unsaved ones marked, any of them a click away", 'explorerOpenEditors')}
          {tog('Nest related files', 'Lock files under their manifest (Gemfile.lock under Gemfile), tests and styles under their source - as VS Code’s file nesting', 'explorerNesting')}
          <Row k="explorerNestingRules" label="Nesting rules" sub="One per line: a file, then what nests under it - ${capture} is what the file's * matched. Empty: the built-in ones (lock files, tests, styles, source maps)">
            <UITextArea
              mono
              rows={3}
              value={(pf.explorerNestingRules ?? []).join('\n')}
              placeholder={'Gemfile: Gemfile.lock, .ruby-version\n*.ts: ${capture}.test.ts, ${capture}.d.ts'}
              onChange={(e) => set({ explorerNestingRules: e.target.value ? e.target.value.split('\n') : [] })}
              style={{ fontSize: 12 }}
            />
          </Row>
          <Row k="explorerExclude" label="Hide" sub="One per line: a name anywhere (tmp, *.log) or a path from the top (public/assets/**)">
            <UITextArea
              mono
              rows={3}
              value={(pf.explorerExclude ?? []).join('\n')}
              placeholder={'*.log\ntmp\npublic/assets/**'}
              onChange={(e) => set({ explorerExclude: e.target.value ? e.target.value.split('\n') : [] })}
              style={{ fontSize: 12 }}
            />
          </Row>
        </Group>
      </>
    )
  }

  if (section === 'board') {
    const show = { ...DEFAULT_PREFS.cardShow, ...pf.cardShow }
    const days = (n: number): string => (n ? `${n} day${n === 1 ? '' : 's'}` : 'Never')
    return wrap(
      <>
        <Head file={userFile} title="Board" sub={scope ? scopeSub : 'Columns, cards and what moving them does'}>
          {scopePicker}
        </Head>
        <Group title="Columns">
          <Row k="boardHidden" label="Columns" sub="Show or hide them, give them your own names, and limit how many cards each holds. In Progress always shows">
            <ColumnsEditor prefs={pf} set={set} />
          </Row>
          <Row k="wipBlock" label="Over a limit" sub="When a column is full: only say so, or refuse the move (and starting a task, for In Progress)">
            <Seg value={pf.wipBlock ? 'block' : 'warn'} options={[['warn', 'Warn'], ['block', 'Refuse']]} onChange={(v) => set({ wipBlock: v === 'block' })} />
          </Row>
          <Row k="autoParkDays" label="Park tasks untouched for" sub="In Progress or in Review with nothing happening: set aside in Parked (worktree kept, agent paused). Not pinned tasks, nor one whose agent works. Once a week the bell lists what's parked">
            <Seg value={String(pf.autoParkDays ?? 0)} options={[0, 7, 14, 30].map((n): [string, string] => [String(n), n ? `${n} days` : 'Never'])} onChange={(v) => set({ autoParkDays: Number(v) })} />
          </Row>
          <Row k="autoArchiveDays" label="Archive done tasks after" sub="They leave Done for the archive (searchable, and they can come back)">
            <Seg value={String(pf.autoArchiveDays)} options={[0, 3, 7, 14, 30].map((n): [string, string] => [String(n), days(n)])} onChange={(v) => set({ autoArchiveDays: Number(v) })} />
          </Row>
          <Row k="doneShown" label="Done shows" sub="Its latest few - the rest are still counted">
            <Seg value={String(pf.doneShown)} options={[['0', 'All'], ['5', '5'], ['10', '10'], ['25', '25']]} onChange={(v) => set({ doneShown: Number(v) })} />
          </Row>
        </Group>
        <Group title="Cards">
          <Row k="cardDensity" label="Cards" sub="Compact: the title and what its agent is doing">
            <Seg value={pf.cardDensity} options={[['detailed', 'Detailed'], ['compact', 'Compact']]} onChange={(v) => set({ cardDensity: v as Prefs['cardDensity'] })} />
          </Row>
          <Row k="activityStrips" label="Activity strips" sub="A thin timeline under each task in the sidebar and on its card - working, waiting for you, stopped - over the last 4 hours">
            <Toggle on={pf.activityStrips} onChange={(v) => set({ activityStrips: v })} />
          </Row>
          <Row k="cardShow" label="A detailed card shows" sub="Cost and the pull request show on compact cards too">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 12px' }}>
              {(
                [
                  ['branch', 'Branch'],
                  ['diff', 'Files changed'],
                  ['cost', 'Cost'],
                  ['pr', 'Pull request'],
                  ['activity', "What it's doing"],
                  ['age', 'Time in the column']
                ] as [keyof Prefs['cardShow'], string][]
              ).map(([k, label]) => (
                <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 7, font: '12.5px var(--font-ui)', color: 'var(--t2)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={show[k]} onChange={(e) => set({ cardShow: { ...show, [k]: e.target.checked } })} />
                  {label}
                </label>
              ))}
            </div>
          </Row>
          <Row k="boardStaleDays" label="Mark cards stale after" sub="A card that hasn't moved columns in that long is outlined, with how long it's been there">
            <Seg value={String(pf.boardStaleDays)} options={[0, 2, 3, 7, 14].map((n): [string, string] => [String(n), days(n)])} onChange={(v) => set({ boardStaleDays: Number(v) })} />
          </Row>
          <Row k="columnSort" label="Order in a column" sub="Pinned cards stay on top either way">
            <Seg value={pf.columnSort} options={[['manual', 'As dragged'], ['newest', 'Newest'], ['activity', 'Activity'], ['needs', 'Needs you']]} onChange={(v) => set({ columnSort: v as Prefs['columnSort'] })} />
          </Row>
        </Group>
        <Group title="Moving cards">
          <Row k="dropToProgress" label="Dropping a card on In Progress" sub="Start right away uses the task's agent (else the default) and the usual branch - as Start in background">
            <Seg value={pf.dropToProgress} options={[['dialog', 'Opens Start'], ['start', 'Starts right away']]} onChange={(v) => set({ dropToProgress: v as Prefs['dropToProgress'] })} />
          </Row>
          {tog('Confirm before moving to Done', '', 'confirmDone')}
          {tog('Keep cards in Review until their pull request is approved', 'A task with an open pull request goes to Done once GitHub says it’s approved (or it was merged there)', 'reviewNeedsApproval')}
          <Row k="newTaskColumn" label="New tasks go to" sub="">
            <Seg value={pf.newTaskColumn} options={[['backlog', 'Backlog'], ['ready', 'Ready']]} onChange={(v) => set({ newTaskColumn: v as Prefs['newTaskColumn'] })} />
          </Row>
          <Row k="defaultLanes" label="Lanes" sub="On a board where you haven't picked any (the Lanes button picks them per board)">
            <Seg value={pf.defaultLanes} options={[['none', 'None'], ['agent', 'By agent'], ['repo', 'By repo']]} onChange={(v) => set({ defaultLanes: v as Prefs['defaultLanes'] })} />
          </Row>
        </Group>
      </>
    )
  }

  if (section === 'terminal') {
    return wrap(
      <>
        <Head file={userFile} title="Terminal & editor" sub={scope ? scopeSub : 'Shell tabs and external tools'}>
          {scopePicker}
        </Head>
        <Group title="Terminal">
          <Row k="shell" label="Default profile" sub="What a new terminal tab runs - the + menu next to the tabs opens any of them">
            <Select
              value={pf.shell}
              options={[['', window.electron.process.platform === 'win32' ? 'Default (PowerShell)' : 'Default (login shell)'], ...shells.map((s): [string, string] => [s.id ?? s.path, s.label])]}
              onChange={(v) => set({ shell: v })}
            />
          </Row>
          <Row k="termFont" label="Font">
            <Select value={pf.termFont || 'Geist Mono'} options={installedEditorFonts().map((f): [string, string] => [f, f])} onChange={(v) => set({ termFont: v === 'Geist Mono' ? '' : v })} />
          </Row>
          <Row k="termFontSize" label="Font size">
            <Seg value={String(pf.termFontSize)} options={[['12', '12'], ['13', '13'], ['14', '14']]} onChange={(v) => set({ termFontSize: Number(v) })} />
          </Row>
          <Row k="termScrollback" label="Scrollback" sub="Lines kept for scrolling back">
            <Seg
              value={String(pf.termScrollback)}
              options={[['1000', '1k'], ['5000', '5k'], ['10000', '10k'], ['50000', '50k']]}
              onChange={(v) => set({ termScrollback: Number(v) })}
            />
          </Row>
          <Row k="termCursor" label="Cursor">
            <Seg value={pf.termCursor} options={[['block', 'Block'], ['bar', 'Bar'], ['underline', 'Underline']]} onChange={(v) => set({ termCursor: v as Prefs['termCursor'] })} />
          </Row>
          {tog('Blinking cursor', '', 'termCursorBlink')}
          {tog('Copy on select', 'Selecting text copies it, like many Linux terminals', 'termCopyOnSelect')}
          {tog('Draw with the GPU', 'Faster with lots of output (WebGL); turn off if text looks wrong', 'termGpu')}
        </Group>
        <Group title="Editor">
          <Row k="editor" label="External editor" sub="Used by File → Open in editor">
            {editors.length ? (
              <Seg value={pf.editor || editors[0].bin} options={editors.map((e): [string, string] => [e.bin, e.label])} onChange={(v) => set({ editor: v })} />
            ) : (
              <ReadValue>None found on PATH</ReadValue>
            )}
          </Row>
        </Group>
      </>
    )
  }

  return wrap(
    <>
      <Head file={userFile} title="General" sub={scope ? scopeSub : 'Applies to every project'}>
        {scopePicker}
      </Head>
      <Group title="Agents">
        <Row k="defaultAgent" label="Default agent" sub="Used when a project doesn't set its own">
          <Select value={pf.defaultAgent} options={enabledAgents.map((a): [string, string] => [a.kind, a.name])} onChange={(v) => set({ defaultAgent: v as AgentKind })} />
        </Row>
        {tog('Open workspace after start', 'Off launches agents in the background', 'openAfterStart')}
        <Row k="quickReplies" label="Quick replies" sub="Buttons under the agent's answer in the conversation, one per line - a click sends it. Failing tests or checks add their own.">
          <TextArea rows={5} value={(pf.quickReplies ?? DEFAULT_PREFS.quickReplies).join('\n')} onChange={(v) => set({ quickReplies: v.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12) })} />
        </Row>
      </Group>
      <TemplateSettings pf={pf} set={set} />
      <Group title="Notifications" note="System notifications show while Switchyard isn't the window in front.">
        {tog('Agent needs input', 'Waiting or failed agents raise a system notification', 'notifyInput')}
        {tog('Task ready for review', 'When an agent finishes or its tests pass', 'notifyDone')}
        {tog('Count on the app icon', isMac ? 'How many agents need you, on the dock icon' : 'How many agents need you, on the taskbar button', 'badge')}
        {tog(isMac ? 'Bounce the dock icon' : 'Flash the taskbar button', 'When another agent starts needing you', 'flashOnAsk')}
      </Group>
      <SoundSettings pf={pf} set={set} />
      {!scope ? (
        <Group title="Daily summary" note={`What the agents did, what needs you and what's next - Summary in the sidebar${shortcut('nav-summary') ? ` (${shortcut('nav-summary')})` : ''}.`}>
          {tog('Say when it’s ready', 'Once a day, when something happened since you last looked', 'dailySummary')}
          <Row k="summaryAt" label="At" sub="Or when Switchyard opens after that">
            <Select
              value={pf.summaryAt}
              options={[...new Set(['07:00', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00', '13:00', pf.summaryAt])].sort().map((v): [string, string] => [v, v])}
              onChange={(v) => set({ summaryAt: v })}
            />
          </Row>
        </Group>
      ) : null}
      {!scope ? <VoiceSettings pf={pf} set={set} /> : null}
      {!scope ? (
        <Group title="Phone and chat" note="Agents that need you, when you're away from the computer - through ntfy (an app for your phone), Slack, Discord, or any webhook.">
          <Row k="pushService" label="Send through">
            <Seg
              value={pf.pushService}
              options={[
                ['ntfy', 'ntfy'],
                ['slack', 'Slack'],
                ['discord', 'Discord'],
                ['webhook', 'Webhook']
              ]}
              onChange={(v) => set({ pushService: v as Prefs['pushService'] })}
            />
          </Row>
          <Row
            k="pushUrl"
            label="Address"
            sub={
              pf.pushService === 'ntfy'
                ? 'A topic only you know - e.g. https://ntfy.sh/switchyard-k7f3q9 - then subscribe to it in the ntfy app. Empty: off.'
                : pf.pushService === 'slack'
                  ? 'An incoming webhook URL (Slack → Apps → Incoming Webhooks). Empty: off.'
                  : pf.pushService === 'discord'
                    ? 'A channel webhook URL (channel settings → Integrations → Webhooks). Empty: off.'
                    : 'Gets a JSON POST: kind, title, text, detail, task. Empty: off.'
            }
          >
            <TextField value={pf.pushUrl} placeholder={pf.pushService === 'ntfy' ? 'https://ntfy.sh/your-secret-topic' : 'https://…'} onChange={(v) => set({ pushUrl: v.trim() })} />
            {pf.pushUrl ? (
              <span
                onClick={() =>
                  window.api.sys
                    .pushTest()
                    .then(() => dispatch({ type: 'TOAST', text: 'Sent a test notification.' }))
                    .catch((err: unknown) => dispatch({ type: 'TOAST', text: errText(err) }))
                }
                style={{ alignSelf: 'flex-end', font: `11px ${MONO}`, color: 'var(--c-blue)', cursor: 'pointer' }}
              >
                Send a test
              </span>
            ) : null}
          </Row>
          {tog('Only while I’m away', 'The window isn’t in front, or no keyboard or mouse for two minutes', 'pushWhenAway')}
          {NOTICE_GROUPS.map(([label, sub, kinds]) => (
            <Row key={label} label={label} sub={sub}>
              <Toggle
                on={kinds.every((k) => pf.pushKinds.includes(k))}
                onChange={(on) => set({ pushKinds: on ? [...new Set([...pf.pushKinds, ...kinds])] : pf.pushKinds.filter((k) => !kinds.includes(k)) })}
              />
            </Row>
          ))}
        </Group>
      ) : null}
      {!scope ? (
        <Group title="Notification center" note={`What the bell keeps${shortcut('notifications') ? ` (${shortcut('notifications')})` : ''} - window in front or not`}>
          {NOTICE_GROUPS.map(([label, sub, kinds]) => (
            <Row key={label} label={label} sub={sub}>
              <Toggle
                on={kinds.every((k) => pf.noticeKinds.includes(k))}
                onChange={(on) => set({ noticeKinds: on ? [...new Set([...pf.noticeKinds, ...kinds])] : pf.noticeKinds.filter((k) => !kinds.includes(k)) })}
              />
            </Row>
          ))}
          <Row label="Muted projects" sub="Nothing from their tasks - neither here nor the system's notifications. Mute one from its menu in the sidebar.">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
              {pf.mutedProjects.length ? (
                pf.mutedProjects.map((id) => (
                  <span key={id} style={{ display: 'flex', alignItems: 'center', gap: 6, height: 24, padding: '0 4px 0 10px', border: '1px solid var(--bd-3)', borderRadius: 12, font: '12px var(--font-ui)', color: 'var(--t2)' }}>
                    {state.projects.find((p) => p.id === id)?.name ?? id}
                    <span onClick={() => set({ mutedProjects: pf.mutedProjects.filter((x) => x !== id) })} title="Unmute" style={{ cursor: 'pointer', padding: '0 5px', color: 'var(--t4)', display: 'inline-flex' }}>
                      <XIcon size={10} strokeWidth={1.5} />
                    </span>
                  </span>
                ))
              ) : (
                <span style={{ font: '12px var(--font-mono)', color: 'var(--t4)' }}>none</span>
              )}
            </div>
          </Row>
        </Group>
      ) : null}
      <Group title="Notes" note="Plain Markdown files - edit them anywhere, sync the folder with anything.">
        <Row k="notesDir" label="Notes folder" sub={`${state.notes.length} note${state.notes.length === 1 ? '' : 's'} · changes made outside Switchyard show up live`}>
          <div style={{ display: 'flex', gap: 8 }}>
            <TextField value={pf.notesDir} placeholder={notesDir} onChange={(v) => set({ notesDir: v })} />
            <Button onClick={() => window.api.notes.dir().then((d) => window.api.sys.reveal(d))}>Open</Button>
          </div>
        </Row>
      </Group>
      <Group title="Quick capture" note="A small box over whatever app you're in: what's on your mind becomes a task - Enter adds it, Shift+Enter adds and starts it. The clipboard's screenshot or text can go along">
        <Row k="quickCaptureKey" label="Shortcut" sub="Works anywhere, Switchyard in front or not">
          <QuickCaptureKey value={pf.quickCaptureKey ?? ''} onChange={(v) => set({ quickCaptureKey: v })} />
        </Row>
      </Group>
      <Group title="Quitting">{tog('Confirm before quitting while agents run', 'Quitting stops every running agent', 'confirmQuit')}</Group>
      <Group title="Command line" note={'switchyard new "Fix the login" [--agent claude] [--start] [--project api] [--desc "…"] - in a project’s folder it goes on that project’s board. Links: switchyard://new?title=…&agent=…&start=1'}>
        <Row label="The switchyard command" sub="Puts a small launcher on your PATH (as VS Code's code command): new tasks from any terminal, or from scripts">
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              onClick={() =>
                window.api.cli
                  .install()
                  .then((r) => dispatch({ type: 'TOAST', text: `Installed ${r.path}. ${r.note}`, tone: 'done' }))
                  .catch(toastErr)
              }
            >
              Install command
            </Button>
          </div>
        </Row>
      </Group>
      <Group title="Updates">
        {tog('Download updates automatically', 'The installed app checks now and then and installs a new version when you quit', 'autoUpdate')}
        <Row label="Check now" sub="Help → Check for updates does the same">
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => window.api.log.openDir()}>Open logs folder</Button>
            <Button onClick={() => window.api.updates.check().then((r) => dispatch({ type: 'TOAST', text: r.message }))}>Check for updates</Button>
          </div>
        </Row>
      </Group>
    </>
  )
}

/* ---------- per-project settings ---------- */

/** Quick capture's shortcut: a few that rarely clash, or your own (an Electron accelerator), or off - and whether the system let Switchyard have it. */
function QuickCaptureKey({ value, onChange }: { value: string; onChange: (v: string) => void }): React.JSX.Element {
  const [status, setStatus] = useState<{ key: string; ok: boolean } | null>(null)
  useEffect(() => {
    // (Registered in the main process as the setting changes: asked a moment later.)
    const t = setTimeout(() => window.api.capture.status().then(setStatus).catch(() => {}), 300)
    return () => clearTimeout(t)
  }, [value])
  const shown = (k: string): string => (isMac ? k.replace(/CommandOrControl|Command/g, '⌘').replace(/Control/g, '⌃').replace(/Alt/g, '⌥').replace(/Shift/g, '⇧').replace(/\+/g, '') : k.replace(/CommandOrControl/g, 'Ctrl').replace(/Control/g, 'Ctrl').replace(/\+/g, '+'))
  const presets = ['Control+Alt+Space', 'CommandOrControl+Alt+N', 'CommandOrControl+Shift+Alt+T']
  const custom = !!value && !presets.includes(value)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <Seg value={custom ? 'custom' : value} options={[['', 'Off'], ...presets.map((p): [string, string] => [p, shown(p)]), ['custom', 'Other…']]} onChange={(v) => onChange(v === 'custom' ? value || 'Control+Shift+Space' : v)} />
      </div>
      {custom ? <TextField value={value} placeholder="Control+Alt+Space" onChange={onChange} /> : null}
      <span style={{ font: `11px ${MONO}`, color: value && status && status.key === value && !status.ok ? 'var(--c-red)' : 'var(--t4)', display: 'flex', gap: 10 }}>
        {!value ? 'Off' : status && status.key === value ? (status.ok ? `${shown(value)} opens it` : `${shown(value)} is taken by another app (or isn't a shortcut) - pick another`) : '…'}
        {value ? (
          <span onClick={() => window.api.capture.open()} style={{ color: 'var(--c-blue)', cursor: 'pointer' }}>
            Try it
          </span>
        ) : null}
      </span>
    </div>
  )
}

/** Ollama and LM Studio: whether they answer, their models, and where they are. */
function LocalModels({ ollamaUrl, lmStudioUrl, onChange }: { ollamaUrl: string; lmStudioUrl: string; onChange: (patch: Partial<Prefs>) => void }): React.JSX.Element {
  const [found, setFound] = useState<{ models: LocalModel[]; running: LocalProvider[] } | null>(null)
  const [checking, setChecking] = useState(false)
  const check = useCallback((fresh: boolean) => {
    setChecking(true)
    window.api.localModels
      .list(fresh)
      .then(setFound)
      .catch(() => setFound({ models: [], running: [] }))
      .finally(() => setChecking(false))
  }, [])
  useEffect(() => check(false), [check, ollamaUrl, lmStudioUrl])
  const status = (pr: LocalProvider): string => {
    if (!found) return 'Looking…'
    if (!found.running.includes(pr)) return `Not running at ${(pr === 'ollama' ? ollamaUrl : lmStudioUrl) || DEFAULT_URL[pr]}`
    const names = found.models.filter((m) => m.provider === pr).map((m) => m.name)
    return names.length ? `${names.length} model${names.length === 1 ? '' : 's'}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}` : 'Running - no models yet'
  }
  return (
    <Group title="Local models" note="Models on this machine - free, private, offline. Pick one as a task's model in Start: Aider runs Ollama and LM Studio models, Codex runs Ollama's (--oss).">
      <Row label={PROVIDER_LABEL.ollama} sub={status('ollama')}>
        <TextField value={ollamaUrl} placeholder={DEFAULT_URL.ollama} onChange={(v) => onChange({ ollamaUrl: v.trim() })} />
      </Row>
      <Row label={PROVIDER_LABEL.lmstudio} sub={status('lmstudio')}>
        <TextField value={lmStudioUrl} placeholder={DEFAULT_URL.lmstudio} onChange={(v) => onChange({ lmStudioUrl: v.trim() })} />
      </Row>
      <Row label="Look again" sub="After starting one, or pulling a model">
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button disabled={checking} onClick={() => check(true)}>
            {checking ? 'Looking…' : 'Refresh'}
          </Button>
        </div>
      </Row>
    </Group>
  )
}

/** The notification center's toggles: a label, what it covers, and its kinds. */
const NOTICE_GROUPS: [string, string, NoticeKind[]][] = [
  ['Needs your approval', 'An agent asks before it goes on', ['permission']],
  ['Waiting for you', 'An agent finished its turn - this can be often', ['waiting']],
  ['Failed', 'An agent exited with an error', ['failed']],
  ['Ready for review', 'An agent is done with the task', ['done']],
  ['Tests', 'A test run passed or failed', ['tests-passed', 'tests-failed']],
  ['Merged and finished', 'A task was finished or its pull request merged', ['finished', 'pr-merged']],
  ['Parked', 'A task untouched for a while was parked (Settings → Board), and the weekly look at what is parked', ['parked']],
  ['Pull requests', 'Checks failed or a reviewer asked for changes (GitHub CLI)', ['pr']],
  ['Review answers', 'An agent answered your review comments (Claude Code)', ['review-reply']],
  ['Agent questions', 'An agent asked you something through Switchyard (ask_user)', ['agent-question']],
  ['Team', 'Two agents kept messaging each other and the rest was held', ['team']],
  ['Usage limits', 'An agent hit its usage limit and sleeps until it resets', ['limit']],
  ['Spending', 'Agent cost reached one of your alerts or a project budget (Agents → Spending)', ['spend']]
]

/* ---------- model prices ---------- */

/**
 * Prices per million tokens, for the costs in Usage: each model sessions
 * have used (and any priced here), built-in prices as placeholders.
 */
function ModelPrices({ prices, onChange }: { prices: Record<string, ModelPrice>; onChange: (p: Record<string, ModelPrice>) => void }): React.JSX.Element {
  const usage = useUsage()
  const [adding, setAdding] = useState('')
  // Edits come quickly one after another (tab from input to output): each builds on the last.
  const latest = useRef(prices)
  latest.current = prices
  const save = (next: Record<string, ModelPrice>): void => {
    latest.current = next
    onChange(next)
  }
  const seen = new Set<string>()
  for (const e of usage) for (const models of Object.values(e.days)) for (const m of Object.keys(models)) seen.add(m)
  const models = [...new Set([...seen, ...Object.keys(prices)])].sort()
  const setPrice = (model: string, k: 'input' | 'output', v: string): void => {
    const all = latest.current
    const n = Number(v.replace(/[$\s]/g, ''))
    const cur = all[model] ?? priceOf(model) ?? { input: 0, output: 0 }
    if (!v.trim()) {
      // Emptied: back to the built-in price (or none).
      const next = { ...all }
      delete next[model]
      return save(next)
    }
    if (!Number.isFinite(n) || n < 0 || cur[k] === n) return
    save({ ...all, [model]: { ...cur, [k]: n } })
  }
  return (
    <Group title="Model prices" note="US dollars per million tokens, for the costs in Usage. Cache writes cost 1.25× input, cache reads 0.1×.">
      {models.map((m) => {
        const own = prices[m]
        const known = priceOf(m, {})
        return (
          <Row key={m} label={m} sub={own ? 'your price' : known ? 'built-in price' : 'no price - its tokens show without a cost'}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <TextField value={own ? String(own.input) : ''} placeholder={known ? `in ${known.input}` : 'in $'} onChange={(v) => setPrice(m, 'input', v)} />
              <TextField value={own ? String(own.output) : ''} placeholder={known ? `out ${known.output}` : 'out $'} onChange={(v) => setPrice(m, 'output', v)} />
            </div>
          </Row>
        )
      })}
      <Row label="Another model" sub="Its id, or the start of it (claude-opus-5 prices every claude-opus-5 model)">
        <TextField
          value={adding}
          placeholder="model id"
          onChange={(v) => {
            const id = v.trim()
            setAdding('')
            if (id && !latest.current[id]) save({ ...latest.current, [id]: priceOf(id) ?? { input: 0, output: 0 } })
          }}
        />
      </Row>
    </Group>
  )
}

/* ---------- appearance ---------- */

const VOICE_LANGUAGES: [string, string][] = [
  ['', 'Detect it'],
  ['en', 'English'],
  ['el', 'Greek'],
  ['de', 'German'],
  ['fr', 'French'],
  ['es', 'Spanish'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['tr', 'Turkish'],
  ['ru', 'Russian'],
  ['uk', 'Ukrainian'],
  ['ja', 'Japanese'],
  ['zh', 'Chinese'],
  ['ko', 'Korean']
]

/** Voice input: which model, which language, and the model's download (once). */
const SOUND_EVENTS: [SoundEvent, string, string][] = [
  ['done', 'Agent finished', 'Its turn is over - your move'],
  ['asks', 'Agent needs you', 'A permission, a question, or it’s waiting for an answer'],
  ['failed', 'Something failed', 'An agent, the tests, or a pull request’s checks'],
  ['merged', 'Pull request merged', '']
]

/** Settings → General → Sounds: on or off, how loud, when, and which sound for what. */
/** Settings → General → Task templates: each one's name, description outline and acceptance criteria. */
function TemplateSettings({ pf, set }: { pf: Prefs; set: (patch: Partial<Prefs>) => void }): React.JSX.Element {
  const list = pf.taskTemplates ?? DEFAULT_PREFS.taskTemplates
  const put = (i: number, patch: Partial<TaskTemplate>): void => set({ taskTemplates: list.map((t, k) => (k === i ? { ...t, ...patch } : t)) })
  return (
    <Group title="Task templates" note="Offered in a task's editor while its description is empty. A project can have its own - in its shared settings, for the whole team.">
      {list.map((t, i) => (
        <Row key={i} k="taskTemplates" label={t.name || 'Untitled'} sub={`${t.criteria.length} acceptance criteri${t.criteria.length === 1 ? 'on' : 'a'}`}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <TextField value={t.name} placeholder="Name" onChange={(v) => put(i, { name: v.trim() })} />
            </div>
            <Button size="sm" variant="ghost" title="Remove this template" onClick={() => set({ taskTemplates: list.filter((_, k) => k !== i) })}>
              Remove
            </Button>
          </div>
          <TextArea rows={5} value={t.desc} placeholder="The description's outline (Markdown)" onChange={(v) => put(i, { desc: v })} />
          <TextArea rows={3} value={t.criteria.join('\n')} placeholder="Acceptance criteria, one per line" onChange={(v) => put(i, { criteria: v.split('\n').map((l) => l.trim()).filter(Boolean) })} />
        </Row>
      ))}
      <Row k="taskTemplates" label="Add a template">
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
          {pf.taskTemplates && JSON.stringify(pf.taskTemplates) !== JSON.stringify(DEFAULT_PREFS.taskTemplates) ? (
            <Button size="sm" variant="ghost" onClick={() => set({ taskTemplates: DEFAULT_PREFS.taskTemplates })}>
              Back to the usual ones
            </Button>
          ) : null}
          <Button size="sm" onClick={() => set({ taskTemplates: [...list, { name: 'New template', desc: '', criteria: [] }] })}>
            Add
          </Button>
        </div>
      </Row>
    </Group>
  )
}

function SoundSettings({ pf, set }: { pf: Prefs; set: (patch: Partial<Prefs>) => void }): React.JSX.Element {
  const chosen = soundsOf(pf)
  const volume = pf.soundVolume ?? DEFAULT_PREFS.soundVolume
  return (
    <Group title="Sounds" note="A short sound when something happens - heard from another tab, or another app.">
      <Row k="sound" label="Play sounds">
        <Toggle on={pf.sound} onChange={(v) => set({ sound: v })} />
      </Row>
      {pf.sound ? (
        <Row k="soundVolume" label="Volume">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'flex-end' }}>
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={volume}
              aria-label="Volume"
              onChange={(e) => set({ soundVolume: Number(e.target.value) })}
              // Hear it at the new level once you let go.
              onPointerUp={(e) => playSound(chosen.done === 'off' ? 'chime' : chosen.done, Number(e.currentTarget.value))}
              style={{ flex: 1, maxWidth: 220, accentColor: 'var(--c-blue)', cursor: 'pointer' }}
            />
            <span style={{ width: 36, textAlign: 'right', font: '12px var(--font-mono)', color: 'var(--t3)' }}>{volume}%</span>
          </div>
        </Row>
      ) : null}
      {pf.sound ? (
        <Row k="soundWhen" label="When" sub="In the background: only while Switchyard isn’t the window in front.">
          <Seg
            value={pf.soundWhen ?? 'always'}
            options={[
              ['always', 'Always'],
              ['away', 'In the background']
            ]}
            onChange={(v) => set({ soundWhen: v as Prefs['soundWhen'] })}
          />
        </Row>
      ) : null}
      {pf.sound
        ? SOUND_EVENTS.map(([ev, label, sub]) => (
            <Row key={ev} k="sounds" label={label} sub={sub || undefined}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Select
                    value={chosen[ev]}
                    options={SOUND_NAMES}
                    onChange={(v) => {
                      set({ sounds: { ...chosen, [ev]: v as SoundName } })
                      playSound(v as SoundName, volume)
                    }}
                  />
                </div>
                <IconButton title="Play" size={26} disabled={chosen[ev] === 'off'} onClick={() => playSound(chosen[ev], volume)}>
                  <svg width="12" height="12" viewBox="0 0 12 12">
                    <path d="M3.5 2.2v7.6L9.6 6z" fill="currentColor" />
                  </svg>
                </IconButton>
              </div>
            </Row>
          ))
        : null}
    </Group>
  )
}

function VoiceSettings({ pf, set }: { pf: Prefs; set: (patch: Partial<Prefs>) => void }): React.JSX.Element {
  const v = useVoice()
  const [ready, setReady] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setReady(null)
    voiceModelReady(pf.voiceModel).then((r) => live && setReady(r))
    return () => {
      live = false
    }
  }, [pf.voiceModel, busy])
  const download = (): void => {
    setBusy(true)
    setErr(null)
    preloadVoice(pf.voiceModel)
      .catch((e: unknown) => setErr(errText(e)))
      .finally(() => setBusy(false))
  }
  const key = shortcut('voice-input')
  return (
    <Group
      title="Voice input"
      note={`Dictate into whatever has the cursor - an agent's terminal, a message, a note${key ? `: ${key} (press to start and stop, or hold while you speak)` : ''}, or the mic in the status bar. Speech is turned into text on this computer (Whisper).`}
    >
      <Row label="Model" sub="Bigger is more accurate, slower, and a bigger download (Base: about 200 MB on a GPU, less on the CPU) - once, the first time you dictate.">
        <Seg
          value={pf.voiceModel}
          options={[
            ['tiny', 'Tiny'],
            ['base', 'Base'],
            ['small', 'Small']
          ]}
          onChange={(m) => set({ voiceModel: m as Prefs['voiceModel'] })}
        />
      </Row>
      <Row label="Language" sub="The one you speak. Detecting it works too, a little less reliably for short phrases.">
        <Select value={pf.voiceLanguage} options={VOICE_LANGUAGES} onChange={(l) => set({ voiceLanguage: l })} />
      </Row>
      <Row label="Spoken commands" sub="Say “send” at the end to press Enter, “new line” or “new paragraph” for line breaks, “scratch that” at the end to type nothing.">
        <Toggle on={pf.voiceCommands} onChange={(on) => set({ voiceCommands: on })} />
      </Row>
      <Row label="Show the words while I speak" sub="A preview in the listening pill, every couple of seconds (it uses the GPU or CPU while you talk).">
        <Toggle on={pf.voiceLive} onChange={(on) => set({ voiceLive: on })} />
      </Row>
      <Row
        label="Model files"
        sub={
          busy && v.download?.total
            ? `Downloading… ${Math.round((v.download.loaded / v.download.total) * 100)}% of ${Math.round(v.download.total / 1_000_000)} MB`
            : busy
              ? 'Loading…'
              : err
                ? `Couldn't get it: ${err}`
                : ready
                  ? `Downloaded - works offline${v.device ? ` · runs on the ${v.device.toUpperCase()}` : ''}.`
                  : ready === false
                    ? 'Not downloaded yet - it is, the first time you dictate. Or now:'
                    : ''
        }
      >
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button size="sm" disabled={busy} onClick={download}>
            {busy ? 'Working…' : ready ? 'Load it now' : 'Download now'}
          </Button>
        </div>
      </Row>
    </Group>
  )
}

const PREVIEW = `import { z } from 'zod'

// Tab size, fonts and ligatures show up here: => !== <= >= ===
export const checkoutSchema = z.object({
  email: z.string().email(),
	quantity: z.number().int().min(1),   
  coupon: z.string().optional()
})

export function total(items: { price: number; qty: number }[]): number {
  return items.reduce((sum, i) => sum + i.price * i.qty, 0) // a long comment to show how word wrap handles lines that run past the edge
}
`

/** The file editor as it will look, updating as settings change. */
function EditorPreview({ prefs }: { prefs: Prefs }): React.JSX.Element {
  const extensions = useMemo(() => [...languageFor('preview.ts'), ...editorExtensions(prefs), EditorState.readOnly.of(true)], [prefs])
  return (
    <div style={{ border: '1px solid var(--bd-2)', borderRadius: 10, background: 'var(--bg-console)', overflow: 'hidden', height: 250, display: 'flex', flexDirection: 'column' }}>
      <CodeMirror value={PREVIEW} height="250px" theme={codeTheme} extensions={extensions} basicSetup={editorBasicSetup(prefs)} editable={false} />
    </div>
  )
}

/* ---------- plugins ---------- */
