import {
  ConnectableAssistant,
  formatDateTime,
  type AssistantAccess,
  type AssistantConnection,
  type HostSummary,
} from '@pitter/protocol'
import { useCallback, useEffect, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { errorMessage } from '../api/api-failure.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { Select } from '../theme/pick.js'
import { AccessState, AssistantGuide, type AssistantProject } from './AssistantGuide.js'
import { card } from './SettingsControls.js'

const POLL_MS = 3000
const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 } as const
const box = { ...card, padding: 14, display: 'grid', gap: 10 } as const

type Client = Pick<PitterClient, 'assistants' | 'tree'>

const projectId = (hostId: string, worktreeId: string) => JSON.stringify([hostId, worktreeId])

/** The projects on connected computers. A project stands for its main folder. */
function useProjects(client: Client, hosts: HostSummary[]): AssistantProject[] {
  const connected = hosts.filter((h) => h.state === 'connected')
  const key = JSON.stringify(connected.map((h) => [h.id, h.name]))
  const [projects, setProjects] = useState<AssistantProject[]>([])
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
  const [guide, setGuide] = useState<{ service: ConnectableAssistant; id?: string }>()
  const fail = (e: unknown) => {
    if (!isDeclined(e)) setError(errorMessage(e))
  }

  const load = useCallback(async (quiet: boolean) => setAccess(await api.status({ quiet })), [api])
  useEffect(() => {
    void api.status().then(setAccess, fail)
  }, [api])
  // An assistant signs in from elsewhere, and Tailscale may take a while.
  const watching = guide?.id !== undefined || (!!access?.enabled && access.connections.length > 0 && !access.address)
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
  const connect = async (service: ConnectableAssistant, project: AssistantProject) => {
    let made = false
    await run(async () => {
      const { hostId, worktreeId } = project
      const added = await api.connect({ service, name: t(`assistants.service.${service}`), hostId, worktreeId })
      if (added.key) setKeys((k) => ({ ...k, [added.connection.id]: added.key! }))
      setGuide({ service, id: added.connection.id })
      made = true
    })
    // The list may fail to reload after the connection was made. Asking again would make a second one.
    return made
  }

  const openGuide = (next: { service: ConnectableAssistant; id?: string }) => {
    setError(undefined)
    setGuide(next)
  }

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
          onOpen={() => openGuide({ service: c.service, id: c.id })}
          busy={busy}
          disconnect={() => void run(() => api.disconnect(c.id))}
        />
      ))}
      {access && (
        <>
          {!access.connections.length && <p className="ui-hint">{t('assistants.none')}</p>}
          <ConnectForm busy={busy} connect={(service) => openGuide({ service })} />
        </>
      )}
      {access && guide && (
        <AssistantGuide
          service={guide.service}
          connection={access.connections.find((c) => c.id === guide.id)}
          access={access}
          projects={projects}
          secret={guide.id === undefined ? undefined : keys[guide.id]}
          api={api}
          busy={busy}
          error={error}
          enable={(on) => void run(() => api.enable(on))}
          connect={(project) => connect(guide.service, project)}
          onClose={() => setGuide(undefined)}
        />
      )}
      {error && !guide && (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>
          {error}
        </p>
      )}
    </section>
  )
}

function ConnectForm({ busy, connect }: { busy: boolean; connect(service: ConnectableAssistant): void }) {
  const { t } = useI18n()
  const [service, setService] = useState<ConnectableAssistant>('pickle')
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
      </div>
      <div>
        <ActionButton variant="primary" disabled={busy} onClick={() => connect(service)}>
          {t('assistants.connect')}
        </ActionButton>
      </div>
    </div>
  )
}

function Connection({
  connection,
  project,
  busy,
  onOpen,
  disconnect,
}: {
  connection: AssistantConnection
  project: string | undefined
  busy: boolean
  onOpen(): void
  disconnect(): void
}) {
  const { t, lang } = useI18n()
  const [asking, setAsking] = useState(false)
  const { name, lastUsedAt } = connection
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
        <ActionButton size="small" onClick={onOpen}>
          {t('assistants.setup')}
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
    </article>
  )
}
