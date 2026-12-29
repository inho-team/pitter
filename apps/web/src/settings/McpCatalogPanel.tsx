import { englishLine, toolLabels } from './tool-labels.js'
import { Select } from '../theme/pick.js'
import {
  mcpCatalog,
  mcpCategories,
  mcpCatalogUrl,
  type CatalogEntry,
  type McpCategory,
} from '@pitter/core-runtime/mcp-catalog'
import { McpOperation, type ToolData } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
type Page = Extract<ToolData, { page: 'mcp' }>
type Item = Page['items'][number]
type Filter = 'all' | 'mine' | McpCategory
const groups = mcpCategories.filter((c) => mcpCatalog.some((e) => e.category === c))
const ordered = groups.flatMap((c) => mcpCatalog.filter((e) => e.category === c))
export function McpCatalogPanel({
  page,
  client,
  id,
  close,
}: {
  page: Page
  client: PitterClient['settings']
  id: string
  close: (page?: Page, focus?: Item, custom?: boolean) => void
}) {
  const { t } = useI18n()
  const [filter, select] = useState<Filter>('all')
  const [query, search] = useState('')
  const [entry, choose] = useState<CatalogEntry>()
  const [name, rename] = useState('')
  const [site, region] = useState('')
  const [credential, token] = useState('')
  const [workspace, pick] = useState('')
  const [scope, load] = useState<Page['catalogProjects']>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    if (!entry) return
    let live = true
    client.changeTool(id, { kind: 'mcpManage', action: { op: 'catalog' } }).then(
      (next) => {
        if (live) load(next.page === 'mcp' ? (next.catalogProjects ?? null) : null)
      },
      () => {
        if (live) load(null)
      },
    )
    return () => {
      live = false
    }
  }, [client, id, entry])
  const { line, place } = toolLabels(t)
  const url = entry ? mcpCatalogUrl(entry, site) : null
  const conflict = page.items.some((i) => i.name === name.trim())
  async function add() {
    if (!entry || busy || !url || conflict) return
    const parsed = McpOperation.safeParse({
      op: 'catalogAdd',
      name: name.trim(),
      entry: entry.id,
      site: site || undefined,
      credential: entry.token ? credential : undefined,
      workspace: workspace || undefined,
    })
    if (!parsed.success) {
      fail(t('settings.mcpInvalid'))
      return
    }
    wait(true)
    fail('')
    try {
      const next = await client.changeTool(id, { kind: 'mcpManage', action: parsed.data })
      if (next.page !== 'mcp') throw new Error('page')
      close(
        next,
        next.items.find((i) => i.name === name.trim()),
      )
    } catch {
      fail(t('settings.mcpError'))
    } finally {
      token('')
      wait(false)
    }
  }
  const v = entry?.variable
  const serverLocation = () => (
    <>
      {v &&
        ('choices' in v ? (
          <label>
            {t('settings.mcpSite')}
            <Select
              compact
              aria-label={t('settings.mcpSite')}
              value={site || v.default}
              onChange={(v) => region(v)}
              options={v.choices.map((c) => ({
                value: c.value,
                label: `${c.name} · ${place(c.place)}`,
              }))}
            />
          </label>
        ) : (
          <>
            <label>
              {t('settings.mcpGitlab')}
              <input
                autoComplete="off"
                spellCheck={false}
                value={site}
                placeholder={v.placeholder}
                onChange={(e) => region(e.target.value)}
              />
            </label>
            <small>{t('settings.mcpGitlabHint')}</small>
          </>
        ))}
    </>
  )
  if (entry)
    return (
      <section className="quick-editor mcp-manager">
        <fieldset disabled={busy}>
          <strong>{entry.name}</strong>
          <div>{line(entry)}</div>
          <label>
            {t('settings.mcpName')}
            <input value={name} maxLength={64} onChange={(e) => rename(e.target.value)} />
          </label>
          {conflict && <div role="alert">{t('settings.mcpConflict')}</div>}
          {serverLocation()}
          {entry.token && (
            <>
              <label>
                {t('settings.mcpToken')}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={credential}
                  onChange={(e) => token(e.target.value)}
                />
              </label>
              <small>{t('settings.mcpTokenHint')}</small>
            </>
          )}
          {entry.signIn === 'browser' && <small>{t('settings.mcpAfter')}</small>}
          {url ? (
            <div>
              {t('settings.mcpDestination')} · <bdi>{url}</bdi>
            </div>
          ) : (
            <div role="alert">{t('settings.mcpBadHost')}</div>
          )}
          <label>
            {t('settings.mcpScope')}
            <Select
              compact
              aria-label={t('settings.mcpScope')}
              disabled={scope === undefined}
              value={workspace}
              onChange={(v) => pick(v)}
              options={[
                { value: '', label: t('settings.mcpAll') },
                ...(scope?.map((p) => ({ value: p.id, label: p.name })) ?? []),
              ]}
            />
          </label>
          {scope === null && <small>{t('settings.mcpMissing')}</small>}
          {error && <div role="alert">{error}</div>}
          <div className="cleanup-actions">
            <button
              onClick={() => {
                choose(undefined)
                token('')
                fail('')
              }}
            >
              {t('settings.quickBack')}
            </button>
            <button
              disabled={
                !url || conflict || !name.trim() || scope === undefined || (!!entry.token && !credential.trim())
              }
              onClick={() => void add()}
            >
              {t('settings.mcpCreate')}
            </button>
          </div>
        </fieldset>
      </section>
    )
  return (
    <CatalogBrowser
      {...{ page, close, filter, select, query, search }}
      onChoose={(e) => {
        load(undefined)
        rename(e.id)
        region('')
        pick('')
        choose(e)
      }}
    />
  )
}

