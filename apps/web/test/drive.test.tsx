import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { ConnectionsPanel } from '../src/connections/ConnectionsPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

function setup(phone: boolean) {
  const { client } = fakeClient()
  client.whoami = async () => ({ kind: phone ? 'device' : 'local' })
  const drive = {
    account: vi.fn(async () => ({ connected: true, manage: !phone })),
    files: vi.fn(async () => ({ files: [{ id: 'report', name: 'report.txt', mimeType: 'text/plain' }] })),
    download: vi.fn(),
    upload: vi.fn(),
    close: vi.fn(async () => {}),
  }
  client.drive = drive
  const store = createPitterStore(client)
  const gate = client.unlock.gate
  gate.save('existing')
  const ask = vi.spyOn(gate, 'ask').mockResolvedValue(true)
  render(
    <I18nProvider lang="en">
      <ConnectionsPanel store={store} onOpened={() => {}} onMenu={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('tab', { name: 'Drive' }))
  return { drive, ask }
}
test('a phone prompts for every opening even with a cached unlock, and cancellation leaves files closed', async () => {
  vi.stubGlobal('innerWidth', 390)
  const { drive, ask } = setup(true)
  const open = () => fireEvent.click(screen.getByText('Open Google Drive'))
  open()
  await screen.findByText('report.txt')
  expect(ask).toHaveBeenCalledWith('unlock')
  expect(screen.queryByText('Drive settings')).toBeNull()
  fireEvent.click(screen.getByText('Close Drive'))
  await waitFor(() => expect(drive.close).toHaveBeenCalledOnce())
  ask.mockResolvedValueOnce(false)
  open()
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2))
  expect(drive.account).toHaveBeenCalledOnce()
  expect(drive.files).toHaveBeenCalledOnce()
  vi.unstubAllGlobals()
  expect(screen.queryByText('report.txt')).toBeNull()
})
test('desktop opens without a phone prompt and searches the current folder by name', async () => {
  const { drive, ask } = setup(false)
  fireEvent.click(screen.getByText('Open Google Drive'))
  await screen.findByText('report.txt')
  expect(ask).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Search by name here'), { target: { value: 'report' } })
  fireEvent.click(screen.getByText('Search'))
  await waitFor(() =>
    expect(drive.files).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'root', action: 'ls', search: 'report' }),
    ),
  )
})
