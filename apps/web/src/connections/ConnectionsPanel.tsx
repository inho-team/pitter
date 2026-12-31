import { DrivePanel } from './DrivePanel.js'
import { errorMessage } from '../api/api-failure.js'
import { EmptyState } from '../chrome/EmptyState.js'
import type { Connection, ConnectionTerminal } from '@pitter/protocol'
import { DbPanel } from './DbPanel.js'
import { PanelTabs } from '../chrome/PanelTabs.js'
import { useState, useEffect } from 'react'
import { isDeclined } from '../admin/unlock.js'
import type { SshState } from '../api/connection-tools.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DotsIcon, PlusIcon } from '../theme/icons.js'
import { useLongPress } from '../theme/long-press.js'
import type { MenuItem } from '../chrome/tab-menu.js'
import { Button, CloseButton, Frame } from '../worktree/Frame.js'
import './connections.css'

type Menu = (items: MenuItem[], x: number, y: number, keyboard: boolean) => void
type Props = {
  mode?: 'db' | 'sftp' | 'ssh' | 'drive' | undefined
  store: PitterStore
  /** Called after opening a tab (closes the drawer). */
  onOpened(): void
  onMenu: Menu
}

const stateOf = (ssh: SshState, id: string) =>
  ssh.connecting.includes(id)
    ? 'connecting'
    : ssh.terminals.some((x) => x.connectionId === id)
      ? 'open'
      : ssh.failed[id]
        ? 'failed'
        : 'closed'

