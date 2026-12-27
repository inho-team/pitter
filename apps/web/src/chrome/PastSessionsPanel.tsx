import { useEffect, useRef, useState } from 'react'
import { formatDateTime, type PastSession, type PastSessionRequest } from '@pitter/protocol'
import { usePitter, worktreeOptions, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { RefreshIcon } from '../theme/icons.js'
import { workspaceKey } from './panel-routing.js'

type Props = { store: PitterStore; onOpen(): void }
export function PastSessionsPanel({ store, onOpen }: Props) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const offline = usePitter(store, (s) => s.disconnected)
  const [key, select] = useState(() => workspaceKey(store.get().selectedWorktree))
  const connected = hosts.filter((h) => h.state === 'connected' && !offline)
  const options = worktreeOptions(connected, trees)
  const target = options.find((w) => workspaceKey(w) === key)
  return (
    <div className="past-sessions">
      <select aria-label={t('past.scope')} value={target ? key : ''} onChange={(e) => select(e.target.value)}>
        <option value="">{t('past.scope')}</option>
        {connected.map((host) => (
          <optgroup key={host.id} label={host.name}>
            {options
              .filter((w) => w.hostId === host.id)
              .map((w) => (
                <option key={workspaceKey(w)} value={workspaceKey(w)}>
                  {host.name} / {w.repo.name} / {w.w.displayName}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      {target ? (
        <History key={key} store={store} onOpen={onOpen} hostId={target.hostId} worktreeId={target.worktreeId} />
      ) : (
        !options.length && <p role="status">{t('past.failed')}</p>
      )}
    </div>
  )
}

function History({ store, onOpen, hostId, worktreeId }: Props & WorktreeRef) {
  const { t, lang } = useI18n()
  const [rows, setRows] = useState<PastSession[]>()
  const [error, setError] = useState<'past.changed' | 'past.failed'>()
  const [query, search] = useState('')
  const [confirm, ask] = useState<string>()
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(false)
  const request = store.client.pastSessions
  useEffect(() => {
    mounted.current = true
    let active = true
    async function load() {
      try {
        const result = await request?.({ action: 'list', hostId, worktreeId })
        if (result?.action !== 'list') throw new Error()
        if (active) setRows(result.sessions)
      } catch {
        if (active) setError('past.failed')
      }
    }
    void load()
    return () => {
      active = false
      mounted.current = false
    }
  }, [request, hostId, worktreeId, revision])

  async function run(input: PastSessionRequest, row: PastSession) {
    setBusy(true)
    ask(undefined)
    try {
      const result = await request?.(input)
      if (!mounted.current || !result) return
      if (result.action === 'deleted') {
        setRows((old) => old?.filter((item) => item.id !== row.id))
        return
      }
      store.selectWorktree({ hostId, worktreeId })
      if (result.action === 'chat') store.attachAgent(hostId, result.sessionId)
      else if (result.action === 'terminal') store.attachTerminal(hostId, result.terminalId, row.title, worktreeId)
      onOpen()
    } catch {
      if (mounted.current) {
        setRows(undefined)
        setError('past.changed')
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  const filtered = rows?.filter((r) => (r.title + ' ' + r.agent).toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <div>
        <input
          type="search"
          aria-label={t('past.search')}
          placeholder={t('past.search')}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            ask(undefined)
          }}
        />
        <button
          disabled={busy || (!rows && !error)}
          aria-label={t('panel.refresh')}
          onClick={() => {
            setRows(undefined)
            setError(undefined)
            ask(undefined)
            refresh((n) => n + 1)
          }}
        >
          <RefreshIcon size={15} />
        </button>
      </div>
      {error ? (
        <p role="alert">{t(error)}</p>
      ) : !rows ? (
        <p role="status">{t('past.loading')}</p>
      ) : (
        !filtered?.length && <p role="status">{t('past.empty')}</p>
      )}
      {filtered?.map((row) => {
        const { id, action } = row
        const target = { id, hostId, worktreeId }
        return (
          <article key={id}>
            <button
              disabled={busy || action === 'unavailable' || action === 'unknown'}
              onClick={() => (action === 'attach' || action === 'resume') && void run({ ...target, action }, row)}
            >
              <small>
                {row.agent} · {formatDateTime(Date.parse(row.updatedAt), lang)}
              </small>
              <strong>{row.title}</strong>
              <span>{t(`past.${action}`)}</span>
            </button>
            {row.deletable &&
              (confirm === id ? (
                <>
                  <p>{t('past.confirm')}</p>
                  <button onClick={() => ask(undefined)}>{t('add.cancel')}</button>
                  <button
                    disabled={busy}
                    onClick={() => void run({ ...target, action: 'delete', confirmed: true }, row)}
                  >
                    {t('past.yes')}
                  </button>
                </>
              ) : (
                <button disabled={busy} onClick={() => ask(id)}>
                  {t('past.delete')}
                </button>
              ))}
          </article>
        )
      })}
    </>
  )
}
