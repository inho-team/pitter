import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { Delegation } from '@pitter/protocol'
import { createPitterStore } from '../src/api/store.js'
import { DelegationPanel } from '../src/agent/DelegationPanel.js'
import type { PaneModel } from '../src/agent/use-agent-pane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

test('the owner opts in explicitly and sees the worker count for this chat', async () => {
  const { client } = fakeClient()
  let saved: Delegation | null = null
  const request = vi.fn(async (_host: string, _id: string, setting?: Delegation | null) => {
    if (setting !== undefined) saved = setting
    return { setting: saved, open: 3 }
  })
  client.tickets.delegation = request
  const store = createPitterStore(client)
  const data = { store, hostId: 'mac', sessionId: 'lead', active: true, tab: {} } as PaneModel
  render(
    <I18nProvider lang="en">
      <DelegationPanel data={data} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText('Automatic delegation'))
  const allow = await screen.findByRole('checkbox', { name: 'Allow automatic delegation in this chat' })
  expect((allow as HTMLInputElement).checked).toBe(false)
  fireEvent.click(allow)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Allow workers to delegate one more level' }))
  fireEvent.click(screen.getByText('Save'))
  expect(request).toHaveBeenCalledWith('mac', 'lead', { max: 6, depth: 2 })
  expect(await screen.findByText('Workers 3/6')).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Allow automatic delegation in this chat' }))
  fireEvent.click(screen.getByText('Save'))
  expect(await screen.findByText('Automatic delegation')).toBeTruthy()
  expect(saved).toBeNull()
})
