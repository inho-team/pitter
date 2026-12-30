import type { AssistantAccess, AssistantConnection, AssistantConnectionInput, TreeRepo } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { Assistants } from '../src/settings/Assistants.js'
import { connectedHost } from './fake-client.js'
import { pick } from './fields.js'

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
  return { state, asked, copied }
}
const click = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await pass()
}

test('connects an assistant to a project and gives the key and the message apart', async () => {
  const { asked, copied } = await rig()
  expect((screen.getByRole('button', { name: 'Connect assistant' }) as HTMLButtonElement).disabled).toBe(true)
  pick('Project', 'notes')
  await pass()
  await click('Connect assistant')
  expect(asked).toEqual([{ service: 'pickle', name: 'Pickle', hostId: 'h1', worktreeId: 'main' }])
  await click('Copy key')
  await click('Copy message')
  expect(copied[0]).toBe('the-secret-key')
  expect(copied[1]).toContain(ADDRESS)
  expect(copied[1]).toContain('POST /v1/tasks')
  expect(copied[1]).not.toContain('the-secret-key')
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

test('says why the address is closed, and gives no setup steps without one', async () => {
  await rig({ connections: [saved()], problem: 'Could not reach Tailscale. Check that it is running.' })
  expect(screen.getByRole('alert').textContent).toContain('Tailscale')
  await click('Show setup steps')
  expect(within(screen.getByRole('article')).getByText(/Turn on access/)).toBeTruthy()
})
