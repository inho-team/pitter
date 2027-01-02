import { classifySqlRisk, type DbConnection, type DbObject, type DbResult } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { usePitter, type PitterStore, type Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Button, CloseButton, Frame } from '../worktree/Frame.js'
import { csv, remember } from './db-results.js'
import { DbCatalog } from './DbCatalog.js'
import { createDbCatalog } from './db-catalog.js'
import { SqlEditor } from './SqlEditor.js'
import './connections.css'

type Props = { store: PitterStore; tab: Extract<Tab, { kind: 'db-query' }> }
const ident = (name: string) => '"' + name.replace(/"/g, '""') + '"'

export function DbPane({ store, tab }: Props) {
  const db = usePitter(store, (s) => s.databases.find((c) => c.id === tab.dbId))
  const { t } = useI18n()
  return db ? (
    <Console key={tab.id + ':' + db.id + ':' + db.revision} store={store} tab={tab} db={db} />
  ) : (
    <p>{t('db.missing')}</p>
  )
}

function allowsWrite(text: string, confirmed: boolean, approved: boolean) {
  return confirmed || (approved && classifySqlRisk(text).level === 'low')
}

function Console({ store, tab, db }: Props & { db: DbConnection }) {
  const { t } = useI18n()
  const [sql, edit] = useState('SELECT 1;')
  const [history, setHistory] = useState<string[]>([])
  const [result, setResult] = useState<DbResult>()
  const [error, setError] = useState('')
  const [confirm, ask] = useState<string>()
  const [copied, copy] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const approved = useRef(false)
  const running = useRef<{ id: string; controller: AbortController }>(undefined)
  const api = store.client.database
  const [{ catalog, version }, setCatalog] = useState(() => ({
    catalog: createDbCatalog(api, db.id, db.revision),
    version: 0,
  }))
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

  function insertColumn(name: string) {
    const input = editor.current
    if (!input) return
    const quoted = ident(name)
    const { selectionStart, selectionEnd } = input
    if (sql.length - (selectionEnd - selectionStart) + quoted.length > input.maxLength) return
    input.setRangeText(quoted, selectionStart, selectionEnd, 'end')
    edit(input.value)
    input.focus()
  }

  function previewRows(object: DbObject) {
    edit('SELECT * FROM ' + ident(object.schema) + '.' + ident(object.name) + ' LIMIT 200;')
    editor.current?.focus()
  }

  async function run(text: string, confirmed = false) {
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
    setResult(undefined)
    copy(false)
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
      setResult(data)
      setHistory((prev) => remember(text, prev))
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
      <DbCatalog
        catalog={catalog}
        version={version}
        insert={insertColumn}
        preview={previewRows}
        refresh={() => setCatalog({ catalog: createDbCatalog(api, db.id, db.revision), version: version + 1 })}
      />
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
        <SqlEditor
          key={version}
          editor={editor}
          catalog={catalog}
          sql={sql}
          edit={edit}
          run={() => {
            if (!confirm) void run(sql)
          }}
        />
        <header>
          <button className="db-run" disabled={busy || !sql.trim()} onClick={() => void run(sql)}>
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
            void run(confirm, true)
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
