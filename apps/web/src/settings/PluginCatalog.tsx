import { Select } from '../theme/pick.js'
import { SuggestionSettings } from './PluginSuggestions.js'
import { PluginCatalogBrowser } from './PluginCatalogBrowser.js'
import type { PluginPage, PluginEdit } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'

type PluginDraft = {
  page: PluginPage
  source: string
  choose: (v: string) => void
  catalog: string
  pick: (v: string) => void
  ref: string
  setRef: (v: string) => void
  input: string
  write: (v: string) => void
  open: (v: boolean) => void
  invalid: boolean
  fail: (v: boolean) => void
  button: (label: string, edit: PluginEdit, name?: string) => ReactNode
}
export function PluginInstall({ draft }: { draft: PluginDraft }) {
  const { t } = useI18n()
  const { page, source, choose, catalog, pick, ref, setRef, input, write, open, invalid, fail, button } = draft
  const formSource =
    source === 'git'
      ? { kind: 'git' as const, input }
      : source === 'local-path'
        ? { kind: 'local-path' as const, path: input }
        : { kind: 'catalog' as const, pluginKey: input, catalog: catalog || undefined }
  return (
    <>
      <label>
        {t('settings.pluginSource')}
        <Select
          compact
          aria-label={t('settings.pluginSource')}
          value={source}
          onChange={(v) => {
            choose(v)
            setRef('')
            write('')
            fail(false)
          }}
          options={[
            { value: 'catalog', label: t('settings.pluginCatalog') },
            { value: 'git', label: t('settings.pluginGit') },
            { value: 'local-path', label: t('settings.pluginFolder') },
            { value: 'add', label: t('settings.pluginAdd') },
          ]}
        />
      </label>
      {source === 'catalog' && (
        <label>
          {t('settings.pluginCatalog')}
          <Select
            compact
            aria-label={t('settings.pluginCatalog')}
            value={catalog}
            onChange={(v) => pick(v)}
            options={[
              { value: '', label: t('settings.pluginDefault') },
              ...page.catalogs.map((c) => ({ value: c.id, label: `${c.name ?? c.url} · ${c.ref}` })),
            ]}
          />
        </label>
      )}
      <label>
        {t(
          source === 'catalog'
            ? 'settings.pluginKey'
            : source === 'local-path'
              ? 'settings.pluginFolder'
              : 'settings.pluginGit',
        )}
        <input
          autoFocus
          autoComplete="off"
          value={input}
          placeholder={
            source === 'catalog' ? 'publisher.id' : source === 'local-path' ? '/path/to/plugin' : 'owner/repo'
          }
          onChange={(e) => {
            write(e.target.value)
            fail(false)
          }}
        />
      </label>
      {source === 'add' && (
        <label>
          {t('settings.pluginBranch')}
          <input
            autoComplete="off"
            value={ref}
            placeholder="main"
            onChange={(e) => {
              setRef(e.target.value)
              fail(false)
            }}
          />
        </label>
      )}
      {invalid && <div role="alert">{t('settings.pluginInvalid')}</div>}
      <div className="cleanup-actions">
        <button
          onClick={() => {
            open(false)
            fail(false)
            write('')
          }}
        >
          {t('settings.quickCancel')}
        </button>
        {source === 'add'
          ? button(
              t('settings.pluginAdd'),
              { kind: 'pluginCatalogAdd', input, ...(ref.trim() ? { ref: ref.trim() } : {}) },
              [input, ref.trim()].filter(Boolean).join(' · '),
            )
          : button(
              t('settings.pluginInstall'),
              { kind: 'pluginInstall', source: formSource },
              [input, source === 'catalog' && catalog].filter(Boolean).join(' · '),
            )}
      </div>
    </>
  )
}

