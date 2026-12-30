import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import { toApiError } from '../src/shared/http.js'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { localProfile, register, ports } from './local-workflow-fixture.js'
import { openStore } from '../src/storage/store.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { localHost, terminalHost } from './local-host-fixture.js'
import { session } from './fake-daemon.js'
import { startTestServer } from './helpers.js'

test('401 for a request without the session token', async () => {
  const { server } = await localHost()
  expect((await fetch(server.url + '/api/v1/hosts')).status).toBe(401)
})

test('an added Pitter daemon appears alongside the local device and is removed on unlink', async () => {
  const { req, hostId, name, logs } = await terminalHost()
  const list = async () => (await req('/api/v1/hosts')).json()
  expect(await list()).toMatchObject([
    { isLocal: true, state: 'connected' },
    { id: hostId, name, isLocal: false, state: 'connected', daemon: { state: 'connected' } },
  ])
  expect((await req('/api/v1/hosts/' + hostId + '/daemon', { method: 'DELETE' })).ok).toBe(true)
  await vi.waitFor(async () => expect(await list()).toMatchObject([{ isLocal: true }]))
  expect(logs.join('')).not.toContain(name)
})

test('rejects old pairing requests and invalid daemon codes without recording the device name or code', async () => {
  const { req, logs } = await localHost()
  const name = 'secret-device-name'
  const code = 'secret-code-123'
  const legacy = await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name, pairingCode: code }) })
  expect(legacy.ok).toBe(false)
  const refused = await req('/api/v1/hosts/daemon', { method: 'POST', body: JSON.stringify({ name, code }) })
  expect(refused.status).toBe(400)
  expect((await refused.text()) + (await legacy.text()) + logs.join('')).not.toMatch(
    /secret-device-name|secret-code-123/,
  )
  expect(await (await req('/api/v1/hosts')).json()).toMatchObject([{ isLocal: true }])
})

test('the device tree excludes hidden folders and rejects an unknown device', async ({ onTestFinished }) => {
  const dataDir = localProfile()
  const { hostId, roots } = await register(dataDir, [join(dataDir, 'visible'), join(dataDir, 'hidden')])
  const store = openStore(dataDir)
  try {
    new LocalProjects(store, () => {}).setHidden(roots[1]!.id, true)
  } finally {
    store.close()
  }
  const { server, auth } = await startTestServer({ ...ports, dataDir })
  onTestFinished(server.close)
  const tree = (id: string) => fetch(server.url + '/api/v1/hosts/' + id + '/tree', { headers: auth })
  expect(await (await tree(hostId)).json()).toMatchObject([
    { id: roots[0]!.id, name: 'visible', worktrees: [{ id: roots[0]!.worktree, terminals: [] }] },
  ])
  expect((await tree('unknown')).status).toBe(404)
})

test('a retained terminal that exited is never shown as live', async () => {
  const { daemon, ref, req } = await terminalHost()
  daemon.state.sessions.push(session('s2', { cwd: 'C:\\p', alive: false, title: 'ended' }))
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await vi.waitFor(async () =>
    expect(await (await req('/api/v1/hosts/' + ref.hostId + '/tree')).json()).toMatchObject([
      {
        worktrees: [
          {
            terminals: [
              { id: ref.terminalId, title: 'shell' },
              { id: 'krill:s2', ended: true },
            ],
          },
        ],
      },
    ]),
  )
})

test('only a lost confirmation of Enter gets its own code, and the raw error is not sent', () => {
  const cause = new Error('private details')
  const submit = toApiError(new SendOutcomeUnknown('terminal.send', cause, 'terminal-submit'))
  expect(submit.body.code).toBe('terminal_submit_unknown')
  expect(JSON.stringify(submit)).not.toContain('private details')
  expect(toApiError(new SendOutcomeUnknown('terminal.send', cause)).body.code).toBe('outcome_unknown')
})
