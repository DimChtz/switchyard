import React, { useEffect, useState } from 'react'
import { plural } from '../../lib/summary'
import { nextTaskKey } from '../../lib/derive'
import { TrustStrip } from '../../components/TrustStrip'
import { useAppStore } from '../../store/AppStore'
import { removeProject } from '../../lib/taskActions'
import { errText } from '../../lib/errors'
import { Button } from '../../components/ui'
import { PORTS_PER_SLOT, hasOwnPort, withOwnPort } from '@shared/worktreeEnv'
import { AGENTS, DEFAULT_MESSAGE_TEMPLATE, LANGUAGES, PROJECT_SETTING_KEYS, firstMessage, parseEnv } from '@shared/constants'
import type { AgentKind, Project, ProjectSettingKey, ProjectSettingScope, RepoScan } from '@shared/types'
import { G, Group, Head, MONO, ReadValue, Row, SavedCommands, Seg, Select, TextArea, TextField, Toggle, splitList } from './controls'

type DetKey = 'lang' | 'defaultBranch' | 'setupCmd' | 'testCmd' | 'devCmd'

export function ProjectSettings({ project: p }: { project: Project }): React.JSX.Element {
  const { state, dispatch } = useAppStore()
  const [scan, setScan] = useState<RepoScan | null>(null)

  const rescan = (): Promise<RepoScan | null> =>
    window.api.repos
      .scan(p.repoPath)
      .then((s) => {
        setScan(s)
        return s
      })
      .catch(() => null)

  useEffect(() => {
    rescan()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.repoPath])

  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  const sources = p.sources ?? {}
  const sharedKeys = Object.keys(sources).filter((k) => sources[k as ProjectSettingKey] === 'shared')
  // Where new values go: this machine (Switchyard's own storage) or the
  // repository's shared .switchyard/settings.json.
  const [scope, setScope] = useState<ProjectSettingScope>(sharedKeys.length ? 'shared' : 'machine')

  // Each value is saved where it's kept now (a file's value stays in that
  // file, or the edit would be overridden by it); a new one where `scope` says.
  // Environment variables go to a shared file only on purpose - they're often secrets.
  const targetOf = (k: string): 'machine' | 'shared' | 'local' => {
    const from = sources[k as ProjectSettingKey]
    if (from) return from
    if (!(PROJECT_SETTING_KEYS as string[]).includes(k) || k === 'env') return 'machine'
    return scope
  }
  const save = async (groups: [target: 'machine' | 'shared' | 'local', patch: Partial<Project>][]): Promise<void> => {
    let latest: Project | null = null
    try {
      for (const [target, patch] of groups) if (Object.keys(patch).length) latest = await window.api.projects.setSettings(p.id, target, patch)
    } catch (err) {
      toastErr(err)
    }
    if (latest) dispatch({ type: 'UPDATE_PROJECT', id: p.id, patch: latest })
  }
  const update = (patch: Partial<Project>): void => {
    dispatch({ type: 'UPDATE_PROJECT', id: p.id, patch })
    const groups: Record<'machine' | 'shared' | 'local', Partial<Project>> = { machine: {}, shared: {}, local: {} }
    for (const [k, v] of Object.entries(patch)) (groups[targetOf(k)] as Record<string, unknown>)[k] = v
    save(Object.entries(groups) as [('machine' | 'shared' | 'local'), Partial<Project>][])
  }
  /** Moves a value between this machine and the shared file. */
  const move = (k: ProjectSettingKey, to: 'machine' | 'shared'): Promise<void> =>
    save([
      [to, { [k]: p[k] }],
      [to === 'shared' ? 'machine' : 'shared', { [k]: undefined }]
    ])
  const openFile = (which: 'shared' | 'local'): void => {
    window.api.projects.openSettingsFile(p.id, which).catch(toastErr)
  }
  /** Puts the project's current settings (not its environment) in the shared file. */
  const shareAll = (): Promise<void> => {
    const patch: Partial<Record<ProjectSettingKey, unknown>> = {}
    for (const k of PROJECT_SETTING_KEYS) if (k !== 'env' && !sources[k] && p[k] !== undefined && p[k] !== '') patch[k] = p[k]
    setScope('shared')
    return save([['shared', patch as Partial<Project>]])
  }

  /** Where a value is kept, under its field - and a way to move it. */
  const where = (k: ProjectSettingKey): React.JSX.Element | null => {
    const from = sources[k]
    const link = { color: 'var(--c-blue)', cursor: 'pointer', marginLeft: 'auto', whiteSpace: 'nowrap' } as const
    // (No moving while a file has an error - it couldn't be written.)
    const movable = !p.settingsError
    if (from === 'shared') {
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: `11px ${MONO}`, color: 'var(--t3)', whiteSpace: 'nowrap' }}>
          <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--c-blue)', flex: 'none' }} />
          <span title=".switchyard/settings.json in the repository - committed, the same for the whole team">Shared with team</span>
          {movable ? (
            <span onClick={() => move(k, 'machine')} style={link}>
              Keep on this machine only
            </span>
          ) : null}
        </div>
      )
    }
    if (from === 'local') {
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: `11px ${MONO}`, color: 'var(--t3)', whiteSpace: 'nowrap' }}>
          <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--t3)', flex: 'none' }} />
          <span title=".switchyard/settings.local.json - this checkout only, never committed">This checkout only</span>
        </div>
      )
    }
    if (movable && scope === 'shared' && k !== 'env' && p[k] !== undefined && p[k] !== '') {
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: `11px ${MONO}`, color: 'var(--t4)', whiteSpace: 'nowrap' }}>
          On this machine only
          <span onClick={() => move(k, 'shared')} style={link}>
            Share with team
          </span>
        </div>
      )
    }
    return null
  }

  const detected = (s: RepoScan | null): Record<DetKey, string> | null =>
    s ? { lang: s.meta.lang, defaultBranch: s.defaultBranch, setupCmd: s.meta.setupCmd ?? '', testCmd: s.meta.testCmd ?? '', devCmd: s.meta.devCmd ?? '' } : null
  const det = detected(scan)
  const src: Record<DetKey, string | undefined> = {
    lang: scan?.meta.src.lang,
    defaultBranch: scan?.branchSrc,
    setupCmd: scan?.meta.src.setupCmd,
    testCmd: scan?.meta.src.testCmd,
    devCmd: scan?.meta.src.devCmd
  }

  const onRescan = async (): Promise<void> => {
    const d = detected(await rescan())
    if (!d) return dispatch({ type: 'TOAST', text: `Could not read ${p.repoPath}` })
    const keys = Object.keys(d) as DetKey[]
    const changed = keys.filter((k) => (p[k] ?? '') !== d[k])
    const patch: Partial<Project> = {}
    for (const k of keys) patch[k] = d[k] || undefined
    patch.lang = d.lang || p.lang
    update(patch)
    dispatch({
      type: 'TOAST',
      text: changed.length
        ? `Re-scanned ${p.name} · restored ${changed.length} detected value${changed.length > 1 ? 's' : ''}`
        : `Re-scanned ${p.name} · everything matches the repo`
    })
  }

  const field = (label: string, key: DetKey, sub?: string, placeholder?: string, select?: string[]): React.JSX.Element => {
    const v = p[key] ?? ''
    const d = det?.[key] ?? ''
    const edited = !!det && v !== d
    return (
      <Row label={label} sub={sub}>
        {select ? <Select value={v} options={[...new Set([v, d, ...select].filter(Boolean))].map((x): [string, string] => [x, x])} onChange={(x) => update({ [key]: x })} /> : <TextField value={v} placeholder={placeholder} onChange={(x) => update({ [key]: x || undefined })} />}
        {edited ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: `11px ${MONO}`, color: 'var(--c-amber)' }}>
            <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--c-amber)', flex: 'none' }} />
            {!d ? 'Nothing detected' : v ? 'Edited' : 'Not set'}
            {d ? (
              <span onClick={() => update({ [key]: d })} title={d} style={{ color: 'var(--c-blue)', cursor: 'pointer', marginLeft: 'auto', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {v ? 'Reset to detected' : `Use ${d}`}
              </span>
            ) : null}
          </div>
        ) : d ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: `11px ${MONO}`, color: 'var(--t3)' }}>
            <span style={{ width: 5, height: 5, borderRadius: '50%', background: G, flex: 'none' }} />
            Detected from {src[key] ?? 'repository'}
          </div>
        ) : null}
        {where(key)}
      </Row>
    )
  }

  // The key New task gives next (keys are never given out twice).
  const nextKey = p.prefix ? nextTaskKey(state.tasks, p) : '?'
  const prefixTaken = state.projects.find((o) => o.id !== p.id && o.prefix.toUpperCase() === p.prefix.toUpperCase())
  const enabledAgents = AGENTS.filter((a) => !state.prefs.agentsOff.includes(a.kind))
  const globalName = AGENTS.find((a) => a.kind === state.prefs.defaultAgent)?.name ?? state.prefs.defaultAgent
  const live = state.tasks.filter((t) => t.projectId === p.id && t.agentKind && t.col !== 'done')
  const sampleTask = state.tasks.find((t) => t.projectId === p.id) ?? { key: `${p.prefix}-1`, title: 'Add dark mode', desc: '' }
  const envCount = Object.keys(parseEnv(p.env)).length
  const [suggested, setSuggested] = useState<string[]>([])
  useEffect(() => {
    window.api.git.copySuggestions(p.repoPath).then(setSuggested)
  }, [p.repoPath])
  const missing = suggested.filter((f) => !(p.copyFiles ?? []).includes(f))
  // The worktrees this project's tasks have now (the list applies to new ones; these can get it too).
  const existing = state.tasks.filter((t) => t.projectId === p.id && t.worktreePath && !t.inPlace && !t.scratch && t.col !== 'done').map((t) => t.worktreePath!)
  const copyToExisting = async (): Promise<void> => {
    let files = 0
    for (const wt of existing) files += (await window.api.git.copyIntoWorktree(p.repoPath, wt, p.copyFiles ?? []).catch(() => [])).length
    dispatch({ type: 'TOAST', text: files ? `Copied ${plural(files, 'file')} into ${plural(existing.length, 'worktree')}.` : 'Every worktree has them already.' })
  }

  const remove = (): Promise<boolean> => removeProject(p, state.tasks, dispatch)

  return (
    <>
      <Head title={p.name} sub={`${p.repo}${p.lang ? ` · ${p.lang}` : ''}`}>
        <Button onClick={onRescan}>Re-scan repository</Button>
      </Head>
      {p.untrusted ? (
        <div style={{ margin: '0 0 18px', border: '1px solid var(--bd-2)', borderRadius: 8, overflow: 'hidden' }}>
          <TrustStrip project={p} />
        </div>
      ) : null}
      <Group title="Settings file" note="Like .vscode/settings.json - commit it and your team gets the same commands.">
        <Row
          label="Save changes to"
          sub={
            scope === 'shared'
              ? 'The repository: .switchyard/settings.json. Environment variables stay on this machine unless you share one.'
              : 'Switchyard on this machine. Values already in the repository’s settings file are still saved there.'
          }
        >
          <Seg
            value={scope}
            options={[
              ['machine', 'This machine'],
              ['shared', 'Shared with team']
            ]}
            onChange={(v) => setScope(v as ProjectSettingScope)}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: 14, rowGap: 4, font: `11px ${MONO}`, whiteSpace: 'nowrap' }}>
            {scope === 'shared' && !p.settingsError && PROJECT_SETTING_KEYS.some((k) => k !== 'env' && !sources[k] && p[k] !== undefined && p[k] !== '') ? (
              <span onClick={shareAll} title="Put this project's current settings (not its environment) in .switchyard/settings.json" style={{ color: 'var(--c-blue)', cursor: 'pointer' }}>
                Share current settings
              </span>
            ) : null}
            <span onClick={() => openFile('shared')} style={{ color: 'var(--c-blue)', cursor: 'pointer' }}>
              Open settings.json ↗
            </span>
            <span onClick={() => openFile('local')} title="Your own values for this checkout - never committed" style={{ color: 'var(--t3)', cursor: 'pointer' }}>
              settings.local.json ↗
            </span>
          </div>
          {p.settingsError ? <div style={{ font: `11px/1.45 ${MONO}`, color: 'var(--c-red)' }}>{p.settingsError} - the file is ignored until it’s fixed.</div> : null}
        </Row>
      </Group>
      <Group title="Repository">
        <Row label="Remote">
          <ReadValue>{p.repo}</ReadValue>
        </Row>
        <Row label="Local path">
          <ReadValue>{p.repoPath}</ReadValue>
        </Row>
        {field('Language', 'lang', undefined, undefined, LANGUAGES)}
        {field('Default branch', 'defaultBranch', 'Worktrees branch from here; diffs compare against it')}
      </Group>
      <Group title="Tasks">
        <Row label="Task prefix" sub={prefixTaken ? `${prefixTaken.name} uses ${p.prefix} too - pick another, task keys must tell the projects apart` : `Next task will be ${nextKey}`}>
          <TextField
            value={p.prefix}
            onChange={(v) => {
              const prefix = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)
              // Two projects with one prefix would hand out the same task keys.
              if (prefix && state.projects.some((o) => o.id !== p.id && o.prefix.toUpperCase() === prefix)) {
                dispatch({ type: 'TOAST', text: `${state.projects.find((o) => o.prefix.toUpperCase() === prefix)?.name} already uses ${prefix}.` })
                return
              }
              if (prefix) update({ prefix })
            }}
          />
          {where('prefix')}
        </Row>
        <Row label="Default agent" sub={`Global default is ${globalName}`}>
          <Select
            value={p.agentKind ?? ''}
            options={[['', 'Global default'], ...enabledAgents.map((a): [string, string] => [a.kind, a.name])]}
            onChange={(v) => update({ agentKind: (v || undefined) as AgentKind | undefined })}
          />
          {where('agentKind')}
        </Row>
        <Row label="First message" sub={`What the Start modal fills in. {key} {title} {desc} {branch} · e.g. "${firstMessage(p.messageTemplate, sampleTask, 'feature/…')}"`}>
          <TextArea value={p.messageTemplate ?? ''} placeholder={DEFAULT_MESSAGE_TEMPLATE} rows={2} onChange={(v) => update({ messageTemplate: v.trim() ? v : undefined })} />
          {where('messageTemplate')}
        </Row>
      </Group>
      <Group title="Worktrees">
        <Row label="Copy into new worktrees" sub="Files git doesn't track that the project needs to run, copied from this checkout when a task starts - never over one already there. Comma-separated; * and ? work in any part, ** for any folders (apps/*/.env, **/.env.local)">
          <TextField value={(p.copyFiles ?? []).join(', ')} placeholder=".env, config/master.key" onChange={(v) => update({ copyFiles: splitList(v) })} />
          {missing.length ? (
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, font: `11px ${MONO}`, color: 'var(--t3)' }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={missing.join(', ')}>
                Found, ignored by git: {missing.join(', ')}
              </span>
              <span onClick={() => update({ copyFiles: [...(p.copyFiles ?? []), ...missing] })} style={{ color: 'var(--c-blue)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {missing.length > 1 ? 'Add all' : 'Add'}
              </span>
            </div>
          ) : null}
          {p.copyFiles?.length && existing.length ? (
            <span
              onClick={copyToExisting}
              title="Copies what's missing into the worktrees tasks already have - files already there stay as they are"
              style={{ alignSelf: 'flex-end', font: `11px ${MONO}`, color: 'var(--c-blue)', cursor: 'pointer', whiteSpace: 'nowrap' }}
            >
              Copy into the {plural(existing.length, 'existing worktree')} now
            </span>
          ) : null}
          {where('copyFiles')}
        </Row>
        <Row
          label="Dependencies"
          sub={
            p.shareDeps === 'copy'
              ? `A new worktree gets a copy of this checkout's installed ${(p.depFolders?.length ? p.depFolders : ['node_modules']).join(', ')} when its lockfile is the same - copy-on-write on macOS (instant, no extra space), a full copy on Windows. Your setup command still runs, with little left to do.`
              : 'Each new worktree installs its own, with the setup command.'
          }
        >
          <Seg
            value={p.shareDeps ?? 'install'}
            options={[
              ['install', 'Install'],
              ['copy', 'Copy from this checkout']
            ]}
            onChange={(v) => update({ shareDeps: v === 'copy' ? 'copy' : undefined })}
          />
          {p.shareDeps === 'copy' ? (
            <TextField value={(p.depFolders ?? []).join(', ')} placeholder="node_modules" onChange={(v) => update({ depFolders: splitList(v) })} />
          ) : null}
          {where('shareDeps')}
        </Row>
      </Group>
      <Group title="Environment" note="Kept on this machine - these are often secrets. A value in the repository’s settings file is shown as shared.">
        <Row
          label="Each worktree gets its own port"
          sub={`PORT={port}: every task's dev server, tests and terminals get a port of their own (a block of ${PORTS_PER_SLOT} each), so tasks run side by side without fighting over one`}
        >
          <Toggle on={hasOwnPort(p.env)} onChange={(v) => update({ env: withOwnPort(p.env, v) })} />
        </Row>
        <Row
          label="Environment variables"
          sub={`KEY=value per line. Set for setup, tests, the dev server, agents and terminals in this project's worktrees. {port} (and {port+1}…{port+9}), {slot} and {task} are filled in per worktree - e.g. DATABASE_URL=postgres://localhost/app_{task}${envCount ? ` · ${envCount} set` : ''}`}
        >
          <TextArea value={p.env ?? ''} placeholder={'DATABASE_URL=postgres://localhost/app_{task}\nRAILS_ENV=development'} rows={4} onChange={(v) => update({ env: v.trim() ? v : undefined })} />
          {where('env')}
        </Row>
      </Group>
      <Group title="Commands">
        {field('Setup', 'setupCmd', 'Runs in every new worktree before the agent starts', 'none')}
        {field('Test', 'testCmd', 'Used by the Tests check in the workspace', 'none')}
        {field('Dev server', 'devCmd', 'Powers the Preview tab (gets a free port as PORT)', 'none')}
        <Row label="Saved commands" sub={'Run in a new terminal tab with a click: Sessions → Commands, a group\'s + menu, or "Run:" in the palette'}>
          <SavedCommands value={p.commands ?? []} onChange={(commands) => update({ commands: commands.length ? commands : undefined })} />
          {where('commands')}
        </Row>
      </Group>
      <Group title="Remove">
        <Row
          label="Remove from Switchyard"
          sub={`Deletes its ${plural(state.tasks.filter((t) => t.projectId === p.id).length, 'task')} from the board${live.length ? ` and stops ${live.length} agent${live.length > 1 ? 's' : ''}` : ''}. The repository, branches and worktrees stay on disk.`}
        >
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button tone="danger" onClick={remove}>
              Remove project…
            </Button>
          </div>
        </Row>
      </Group>
    </>
  )
}

