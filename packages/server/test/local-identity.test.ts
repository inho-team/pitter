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

test('a new profile has one local device through retries and two restarts', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-local-'))
  const headers = { authorization: 'Bearer ' + TOKEN }
  let initial: HostSummary | undefined
  for (let run = 0; run < 3; run++) {
    const server = await startPitterServer({
      dataDir,
      port: 0,
      sessionToken: TOKEN,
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
      expect((await fetch(url + '/local', { headers, method: 'POST' })).status).toBe(404)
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

test('a historical computer with the same name stays offline without replacing the owner', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-same-name-'))
  const store = openStore(dataDir)
  const history = { id: 'prior', name: hostname(), isLocal: true, connection: {}, pairedAt: new Date().toISOString() }
  store.saveHost(history)
  store.close()
  const { server, auth: headers } = await startTestServer({ dataDir })
  try {
    const list = (await (await fetch(server.url + '/api/v1/hosts', { headers })).json()) as HostSummary[]
    expect(list).toMatchObject([{ name: hostname(), isLocal: true, state: 'connected' }])
    expect(list[0]!.id).not.toBe(history.id)
  } finally {
    await server.close()
  }
  const saved = openStore(dataDir)
  try {
    expect(saved.listHosts()).toEqual([history])
  } finally {
    saved.close()
  }
})
