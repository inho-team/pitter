export type { McpMode } from './mcp-mode.js'
import { Select } from '../theme/pick.js'
import { McpMaintenance } from './McpMaintenance.js'
import { McpFileAgent, type McpOperation, mcpReturnQuery } from '@pitter/protocol'
import { useMcpManager, type ManagerProps } from './use-mcp-manager.js'
import type { ReactNode } from 'react'

export function McpManager(props: ManagerProps) {
  const { mode, submit, close } = props
  const manager = useMcpManager(props)
  const { t, cancel, run, name, rename, item, busy, error, view, checking, setChecking, fail } = manager
  const back = <button onClick={cancel}>{t('settings.quickCancel')}</button>
  const go = (action: McpOperation, label = t('settings.toolApply')) => (
    <button onClick={() => void run(action)}>{label}</button>
  )
  const nameField = (
    <label>
      {t('settings.mcpName')}
      <input value={name} maxLength={64} onChange={(e) => rename(e.target.value)} />
    </label>
  )
  const title = (
    {
      discover: 'settings.mcpDiscover',
      sessions: 'settings.mcpSessions',
      check: 'settings.mcpCheck',
      add: 'settings.mcpAdd',
      files: 'settings.mcpFiles',
      details: 'settings.quickEdit',
      login: 'settings.mcpLogin',
      logout: 'settings.mcpLogout',
      remove: 'settings.quickDelete',
    } as const
  )[mode.op]
  const controls = { manager, back, go, nameField }
  return (
    <section className="quick-editor mcp-manager">
      <fieldset disabled={busy}>
        <strong>
          {t(title)}
          {item && ' · ' + item.name}
        </strong>
        <McpMaintenance view={view} mode={mode} checking={checking} back={back} go={go} run={run} />
        <McpSetup {...controls} />
        <McpLogin {...controls} />
        <McpDetails {...controls} />
        {busy && <small role="status">{t('settings.toolWait')}</small>}
        {error && <div role="alert">{error}</div>}
      </fieldset>
      {checking && (
        <div className="cleanup-actions">
          <button
            onClick={() => {
              setChecking(undefined)
              void submit({ op: 'cancelCheck', token: checking }).then(
                (next) => close(next),
                () => fail(t('settings.mcpError')),
              )
            }}
          >
            {t('settings.quickCancel')}
          </button>
        </div>
      )}
    </section>
  )
}

