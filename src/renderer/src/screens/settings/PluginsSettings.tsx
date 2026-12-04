import React, { useEffect, useState } from 'react'
import { useDispatch } from '../../store/AppStore'
import { errText } from '../../lib/errors'
import { Button, FooterNote, IconButton, Menu, Modal, TextInput, Toggle as UIToggle, confirm, type MenuAnchor } from '../../components/ui'
import { askInstall, usePlugins } from '../../lib/plugins'
import type { PluginInfo, PluginSource } from '@shared/plugins'
import { Group, Head, MONO } from './controls'

const PLUGIN_STATUS: Record<PluginInfo['status'], [string, string]> = {
  off: ['off', 'var(--t4)'],
  starting: ['starting…', 'var(--c-amber)'],
  running: ['running', 'var(--c-green)'],
  ready: ['on', 'var(--c-green)'],
  error: ['problem', 'var(--c-red)']
}

const SOURCE_TAG: Record<PluginSource['kind'], [string, string]> = {
  installed: ['installed', 'var(--t3)'],
  local: ['local', 'var(--t3)'],
  development: ['development', 'var(--c-blue)']
}

export function PluginsSettings(): React.JSX.Element {
  const dispatch = useDispatch()
  const plugins = usePlugins()
  const [urlOpen, setUrlOpen] = useState(false)
  const [more, setMore] = useState<MenuAnchor | null>(null)
  const [dropping, setDropping] = useState(false)
  const toastErr = (err: unknown): void => dispatch({ type: 'TOAST', text: errText(err) })
  const toast = (text: string): void => dispatch({ type: 'TOAST', text })

  const turn = async (p: PluginInfo, on: boolean): Promise<void> => {
    const m = p.manifest!
    // An installed one was confirmed when it was installed; the others are asked about here.
    if (on && m.main && p.source.kind !== 'installed') {
      const ok = await confirm({
        title: `Turn on ${m.name}?`,
        body: `Its script (${m.main}) runs on this computer with your permissions - it can read and change files and run programs, like a VS Code extension. Only turn on plugins you trust.`,
        confirmLabel: 'Turn on'
      })
      if (!ok) return
    }
    window.api.plugins.setEnabled(m.id, on).catch(toastErr)
  }
  const pickFile = (): void => {
    window.api.plugins
      .pickPackage()
      .then((p) => p && askInstall(p))
      .catch(toastErr)
  }
  const packageFolder = (dir: string | null): void => {
    window.api.plugins
      .package(dir)
      .then((r) => r && toast(`Packaged ${r.files} file${r.files === 1 ? '' : 's'} (${Math.max(1, Math.round(r.bytes / 1024))} KB) → ${r.path}`))
      .catch(toastErr)
  }
  // A .syplugin dropped anywhere on this page.
  const packageIn = (e: React.DragEvent): File | undefined => [...e.dataTransfer.files].find((f) => f.name.toLowerCase().endsWith('.syplugin'))

  return (
    <div
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        if (!dropping) setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(e) => {
        setDropping(false)
        const f = packageIn(e)
        if (!f) return e.dataTransfer.files.length ? toast('Drop a plugin package (.syplugin) here to install it.') : undefined
        e.preventDefault()
        window.api.plugins.previewFile(window.api.fs.pathForFile(f)).then(askInstall).catch(toastErr)
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 26, position: 'relative', minHeight: 300 }}
    >
      <Head noSaveNote title="Plugins" sub={`Commands, card badges and agents · ${plugins.length ? `${plugins.length} installed` : 'none yet'}`}>
        <Button size="sm" variant="primary" onClick={pickFile}>
          Install from file…
        </Button>
        <IconButton title="More" onClick={(e) => setMore({ el: e.currentTarget })}>
          ⋯
        </IconButton>
      </Head>
      {more ? (
        <Menu
          anchor={more}
          width={250}
          items={[
            { label: 'Install from URL…', onClick: () => setUrlOpen(true) },
            { label: 'Load from folder…', sub: 'development', separatorBefore: true, onClick: () => window.api.plugins.linkFolder().catch(toastErr) },
            {
              label: 'New plugin',
              sub: 'from the example',
              onClick: () =>
                window.api.plugins
                  .scaffold()
                  .then((dir) => {
                    toast(`Made an example plugin in ${dir.split(/[\\/]/).pop()} - its README says how it works.`)
                    return window.api.plugins.open(dir)
                  })
                  .catch(toastErr)
            },
            { label: 'Package a folder…', onClick: () => packageFolder(null) },
            { label: 'Open plugins folder', separatorBefore: true, onClick: () => window.api.plugins.openFolder().catch(toastErr) },
            { label: 'Reload plugins', onClick: () => window.api.plugins.reload().then(() => toast('Plugins reloaded.')).catch(toastErr) }
          ]}
          onClose={() => setMore(null)}
        />
      ) : null}
      {plugins.length === 0 ? (
        <div style={{ border: '1px dashed var(--bd-3)', borderRadius: 10, padding: '22px 20px', display: 'flex', flexDirection: 'column', gap: 8, font: '13px/1.55 var(--font-ui)', color: 'var(--t3)' }}>
          <span style={{ color: 'var(--t1)', fontWeight: 500 }}>No plugins yet</span>
          <span>
            Plugins add commands (to the palette, the Plugins menu and keys), put badges on cards, react to tasks changing and add agent CLIs. Install one from a{' '}
            <code style={{ font: `12px ${MONO}` }}>.syplugin</code> package - drop it here, double-click it, or use <b style={{ color: 'var(--t2)', fontWeight: 500 }}>Install from file</b>.
            To write your own, <b style={{ color: 'var(--t2)', fontWeight: 500 }}>⋯ → New plugin</b> makes a working example with a guide, and{' '}
            <b style={{ color: 'var(--t2)', fontWeight: 500 }}>Package</b> turns it into a file to share.
          </span>
        </div>
      ) : (
        <Group title="Installed">
          {plugins.map((p) => (
            <PluginRow key={p.dir} p={p} onTurn={(on) => void turn(p, on)} onPackage={() => packageFolder(p.dir)} />
          ))}
        </Group>
      )}
      {dropping ? (
        <div
          style={{
            position: 'absolute',
            inset: -12,
            border: '1px dashed color-mix(in srgb, var(--c-blue) 70%, transparent)',
            borderRadius: 12,
            background: 'color-mix(in srgb, var(--c-blue) 6%, transparent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            font: '13px var(--font-ui)',
            color: 'var(--t1)',
            pointerEvents: 'none'
          }}
        >
          <span style={{ background: 'var(--bg-menu)', border: '1px solid var(--bd-4)', borderRadius: 8, padding: '6px 12px' }}>Drop a .syplugin to install it</span>
        </div>
      ) : null}
      {urlOpen ? <InstallFromUrl onClose={() => setUrlOpen(false)} /> : null}
    </div>
  )
}

