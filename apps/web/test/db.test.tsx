import type { DbConnectionCreate, DbObject, DbObjectDetail, DbObjectPage, DbResult } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi, afterEach } from 'vitest'
import { createPitterStore, usePitter, type PitterStore } from '../src/api/store.js'
import { MOCK_CONNECTIONS } from '../src/api/mock-connections.js'
import { ConnectionsPanel } from '../src/connections/ConnectionsPanel.js'
import { ConnectionWorkspace } from '../src/connections/ConnectionWorkspace.js'
import { DbPane } from '../src/connections/DbPane.js'
import { csv, remember } from '../src/connections/db-results.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

afterEach(() => localStorage.removeItem('pitter.connection-tab'))
function Active({ store }: { store: PitterStore }) {
  const tab = usePitter(store, (s) => s.tabs.find((t) => t.id === s.activeTabId))
  if (tab?.kind === 'db-query') return <DbPane store={store} tab={tab} />
  if (tab?.kind === 'terminal' || tab?.kind === 'files')
    return (
      <ConnectionWorkspace store={store} tab={tab}>
        {tab.kind}
      </ConnectionWorkspace>
    )
  return null
}
async function setup() {
  const store = createPitterStore(fakeClient({ connections: MOCK_CONNECTIONS }).client)
  await store.loadConnections()
  const view = render(
    <I18nProvider lang="en">
      <ConnectionsPanel store={store} onOpened={() => {}} onMenu={() => {}} />
      <Active store={store} />
    </I18nProvider>,
  )
  await act(async () => {})
  return { store, view }
}

const dbFields = {
  kind: 'db',
  name: 'Fixture',
  engine: 'postgres',
  user: 'reader',
  host: 'db.example.test',
  database: 'demo',
  port: 5432,
  ssl: 'verify',
  readOnly: false,
  production: false,
} satisfies DbConnectionCreate

const sample: DbObject = {
  oid: '1',
  schema: 'public',
  name: 'sample',
  kind: 'table',
  comment: null,
  arguments: null,
}

function detail(object: DbObject, changes: Partial<DbObjectDetail> = {}): DbObjectDetail {
  return { object, columns: [], indexes: [], foreignKeys: [], estimatedRows: null, ddl: '', ...changes }
}

async function openDatabase(store: PitterStore, fields: Partial<DbConnectionCreate> = {}) {
  const db = await store.client.database.save({ ...dbFields, ...fields })
  await act(async () => {
    await store.loadDatabases()
    store.openQuery(db)
  })
  return db
}

async function openSample() {
  fireEvent.click(screen.getByRole('button', { name: 'Load schemas' }))
  fireEvent.click(await screen.findByRole('button', { name: 'public' }))
  fireEvent.click(await screen.findByRole('button', { name: /sample/ }))
}

const sqlEditor = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'SQL' })

test('switches and remembers the DB panel, defaults to verified TLS and read only, locks production', async () => {
  const { view } = await setup()
  fireEvent.click(screen.getByRole('tab', { name: /DB/ }))
  view.unmount()
  await setup()
  expect(screen.getByRole('tab', { name: /DB/ }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(screen.getAllByRole('button', { name: 'New database connection' })[0]!)
  const dialog = within(screen.getByRole('dialog'))
  const read = dialog.getByRole<HTMLInputElement>('checkbox', { name: 'Read only' })
  expect(read.checked).toBe(true)
  expect(dialog.getByLabelText<HTMLSelectElement>('TLS').value).toBe('verify')
  expect(dialog.getByLabelText<HTMLInputElement>('Port').value).toBe('5432')
  fireEvent.click(dialog.getByText('Group · Color'))
  const picker = dialog.getByLabelText<HTMLInputElement>('Color')
  const form = picker.closest('form')!
  fireEvent.change(form.querySelector('input[type="color"]')!, { target: { value: '#3366cc' } })
  expect(picker.value).toBe('#3366cc')
  expect(new FormData(form).get('color')).toBe('#3366cc')
  fireEvent.change(picker, { target: { value: '' } })
  expect(new FormData(form).get('color')).toBe('')
  fireEvent.click(read)
  fireEvent.click(dialog.getByLabelText('Production server'))
  expect(read.checked && read.disabled).toBe(true)
})
test('SSH and SFTP switch using existing tabs and split into adjacent groups', async () => {
  const { store } = await setup()
  await act(async () => store.openConnection('c-dev'))
  fireEvent.click(screen.getByRole('tab', { name: 'Files (SFTP)' }))
  expect(screen.getByText('files')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'Terminal (SSH)' }))
  expect(screen.getByText('terminal')).toBeTruthy()
  fireEvent.click(screen.getByText('Split view'))
  expect(store.get().tabs).toHaveLength(2)
  expect(new Set(Object.values(store.get().groups.of)).size).toBe(2)
})
test('opens a lazy read-only catalog and prepares a query only when asked', async () => {
  const { store } = await setup()
  const api = store.client.database
  const schemas = vi.spyOn(api, 'schemas')
  const objects = vi.spyOn(api, 'objects')
  const describeObject = vi.spyOn(api, 'detail')
  const query = vi.spyOn(api, 'query')
  const db = await openDatabase(store, { production: true, readOnly: true })
  expect(schemas).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Load schemas' }))
  const schema = await screen.findByRole('button', { name: 'public' })
  expect(objects).not.toHaveBeenCalled()
  fireEvent.click(schema)
  const table = await screen.findByRole('button', { name: /sample/ })
  expect(describeObject).not.toHaveBeenCalled()
  fireEvent.click(table)
  expect(await screen.findByRole('button', { name: 'Insert column id' })).toBeTruthy()
  expect(screen.getByText(/Primary key/)).toBeTruthy()
  expect(sqlEditor().value).toBe('SELECT 1;')
  fireEvent.click(schema)
  fireEvent.click(schema)
  expect(await screen.findByRole('button', { name: 'Insert column id' })).toBeTruthy()
  expect(objects).toHaveBeenCalledTimes(1)
  expect(describeObject).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Prepare row preview' }))
  const sql = 'SELECT * FROM "public"."sample" LIMIT 200;'
  expect(sqlEditor().value).toBe(sql)
  expect(query).not.toHaveBeenCalled()
  fireEvent.keyDown(sqlEditor(), { key: 'Enter', ctrlKey: true })
  expect(await screen.findByRole('table')).toBeTruthy()
  expect(query).toHaveBeenCalledWith(db.id, expect.objectContaining({ sql, confirmed: false }), expect.any(AbortSignal))
})

