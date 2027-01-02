import { classifySqlRisk, type DbConnection, type DbResult } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { usePitter, type PitterStore, type Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Button, CloseButton, Frame } from '../worktree/Frame.js'
import { csv, remember } from './db-results.js'
import './connections.css'

type Props = { store: PitterStore; tab: Extract<Tab, { kind: 'db-query' }> }
const ident = (name: string) => '"' + name.replace(/"/g, '""') + '"'
const names = (result: DbResult) => result.rows.map((row) => row[0] ?? '')
const schemas = 'SELECT schema_name FROM information_schema.schemata ORDER BY schema_name'
const tables = (schema: string) =>
  "SELECT table_name FROM information_schema.tables WHERE table_schema = E'" +
  schema.replace(/\\/g, '\\\\').replace(/'/g, "''") +
  "' ORDER BY table_name"

export function DbPane({ store, tab }: Props) {
  const db = usePitter(store, (s) => s.databases.find((c) => c.id === tab.dbId))
  const { t } = useI18n()
  return db ? <Console key={db.revision} store={store} tab={tab} db={db} /> : <p>{t('db.missing')}</p>
}

function allowsWrite(text: string, confirmed: boolean, approved: boolean) {
  return confirmed || (approved && classifySqlRisk(text).level === 'low')
}

function Console({ store, tab, db }: Props & { db: DbConnection }) {
  const { t } = useI18n()
  const [sql, edit] = useState('SELECT 1;')
  const [history, setHistory] = useState<string[]>([])
  const [tree, setTree] = useState<string[]>([])
  const [expanded, expand] = useState<{ schema: string; tables: string[] }>()
  const [result, setResult] = useState<DbResult>()
  const [error, setError] = useState('')
  const [confirm, ask] = useState<string>()
  const [copied, copy] = useState(false)
  const approved = useRef(false)
  const running = useRef<{ id: string; controller: AbortController }>(undefined)
  const api = store.client.database
  const busy = tab.status === 'connecting'
  const cancel = () => {
    const id = running.current?.id
    running.current?.controller.abort()
    if (!id) return
    running.current = undefined
    store.queryStatus(tab.id, 'closed')
    void api.cancel(db.id, id).catch(store.notify)
  }
  useEffect(
    () => () => {
      const id = running.current?.id
      running.current?.controller.abort()
      if (id) void api.cancel(db.id, id).catch(store.notify)
      running.current = undefined
    },
    [store, tab.id, api, db.id],
  )

  async function run(text: string, kind: 'schemas' | 'tables' | 'query', schema?: string, confirmed = false) {
    if (running.current) return
    const write = !/^(select|show|explain)\b/i.test(text.trim())
    if (write && db.readOnly) {
      setError(t('db.readOnly'))
      return
    }
    if (write && !allowsWrite(text, confirmed, approved.current)) {
      ask(text)
      return
    }
    const id = crypto.randomUUID()
    const controller = new AbortController()
    running.current = { id, controller }
    setError('')
    store.queryStatus(tab.id, 'connecting')
    if (kind === 'query') {
      setResult(undefined)
      copy(false)
    }
    try {
      const data = await api.query(
        db.id,
        {
          id,
          sql: text,
          revision: db.revision,
          confirmed: write,
        },
        controller.signal,
      )
      if (running.current?.id !== id) return
      if (kind === 'schemas') setTree(names(data))
      else if (kind === 'tables' && schema !== undefined) expand({ schema, tables: names(data) })
      else {
        setResult(data)
        setHistory((prev) => remember(text, prev))
      }
      store.queryStatus(tab.id, 'open')
    } catch {
      if (running.current?.id === id) {
        store.queryStatus(tab.id, 'failed')
        setError(t('db.failed'))
      }
    } finally {
      if (running.current?.id === id) running.current = undefined
    }
  }
  return (
    <div className="db-pane">
      <aside>
        <button disabled={busy} onClick={() => void run(schemas, 'schemas')}>
          {t('db.schemas')}
        </button>
        {tree.map((schema) => (
          <div key={schema}>
            <button
              disabled={busy}
              aria-expanded={schema === expanded?.schema}
              onClick={() =>
                schema === expanded?.schema ? expand(undefined) : void run(tables(schema), 'tables', schema)
              }
            >
              {schema}
            </button>
            {expanded?.schema === schema &&
              expanded.tables.map((name) => (
                <button
                  className="db-table"
                  key={name}
                  onClick={() => edit('SELECT * FROM ' + ident(schema) + '.' + ident(name) + ' LIMIT 200;')}
                >
                  {name}
                </button>
              ))}
          </div>
        ))}
      </aside>
      <section>
        <header>
          {db.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
          <strong>
            {db.name} · {db.database}
          </strong>
          {db.readOnly && <span>{t('db.readOnly')}</span>}
          <select value="" aria-label={t('db.history')} onChange={(e) => edit(e.target.value)}>
            <option disabled value="">
              {t('db.history')}
            </option>
            {history.map((q) => (
              <option key={q} value={q}>
                {q.slice(0, 80)}
              </option>
            ))}
          </select>
        </header>
        <textarea
          aria-label="SQL"
          value={sql}
          spellCheck={false}
          maxLength={65536}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !confirm) {
              e.preventDefault()
              void run(sql, 'query')
            }
          }}
        />
        <header>
          <button className="db-run" disabled={busy || !sql.trim()} onClick={() => void run(sql, 'query')}>
            {t('db.run')}
          </button>
          <button disabled={!busy} onClick={cancel}>
            {t('add.cancel')}
          </button>
          {result && (
            <>
              <span>
                {t('db.count', { n: result.columns.length ? result.rows.length : result.affected })} ·{' '}
                {result.elapsedMs} ms
              </span>
              {!!result.truncated && <span>{t('db.truncated', { n: result.truncated })}</span>}
              <button
                onClick={() =>
                  void navigator.clipboard
                    .writeText(csv(result))
                    .then(() => copy(true))
                    .catch(store.notify)
                }
              >
                {copied ? t('db.copied') : t('db.copy')}
              </button>
            </>
          )}
        </header>
        {error && (
          <p className="cn-error" role="alert">
            {error}
          </p>
        )}
        {result && <ResultGrid result={result} />}
      </section>
      {confirm && (
        <WriteConfirmation
          db={db}
          confirm={confirm}
          close={() => ask(undefined)}
          execute={() => {
            if (classifySqlRisk(confirm).level === 'low') approved.current = true
            ask(undefined)
            void run(confirm, 'query', undefined, true)
          }}
        />
      )}
    </div>
  )
}

