import type { DbColumn, DbForeignKey, DbObject, DbObjectDetail } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import type { CatalogTarget, DbCatalog } from './db-catalog.js'

export type CatalogActions = {
  insert: (column: string) => void
  preview: (object: DbObject) => void
  follow: (target: CatalogTarget) => void
}

export function DbCatalogDetails({
  catalog,
  target,
  actions,
}: {
  catalog: DbCatalog
  target: CatalogTarget
  actions: CatalogActions
}) {
  const { t } = useI18n()
  const [detail, setDetail] = useState<DbObjectDetail>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const request = new AbortController()
    void catalog.detail(target, request.signal).then(
      (value) => {
        if (!request.signal.aborted) setDetail(value)
      },
      () => {
        if (!request.signal.aborted) setFailed(true)
      },
    )
    return () => request.abort()
  }, [catalog, target])

  if (failed) return <p role="alert">{t('db.catalog.detailsFailed')}</p>
  if (!detail) return <p role="status">{t('db.catalog.loading')}</p>
  return <ObjectDetails detail={detail} actions={actions} />
}

function ObjectDetails({ detail, actions }: { detail: DbObjectDetail; actions: CatalogActions }) {
  const { t, lang } = useI18n()
  const { object, columns, foreignKeys, indexes, estimatedRows, ddl } = detail
  return (
    <div className="db-catalog-details">
      {object.comment && <p>{object.comment}</p>}
      {estimatedRows !== null && <p>{t('db.catalog.estimate', { n: estimatedRows.toLocaleString(lang) })}</p>}
      {object.kind !== 'function' && (
        <button type="button" onClick={() => actions.preview(object)}>
          {t('db.catalog.preview')}
        </button>
      )}
      {columns.length > 0 && (
        <div>
          <strong>{t('db.catalog.columns')}</strong>
          <ul>
            {columns.map((column) => (
              <Column key={column.name} column={column} insert={actions.insert} />
            ))}
          </ul>
        </div>
      )}
      {foreignKeys.length > 0 && (
        <div>
          <strong>{t('db.catalog.foreignKeys')}</strong>
          <ul>
            {foreignKeys.map((key) => (
              <ForeignKey key={key.name} constraint={key} follow={actions.follow} />
            ))}
          </ul>
        </div>
      )}
      {indexes.length > 0 && (
        <div>
          <strong>{t('db.catalog.indexes')}</strong>
          {indexes.map((index) => (
            <details key={index.name}>
              <summary>{index.name}</summary>
              <pre>{index.definition}</pre>
            </details>
          ))}
        </div>
      )}
      {ddl && (
        <details>
          <summary>{t('db.catalog.definition')}</summary>
          <pre>{ddl}</pre>
        </details>
      )}
    </div>
  )
}

function Column({ column, insert }: { column: DbColumn; insert: CatalogActions['insert'] }) {
  const { t } = useI18n()
  const { name, type, nullable, primary, defaultValue, comment } = column
  return (
    <li>
      <button type="button" aria-label={t('db.catalog.insertColumn', { name })} onClick={() => insert(name)}>
        {name}
      </button>
      <small>
        <code>{type}</code> · {t(nullable ? 'db.catalog.nullable' : 'db.catalog.required')}
        {primary && <> · {t('db.catalog.primary')}</>}
      </small>
      {defaultValue !== null && <small>{t('db.catalog.default', { value: defaultValue })}</small>}
      {comment && <small>{comment}</small>}
    </li>
  )
}

function ForeignKey({ constraint, follow }: { constraint: DbForeignKey; follow: CatalogActions['follow'] }) {
  const { name, columns, schema, table, references } = constraint
  return (
    <li>
      <small>{name}</small>
      <small>{columns.join(', ')}</small>
      <button type="button" onClick={() => follow({ schema, name: table, kind: 'table' })}>
        {schema}.{table}
      </button>
      <small>{references.join(', ')}</small>
    </li>
  )
}
