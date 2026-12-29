import { syncSuggestions, validReview, type ReviewPlugin } from './plugin-suggestions.js'
import { ToolChange, type PluginEdit, type PluginPage } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { PluginCatalog, PluginInstall } from './PluginCatalog.js'

export function PluginPanel({
  host,
  suggested,
  page,
  busy,
  save,
  refresh,
  local,
  close,
}: {
  host: string
  suggested?: ReviewPlugin | undefined
  page: PluginPage
  busy: boolean
  save: (e: PluginEdit) => Promise<void>
  refresh: ReactNode
  local: (s: string) => string
  close: () => void
}) {
  const { t } = useI18n()
  const [initial] = useState(() => validReview(host, page, suggested) ?? { id: '', catalog: '' })
  useEffect(() => {
    const controller = new AbortController()
    void syncSuggestions(host, page, controller.signal).catch(() => {})
    return () => controller.abort()
  }, [host, page])
  const [query, search] = useState('')
  const [source, choose] = useState('catalog')
  const [catalog, pick] = useState(initial.catalog)
  const [ref, setRef] = useState('')
  const [input, write] = useState(initial.id)
  const [path, setPath] = useState('')
  const [install, open] = useState(!!initial.id)
  const [pending, ask] = useState<{ edit: PluginEdit; label: string }>()
  const [invalid, fail] = useState(false)
  const { review, logs } = page
  const removes = (edit: PluginEdit) =>
    edit.kind === 'pluginCatalogRemove' || (edit.kind === 'pluginAction' && edit.action === 'remove')
  const button = (label: string, edit: PluginEdit, name = '') => (
    <button
      className={removes(edit) ? 'ui-btn small danger' : undefined}
      onClick={() => {
        if (!ToolChange.safeParse(edit).success) {
          fail(true)
          return
        }
        fail(false)
        ask({ edit, label: [label, name].filter(Boolean).join(' · ') })
      }}
    >
      {label}
    </button>
  )
  const back = (
    <button
      autoFocus
      onClick={() => {
        if (review) {
          void save({ kind: 'pluginCancel', token: review.token })
          return
        }
        ask(undefined)
        close()
      }}
    >
      {t('settings.quickCancel')}
    </button>
  )
  const submit = async (e: PluginEdit) => {
    await save(e)
    ask(undefined)
    if (e.kind === 'pluginDev') {
      search('')
      if (e.action === 'unload') setPath('')
    }
    if (e.kind === 'pluginInstall' || e.kind === 'pluginCatalogAdd') {
      open(false)
      setRef('')
      write('')
      search('')
    }
  }
  const draft = { page, source, choose, catalog, pick, ref, setRef, input, write, open, invalid, fail, button }
  const reviewDetails = () =>
    review && (
      <>
        <strong>
          {t('settings.pluginReview')} · {review.title}
        </strong>
        {review.stale && <p role="alert">{t('settings.pluginStale')}</p>}
        <div>{review.why}</div>
        <ul>
          {review.details.map((v, i) => (
            <li key={i}>
              <bdi>{v}</bdi>
            </li>
          ))}
        </ul>
        {review.development && <p>{t('settings.pluginDevPending')}</p>}
        <div>{t('settings.pluginTrust')}</div>
      </>
    )
  return (
    <div className="quick-editor plugin-panel">
      <fieldset disabled={busy}>
        {review ? (
          <>
            {reviewDetails()}
            <div className="cleanup-actions">
              {back}
              <button onClick={() => void submit({ kind: 'pluginApprove', token: review.token })}>
                {t('settings.pluginApprove')}
              </button>
            </div>
          </>
        ) : logs ? (
          <>
            <strong>{logs.name}</strong>
            <pre style={{ whiteSpace: 'pre-wrap' }}>{logs.lines.join('\n') || '—'}</pre>
            <div className="cleanup-actions">
              <button onClick={close}>{t('settings.quickBack')}</button>
            </div>
          </>
        ) : pending ? (
          <>
            <strong>{pending.label}</strong>
            <div>
              {pending.edit.kind === 'pluginDev' ||
              (pending.edit.kind === 'pluginAction' && pending.edit.action === 'unload')
                ? t(pending.edit.action === 'load' ? 'settings.pluginDevNotice' : 'settings.pluginDevDetach')
                : pending.edit.kind === 'pluginAction' && pending.edit.action === 'logs'
                  ? t('settings.pluginPrivate')
                  : t('settings.toolConfirm')}
            </div>
            <div className="cleanup-actions">
              {back}
              <button onClick={() => void submit(pending.edit)}>{t('settings.toolApply')}</button>
            </div>
          </>
        ) : install ? (
          <>
            <strong>{t('settings.pluginInstall')}</strong>
            <PluginInstall draft={draft} />
          </>
        ) : (
          <PluginCatalog {...{ host, query, search, path, setPath, save, refresh, local, draft }} />
        )}
      </fieldset>
    </div>
  )
}