test('completes an alias from cached columns without querying or running SQL', async () => {
  const { store } = await setup()
  await openDatabase(store, { readOnly: true })
  await openSample()
  await screen.findByText('title')
  const api = store.client.database
  const calls = (['schemas', 'objects', 'detail', 'query'] as const).map((key) => vi.spyOn(api, key))
  const editor = sqlEditor()
  editor.focus()
  fireEvent.change(editor, { target: { value: 'SELECT s. FROM sample s', selectionStart: 9, selectionEnd: 9 } })
  expect(screen.getByRole('listbox').textContent).toContain('PK')
  fireEvent.keyDown(editor, { key: 'ArrowDown' })
  expect(within(screen.getByRole('listbox')).getByRole('option', { selected: true }).textContent).toContain('title')
  fireEvent.keyDown(editor, { key: 'Tab' })
  expect(editor.value).toBe('SELECT s.title FROM sample s')
  expect(editor.selectionStart).toBe(14)
  fireEvent.keyDown(editor, { key: ' ', ctrlKey: true })
  expect(screen.getByRole('listbox').textContent).toContain('NULL')
  fireEvent.keyDown(editor, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  for (const call of calls) expect(call).not.toHaveBeenCalled()
  fireEvent.keyDown(editor, { key: ' ', ctrlKey: true })
  fireEvent.keyDown(editor, { key: 'Enter', metaKey: true })
  await waitFor(() => expect(api.query).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('listbox')).toBeNull()
})

test('keeps write safeguards when completing a keyword and running with the keyboard', async () => {
  const { store } = await setup()
  const query = vi.spyOn(store.client.database, 'query')
  for (const readOnly of [true, false]) {
    await openDatabase(store, { readOnly })
    const input = sqlEditor()
    fireEvent.change(input, { target: { value: 'DEL' } })
    fireEvent.keyDown(input, { key: ' ', ctrlKey: true })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input.value).toBe('DELETE')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.change(input, { target: { value: 'DELETE FROM sample' } })
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
    if (readOnly) {
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByRole('alert').textContent).toContain('Read only')
    } else {
      expect(screen.getByRole('dialog')).toBeTruthy()
    }
    expect(query).not.toHaveBeenCalled()
  }
})

test('confirms the first routine write per query tab', async () => {
  const { store } = await setup()
  const query = vi.spyOn(store.client.database, 'query')
  const db = await openDatabase(store)
  fireEvent.change(sqlEditor(), { target: { value: 'INSERT INTO sample VALUES (1)' } })
  fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  expect(query).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Run' }))
  expect(await screen.findByRole('table')).toBeTruthy()
  expect(query).toHaveBeenLastCalledWith(db.id, expect.objectContaining({ confirmed: true }), expect.any(AbortSignal))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run' })))
  expect(query).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('dialog')).toBeNull()
  await act(async () => store.openQuery(db))
  fireEvent.change(sqlEditor(), { target: { value: 'INSERT INTO sample VALUES (1)' } })
  fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(2)
})

