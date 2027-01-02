import { useEffect, useState } from 'react'
import type { Access, Capability, ExecutionApi, Grant, Offer, Project } from '../api/client/execution.js'
import { useI18n } from '../i18n/index.js'
import { RemoteChat, RemoteTerminal } from './ExecutionSessions.js'
import './execution.css'

function invitation(text: string) {
  try {
    const { address, code, id } = JSON.parse(text)
    if (
      typeof address === 'string' &&
      /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net(?::[0-9]{1,5})?$/i.test(address) &&
      typeof code === 'string' &&
      code &&
      typeof id === 'string' &&
      id
    ) {
      return { target: new URL(address).host, offer: { address, code, id } }
    }
  } catch {
    // Text that is not a valid invitation has no preview.
  }
}

type Props = { api: ExecutionApi; canInvite: boolean }
type Run = (action: () => Promise<void>) => void
export function ExecutionPanel({ api, canInvite }: Props) {
  const { t } = useI18n()
  const [access, set] = useState<Access>()
  const [busy, working] = useState(false)
  const [error, fail] = useState(false)
  const [text, change] = useState('')
  const incoming = invitation(text)
  useEffect(() => {
    let active = true
    api.status().then(
      (data) => {
        if (active) set(data)
      },
      () => {},
    )
    return () => {
      active = false
    }
  }, [api])
  if (!access) return null
  const run: Run = async (action) => {
    working(true)
    fail(false)
    try {
      await action()
    } catch {
      fail(true)
    } finally {
      working(false)
    }
  }
  function join() {
    if (!incoming) return
    run(async () => {
      const grant = await api.join(incoming.offer)
      change('')
      set(
        (previous) => previous && { ...previous, grants: [...previous.grants.filter((g) => g.id !== grant.id), grant] },
      )
    })
  }
  function revoke(grant: Grant) {
    if (!window.confirm(t('execution.confirm', { name: grant.name, project: grant.project }))) return
    run(async () => {
      await api.revoke(grant.id)
      set((previous) => previous && { ...previous, grants: previous.grants.filter((g) => g.id !== grant.id) })
    })
  }
  return (
    <section data-setting="execution" className="execution">
      <div className="cleanup-actions">
        <h3 className="settings-caption">{t('execution.title')}</h3>
        <button disabled={busy} onClick={() => run(async () => set(await api.status()))}>
          {t('execution.refresh')}
        </button>
      </div>
      {access.grants.map((grant) => (
        <Connection key={grant.id} api={api} grant={grant} busy={busy} revoke={() => revoke(grant)} />
      ))}
      <Invite api={api} canInvite={canInvite} projects={access.projects} busy={busy} run={run} />
      <div className="cleanup-actions" data-pair-code>
        <input
          aria-label={t('execution.paste')}
          placeholder={t('execution.paste')}
          autoComplete="off"
          spellCheck={false}
          type="password"
          disabled={busy}
          value={text}
          onChange={(e) => change(e.target.value)}
        />
        <button disabled={!incoming || busy} onClick={join}>
          {t('execution.join')}
        </button>
      </div>
      {text &&
        (incoming ? (
          <strong>{t('execution.target', { target: incoming.target })}</strong>
        ) : (
          <span role="alert">{t('execution.invalid')}</span>
        ))}
      {error && <span role="alert">{t('execution.error')}</span>}
    </section>
  )
}

function requestedPorts(input: string) {
  if (!input.trim()) return []
  const entries = input.split(',').map((x) => x.trim())
  const ports = entries.map(Number)
  if (
    ports.length > 16 ||
    new Set(ports).size !== ports.length ||
    entries.some((x) => !/^[1-9]\d{0,4}$/.test(x) || Number(x) > 65535)
  )
    return null
  return ports
}