export function PluginCatalog({
  host,
  query,
  search,
  path,
  setPath,
  save,
  refresh,
  local,
  draft,
}: {
  host: string
  query: string
  search: (v: string) => void
  path: string
  setPath: (v: string) => void
  save: (e: PluginEdit) => Promise<void>
  refresh: ReactNode
  local: (s: string) => string
  draft: PluginDraft
}) {
  const { t } = useI18n()
  const { page, choose, pick, write, open, invalid, fail, button } = draft
  const rows = page.items.filter((i) =>
    [i.name, i.id, i.publisher, i.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const catalogControls = () => (
    <>
      {page.enabled && <SuggestionSettings host={host} />}
      <div className="cleanup-actions">
        <input
          type="search"
          value={query}
          placeholder={t('settings.toolSearch')}
          aria-label={t('settings.toolSearch')}
          onChange={(e) => search(e.target.value)}
        />
        {page.enabled && (
          <>
            <button
              className="ui-btn small primary"
              onClick={() => {
                fail(false)
                choose('catalog')
                write('')
                pick('')
                open(true)
              }}
            >
              {t('settings.pluginInstall')}
            </button>
            <button onClick={() => void save({ kind: 'pluginRefresh' })}>{t('settings.pluginScan')}</button>
          </>
        )}
      </div>
      {page.enabled && (
        <details className="ui-more" data-setting="pluginDev">
          <summary>{t('settings.pluginDev')}</summary>
          <p>{t('settings.pluginDevNotice')}</p>
          <label>
            {t('settings.pluginDevPath')}
            <input
              value={path}
              autoComplete="off"
              spellCheck={false}
              placeholder="/path/to/plugin"
              onChange={(e) => {
                setPath(e.target.value)
                fail(false)
              }}
            />
          </label>
          {invalid && <div role="alert">{t('settings.pluginDevInvalid')}</div>}
          <div className="cleanup-actions">
            {button(t('settings.pluginDevLoad'), { kind: 'pluginDev', action: 'load', path }, path)}
            {button(t('settings.pluginDevUnload'), { kind: 'pluginDev', action: 'unload', path }, path)}
          </div>
          <small>{t('settings.pluginDevDetach')}</small>
        </details>
      )}
      {page.result && (
        <div role="status">
          {t(
            page.result === 'updated'
              ? 'settings.pluginUpdated'
              : page.result === 'pinned'
                ? 'settings.pluginPinned'
                : 'settings.pluginCurrent',
          )}
        </div>
      )}
    </>
  )
  return (
    <>
      <div className="cleanup-actions">
        <strong>{t('settings.pluginSystem')}</strong>
        {page.enabled !== null ? (
          button(t(page.enabled ? 'settings.pluginOff' : 'settings.pluginOn'), {
            kind: 'pluginSystem',
            enabled: !page.enabled,
          })
        ) : (
          <small>{t('settings.toolLocked')}</small>
        )}
        {refresh}
      </div>
      {page.enabled !== false && (
        <>
          {catalogControls()}
          {!rows.length && <p>{t(page.items.length ? 'settings.autoNoMatch' : 'settings.toolEmpty')}</p>}
          <div className="prefs-list">
            {rows.map((i) => {
              const target = { id: i.id, version: i.version }
              const name = [i.name, i.id, i.version].join(' · ')
              const act = (action: Extract<PluginEdit, { kind: 'pluginAction' }>['action'], label: string) =>
                button(label, { kind: 'pluginAction', action, ...target }, name)
              return (
                <div key={i.id} className="quick-row tool-row">
                  <div>
                    <strong>
                      {i.name} · {local(i.status)}
                    </strong>
                    <small>
                      {[i.id, i.publisher, i.version, i.official ? t('settings.pluginOfficial') : i.source, i.execution]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    {i.development && (
                      <small>
                        {t('settings.pluginDev')}
                        {i.changes !== undefined ? ' · ' + t('settings.pluginDevChanges', { n: i.changes }) : ''}
                      </small>
                    )}
                    {i.description && <small>{i.description}</small>}
                    {i.rights.map((r, k) => (
                      <small key={k}>{r}</small>
                    ))}
                  </div>
                  <div className="cleanup-actions">
                    {i.reviewable ? (
                      <>
                        {act('review', t('settings.pluginReview'))}
                        {act('decline', t('settings.pluginDecline'))}
                      </>
                    ) : i.locked ? (
                      <small>{t('settings.toolLocked')}</small>
                    ) : (
                      button(
                        t(i.status === 'disabled' ? 'settings.toolEnable' : 'settings.toolDisable'),
                        { kind: 'plugin', ...target, enabled: i.status === 'disabled' },
                        name,
                      )
                    )}
                    {i.updatable && act('update', t('settings.pluginUpdate'))}
                    {i.restartable && act('restart', t('settings.pluginRestart'))}
                    {act('logs', t('settings.pluginLogs'))}
                    {i.unloadable && act('unload', t('settings.pluginDevUnload'))}
                    {i.removable && act('remove', t('settings.quickDelete'))}
                  </div>
                </div>
              )
            })}
          </div>
          <CatalogSources draft={draft} />
        </>
      )}
    </>
  )
}

function CatalogSources({ draft }: { draft: PluginDraft }) {
  const { t } = useI18n()
  const { page, pick, choose, write, fail, open, button, setRef } = draft
  return (
    <>
      {page.enabled && (
        <>
          <div className="prefs-title">
            <h3 className="settings-caption">{t('settings.pluginCatalog')}</h3>
          </div>
          <div className="prefs-list">
            {page.catalogs.map((c) => (
              <div key={JSON.stringify([c.id, c.ref, c.url])} className="quick-row tool-row">
                <div>
                  <strong>{c.name ?? c.id}</strong>
                  <small>
                    {[
                      c.url,
                      c.ref,
                      c.owner,
                      c.official && t('settings.pluginOfficial'),
                      c.stale && t('settings.pluginOld'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                  <PluginCatalogBrowser
                    refresh={button(
                      t('settings.pluginSync'),
                      { kind: 'pluginCatalogAdd', input: c.url, ref: c.ref },
                      c.url + ' · ' + c.ref,
                    )}
                    catalog={c}
                    items={page.items}
                    onSelect={(id) => {
                      pick(c.id)
                      choose('catalog')
                      write(id)
                      fail(false)
                      open(true)
                    }}
                  />
                </div>
                {!c.official && (
                  <div className="cleanup-actions">
                    {button(t('settings.quickDelete'), { kind: 'pluginCatalogRemove', id: c.id }, c.url)}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="cleanup-actions">
            <button
              onClick={() => {
                write('')
                setRef('')
                choose('add')
                open(true)
              }}
            >
              {t('settings.pluginAdd')}
            </button>
          </div>
        </>
      )}
    </>
  )
}
