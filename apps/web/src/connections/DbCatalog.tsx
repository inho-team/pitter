import type { DbObject, DbObjectKind } from '@pitter/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { DbCatalogDetails, type CatalogActions } from './DbCatalogDetails.js'
import {
  catalogKinds,
  catalogPageSize,
  type CatalogObjects,
  type CatalogTarget,
  type DbCatalog as Catalog,
} from './db-catalog.js'

type Props = {
  catalog: Catalog
  version: number
  refresh: () => void
} & Pick<CatalogActions, 'insert' | 'preview'>
type Browsing = {
  catalog: Catalog
  selected?: DbObject
  select: (object: DbObject | undefined) => void
  actions: CatalogActions
}

const badges = { table: 'T', view: 'V', materialized: 'M', function: 'F' } satisfies Record<DbObjectKind, string>
const objectKey = ({ kind, oid }: DbObject) => kind + ':' + oid

export function DbCatalog({ catalog, version, refresh, insert, preview }: Props) {
  const { t } = useI18n()
  const [browsing, browse] = useState(false)
  const [expanded, expand] = useState<string>()
  const [selected, select] = useState<DbObject>()
  const [reference, follow] = useState<CatalogTarget>()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<DbObjectKind | ''>('')
  const [system, setSystem] = useState(false)
  const [comments, setComments] = useState(false)
  const q = query.trim()
  const [settled, setSettled] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSettled(q), 250)
    return () => clearTimeout(timer)
  }, [q])
  const searching = q !== '' || kind !== ''
  const view = { catalog, selected, select, actions: { insert, preview, follow } }

  return (
    <aside className="db-catalog" aria-label={t('db.catalog.label')}>
      <div className="db-catalog-controls">
        <input
          type="search"
          aria-label={t('db.catalog.search')}
          placeholder={t('db.catalog.search')}
          maxLength={200}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            follow(undefined)
          }}
        />
        <select
          aria-label={t('db.catalog.type')}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as DbObjectKind | '')
            follow(undefined)
          }}
        >
          <option value="">{t('db.catalog.allTypes')}</option>
          {catalogKinds.map((value) => (
            <option key={value} value={value}>
              {t(`db.catalog.${value}`)}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={comments}
            onChange={(event) => {
              setComments(event.target.checked)
              follow(undefined)
            }}
          />
          {t('db.catalog.comments')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={system}
            onChange={(event) => {
              setSystem(event.target.checked)
              follow(undefined)
            }}
          />
          {t('db.catalog.system')}
        </label>
        <button
          type="button"
          onClick={() => {
            browse(true)
            refresh()
          }}
        >
          {t('db.catalog.refresh')}
        </button>
      </div>
      <div hidden={!!reference}>
        {searching && q !== settled && <p role="status">{t('db.catalog.loading')}</p>}
        {searching && q === settled && (
          <ObjectList
            key={JSON.stringify([version, q, kind, comments, system])}
            {...view}
            q={q}
            kind={kind}
            comments={comments}
            system={system}
          />
        )}
        {!searching &&
          (browsing ? (
            <SchemaList
              key={JSON.stringify([version, system])}
              {...view}
              expanded={expanded}
              expand={expand}
              system={system}
            />
          ) : (
            <button type="button" onClick={() => browse(true)}>
              {t('db.schemas')}
            </button>
          ))}
      </div>
      {reference && (
        <>
          <button type="button" onClick={() => follow(undefined)}>
            {t('db.catalog.back')}
          </button>
          <strong>
            {reference.schema}.{reference.name}
          </strong>
          <DbCatalogDetails
            key={JSON.stringify([version, reference.schema, reference.name])}
            catalog={catalog}
            target={reference}
            actions={view.actions}
          />
        </>
      )}
    </aside>
  )
}

function SchemaList({
  expanded,
  expand,
  system,
  ...view
}: Browsing & { expanded?: string; expand: (schema: string | undefined) => void; system: boolean }) {
  const { t } = useI18n()
  const { catalog } = view
  const read = useCallback(
    async (offset: number, signal: AbortSignal) => {
      const { schemas, more } = await catalog.schemas({ system, offset }, signal)
      return { rows: schemas, more }
    },
    [catalog, system],
  )
  return (
    <PagedList
      read={read}
      empty={t('db.catalog.noSchemas')}
      paginate
      renderRow={(schema) => (
        <li key={schema}>
          <button
            type="button"
            aria-expanded={expanded === schema}
            onClick={() => expand(expanded === schema ? undefined : schema)}
          >
            {schema}
          </button>
          {expanded === schema && <ObjectList {...view} schema={schema} system={system} />}
        </li>
      )}
    />
  )
}

function ObjectList({
  q,
  schema,
  kind,
  comments,
  system,
  ...view
}: Browsing & { q?: string; schema?: string; kind?: DbObjectKind | ''; comments?: boolean; system: boolean }) {
  const { t } = useI18n()
  const { catalog, selected, select, actions } = view
  const read = useCallback(
    async (offset: number, signal: AbortSignal) => {
      const filters: CatalogObjects = { q, schema, types: kind ? [kind] : undefined, comments, system, offset }
      const { objects, more } = await catalog.objects(filters, signal)
      return { rows: objects, more }
    },
    [catalog, q, schema, kind, comments, system],
  )
  return (
    <PagedList
      read={read}
      empty={t(schema === undefined ? 'db.catalog.noMatches' : 'db.catalog.emptySchema')}
      paginate={schema !== undefined}
      renderRow={(object) => {
        const id = objectKey(object)
        const open = !!selected && objectKey(selected) === id
        const name = (schema === undefined ? object.schema + '.' : '') + object.name
        return (
          <li key={id}>
            <button type="button" aria-expanded={open} onClick={() => select(open ? undefined : object)}>
              <span className="db-catalog-badge" role="img" aria-label={t(`db.catalog.${object.kind}`)}>
                {badges[object.kind]}
              </span>
              {name}
              {object.arguments !== null ? '(' + object.arguments + ')' : ''}
            </button>
            {q && !open && object.comment && <small className="db-catalog-comment">{object.comment}</small>}
            {open && <DbCatalogDetails catalog={catalog} target={object} actions={actions} />}
          </li>
        )
      }}
    />
  )
}

type Page<T> = { rows: T[]; more: boolean }

function PagedList<T>({
  read,
  empty,
  paginate,
  renderRow,
}: {
  read: (offset: number, signal: AbortSignal) => Promise<Page<T>>
  empty: string
  paginate: boolean
  renderRow: (row: T) => ReactNode
}) {
  const { t } = useI18n()
  const [page, setPage] = useState<Page<T>>({ rows: [], more: false })
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [request, requestPage] = useState({ offset: 0 })
  useEffect(() => {
    const controller = new AbortController()
    void read(request.offset, controller.signal).then(
      ({ rows, more }) => {
        if (controller.signal.aborted) return
        setPage((old) => ({ rows: [...old.rows.slice(0, request.offset), ...rows], more }))
        setStatus('ready')
      },
      () => {
        if (!controller.signal.aborted) setStatus('failed')
      },
    )
    return () => controller.abort()
  }, [read, request])
  function load(offset: number) {
    setStatus('loading')
    requestPage({ offset })
  }
  return (
    <>
      {page.rows.length > 0 && <ul className="db-catalog-list">{page.rows.map(renderRow)}</ul>}
      {status === 'loading' && <p role="status">{t('db.catalog.loading')}</p>}
      {status === 'failed' && (
        <>
          <p role="alert">{t('db.catalog.failed')}</p>
          <button type="button" onClick={() => load(request.offset)}>
            {t('db.catalog.retry')}
          </button>
        </>
      )}
      {status === 'ready' && page.rows.length === 0 && <p>{empty}</p>}
      {status === 'ready' &&
        page.more &&
        (paginate ? (
          <button type="button" onClick={() => load(page.rows.length)}>
            {t('db.more')}
          </button>
        ) : (
          <p>{t('db.catalog.searchLimit', { n: catalogPageSize })}</p>
        ))}
    </>
  )
}