function InstallFromUrl({ onClose }: { onClose: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = (): void => {
    setBusy(true)
    setError(null)
    window.api.plugins
      .previewUrl(url)
      .then((p) => {
        onClose()
        askInstall(p)
      })
      .catch((err: unknown) => {
        setBusy(false)
        setError(errText(err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      })
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  void dispatch
  return (
    <Modal
      width={520}
      onClose={onClose}
      kicker="Install a plugin"
      title="From a link"
      footer={
        <>
          <FooterNote tone={error ? 'danger' : undefined}>{error ?? 'An https link to a .syplugin - you see what it holds before it installs.'}</FooterNote>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !url.trim()} onClick={go}>
            {busy ? 'Downloading…' : 'Download'}
          </Button>
        </>
      }
    >
      <div style={{ padding: '16px 20px' }}>
        <TextInput
          mono
          autoFocus
          value={url}
          placeholder="https://…/my-plugin-1.0.0.syplugin"
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && url.trim() && !busy) go()
          }}
        />
      </div>
    </Modal>
  )
}

function PluginRow({ p, onTurn, onPackage }: { p: PluginInfo; onTurn: (on: boolean) => void; onPackage: () => void }): React.JSX.Element {
  const dispatch = useDispatch()
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  const m = p.manifest
  const [label, color] = PLUGIN_STATUS[p.status]
  const [tag, tagColor] = SOURCE_TAG[p.source.kind]
  const name = m?.name ?? p.dir.split(/[\\/]/).pop() ?? p.dir
  const adds = [
    m?.commands?.length ? `${m.commands.length} command${m.commands.length > 1 ? 's' : ''}` : '',
    m?.agents?.length ? `${m.agents.length} agent${m.agents.length > 1 ? 's' : ''} (${m.agents.map((a) => a.name).join(', ')})` : '',
    m?.main ? 'a script' : ''
  ].filter(Boolean)
  const remove = async (): Promise<void> => {
    const dev = p.source.kind === 'development'
    const ok = await confirm({
      title: dev ? `Stop loading ${name}?` : `Uninstall ${name}?`,
      body: dev ? `Its folder stays where it is (${p.dir}).` : `Its folder is deleted (${p.dir}).`,
      confirmLabel: dev ? 'Remove' : 'Uninstall',
      danger: !dev
    })
    if (!ok) return
    window.api.plugins
      .uninstall(m?.id ?? p.dir.split(/[\\/]/).pop()!)
      .then(() => dispatch({ type: 'TOAST', text: dev ? `${name} isn't loaded any more.` : `Uninstalled ${name}.` }))
      .catch((err: unknown) => dispatch({ type: 'TOAST', text: errText(err) }))
  }
  const from = p.source.kind === 'installed' ? `Installed ${p.source.at ? new Date(p.source.at).toLocaleDateString() : ''} from ${p.source.from}` : p.source.kind === 'development' ? 'Loaded from this folder - edit it, then Reload plugins' : 'Made here (in the plugins folder)'
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto auto', gap: 14, alignItems: 'center', padding: '12px 12px 12px 16px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
          <span style={{ font: '500 13px var(--font-ui)', color: 'var(--t1)' }}>{name}</span>
          {m ? <span style={{ font: `11px ${MONO}`, color: 'var(--t4)' }}>{m.version}</span> : null}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, font: '11.5px var(--font-ui)', color }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: color }} />
            {label}
          </span>
          <span title={from} style={{ font: `10.5px ${MONO}`, color: tagColor, border: '1px solid var(--bd-3)', borderRadius: 6, padding: '0 5px' }}>
            {tag}
          </span>
        </span>
        {m?.description ? <span style={{ font: '12px/1.45 var(--font-ui)', color: 'var(--t3)' }}>{m.description}</span> : null}
        {p.error ? <span style={{ font: '12px/1.45 var(--font-ui)', color: 'var(--c-red)', overflowWrap: 'anywhere' }}>{p.error}</span> : null}
        {adds.length ? <span style={{ font: `11px ${MONO}`, color: 'var(--t4)' }}>adds {adds.join(' · ')}</span> : null}
      </div>
      <IconButton title="More" onClick={(e) => setMenu({ el: e.currentTarget })}>
        ⋯
      </IconButton>
      <UIToggle on={p.enabled} disabled={!m} onChange={onTurn} />
      {menu ? (
        <Menu
          anchor={menu}
          width={230}
          items={[
            { label: 'Package…', sub: '.syplugin', disabled: !m, onClick: onPackage },
            { label: 'Open folder', onClick: () => window.api.plugins.open(p.dir) },
            { label: p.source.kind === 'development' ? 'Stop loading it' : 'Uninstall…', danger: p.source.kind !== 'development', separatorBefore: true, onClick: () => void remove() }
          ]}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </div>
  )
}