/** Shows saved servers by group. Pressing one goes to its open terminal, or opens a new one. */
export function ConnectionsPanel(props: Props) {
  const { store } = props
  const ssh = usePitter(store, (s) => s.ssh.connections.length)
  const db = usePitter(store, (s) => s.databases.length)
  const key = 'pitter.connection-tab'
  const [active, pick] = useState<'ssh' | 'db' | 'drive'>(() => (localStorage.getItem(key) === 'db' ? 'db' : 'ssh'))
  useEffect(() => {
    if (!props.mode || props.mode === 'db') void store.loadDatabases().catch(store.notify)
  }, [store, props.mode])
  if (props.mode === 'db') return <DbPanel {...props} />
  if (props.mode === 'drive') return <DrivePanel store={store} />
  if (props.mode) return <SshPanel {...props} />
  return (
    <>
      <PanelTabs<'ssh' | 'db' | 'drive'>
        tabs={[
          { id: 'ssh', label: 'SSH · SFTP', count: ssh },
          { id: 'db', label: 'DB', count: db },
          { id: 'drive', label: 'Drive' },
        ]}
        active={active}
        onPick={(id) => {
          pick(id)
          localStorage.setItem(key, id)
        }}
      />
      {active === 'drive' ? (
        <DrivePanel store={store} />
      ) : active === 'db' ? (
        <DbPanel {...props} />
      ) : (
        <SshPanel {...props} />
      )}
    </>
  )
}
function SshPanel({ mode, store, onOpened, onMenu }: Props) {
  const { t } = useI18n()
  const ssh = usePitter(store, (s) => s.ssh)
  const [removing, setRemoving] = useState<Connection>()
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const matches = ssh.connections.filter((c) =>
    [c.name, c.host, c.group, ...(c.tags ?? [])].some((s) => s?.toLowerCase().includes(term)),
  )
  const groups = new Map<string, Connection[]>()
  for (const c of matches.toSorted((a, b) => a.name.localeCompare(b.name)))
    groups.set(c.group ?? '', [...(groups.get(c.group ?? '') ?? []), c])
  // Those without a group go last.
  const names = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
  const open = (id: string) => {
    onOpened()
    void store.openConnection(id)
  }
  const show = (c: Connection, x: ConnectionTerminal) => {
    onOpened()
    store.attachTerminal(x.hostId, x.terminalId, c.name)
  }
  const items = (c: Connection): MenuItem[] => [
    { label: t('ssh.newTerminal'), run: () => open(c.id) },
    {
      label: t('rf.open'),
      run: () => {
        onOpened()
        store.openFilesTab(c.id)
      },
    },
    { label: t('ssh.edit'), line: true, run: () => store.editConnection({ id: c.id }) },
    { label: t('ssh.remove'), danger: true, line: true, run: () => setRemoving(c) },
  ]
  return (
    <>
      <div className="workspace-heading cn-heading">
        <h2>
          {mode === 'sftp' ? 'SFTP' : mode === 'ssh' ? 'SSH' : t('ssh.title')} <span>{ssh.connections.length}</span>
        </h2>
        <button
          aria-label={t('ssh.new')}
          title={t('ssh.new')}
          className="cn-icon"
          onClick={() => store.editConnection({})}
        >
          <PlusIcon size={14} />
        </button>
      </div>
      <div className="cn-list">
        <div className="cn-search">
          <input
            type="search"
            aria-label={t('ssh.search')}
            placeholder={t('ssh.search')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {store.client.connections.quick && (
            <button
              className="cn-create"
              title="Alt+Shift+Q"
              onClick={() => store.quickDialog(mode === 'sftp' ? 'sftp' : 'ssh')}
            >
              {t('ssh.quick')}
            </button>
          )}
        </div>
        {term && !matches.length && !!ssh.connections.length && <p>{t('ssh.noMatches')}</p>}
        {ssh.loaded && !ssh.connections.length && (
          <EmptyState
            layout="stack"
            title={t('ssh.empty')}
            actions={
              <button className="cn-create" onClick={() => store.editConnection({})}>
                {t('ssh.new')}
              </button>
            }
          >
            {t('ssh.emptyHint')}
          </EmptyState>
        )}
        {ssh.temporary?.map((c) => (
          <div className="row cn-row" key={c.id}>
            <span className="cn-text">{c.name}</span>
            {c.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
            <button type="button" className="cn-create" onClick={() => setRemoving(c)}>
              {t('ssh.disconnect')}
            </button>
          </div>
        ))}
        {names.map((name) => (
          <div key={name} role="group" aria-label={name || t('ssh.noGroup')}>
            {/* Without groups, there are no headers either. */}
            {(name || names.length > 1) && <div className="lbl cn-group">{name || t('ssh.noGroup')}</div>}
            {groups.get(name)!.map((c) => (
              <Row
                key={c.id}
                c={c}
                ssh={ssh}
                files={mode === 'sftp'}
                onOpen={() => {
                  if (mode === 'sftp') {
                    onOpened()
                    store.openFilesTab(c.id)
                  } else open(c.id)
                }}
                onShow={(x) => show(c, x)}
                onMenu={(x, y, keyboard) => onMenu(items(c), x, y, keyboard)}
              />
            ))}
          </div>
        ))}
      </div>
      {removing && <RemoveDialog store={store} c={removing} onClose={() => setRemoving(undefined)} />}
    </>
  )
}

function Row(p: {
  files: boolean
  c: Connection
  ssh: SshState
  onOpen(): void
  onShow(x: ConnectionTerminal): void
  onMenu(x: number, y: number, keyboard: boolean): void
}) {
  const { t } = useI18n()
  const { c, ssh } = p
  const terminals = p.files ? [] : ssh.terminals.filter((x) => x.connectionId === c.id)
  const state = stateOf(ssh, c.id)
  const press = useLongPress((x, y, el) => {
    const box = el.getBoundingClientRect()
    // Opening with the keyboard gives no coordinates.
    const keyboard = !x && !y
    p.onMenu(keyboard ? box.left + 24 : x, keyboard ? box.bottom : y, keyboard)
  })
  const last = terminals.at(-1)
  return (
    <>
      <div className="row cn-row" data-connection={c.id} {...press}>
        <button
          className="cn-open"
          title={`${c.user}@${c.host}:${c.port}`}
          onClick={() => (last ? p.onShow(last) : p.onOpen())}
        >
          <span className="cn-dot" data-state={state} role="img" aria-label={t(`ssh.state.${state}`)} />
          <span className="cn-text">
            <span className="cn-title">
              <span>{c.name}</span>
              {c.color && <span className="cn-swatch" style={{ background: c.color }} />}
              {c.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
            </span>
            <span className="cn-sub">
              <span aria-hidden="true">{t(`ssh.state.${state}`)} · </span>
              {c.user}@{c.host}
              {c.port === 22 ? '' : `:${c.port}`}
              {c.tags?.map((tag) => ' #' + tag)}
            </span>
          </span>
        </button>
        <button
          className="cn-icon hover-plus"
          aria-label={`${c.name} · ${t('ssh.menu')}`}
          title={t('ssh.menu')}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            p.onMenu(box.left, box.bottom + 4, e.detail === 0)
          }}
        >
          <DotsIcon size={14} />
        </button>
      </div>
      {terminals.length > 1 &&
        terminals.map((x, i) => (
          <button key={x.terminalId} className="row cn-shell" onClick={() => p.onShow(x)}>
            {t('ssh.shell', { n: i + 1 })}
          </button>
        ))}
    </>
  )
}

function RemoveDialog({ store, c, onClose }: { store: PitterStore; c: Connection; onClose(): void }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const open = usePitter(store, (s) => s.ssh.terminals.some((x) => x.connectionId === c.id))
  const temporary = c.id.startsWith('quick-')
  const remove = async () => {
    setBusy(true)
    try {
      await store.removeConnection(c.id)
      onClose()
    } catch (e) {
      if (!isDeclined(e)) setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <Frame
      title={t(temporary ? 'ssh.disconnect' : 'ssh.remove')}
      phone={false}
      onClose={onClose}
      footer={
        <>
          <CloseButton phone={false} autoFocus onClose={onClose} />
          <Button phone={false} kind="danger" disabled={busy} onClick={() => void remove()}>
            {t(temporary ? 'ssh.disconnect' : 'ssh.remove')}
          </Button>
        </>
      }
    >
      <strong className="cn-name">{c.name}</strong>
      <span>{t(temporary ? 'ssh.disconnectHint' : open ? 'ssh.removeOpen' : 'ssh.removeBody')}</span>
      {error && (
        <div role="alert" className="cn-error">
          {error}
        </div>
      )}
    </Frame>
  )
}