test('asks again for every risky change even after routine writes are allowed', async () => {
  const { store } = await setup()
  const query = vi.spyOn(store.client.database, 'query')
  const db = await openDatabase(store)
  const submit = (value: string) => {
    fireEvent.change(sqlEditor(), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  }
  const dialog = () => within(screen.getByRole('dialog'))
  submit('INSERT INTO sample VALUES (1)')
  fireEvent.click(dialog().getByRole('button', { name: 'Run' }))
  await screen.findByRole('table')
  submit('DELETE FROM sample')
  expect(query).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('dialog').textContent).toContain('This query may affect every row.')
  fireEvent.click(dialog().getByRole('button', { name: 'Run' }))
  await screen.findByRole('table')
  fireEvent.change(sqlEditor(), { target: { value: 'DROP TABLE sample' } })
  fireEvent.keyDown(sqlEditor(), { key: 'Enter', ctrlKey: true })
  expect(query).toHaveBeenCalledTimes(2)
  expect(dialog().getByText('High risk')).toBeTruthy()
  fireEvent.click(dialog().getByText('Delete data'))
  await screen.findByRole('table')
  expect(query).toHaveBeenLastCalledWith(
    db.id,
    expect.objectContaining({ sql: 'DROP TABLE sample', confirmed: true }),
    expect.any(AbortSignal),
  )
  submit('UPDATE sample SET x=1 WHERE id=1')
  expect(screen.getByRole('dialog').textContent).not.toContain('This query may affect every row.')
  expect(query).toHaveBeenCalledTimes(3)
})

test('cancels a running query and ignores its late result', async () => {
  const { store } = await setup()
  const pending = Promise.withResolvers<DbResult>()
  const query = vi.spyOn(store.client.database, 'query').mockReturnValue(pending.promise)
  const cancel = vi.spyOn(store.client.database, 'cancel')
  const db = await openDatabase(store)
  fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  const [, request, signal] = query.mock.calls[0]!
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })))
  expect(cancel).toHaveBeenCalledWith(db.id, request.id)
  expect(signal?.aborted).toBe(true)
  await act(async () =>
    pending.resolve({ columns: ['result'], rows: [['1']], elapsedMs: 1, affected: 1, truncated: 0 }),
  )
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.getByRole('button', { name: 'Run' })).toHaveProperty('disabled', false)
})

test('inserts a quoted column at the cursor and follows a foreign key to another schema', async () => {
  const { store } = await setup()
  const target: DbObject = { ...sample, oid: '2', schema: 'reporting', name: 'parent', comment: 'Reference table' }
  const title = 'main"title'
  const api = store.client.database
  const describeObject = vi.spyOn(api, 'detail').mockImplementation(async (_id, _revision, object) => {
    if (object.name === target.name) return detail(target)
    return detail(sample, {
      columns: [
        { name: title, type: 'text', nullable: true, primary: false, defaultValue: "'Main'", comment: 'Display title' },
      ],
      indexes: [{ name: 'title_idx', definition: 'CREATE INDEX title_idx ON public.sample (title)' }],
      foreignKeys: [{ name: 'parent_fk', columns: [title], schema: 'reporting', table: 'parent', references: ['id'] }],
      estimatedRows: 42,
    })
  })
  const db = await openDatabase(store)
  await openSample()
  const column = await screen.findByRole('button', { name: 'Insert column ' + title })
  const sql = sqlEditor()
  fireEvent.change(sql, { target: { value: 'SELECT ? FROM sample' } })
  sql.setSelectionRange(7, 8)
  fireEvent.click(column)
  expect(sql.value).toBe('SELECT "main""title" FROM sample')
  expect(sql.selectionStart).toBe(20)
  expect(sql.selectionEnd).toBe(20)
  expect(document.activeElement).toBe(sql)
  expect(screen.getByText('Display title')).toBeTruthy()
  expect(screen.getByText('About 42 rows')).toBeTruthy()
  expect(screen.getByText('title_idx')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'reporting.parent' }))
  expect(await screen.findByText('Reference table')).toBeTruthy()
  expect(describeObject).toHaveBeenLastCalledWith(
    db.id,
    db.revision,
    expect.objectContaining({ schema: 'reporting', name: 'parent', kind: 'table' }),
    expect.any(AbortSignal),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Back to objects' }))
  expect(screen.getByRole('button', { name: 'Insert column ' + title })).toBeTruthy()
})