function Invite({ api, canInvite, projects, busy, run }: Props & { projects: Project[]; busy: boolean; run: Run }) {
  const { t, lang } = useI18n()
  const [offer, show] = useState<Offer>()
  const [feedback, notify] = useState<'execution.copied' | 'execution.copyFailed'>()
  async function copy() {
    if (!offer || offer.expiresAt <= Date.now()) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(offer.invite))
      notify('execution.copied')
    } catch {
      notify('execution.copyFailed')
    }
  }
  const [input, setInput] = useState('')
  const ports = requestedPorts(input)
  const [tree, select] = useState('')
  const [capabilities, allow] = useState<Capability[]>([])
  const project = projects.find((p) => p.worktreeId === tree)
  useEffect(() => {
    if (!offer) return
    const timer = setTimeout(() => show(undefined), Math.max(0, offer.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [offer])
  function create() {
    if (!project || !ports || (!capabilities.length && !ports.length)) return
    const { hostId, worktreeId } = project
    notify(undefined)
    run(async () => show(await api.invite({ hostId, worktreeId, capabilities, ...(ports.length ? { ports } : {}) })))
  }
  return (
    <>
      <span>{t('execution.warning')}</span>
      {!canInvite ? (
        <small>{t('peers.enable')}</small>
      ) : !projects.length ? (
        <small>{t('execution.empty')}</small>
      ) : (
        <div className="cleanup-actions">
          <select
            aria-label={t('execution.project')}
            value={tree}
            disabled={busy || !!offer}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t('execution.choose')}</option>
            {projects.map((p) => (
              <option key={p.worktreeId} value={p.worktreeId}>
                {p.project}
              </option>
            ))}
          </select>
          {(['terminal', 'chat'] as const).map((cap) => (
            <label key={cap}>
              <input
                type="checkbox"
                disabled={busy || !!offer}
                checked={capabilities.includes(cap)}
                onChange={(e) =>
                  allow(e.target.checked ? [...capabilities, cap] : capabilities.filter((c) => c !== cap))
                }
              />
              {t(`execution.${cap}`)}
            </label>
          ))}
          <label>
            {t('execution.ports')}
            <input
              disabled={busy || !!offer}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              aria-invalid={!ports}
              placeholder="3000, 8080"
            />
          </label>
          {input && <small>{t(ports ? 'execution.sharePorts' : 'execution.invalidPorts')}</small>}
          <button
            disabled={busy || !!offer || !project || !ports || (!capabilities.length && !ports.length)}
            onClick={create}
          >
            {t('execution.invite')}
          </button>
        </div>
      )}
      {offer && (
        <div data-pair-code>
          <small>{t('peers.expires', { time: new Date(offer.expiresAt).toLocaleTimeString(lang) })}</small>
          <div className="cleanup-actions">
            <button onClick={() => void copy()}>{t('execution.copy')}</button>
            {feedback && <span role="status">{t(feedback)}</span>}
            <button onClick={() => show(undefined)}>{t('remote.hideCode')}</button>
          </div>
        </div>
      )}
    </>
  )
}

function Connection({
  api,
  grant,
  busy,
  revoke,
}: {
  api: ExecutionApi
  grant: Grant
  busy: boolean
  revoke: () => void
}) {
  const { t } = useI18n()
  const [active, select] = useState<Capability>()
  return (
    <div className="execution-link">
      <strong>
        {grant.name} · {grant.project}
      </strong>
      <div className="cleanup-actions">
        <span>{t(grant.role === 'caller' ? 'execution.outgoing' : 'execution.incoming')}</span>
        {!!grant.ports?.length && (
          <span>
            {t('execution.ports')} · {grant.ports.join(', ')}
          </span>
        )}
        {grant.capabilities.map((cap) =>
          grant.role === 'listener' ? (
            <span key={cap}>{t(`execution.${cap}`)}</span>
          ) : (
            <button key={cap} aria-expanded={active === cap} onClick={() => select(active === cap ? undefined : cap)}>
              {t(
                active === cap
                  ? 'execution.hide'
                  : cap === 'terminal'
                    ? 'execution.showTerminal'
                    : 'execution.showChat',
              )}
            </button>
          ),
        )}
        <button disabled={busy} onClick={revoke}>
          {t('execution.revoke')}
        </button>
      </div>
      {active === 'terminal' && grant.capabilities.includes(active) && <RemoteTerminal api={api} id={grant.id} />}
      {active === 'chat' && grant.capabilities.includes(active) && <RemoteChat api={api} id={grant.id} />}
    </div>
  )
}
