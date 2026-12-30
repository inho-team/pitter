import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPitterServer, type PitterServer } from '../../../packages/server/src/index.js'
import { E2E_EXT_PORT, E2E_PHONE_MINUTE_MS, E2E_PORT, E2E_TOKEN } from './real-env.js'
import { createProject, REPO, tree } from './local-project.js'
import { seedEmptyChats } from './empty-chats.js'

const agents = process.env.PITTER_E2E_AGENT === '1'
const project = createProject(agents && process.env.PITTER_E2E_REPO === REPO)
let server: PitterServer | undefined
let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  try {
    await server?.close()
  } finally {
    project.dispose()
  }
}
try {
  const { dataDir, repo, scratch } = project
  await seedEmptyChats(dataDir, repo, scratch)
  server = await startPitterServer({
    dataDir,
    browsersHome: join(project.root, 'browser'),
    sessionToken: E2E_TOKEN,
    port: E2E_PORT,
    externalPort: E2E_EXT_PORT,
    cliPort: 0,
    cloudflarePort: 0,
    webRoot: fileURLToPath(new URL('../dist', import.meta.url)),
    daemonFile: fileURLToPath(new URL('../../../packages/daemon/out/app/daemon.mjs', import.meta.url)),
    ...(!agents ? { localProviders: [] } : {}),
    log: () => {},
    phoneMinuteMs: E2E_PHONE_MINUTE_MS,
    tailscale: async (args) =>
      args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'krill-e2e.example.ts.net.' } }) : '',
  })
  if (server.port !== E2E_PORT) throw Error('The test server port is unavailable.')
  await server.openLocalProject?.(repo)
  await server.openLocalProject?.(scratch)
  const { worktrees } = await tree(server.url)
  if (!worktrees.some((w) => w.rootPath === scratch)) throw Error('Test project was not registered.')
  const response = await fetch(server.url + '/api/v1/remote', {
    method: 'PATCH',
    headers: { authorization: 'Bearer ' + E2E_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: true, restoreMinutes: 1 }),
  })
  if (!response.ok || (await response.json()).port !== E2E_EXT_PORT) throw Error('The test phone port is unavailable.')
  console.log('e2e server ready: ' + server.url)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void shutdown().then(() => process.exit(0)))
} catch (e) {
  await shutdown()
  throw e
}
