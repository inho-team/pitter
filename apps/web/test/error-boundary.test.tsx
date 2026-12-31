import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { localLog } from '@pitter/recovery'
import { lazyPanel } from '../src/lazy-panel.js'
import { ErrorLog, Recovery, log, rootOptions } from '../src/errors/recovery.js'

afterEach(() => {
  log.clear()
  vi.restoreAllMocks()
})

test('a missing panel chunk can be retried without losing the open draft', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let online = false
  const Settings = lazyPanel(async () => {
    if (!online) throw new TypeError('missing chunk')
    return () => <span>Settings ready</span>
  })
  render(
    <Recovery area="root">
      <input aria-label="draft" defaultValue="saved text" />
      <Settings />
    </Recovery>,
  )
  const draft = screen.getByLabelText('draft')
  const retry = await screen.findByRole('button', { name: 'Retry this panel' })
  expect(screen.getByLabelText('draft')).toBe(draft)
  online = true
  fireEvent.click(retry)
  expect(await screen.findByText('Settings ready')).toBeTruthy()
  expect(screen.getByLabelText('draft')).toBe(draft)
})

test('reopening a loaded panel shows it immediately without another import', async () => {
  const load = vi.fn(async () => () => <span>Panel ready</span>)
  const Panel = lazyPanel(load)
  const view = render(<Panel />)
  await screen.findByText('Panel ready')
  view.rerender(<></>)
  view.rerender(<Panel />)
  expect(screen.getByText('Panel ready')).toBeTruthy()
  expect(load).toHaveBeenCalledOnce()
})

test('retry remounts only the failed panel and keeps sibling state', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let broken = true
  function Panel() {
    if (broken) throw new TypeError('private mail body')
    return <span>restored</span>
  }
  const tree = () => (
    <>
      <input aria-label="sibling" />
      <Recovery area="agent">
        <Panel />
      </Recovery>
    </>
  )
  render(tree())
  fireEvent.change(screen.getByLabelText('sibling'), { target: { value: 'draft' } })
  expect(screen.getByRole('alert')).toBeTruthy()
  broken = false
  fireEvent.click(screen.getByRole('button', { name: 'Retry this panel' }))
  expect(screen.getByText('restored')).toBeTruthy()
  expect(screen.getByLabelText<HTMLInputElement>('sibling').value).toBe('draft')
  expect(log.read().map((e) => e.retry)).toEqual([false, true])
})

test('root recovery shows reload and local error records', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  render(
    <Recovery area="root">
      {() => {
        throw Error('secret')
      }}
    </Recovery>,
  )
  expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
  fireEvent.click(screen.getByText('View error log'))
  expect(screen.getByText(/"area": "root"/).textContent).not.toContain('secret')
  fireEvent.click(screen.getByText('Clear'))
  expect(log.read()).toEqual([])
})

test('stored diagnostics are bounded, local, and limited to safe fields even after reload', () => {
  const network = vi.spyOn(globalThis, 'fetch')
  const storage = {
    read: () => localStorage.getItem('test.errors'),
    write: (s: string) => localStorage.setItem('test.errors', s),
    clear: () => localStorage.removeItem('test.errors'),
  }
  const errors = localLog(storage, '1.2.3')
  errors.record('left', new Error())
  for (let i = 0; i < 50; i++)
    errors.record('agent', new TypeError('Bearer TOKEN private mail terminal /home/name'), {
      componentStack: '\n at AgentPane (/tmp/private:4:2)\n at TOKEN (/path)',
    })
  const records = localLog(storage, '1.2.3').read()
  expect(records).toHaveLength(50)
  expect(records.every((r) => r.area === 'agent' && r.stack.join() === 'AgentPane')).toBe(true)
  expect(storage.read()).not.toMatch(/Bearer|TOKEN|private|mail|terminal|home|path/)
  storage.write('[{"area":"TOKEN","extra":"private","stack":["/path"],"name":"private","version":"TOKEN"}]')
  expect(JSON.stringify(errors.read())).not.toMatch(/private|TOKEN|path/)
  errors.clear()
  expect(storage.read()).toBeNull()
  expect(network).not.toHaveBeenCalled()
})

test('React callbacks feed the privacy view without including error text', () => {
  rootOptions.onRecoverableError(Error('credentials'), {})
  rootOptions.onUncaughtError(Error('credentials'), {})
  rootOptions.onCaughtError(Error('credentials'), {})
  render(<ErrorLog />)
  fireEvent.click(screen.getByText('View error log'))
  expect(log.read().map((r) => r.area)).toEqual(['recoverable', 'uncaught', 'caught'])
  expect(screen.getByText(/recoverable/).textContent).not.toContain('credentials')
})
