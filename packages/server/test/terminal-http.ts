import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { onTestFinished, vi } from 'vitest'
import { startPitterServer } from '../src/index.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'
import { TOKEN } from './helpers.js'

export async function terminalServer() {
  const daemon = fileURLToPath(new URL('../../daemon/', import.meta.url))
  const daemonFile = join(daemon, 'out/app/daemon.mjs')
  if (!existsSync(daemonFile)) execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: daemon })
  const dataDir = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'pt-http-'))
  const project = join(dataDir, 'project')
  mkdirSync(project)
  const store = openStore(dataDir)
  const { worktree } = await new LocalProjects(store, () => {}).register(project)
  store.close()
  if (process.platform !== 'win32') vi.stubEnv('SHELL', '/bin/sh')
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    daemonFile,
    localProviders: [],
    log: () => {},
  })
  const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8'))
  const path = '/cli/v1/terminals'
  const post = (route: string, body: object) =>
    fetch(server.url + route, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const q = { requestId: '7d0e1c2a-0000-4000-8000-000000000001', worktreeId: worktree, retry: false }
  let one: string | undefined
  onTestFinished(async () => {
    try {
      if (one) await post(one + '/close', {})
    } finally {
      await server.close()
      vi.unstubAllEnvs()
      await rm(dataDir, { recursive: true, force: true, maxRetries: 22, retryDelay: 100 })
    }
  }, 35000)
  const made = await (await post(path, q)).json()
  if (!made.made) throw new Error('The test terminal was not created.')
  one = path + '/' + encodeURIComponent(made.made.id)
  return { server, token, project, path, q, one, post, terminalId: made.made.id, hostId: made.made.hostId }
}