test('pages schema and object lists and can show system schemas', async () => {
  const { store } = await setup()
  const api = store.client.database
  vi.spyOn(api, 'schemas').mockImplementation(async (_id, _revision, { offset, system }) =>
    offset
      ? { schemas: ['catalog_two'], more: false }
      : { schemas: system ? ['pg_catalog', 'public'] : ['public'], more: true },
  )
  vi.spyOn(api, 'objects').mockImplementation(async (_id, _revision, { offset }) =>
    offset ? { objects: [{ ...sample, oid: '2', name: 'second' }], more: false } : { objects: [sample], more: true },
  )
  await openDatabase(store)
  fireEvent.click(screen.getByRole('button', { name: 'Load schemas' }))
  await screen.findByRole('button', { name: 'public' })
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  expect(await screen.findByRole('button', { name: 'catalog_two' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'pg_catalog' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'public' }))
  await screen.findByRole('button', { name: /sample/ })
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  expect(await screen.findByRole('button', { name: /second/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /sample/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Show system schemas' }))
  expect(await screen.findByRole('button', { name: 'pg_catalog' })).toBeTruthy()
})

test('searches by type and comment and drops results from an earlier search', async () => {
  const { store } = await setup()
  const pending = Promise.withResolvers<DbObjectPage>()
  const matchingView: DbObject = { ...sample, name: 'revenue', kind: 'materialized', comment: 'Month-end totals' }
  const objects = vi.spyOn(store.client.database, 'objects').mockImplementation(async (_id, _revision, options) => {
    if (options.q === 'old') return pending.promise
    const match = options.q === 'month-end' && options.types?.includes('materialized') && options.comments
    return { objects: match ? [matchingView] : [], more: !!match }
  })
  await openDatabase(store)
  const search = screen.getByRole('searchbox', { name: 'Search database objects' })
  fireEvent.change(search, { target: { value: 'old' } })
  await waitFor(() => expect(objects).toHaveBeenCalled())
  fireEvent.change(search, { target: { value: 'month-end' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Object type' }), { target: { value: 'materialized' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Search comments' }))
  expect(await screen.findByRole('button', { name: /public.revenue/ })).toBeTruthy()
  expect(screen.getByText('Month-end totals')).toBeTruthy()
  expect(screen.getByText(/Showing the first 100 matches/)).toBeTruthy()
  expect(objects).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.any(Number),
    expect.objectContaining({ q: 'month-end', types: ['materialized'], comments: true, limit: 100 }),
    expect.any(AbortSignal),
  )
  await act(async () => pending.resolve({ objects: [sample], more: false }))
  expect(screen.queryByRole('button', { name: /sample/ })).toBeNull()
})

test('refreshes catalog details and loads a new connection revision', async () => {
  const { store } = await setup()
  const api = store.client.database
  const describeObject = vi.spyOn(api, 'detail').mockResolvedValue(detail({ ...sample, comment: 'Initial comment' }))
  const db = await openDatabase(store)
  await openSample()
  expect(await screen.findByText('Initial comment')).toBeTruthy()
  fireEvent.change(sqlEditor(), { target: { value: 'SELECT title FROM sample' } })
  describeObject.mockResolvedValue(detail({ ...sample, comment: 'Refreshed comment' }))
  fireEvent.click(screen.getByRole('button', { name: 'Refresh database browser' }))
  expect(await screen.findByText('Refreshed comment')).toBeTruthy()
  expect(screen.queryByText('Initial comment')).toBeNull()
  expect(sqlEditor().value).toBe('SELECT title FROM sample')

  const newer = await api.save({ ...dbFields, name: 'Revised fixture' }, db.id)
  describeObject.mockResolvedValue(detail({ ...sample, comment: 'New revision comment' }))
  await act(async () => store.loadDatabases())
  expect(screen.queryByText('Refreshed comment')).toBeNull()
  await openSample()
  expect(await screen.findByText('New revision comment')).toBeTruthy()
  expect(describeObject).toHaveBeenLastCalledWith(
    db.id,
    newer.revision,
    expect.objectContaining({ oid: sample.oid }),
    expect.any(AbortSignal),
  )
})

test('quotes CSV and omits sensitive SQL from local history', () => {
  expect(csv({ columns: ['x'], rows: [['a,"b"']], elapsedMs: 1, truncated: 0, affected: 1 })).toBe('"x"\r\n"a,""b"""')
  expect(csv({ columns: ['=A1'], rows: [['  +1'], ['-42'], ['@a']], elapsedMs: 0, truncated: 0, affected: 3 })).toBe(
    [`"'=A1"`, `"'  +1"`, '"-42"', `"'@a"`].join('\r\n'),
  )
  const list = remember('SELECT 1', [])
  expect(list).toEqual(['SELECT 1'])
  for (const text of ["SELECT 'private'", 'SELECT token FROM t', 'SELECT 1 -- private', 'ALTER ROLE demo PASSWORD'])
    expect(remember(text, list)).toBe(list)
})