type Controls = {
  manager: ReturnType<typeof useMcpManager>
  back: ReactNode
  go: (action: McpOperation, label?: string) => ReactNode
  nameField: ReactNode
}
function McpSetup({ manager, back, go, nameField }: Controls) {
  const { mode, t, source, paste, preview, workspace, pick, set, page, fail, name, agent, select, target } = manager
  const addServer = () => (
    <>
      {mode.op === 'add' && (
        <>
          {!preview && (
            <label>
              {t('settings.mcpSource')}
              <textarea
                rows={5}
                maxLength={65536}
                autoComplete="off"
                spellCheck={false}
                value={source}
                onChange={(e) => paste(e.target.value)}
                placeholder="https://example.org/mcp"
              />
            </label>
          )}
          {preview ? (
            <>
              <div className="prefs-list">
                {preview.servers.map((s) => (
                  <div key={s.name} className="mcp-preview-server">
                    <strong>{s.name}</strong>
                    {s.transport === 'http' ? (
                      <>
                        <div>{t('settings.mcpAddress')}</div>
                        <code dir="ltr">{s.url}</code>
                        {s.headers.length > 0 && (
                          <div>
                            {t('settings.mcpHeaders')} · {s.headers.join(', ')}
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div>{t('settings.mcpCommand')}</div>
                        <code dir="ltr">{s.command}</code>
                        {s.args.length > 0 && (
                          <>
                            <div>{t('settings.mcpArgs')}</div>
                            {s.args.map((arg, index) => (
                              <div key={index}>
                                <code dir="ltr">{JSON.stringify(arg)}</code>
                              </div>
                            ))}
                          </>
                        )}
                        {s.env.length > 0 && (
                          <div>
                            {t('settings.mcpEnv')} · {s.env.join(', ')}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
              {preview.servers.length === 1 && nameField}
              <label>
                {t('settings.mcpScope')}
                <Select
                  compact
                  aria-label={t('settings.mcpScope')}
                  value={workspace}
                  onChange={(v) => pick(v)}
                  options={[
                    { value: '', label: t('settings.mcpAll') },
                    ...(preview.projects?.map((p) => ({ value: p.id, label: p.name })) ?? []),
                  ]}
                />
              </label>
              {!preview.projects && <small>{t('settings.mcpMissing')}</small>}
              <div>{t('settings.mcpTrust')}</div>
              <div className="cleanup-actions">
                {back}
                <button
                  onClick={() => {
                    set(page)
                    pick('')
                    fail('')
                  }}
                >
                  {t('settings.quickEdit')}
                </button>
                {go(
                  {
                    op: 'add',
                    source,
                    preview: preview.servers,
                    name: preview.servers.length === 1 ? name : undefined,
                    workspace: workspace || undefined,
                  },
                  t('settings.mcpAdd'),
                )}
              </div>
            </>
          ) : (
            <div className="cleanup-actions">
              {back}
              {go({ op: 'preview', source }, t('settings.mcpPreview'))}
            </div>
          )}
        </>
      )}
    </>
  )
  const fileAccess = () => (
    <>
      {mode.op === 'files' && (
        <>
          <div>{t('settings.mcpFilesInfo')}</div>
          {McpFileAgent.options.map((a) => (
            <label className="quick-check" key={a}>
              <input
                type="checkbox"
                checked={page.allowed.includes(a) !== (agent === a)}
                disabled={!!agent && agent !== a}
                onChange={() => select(agent ? undefined : a)}
              />
              {a}
            </label>
          ))}
          <div className="cleanup-actions">
            {back}
            {agent &&
              go(
                { op: 'files', agent, allowed: !page.allowed.includes(agent) },
                agent + ' · ' + t(page.allowed.includes(agent) ? 'settings.toolDisable' : 'settings.toolEnable'),
              )}
          </div>
        </>
      )}
      {(mode.op === 'remove' || mode.op === 'logout') && (
        <>
          <div>{t(mode.op === 'remove' ? 'settings.mcpRemove' : 'settings.mcpLogoutInfo')}</div>
          <div className="cleanup-actions">
            {back}
            {go({ ...target, op: mode.op })}
          </div>
        </>
      )}
    </>
  )
  return (
    <>
      {addServer()}
      {fileAccess()}
    </>
  )
}
function McpLogin({ manager, back, go }: Controls) {
  const { mode, t, login, address, write, fail, run, localHost, routed, route, target } = manager
  return (
    <>
      {mode.op === 'login' &&
        (login ? (
          <>
            <div>{t(login.routed ? 'settings.mcpWaiting' : 'settings.mcpPasteInfo')}</div>
            <a href={login.authorizationUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--blue)' }}>
              {t('settings.mcpOpen')} · {new URL(login.authorizationUrl).host}
            </a>
            {login.routed ? (
              <div className="cleanup-actions">{back}</div>
            ) : (
              <>
                {' '}
                <label>
                  {t('settings.mcpReturn')}
                  <input type="password" autoComplete="off" value={address} onChange={(e) => write(e.target.value)} />
                </label>
                <div className="cleanup-actions">
                  {back}
                  <button
                    onClick={() => {
                      const query = mcpReturnQuery(address, login)
                      if (!query) {
                        fail(t('settings.mcpWrong'))
                        return
                      }
                      if (login.expiresAt <= Date.now()) {
                        fail(t('settings.mcpExpired'))
                        return
                      }
                      void run({ op: 'finish', token: login.token, query })
                    }}
                  >
                    {t('settings.mcpFinish')}
                  </button>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div>{t('settings.toolConfirm')}</div>
            {localHost && (
              <label className="quick-check">
                <input type="checkbox" checked={routed} onChange={(e) => route(e.target.checked)} />
                {t('settings.mcpRouted')}
              </label>
            )}
            <div className="cleanup-actions">
              {back}
              {go({ ...target, op: 'login', ...(routed ? { routed: true as const } : {}) }, t('settings.mcpLogin'))}
            </div>
          </>
        ))}
    </>
  )
}
function McpDetails({ manager, back, go, nameField }: Controls) {
  const {
    mode,
    t,
    details,
    replace,
    swap,
    rows,
    secrets,
    http,
    address,
    write,
    args,
    argumentsText,
    target,
    name,
    busy,
    patch,
  } = manager
  return (
    <>
      {mode.op === 'details' &&
        (details ? (
          <>
            {nameField}
            <label className="quick-check">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => {
                  swap(e.target.checked)
                  rows(secrets.map((s) => ({ ...s, keep: false })))
                }}
              />
              {t('settings.mcpReplace')}
            </label>
            <small>{t('settings.mcpReplaceInfo')}</small>
            {replace && (
              <>
                <label>
                  {http ? 'URL' : t('settings.mcpCommand')}
                  <input value={address} onChange={(e) => write(e.target.value)} autoComplete="off" />
                </label>
                {!http && (
                  <label>
                    {t('settings.mcpArgs')}
                    <textarea value={args} onChange={(e) => argumentsText(e.target.value)} />
                  </label>
                )}
              </>
            )}
            <strong>{t(http ? 'settings.mcpHeaders' : 'settings.mcpEnv')}</strong>
            {secrets.map((r, i) => (
              <div className="mcp-secret" key={i}>
                <label>
                  {t('settings.mcpKey')}
                  <input value={r.key} disabled={r.saved} onChange={(e) => patch(i, { key: e.target.value })} />
                </label>
                {r.saved && !replace && (
                  <label className="quick-check">
                    <input
                      type="checkbox"
                      checked={r.keep}
                      onChange={(e) => patch(i, { keep: e.target.checked, value: '' })}
                    />
                    {t('settings.mcpKeepSecret')}
                  </label>
                )}
                {!r.keep && (
                  <label>
                    {t('settings.mcpValue')}
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={r.value}
                      onChange={(e) => patch(i, { value: e.target.value })}
                    />
                  </label>
                )}
                <div className="cleanup-actions">
                  <button onClick={() => rows(secrets.filter((_, n) => n !== i))}>{t('settings.quickDelete')}</button>
                </div>
              </div>
            ))}
            <div className="cleanup-actions">
              <button
                disabled={secrets.length >= 64}
                onClick={() => rows([...secrets, { key: '', value: '', keep: false }])}
              >
                {t('settings.mcpRow')}
              </button>
            </div>
            <div className="cleanup-actions">
              {back}
              {go(
                {
                  ...target,
                  op: 'update',
                  version: details.version,
                  newName: name,
                  location: replace
                    ? http
                      ? { url: address }
                      : { command: address, args: args ? args.split('\n') : [] }
                    : undefined,
                  secrets: secrets.map((s) => (s.keep ? { key: s.key, keep: true } : { key: s.key, value: s.value })),
                },
                t('settings.mcpUpdate'),
              )}
            </div>
          </>
        ) : (
          <>
            <div>{t('settings.mcpReplaceInfo')}</div>
            <div className="cleanup-actions">
              {back}
              {!busy && go({ ...target, op: 'details' }, t('settings.quickLoad'))}
            </div>
          </>
        ))}
    </>
  )
}
