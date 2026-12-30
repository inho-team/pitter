import {
  ConnectableAssistant,
  formatDateTime,
  type AssistantAccess,
  type AssistantApprovalCode,
  type AssistantConnection,
  type HostSummary,
} from '@pitter/protocol'
import { useCallback, useEffect, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { errorMessage } from '../api/api-failure.js'
import type { PitterClient } from '../api/client.js'
import { serverText, useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { Select } from '../theme/pick.js'
import { card } from './SettingsControls.js'

const POLL_MS = 3000
const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 } as const
const box = { ...card, padding: 14, display: 'grid', gap: 10 } as const

/** The opening of the message to paste. An assistant without one signs in on a web page instead. */
const MESSAGES = {
  pickle: 'assistants.message.pickle',
  muse: 'assistants.message.muse',
  dots: undefined,
} as const satisfies Record<ConnectableAssistant, string | undefined>

type Client = Pick<PitterClient, 'assistants' | 'tree'>
type Project = { id: string; hostId: string; worktreeId: string; label: string }

const projectId = (hostId: string, worktreeId: string) => JSON.stringify([hostId, worktreeId])

/** The projects on connected computers. A project stands for its main folder. */
function useProjects(client: Client, hosts: HostSummary[]): Project[] {
  const connected = hosts.filter((h) => h.state === 'connected')
  const key = JSON.stringify(connected.map((h) => [h.id, h.name]))
  const [projects, setProjects] = useState<Project[]>([])
  useEffect(() => {
    let live = true
    const computers = JSON.parse(key) as [string, string][]
    const read = computers.map(async ([hostId, name]) =>
      (await client.tree(hostId))
        .filter((repo) => repo.kind !== 'krill')
        .flatMap((repo) => {
          const main = repo.worktrees.find((w) => w.isMain) ?? repo.worktrees[0]
          if (!main) return []
          const label = computers.length > 1 ? `${repo.name} · ${name}` : repo.name
          return [{ id: projectId(hostId, main.id), hostId, worktreeId: main.id, label }]
        }),
    )
    void Promise.allSettled(read).then((all) => {
      if (live) setProjects(all.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])))
    })
    return () => {
      live = false
    }
  }, [client, key])
  return projects
}

/** Connects assistants such as Pickle, which then hand work to bots from outside. */
export function Assistants({ client, hosts }: { client: Client; hosts: HostSummary[] }) {
  const { t } = useI18n()
  const api = client.assistants
  const projects = useProjects(client, hosts)
  const [access, setAccess] = useState<AssistantAccess>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  /** Keys made while this page is open. The server cannot show them again. */
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string>()
  const fail = (e: unknown) => {
    if (!isDeclined(e)) setError(errorMessage(e))
  }

  const load = useCallback(async (quiet: boolean) => setAccess(await api.status({ quiet })), [api])
  useEffect(() => {
    void api.status().then(setAccess, fail)
  }, [api])
  // An assistant signs in from elsewhere, and Tailscale may take a while.
  const watching = open !== undefined || (!!access?.enabled && access.connections.length > 0 && !access.address)
  useEffect(() => {
    if (!watching) return
    const timer = setInterval(() => void load(true).catch(() => undefined), POLL_MS)
    return () => clearInterval(timer)
  }, [watching, load])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
      await load(false)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const connect = (service: ConnectableAssistant, project: Project) =>
    run(async () => {
      const { hostId, worktreeId } = project
      const added = await api.connect({ service, name: t(`assistants.service.${service}`), hostId, worktreeId })
      if (added.key) setKeys((k) => ({ ...k, [added.connection.id]: added.key! }))
      setOpen(added.connection.id)
    })

  return (
    <section className="prefs-group" data-setting="assistants" style={{ display: 'grid', gap: 12 }}>
      <h3 className="settings-caption">{t('assistants.title')}</h3>
      <p className="ui-hint">{t('assistants.about')}</p>
      <div className="prefs-list">
        <label>
          <span>
            {t('assistants.enable')}
            <small>{t('assistants.enableHint')}</small>
          </span>
          <input
            type="checkbox"
            checked={access?.enabled ?? false}
            disabled={!access || busy}
            onChange={(e) => {
              const on = e.target.checked
              void run(() => api.enable(on))
            }}
          />
        </label>
      </div>
      {access && <AccessState access={access} />}
      {access?.connections.map((c) => (
        <Connection
          key={c.id}
          connection={c}
          project={projects.find((p) => p.id === projectId(c.hostId, c.worktreeId))?.label}
          address={access.address}
          secret={keys[c.id]}
          open={open === c.id}
          onOpen={(show) => setOpen(show ? c.id : undefined)}
          api={api}
          busy={busy}
          disconnect={() =>
            void run(async () => {
              await api.disconnect(c.id)
              setOpen((id) => (id === c.id ? undefined : id))
            })
          }
        />
      ))}
      {access && (
        <>
          {!access.connections.length && <p className="ui-hint">{t('assistants.none')}</p>}
          <ConnectForm projects={projects} busy={busy} connect={(s, p) => void connect(s, p)} />
        </>
      )}
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>
          {error}
        </p>
      )}
    </section>
  )
}

