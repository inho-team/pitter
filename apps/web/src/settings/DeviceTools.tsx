import { toolLabels } from './tool-labels.js'
import { ToolRows, type PendingToolChange } from './ToolRows.js'
import type { ReviewPlugin } from './plugin-suggestions.js'
import { McpCatalogPanel } from './McpCatalogPanel.js'
import { McpManager, type McpMode } from './McpManager.js'
import { PluginPanel } from './PluginPanel.js'
import { AutomationPanel } from './AutomationPanel.js'
import { SshPanel } from './SshPanel.js'
import { type ToolChange, type ToolData, type ToolPage } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { RefreshIcon } from '../theme/icons.js'

/** A list this long is worth searching. A shorter one is read at a glance. */
const SEARCH_FROM = 8

type ToolListData = Exclude<ToolData, { page: 'automations' | 'plugins' | 'ssh' }>
export function DeviceTools({
  pluginReview,
  client,
  id,
  page,
  localHost,
}: {
  pluginReview?: ReviewPlugin | undefined
  localHost?: boolean
  client: PitterClient['settings']
  id: string
  page: ToolPage
}) {
  const { t } = useI18n()
  const { local } = toolLabels(t)
  const [data, set] = useState<ToolData>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState(false)
  const [attempt, reload] = useState(0)
  const [label, name] = useState('')
  const [query, search] = useState('')
  const [limit, more] = useState(30)
  const [catalogOpen, showCatalog] = useState(false)
  const [manager, manage] = useState<McpMode>()
  const [pending, ask] = useState<PendingToolChange>()
  useEffect(() => {
    let live = true
    client.tools(id, page).then(
      (d) => {
        if (live) set(d)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [attempt, client, id, page])
  async function save(edit: ToolChange) {
    wait(true)
    try {
      const result = await client.changeTool(id, edit)
      set(result)
      if (edit.kind === 'create') {
        name('')
        search(edit.label)
      }
    } catch {
      fail(true)
      set(undefined)
    } finally {
      wait(false)
      ask(undefined)
    }
  }
  const refresh = (
    <button
      className="icon-btn"
      aria-label={t('settings.quickLoad')}
      title={t('settings.quickLoad')}
      disabled={busy}
      onClick={() => {
        fail(false)
        set(undefined)
        ask(undefined)
        reload(attempt + 1)
      }}
    >
      <RefreshIcon size={15} />
    </button>
  )
  if (error)
    return (
      <div className="cleanup-actions" role="alert">
        {t('settings.toolError')}
        {refresh}
      </div>
    )
  if (!data) return <p role="status">{t('settings.toolWait')}</p>
  if (data.page === 'mcp' && catalogOpen)
    return (
      <McpCatalogPanel
        page={data}
        client={client}
        id={id}
        close={(next, focus, custom) => {
          showCatalog(false)
          if (next) set(next)
          if (custom) manage({ op: 'add' })
          if (focus) {
            search(focus.name)
            more(30)
            if (next && focus.signIn?.state === 'signed-out' && !focus.keyMissing && !focus.plugin)
              manage({ op: 'login', item: focus })
          }
        }}
      />
    )
  if (data.page === 'mcp' && manager)
    return (
      <McpManager
        localHost={!!localHost}
        mode={manager}
        page={data}
        close={(next) => {
          if (next) {
            set(next)
            search('')
            more(30)
          }
          manage(undefined)
        }}
        submit={async (action) => {
          const next = await client.changeTool(id, { kind: 'mcpManage', action })
          if (next.page !== 'mcp') throw new Error('page')
          return next
        }}
      />
    )
  if (data.page === 'automations')
    return (
      <AutomationPanel
        page={data}
        busy={busy}
        refresh={refresh}
        submit={async (edit) => {
          wait(true)
          try {
            const next = await client.changeTool(id, edit)
            if (next.page !== 'automations') throw new Error('page')
            if (!next.invalidRule) set(next)
            return next
          } finally {
            wait(false)
          }
        }}
      />
    )
  if (data.page === 'plugins')
    return (
      <PluginPanel
        host={id}
        suggested={pluginReview}
        page={data}
        save={save}
        busy={busy}
        refresh={refresh}
        local={local}
        close={() => set({ ...data, review: undefined, logs: undefined })}
      />
    )
  if (data.page === 'ssh') return <SshPanel page={data} save={save} refresh={refresh} busy={busy} />
  return (
    <ToolList
      {...{ data, busy, pending, ask, save, query, search, limit, more, label, name, manage, showCatalog, refresh }}
    />
  )
}

function ToolList({
  data,
  busy,
  pending,
  ask,
  save,
  query,
  search,
  limit,
  more,
  label,
  name,
  manage,
  showCatalog,
  refresh,
}: {
  data: ToolListData
  busy: boolean
  pending: PendingToolChange | undefined
  ask: (next: PendingToolChange | undefined) => void
  save: (edit: ToolChange) => Promise<void>
  query: string
  search: (v: string) => void
  limit: number
  more: (n: number) => void
  label: string
  name: (v: string) => void
  manage: (mode: McpMode) => void
  showCatalog: (open: boolean) => void
  refresh: ReactNode
}) {
  const { t } = useI18n()
  const { local } = toolLabels(t)
  const displayName = (i: { id: string; name: string }) =>
    data.page === 'permissions' && i.id === 'accessibility'
      ? t('settings.accessibility')
      : data.page === 'permissions' && i.id === 'screenshots'
        ? t('settings.screenshots')
        : i.name
  const filtered = data.items.filter((i) =>
    (displayName(i) + ' ' + i.name).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const visible = new Set(filtered.slice(0, limit).map((i) => i.id))
  const instructions = () => (
    <>
      {data.page === 'providers' && <p className="ui-hint">{t('settings.providerInfo')}</p>}
      {data.page === 'account' && (
        <p className="ui-hint">
          {local(data.state)} · {t('settings.toolStorage')} · {local(data.storage)}
        </p>
      )}

      {data.page === 'mcp' && (
        <>
          <p className="ui-hint">{t('settings.toolFiles')}</p>
          <div className="cleanup-actions">
            <button className="ui-btn small primary" disabled={busy || !!pending} onClick={() => manage({ op: 'add' })}>
              {t('settings.mcpAdd')}
            </button>
            <button disabled={busy || !!pending} onClick={() => showCatalog(true)}>
              {t('settings.mcpCatalog')}
            </button>
          </div>
          <details className="ui-more">
            <summary>{t('settings.mcpImport')}</summary>
            <div className="cleanup-actions">
              <button disabled={busy || !!pending} onClick={() => manage({ op: 'discover' })}>
                {t('settings.mcpDiscover')}
              </button>
              <button disabled={busy || !!pending} onClick={() => manage({ op: 'sessions' })}>
                {t('settings.mcpSessions')}
              </button>
              <button disabled={busy || !!pending} onClick={() => manage({ op: 'files' })}>
                {t('settings.mcpFiles')}
              </button>
            </div>
          </details>
        </>
      )}
      {data.page === 'permissions' && <p className="ui-hint">{t('settings.permissionInfo')}</p>}
      {data.page === 'integrations' && <p className="ui-hint">{t('settings.servicesInfo')}</p>}
    </>
  )
  const profileForm = () => (
    <>
      {data.page === 'profiles' && (
        <>
          <p className="ui-hint">{t('settings.toolManaged')}</p>
          <form
            className="cleanup-actions"
            onSubmit={(e) => {
              e.preventDefault()
              if (label.trim() && !busy && !pending) void save({ kind: 'create', label: label.trim() })
            }}
          >
            <input
              aria-label={t('settings.toolName')}
              placeholder={t('settings.toolName')}
              value={label}
              onChange={(e) => name(e.target.value)}
              maxLength={80}
              disabled={busy || !!pending}
            />
            <button disabled={busy || !!pending || !label.trim()}>{t('settings.newProfile')}</button>
          </form>
        </>
      )}
    </>
  )
  return (
    <section className="quick-editor">
      {instructions()}
      {profileForm()}
      <div className="cleanup-actions">
        {(data.items.length >= SEARCH_FROM || !!query) && (
          <input
            type="search"
            aria-label={t('settings.toolSearch')}
            placeholder={t('settings.toolSearch')}
            value={query}
            onChange={(e) => {
              search(e.target.value)
              more(30)
              ask(undefined)
            }}
            disabled={busy}
          />
        )}
        {data.items.length > 0 && <small>{t('settings.toolCount', { count: filtered.length })}</small>}
        {refresh}
      </div>
      {!filtered.length && (
        <p>
          {t(
            data.items.length
              ? data.page === 'mcp'
                ? 'settings.mcpNoResults'
                : 'settings.quickNone'
              : 'settings.toolEmpty',
          )}
        </p>
      )}
      <ToolRows {...{ data, busy, pending, ask, save, visible, displayName, manage }} />
      {filtered.length > limit && (
        <div className="cleanup-actions">
          <button onClick={() => more(limit + 30)}>{t('settings.toolMore')}</button>
        </div>
      )}
    </section>
  )
}
