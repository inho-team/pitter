import type { AssistantAccess, AssistantConnection, AssistantConnectionInput, TreeRepo } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { Assistants } from '../src/settings/Assistants.js'
import { connectedHost } from './fake-client.js'

const NOW = new Date('2026-12-30T03:00:00Z').getTime()
const ADDRESS = 'https://mac.example.ts.net:10000'
beforeEach(() => void vi.useFakeTimers({ now: NOW }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const tree = [
  {
    id: 'r1',
    name: 'notes',
    worktrees: [
      { id: 'side', isMain: false },
      { id: 'main', isMain: true },
    ],
  },
] as unknown as TreeRepo[]
const saved = (over: Partial<AssistantConnection> = {}): AssistantConnection => ({
  id: 'pickle-1',
  service: 'pickle',
  name: 'Pickle',
  hostId: 'h1',
  worktreeId: 'main',
  createdAt: NOW,
  lastUsedAt: null,
  ...over,
})

async function rig(start: Partial<AssistantAccess> = {}) {
  const state: AssistantAccess = { enabled: true, connections: [], ...start }
  const asked: AssistantConnectionInput[] = []
  const now = () => ({
    ...state,
    ...(state.enabled && state.connections.length && !state.problem ? { address: ADDRESS } : {}),
  })
  const assistants = {
    status: async () => now(),
    enable: async (enabled: boolean) => ((state.enabled = enabled), now()),
    connect: async (input: AssistantConnectionInput) => {
      asked.push(input)
      const connection = saved({ ...input, id: `${input.service}-1` })
      state.connections = [...state.connections, connection]
      return { connection, ...(input.service === 'dots' ? {} : { key: 'the-secret-key' }) }
    },
    code: async () => ({ code: 'ABCD2345', expiresAt: Date.now() + 300_000 }),
    disconnect: async (id: string) => {
      state.connections = state.connections.filter((c) => c.id !== id)
    },
  }
  const copied: string[] = []
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async (s: string) => void copied.push(s) } })
  render(
    <I18nProvider lang="en">
      <Assistants client={{ assistants, tree: async () => tree }} hosts={[connectedHost({ id: 'h1' })]} />
    </I18nProvider>,
  )
  await pass()
  return { state, asked, copied, assistants }
}
const click = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await pass()
}

const enabled = (name: string) => !(screen.getByRole('button', { name }) as HTMLButtonElement).disabled
const step = () => document.querySelector('.assistant-guide [aria-current]')?.textContent

test('walks from the project to the first request, and keeps the key out of the message', async () => {
  const { state, asked, copied } = await rig()
  await click('Connect assistant')
  expect(step()).toContain('Project')
  expect(enabled('Connect Pickle')).toBe(false)
  fireEvent.click(screen.getByRole('radio', { name: 'notes' }))
  await click('Connect Pickle')
  expect(asked).toEqual([{ service: 'pickle', name: 'Pickle', hostId: 'h1', worktreeId: 'main' }])
  await click('Copy message')
  expect(copied[0]).toContain(ADDRESS)
  expect(copied[0]).toContain('POST /v1/tasks')
  expect(copied[0]).toContain('secret card')
  expect(copied[0]).not.toContain('the-secret-key')
  await click('Next')
  expect(screen.queryByText('the-secret-key')).toBeNull()
  await click('Copy key')
  expect(copied[1]).toBe('the-secret-key')
  await click('Next')
  expect(screen.getByText('Waiting for Pickle to connect')).toBeTruthy()
  state.connections = [{ ...state.connections[0]!, lastUsedAt: NOW }]
  await pass(3000)
  expect(screen.getByText('Pickle is connected.')).toBeTruthy()
  await click('Done')
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('starts with access when it is off', async () => {
  const { state } = await rig({ enabled: false })
  await click('Connect assistant')
  expect(step()).toContain('Get ready')
  expect(enabled('Next')).toBe(false)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('checkbox'))
  await pass()
  expect(state.enabled).toBe(true)
  await click('Next')
  expect(step()).toContain('Project')
})

test('shows the key when it cannot be copied', async () => {
  await rig()
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('blocked')) } })
  await click('Connect assistant')
  fireEvent.click(screen.getByRole('radio', { name: 'notes' }))
  await click('Connect Pickle')
  await click('Next')
  await click('Copy key')
  expect(screen.getByText('the-secret-key')).toBeTruthy()
})

test('does not offer to connect twice when the list fails to reload', async () => {
  const { asked, assistants } = await rig()
  await click('Connect assistant')
  fireEvent.click(screen.getByRole('radio', { name: 'notes' }))
  vi.spyOn(assistants, 'status').mockRejectedValueOnce(new Error('offline'))
  await click('Connect Pickle')
  expect(screen.queryByRole('button', { name: 'Connect Pickle' })).toBeNull()
  await pass(3000)
  expect(screen.getByRole('button', { name: 'Copy message' })).toBeTruthy()
  expect(asked).toHaveLength(1)
})

test('says a lost key needs a new connection', async () => {
  await rig({ connections: [saved()] })
  await click('Show setup steps')
  await click('Next')
  expect(screen.getByText(/disconnect and connect again/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Copy key' })).toBeNull()
})

test('shows a code for Dots until ChatGPT signs in', async () => {
  const { state } = await rig({ connections: [saved({ id: 'dots-1', service: 'dots', name: 'Dots' })] })
  await click('Show setup steps')
  expect(screen.getByText(`${ADDRESS}/mcp`)).toBeTruthy()
  await click('Get code')
  expect(screen.getByText('ABCD2345')).toBeTruthy()
  state.connections = [{ ...state.connections[0]!, lastUsedAt: NOW }]
  await pass(3000)
  expect(screen.queryByText('ABCD2345')).toBeNull()
  expect(screen.getByText('Dots is connected.')).toBeTruthy()
})

test('asks before it disconnects', async () => {
  const { state } = await rig({ connections: [saved()] })
  await click('Disconnect')
  expect(state.connections).toHaveLength(1)
  await click('Yes, disconnect')
  expect(screen.queryByRole('article')).toBeNull()
  expect(state.connections).toEqual([])
})

test('says why the address is closed instead of giving a message without one', async () => {
  await rig({ connections: [saved()], problem: 'Could not reach Tailscale. Check that it is running.' })
  await click('Show setup steps')
  const guide = within(screen.getByRole('dialog'))
  expect(guide.getByRole('alert').textContent).toContain('Tailscale')
  expect(guide.queryByRole('button', { name: 'Copy message' })).toBeNull()
})
