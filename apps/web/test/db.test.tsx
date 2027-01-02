import { act, fireEvent, render, screen, within } from '@testing-library/react'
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
test('opens a lazy schema tree and confirms the first write per query tab', async () => {
  const { store } = await setup()
  const db = await store.client.database.save({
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
  })
  const spy = vi.spyOn(store.client.database, 'query')
  await act(async () => {
    await store.loadDatabases()
    store.openQuery(db)
  })
  expect(spy).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Load schemas'))
  fireEvent.click(await screen.findByText('public'))
  fireEvent.click(await screen.findByText('sample'))
  fireEvent.change(screen.getByLabelText('SQL'), { target: { value: 'DELETE FROM sample' } })
  fireEvent.click(screen.getByText('Run'))
  expect(spy).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('dialog').textContent).toContain('This query may affect every row.')
  fireEvent.click(within(screen.getByRole('dialog')).getByText('Run'))
  expect(await screen.findByRole('table')).toBeTruthy()
  expect(spy).toHaveBeenLastCalledWith(db.id, expect.objectContaining({ confirmed: true }), expect.any(AbortSignal))
  const submit = (value: string) => {
    fireEvent.change(screen.getByLabelText('SQL'), { target: { value } })
    fireEvent.click(screen.getByText('Run'))
  }
  submit('INSERT INTO sample VALUES (1)')
  fireEvent.click(within(screen.getByRole('dialog')).getByText('Run'))
  await screen.findByRole('table')
  submit('DROP TABLE sample')
  expect(spy).toHaveBeenCalledTimes(4)
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('High risk')).toBeTruthy()
  fireEvent.click(dialog.getByText('Delete data'))
  await screen.findByRole('table')
  expect(spy).toHaveBeenLastCalledWith(
    db.id,
    expect.objectContaining({ sql: 'DROP TABLE sample', confirmed: true }),
    expect.any(AbortSignal),
  )
  submit('UPDATE sample SET x=1 WHERE id=1')
  expect(screen.getByRole('dialog').textContent).not.toContain('This query may affect every row.')
  expect(spy).toHaveBeenCalledTimes(5)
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