function CatalogBrowser({
  page,
  close,
  filter,
  select,
  query,
  search,
  onChoose,
}: {
  page: Page
  close: (page?: Page, focus?: Item, custom?: boolean) => void
  filter: Filter
  select: (value: Filter) => void
  query: string
  search: (value: string) => void
  onChoose: (e: CatalogEntry) => void
}) {
  const { t } = useI18n()
  const { line } = toolLabels(t)
  const labels = {
    all: t('settings.mcpEvery'),
    mine: t('settings.mcpInstalled'),
    coding: t('settings.mcpCoding'),
    monitoring: t('settings.mcpMonitoring'),
    chat: t('settings.mcpChat'),
    docs: t('settings.mcpDocs'),
    more: t('settings.mcpMore'),
  }
  const filters: Filter[] = ['all', ...groups, 'mine']
  const q = query.trim().toLowerCase()
  const matches = ordered.filter(
    (e) =>
      (filter === 'all' || filter === e.category) &&
      [e.name, englishLine(e), line(e), e.id, e.url].join(' ').toLowerCase().includes(q),
  )
  const mine = page.items.filter((i) => i.name.toLowerCase().includes(q))
  return (
    <section className="quick-editor mcp-manager">
      <fieldset>
        <div className="cleanup-actions">
          <button onClick={() => close()}>{t('settings.quickBack')}</button>
          <strong>{t('settings.mcpCatalog')}</strong>
          <button onClick={() => close(undefined, undefined, true)}>{t('settings.mcpCustom')}</button>
        </div>
        <input
          type="search"
          aria-label={t('settings.mcpBrowse')}
          placeholder={t('settings.mcpBrowse')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="cleanup-actions mcp-filters">
          {filters.map((c) => (
            <button key={c} aria-pressed={filter === c} onClick={() => select(c)}>
              {labels[c]}
            </button>
          ))}
        </div>
        {!(filter === 'mine' ? mine : matches).length && <p>{t('settings.mcpNoResults')}</p>}
        <div className="prefs-list mcp-entries">
          {filter === 'mine'
            ? mine.map((i) => (
                <div className="quick-row" key={i.id}>
                  <div>
                    <strong>{i.name}</strong>
                  </div>
                  <button onClick={() => close(undefined, i)}>{t('settings.mcpManage')}</button>
                </div>
              ))
            : matches.map((e) => {
                const existing = page.items.find((i) => i.catalogId === e.id || i.name === e.id)
                return (
                  <div className="quick-row" key={e.id}>
                    <div>
                      <strong>{e.name}</strong>
                      <small>{line(e)}</small>
                    </div>
                    <button
                      aria-label={e.name + ' · ' + t(existing ? 'settings.mcpManage' : 'settings.mcpChoose')}
                      onClick={() => {
                        if (existing) {
                          close(undefined, existing)
                          return
                        }
                        onChoose(e)
                      }}
                    >
                      {t(existing ? 'settings.mcpManage' : 'settings.mcpChoose')}
                    </button>
                  </div>
                )
              })}
        </div>
      </fieldset>
    </section>
  )
}