function ResultGrid({ result }: { result: DbResult }) {
  const { t } = useI18n()
  const [limit, more] = useState(50)
  return (
    <div className="db-grid">
      <table>
        <thead>
          <tr>
            {result.columns.map((col, i) => (
              <th key={i}>{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.slice(0, limit).map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{v ?? <em>NULL</em>}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {limit < result.rows.length && (
        <button className="cn-create" onClick={() => more((n) => n + 50)}>
          {t('db.more')}
        </button>
      )}
    </div>
  )
}

function WriteConfirmation({
  db,
  confirm,
  close,
  execute,
}: {
  db: DbConnection
  confirm: string
  close(): void
  execute(): void
}) {
  const { t } = useI18n()
  const { level, missingWhere } = classifySqlRisk(confirm)
  const high = level === 'high'
  return (
    <Frame
      phone={false}
      title={level === 'low' ? t('db.confirm') : t('db.confirmOnce')}
      onClose={() => close()}
      footer={
        <>
          <CloseButton phone={false} autoFocus onClose={() => close()} />
          <Button
            phone={false}
            kind="danger"
            onClick={() => {
              execute()
            }}
          >
            {high ? t('db.deleteData') : t('db.run')}
          </Button>
        </>
      }
    >
      <strong>
        {db.name} · {db.user}@{db.host}:{db.port}/{db.database}
      </strong>
      {high && (
        <p role="alert">
          <strong className="db-risk">{t('db.highRisk')}</strong> {t('db.destructive')}
        </p>
      )}
      {level === 'moderate' && (
        <p>
          <strong>{t('db.reviewChange')}</strong>
        </p>
      )}
      {missingWhere && <p role="alert">{t('db.allRows')}</p>}
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{confirm}</pre>
    </Frame>
  )
}
