// @vitest-environment jsdom
import React, { act } from 'react'
import { expect, test, vi } from 'vitest'
import { alert, button, click, pending, render, type, input, route } from './native'

const address = 'https://studio.invalid'
const removeComputer = vi.fn()
const request = vi.fn()
const credentials = { origin: 'https://primary.invalid', deviceName: 'Phone' }
vi.mock('../src/connection/api', () => ({ call: (...args) => request(...args), RequestFailed: Error }))
vi.mock('../src/ui/knowledge-parts', () => ({ PinForm: () => null }))
vi.mock('../src/connection/provider', () => ({
  appVersion: 'test',
  useConnection: () => ({
    session: { kind: 'paired', credentials },
    live: { hosts: [{ id: 'host', isLocal: true, state: 'connected' }] },
    lists: {},
    alternates: [address],
    removeComputer,
  }),
}))
vi.mock('../src/ui/bug-report', () => ({ BugReport: () => null }))
vi.mock('../src/ui/error-boundary', () => ({ log: [] }))
vi.mock('../src/ui/templates', () => ({ TemplateCard: () => null }))
vi.mock('../src/ui/app-lock', async () => ({
  AppLockCard: () => null,
  CoveredModal: (await import('react-native')).Modal,
}))
vi.mock('../src/ui/usage', () => ({ UsageCards: () => null }))
vi.mock('../src/ui/awake', () => ({ AwakeCard: () => null }))
vi.mock('../src/ui/privacy-link', () => ({ PrivacyLink: () => null }))
vi.mock('../src/ui/push', () => ({ PushCard: () => null }))
vi.mock('../src/ui/haptics-card', () => ({ HapticsCard: () => null }))
vi.mock('../src/ui/home-worktrees-card', () => ({ HomeWorktreesCard: () => null }))
vi.mock('../src/ui/skin', () => ({ SkinCard: () => null }))
vi.mock('../src/ui/update', () => ({ UpdateCheck: () => null, UpdateFact: () => null }))

test('phone project selection saves only the chosen project and clears incompatible choices', async () => {
  const { ProjectSettingsCard } = await import('../src/ui/project-settings')
  const projects = ['Art', 'Notes'].map((name) => ({ name, id: name, folders: [] }))
  request.mockImplementation(async (_, __, path, init) => {
    if (path.endsWith('project-hub')) return { projects, teams: [], bots: [], canRegister: true }
    if (init.method === 'PUT') return init.body
    return { defaults: { engine: 'claude', model: 'original', effort: 'high' } }
  })
  await render(<ProjectSettingsCard />)
  await click('projectHub.title')
  await click('Notes')
  expect(input('projectHub.model').value).toBe('original')
  await click('Codex')
  expect(input('projectHub.model').value).toBe('')
  await type('projectHub.model', 'sample')
  await click('projectHub.save')
  expect(request).toHaveBeenLastCalledWith(
    expect.anything(),
    credentials,
    '/api/v1/hosts/host/project-hub/Notes',
    expect.objectContaining({ method: 'PUT', body: { engine: 'codex', model: 'sample' } }),
  )
})

test('alternate computer removal asks for its address and waits for destructive confirmation', async () => {
  const { default: Settings } = await import('../app/settings')
  route.params = { page: 'connection' }
  const response = pending()
  removeComputer.mockReturnValue(response.promise)
  await render(<Settings />)
  await click('settings.removeServer')
  // Android cannot draw a red button in its own dialog, so a sheet asks.
  const sheet = () => document.querySelector('section')
  expect(alert).not.toHaveBeenCalled()
  expect(sheet().textContent).toContain(address)
  await click('settings.cancel', sheet())
  expect(removeComputer).not.toHaveBeenCalled()
  await click('settings.removeServer')
  await click('settings.removeServer', sheet())
  expect(button('settings.removeServer').disabled).toBe(true)
  expect(removeComputer).toHaveBeenCalledExactlyOnceWith(address)
  await act(async () => response.resolve(true))
  expect(button('settings.removeServer').disabled).toBe(false)
})