function AccessState({ access: { enabled, address, problem, connections } }: { access: AssistantAccess }) {
  const { t } = useI18n()
  if (problem)
    return (
      <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>
        {serverText(problem)}
      </p>
    )
  if (!enabled) return null
  return (
    <p role="status" className="ui-hint">
      {t(address ? 'assistants.open' : connections.length ? 'assistants.opening' : 'assistants.needsOne')}
    </p>
  )
}

function ConnectForm({
  projects,
  busy,
  connect,
}: {
  projects: Project[]
  busy: boolean
  connect(service: ConnectableAssistant, project: Project): void
}) {
  const { t } = useI18n()
  const [service, setService] = useState<ConnectableAssistant>('pickle')
  const [picked, setPicked] = useState('')
  const project = projects.find((p) => p.id === picked)
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div className="prefs-list">
        <label>
          <span>{t('assistants.service')}</span>
          <Select
            compact
            aria-label={t('assistants.service')}
            value={service}
            onChange={(value) => setService(ConnectableAssistant.parse(value))}
            options={ConnectableAssistant.options.map((s) => ({ value: s, label: t(`assistants.service.${s}`) }))}
          />
        </label>
        <label>
          <span>{t('assistants.project')}</span>
          <Select
            compact
            aria-label={t('assistants.project')}
            placeholder={t('assistants.choose')}
            value={picked}
            onChange={setPicked}
            options={projects.map((p) => ({ value: p.id, label: p.label }))}
          />
        </label>
      </div>
      <div>
        <ActionButton
          variant="primary"
          disabled={busy || !project}
          onClick={() => project && connect(service, project)}
        >
          {t('assistants.connect')}
        </ActionButton>
      </div>
    </div>
  )
}

