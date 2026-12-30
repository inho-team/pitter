import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { onTestFinished, vi, expect } from 'vitest'
import { screen, startTestServer } from './helpers.js'
import { fakeDaemon, session } from './fake-daemon.js'
import { localProfile, ports, providers, register } from './local-workflow-fixture.js'

export async function localHost(project = false) {
  const dataDir = localProfile()
  const path = join(dataDir, 'project')
  if (project) {
    mkdirSync(path)
    execFileSync('git', ['init', '-q', '-b', 'main', path], {
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    })
  }
  const { hostId, roots } = await register(dataDir, project ? [path] : [])
  const t = await startTestServer({
    ...ports,
    dataDir,
    localProviders: project
      ? providers(async () => {
          throw new Error('Unexpected agent turn')
        })
      : [],
  })
  onTestFinished(t.server.close)
  const req = (path: string, init: RequestInit = {}) =>
    fetch(t.server.url + path, { ...init, headers: { ...t.auth, 'content-type': 'application/json', ...init.headers } })
  return { ...t, req, hostId, repoId: roots[0]?.id }
}

export async function terminalHost() {
  const daemon = await fakeDaemon()
  onTestFinished(daemon.stop)
  daemon.state.shells.windowsShells = ['wsl.exe']
  daemon.state.sessions = [session('s1', { cwd: 'C:\\p', title: 'shell' })]
  const t = await localHost()
  const client = await screen(t.server.url)
  onTestFinished(() => client.ws.close())
  const name = 'secret-device-name'
  const result = await t.req('/api/v1/hosts/daemon', {
    method: 'POST',
    body: JSON.stringify({ name, code: daemon.codeText() }),
  })
  expect(result.status).toBe(200)
  const { id: hostId } = (await result.json()) as { id: string }
  await vi.waitFor(() =>
    expect(
      client
        .ofType('hosts.changed')
        .at(-1)
        ?.hosts.find((h) => h.id === hostId),
    ).toMatchObject({ daemon: { state: 'connected' } }),
  )
  return { ...t, daemon, client, hostId, name, ref: { hostId, terminalId: 'krill:s1' } }
}