/** Under the formatters: what's used where none are set - a project's own, found in its repository. */
export function DetectedFormatters({ project, mine }: { project: Project | null; mine: boolean }): React.JSX.Element {
  const [found, setFound] = useState<{ name?: string; patterns: string[]; cmd: string }[] | null>(null)
  useEffect(() => {
    setFound(null)
    if (!project?.repoPath) return
    window.api.fs
      .formatters(`${project.repoPath}/.switchyard-probe`, [])
      .then((r) => setFound(r.rules))
      .catch(() => setFound([]))
  }, [project?.repoPath])
  const note = { font: `11.5px/1.5 ${MONO}`, color: 'var(--t4)' } as const
  if (mine) return <span style={note}>Yours are used{project ? ` in ${project.name}` : ''}.</span>
  if (!project) return <span style={note}>Each repository's own: Biome or Prettier, RuboCop, gofmt, Ruff or Black, rustfmt, mix format - found from its files.</span>
  if (!found) return <span style={note}>Looking in {project.name}…</span>
  if (!found.length) return <span style={note}>{project.name} has no formatter Switchyard knows - set one above.</span>
  return (
    <span style={{ ...note, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span>Found in {project.name}:</span>
      {found.map((r) => (
        <span key={r.cmd} title={`${r.patterns.join(', ')}: ${r.cmd}`} style={{ color: 'var(--t3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {r.name} · {r.patterns.join(', ')}
        </span>
      ))}
    </span>
  )
}

/* ---------- building blocks (design: settings rows) ---------- */