function Connection({
  connection,
  project,
  address,
  secret,
  open,
  onOpen,
  api,
  busy,
  disconnect,
}: {
  connection: AssistantConnection
  project: string | undefined
  address: string | undefined
  secret: string | undefined
  open: boolean
  onOpen(show: boolean): void
  api: Client['assistants']
  busy: boolean
  disconnect(): void
}) {
  const { t, lang } = useI18n()
  const [asking, setAsking] = useState(false)
  const { name, service, lastUsedAt } = connection
  const message = MESSAGES[service]
  return (
    <article style={box} aria-label={name}>
      <div style={row}>
        <div style={{ flex: '1 1 160px', minWidth: 0 }}>
          <strong style={{ fontSize: 14 }}>{name}</strong>
          <p className="ui-hint">
            {project ?? t('assistants.projectGone')}
            {' · '}
            {lastUsedAt === null
              ? t('assistants.unused')
              : t('assistants.lastUsed', { time: formatDateTime(lastUsedAt, lang) })}
          </p>
        </div>
        <ActionButton size="small" aria-expanded={open} onClick={() => onOpen(!open)}>
          {t(open ? 'assistants.hideSetup' : 'assistants.setup')}
        </ActionButton>
        {!asking && (
          <ActionButton size="small" disabled={busy} onClick={() => setAsking(true)}>
            {t('assistants.disconnect')}
          </ActionButton>
        )}
      </div>
      {asking && (
        <div style={row}>
          <span className="ui-hint">{t('assistants.disconnectConfirm', { name })}</span>
          <ActionButton size="small" variant="danger" disabled={busy} onClick={disconnect}>
            {t('assistants.disconnectYes')}
          </ActionButton>
          <ActionButton size="small" onClick={() => setAsking(false)}>
            {t('add.cancel')}
          </ActionButton>
        </div>
      )}
      {open && secret && (
        <>
          <p className="ui-hint">{t('assistants.keyOnce')}</p>
          <Copyable text={secret} label={t('assistants.copyKey')} />
        </>
      )}
      {open &&
        (!address ? (
          <p className="ui-hint">{t('assistants.turnOn')}</p>
        ) : !message ? (
          <SignInSetup address={address} connection={connection} api={api} />
        ) : (
          <>
            <p className="ui-hint">{t(`assistants.steps.${service}`)}</p>
            <Copyable
              text={`${t(message)}\n\n${t('assistants.message.details', { address })}`}
              label={t('assistants.copyMessage')}
            />
            {!secret && lastUsedAt === null && <p className="ui-hint">{t('assistants.keyLost')}</p>}
          </>
        ))}
    </article>
  )
}

/** Setup of an assistant that signs in on a web page, with a code that only this screen shows. */
function SignInSetup({
  address,
  connection,
  api,
}: {
  address: string
  connection: AssistantConnection
  api: Client['assistants']
}) {
  const { t } = useI18n()
  const [shown, setShown] = useState<AssistantApprovalCode & { since: number | null }>()
  const [left, setLeft] = useState(0)
  const [error, setError] = useState<string>()
  const { id, name, service, lastUsedAt } = connection
  const used = shown && lastUsedAt !== shown.since
  useEffect(() => {
    if (!shown) return
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((shown.expiresAt - Date.now()) / 1000))), 1000)
    return () => clearInterval(timer)
  }, [shown])
  const get = async () => {
    setError(undefined)
    try {
      const made = await api.code(id)
      setLeft(Math.ceil((made.expiresAt - Date.now()) / 1000))
      setShown({ ...made, since: lastUsedAt })
    } catch (e) {
      if (!isDeclined(e)) setError(errorMessage(e))
    }
  }
  return (
    <>
      <p className="ui-hint">{t(`assistants.steps.${service}`)}</p>
      <Copyable text={`${address}/mcp`} label={t('assistants.copyAddress')} />
      {used ? (
        <p role="status" className="ui-hint">
          {t('assistants.connected', { name })}
        </p>
      ) : (
        shown &&
        (left > 0 ? (
          <>
            <p className="ui-hint">
              {t('assistants.codeHelp', { left: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
            </p>
            <strong className="mono" style={{ fontSize: 22, letterSpacing: '0.1em', userSelect: 'all' }}>
              {shown.code}
            </strong>
          </>
        ) : (
          <p role="status" className="ui-hint">
            {t('assistants.codeExpired')}
          </p>
        ))
      )}
      <div>
        <ActionButton size="small" onClick={() => void get()}>
          {t(shown ? 'assistants.newCode' : 'assistants.getCode')}
        </ActionButton>
      </div>
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>
          {error}
        </p>
      )}
    </>
  )
}

function Copyable({ text, label }: { text: string; label: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState<string>()
  return (
    <>
      <pre
        className="mono"
        style={{
          margin: 0,
          maxHeight: 180,
          overflow: 'auto',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          fontSize: 12,
          userSelect: 'all',
        }}
      >
        {text}
      </pre>
      <div>
        <ActionButton
          size="small"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => setCopied(text),
              () => undefined,
            )
          }
        >
          {copied === text ? t('assistants.copied') : label}
        </ActionButton>
      </div>
    </>
  )
}
