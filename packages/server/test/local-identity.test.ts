import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { HostSummary } from '@pitter/protocol'
import { startPitterServer } from '../src/index.js'
import { openStore } from '../src/storage/store.js'
import { screen, startTestServer, TOKEN } from './helpers.js'

test('two first launches on separate SQLite connections agree on one identity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-race-'))
  openStore(dir).close()
  const children = [0, 1].map(() =>
    fork(new URL('./local-identity-init.ts', import.meta.url), [dir], { execArgv: ['--import', 'tsx'] }),
  )
  try {
    await Promise.all(children.map((child) => once(child, 'message')))
    const replies = children.map((child) => once(child, 'message'))
    const exits = children.map((child) => once(child, 'exit'))
    for (const child of children) child.send('start')
    const [a, b] = (await Promise.all(replies)).map(([identity]) => identity)
    expect(a).toEqual({ id: expect.any(String), name: hostname() })
    expect(b).toEqual(a)
    expect(await Promise.all(exits)).toEqual([
      [0, null],
      [0, null],
    ])
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill()
  }
}, 20000)

test('a new profile has one local device through retries and two restarts without Orca', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-local-'))
  const headers = { authorization: 'Bearer ' + TOKEN }
  let initial: HostSummary | undefined
  for (let run = 0; run < 3; run++) {
    const server = await startPitterServer({
      dataDir,
      port: 0,
      sessionToken: TOKEN,
      orcaEnabled: false,
      localProviders: [],
    })
    try {
      const url = server.url + '/api/v1/hosts'
      const hosts = (await (await fetch(url, { headers })).json()) as HostSummary[]
      expect(hosts).toEqual([
        { id: expect.any(String), name: hostname(), isLocal: true, localChat: true, state: 'connected' },
      ])
      initial ??= hosts[0]!
      expect(hosts).toEqual([initial])
      const desk = await screen(server.url)
      await vi.waitFor(() => expect(desk.ofType('hosts.changed').at(-1)?.hosts).toEqual(hosts))
      const add = async () =>
        (await fetch(url + '/local', { headers, method: 'POST', body: JSON.stringify({ name: 'Other' }) })).json()
      expect(await Promise.all([add(), add()])).toEqual([initial, initial])
      expect(await (await fetch(url + '/' + initial.id + '/tree', { headers })).json()).toEqual([])
      const invalid = await fetch(url + '/' + initial.id + '/daemon', { headers, method: 'PUT' })
      expect(invalid.status).toBe(400)
      expect(await invalid.json()).toMatchObject({ code: 'daemon_bad_code' })
      expect((await fetch(url + '/unknown/daemon', { headers, method: 'PUT' })).status).toBe(404)
      expect(await (await fetch(url, { headers })).json()).toEqual([initial])
    } finally {
      await server.close()
    }
  }
  const store = openStore(dataDir)
  try {
    expect(store.listHosts()).toEqual([])
    expect(store.listDevices()).toEqual([])
  } finally {
    store.close()
  }
})

test('an older local pairing with the same display name stays separate and survives switching back', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-same-name-'))
  const first = await startTestServer({}, { dataDir, orcaEnabled: true })
  const path = '/api/v1/hosts'
  const headers = first.auth
  const old = (await (
    await fetch(first.server.url + path + '/local', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: hostname() }),
    })
  ).json()) as HostSummary
  await first.server.close()
  const { server } = await startTestServer({}, { dataDir, orcaEnabled: false })
  try {
    const list = (await (await fetch(server.url + path, { headers })).json()) as HostSummary[]
    expect(list).toMatchObject([
      { name: hostname(), isLocal: true, state: 'connected' },
      { id: old.id, name: hostname(), isLocal: false, state: 'disconnected' },
    ])
    expect(list[0]!.id).not.toBe(old.id)
  } finally {
    await server.close()
  }
  const back = await startTestServer({}, { dataDir, orcaEnabled: true })
  try {
    expect(await (await fetch(back.server.url + path, { headers })).json()).toMatchObject([
      { id: old.id, name: hostname(), isLocal: true },
    ])
  } finally {
    await back.server.close()
  }
})
