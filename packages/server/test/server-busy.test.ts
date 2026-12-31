import { expect, test } from 'vitest'
import { serverBusy } from '../src/app/server-busy.js'

type Sources = Parameters<typeof serverBusy>[0]
const list = (...items: object[]) => ({ list: () => items as never[] })
const idle: Sources = {
  hosts: { summaries: () => [{ id: 'here', isLocal: true }, { id: 'there' }] as never[] },
  watcher: { list: () => [{ status: 'idle' }, { status: 'unknown' }] as never[] },
  saved: { all: () => [{ state: 'done' }, { state: 'question' }] as never[] },
  workflows: { snapshot: () => ({ workflows: [], runs: [{ status: 'done' }, { status: 'waiting' }] as never[] }) },
  ssh: list(),
  transfers: list({ state: 'paused' }, { state: 'done' }),
  video: list({ status: 'done' }),
  terminals: { sessions: async () => [{ alive: true }] },
  platform: 'darwin',
}
const agents = (host: string, status: string) => ({
  list: (id: string) => (id === host ? [{ status }] : []) as never[],
})

test('finished, paused and waiting work does not count', async () => {
  expect(await serverBusy(idle)).toBe(false)
})

test.each<[string, Partial<Sources>]>([
  ['a working agent', { watcher: agents('here', 'working') }],
  ['an agent waiting for an answer', { watcher: agents('here', 'attention') }],
  ['a handed-out task', { saved: { all: () => [{ state: 'working' }] as never[] } }],
  ['a workflow', { workflows: { snapshot: () => ({ workflows: [], runs: [{ status: 'running' }] as never[] }) } }],
  ['an SSH terminal', { ssh: list({ terminalId: 'ssh:1' }) }],
  ['a file transfer', { transfers: list({ state: 'waiting' }) }],
  ['a video job', { video: list({ status: 'queued' }) }],
  ['a terminal on Windows', { platform: 'win32' }],
])('%s counts', async (_, over) => {
  expect(await serverBusy({ ...idle, ...over })).toBe(true)
})

test('an agent on another computer and a closed Windows terminal do not count', async () => {
  expect(await serverBusy({ ...idle, watcher: agents('there', 'working') })).toBe(false)
  const terminals = { sessions: async () => [{ alive: false }] }
  expect(await serverBusy({ ...idle, platform: 'win32', terminals })).toBe(false)
})
