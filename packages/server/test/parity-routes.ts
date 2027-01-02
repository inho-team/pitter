import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ClientMessage } from '@pitter/protocol'
import { onTestFinished, vi } from 'vitest'
import { start } from './external-fixture.js'
import { fakeBrowser } from './fake-browser.js'
import { nodeReader } from './node-reader.js'

const src = (path: string) => fileURLToPath(new URL(`../src/knowledge/${path}`, import.meta.url))

type Mounted = { at: 'local' | 'phone'; method: string; path: string }

/** Every route of an assembled server with all optional features on. */
export async function mountedRoutes(): Promise<Mounted[]> {
  const found: Mounted[] = []
  const dir = mkdtempSync(join(tmpdir(), 'pitter-parity-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  vi.stubEnv('PARITY_ASSISTANT_SECRET', 'x'.repeat(32))
  vi.stubEnv(
    'PITTER_EXTERNAL_ASSISTANTS',
    JSON.stringify([
      { id: 'sample', enabled: true, secretEnv: 'PARITY_ASSISTANT_SECRET', hostId: 'test', worktreeId: 'test' },
    ]),
  )
  onTestFinished(() => void vi.unstubAllEnvs())
  const t = await start('ok', dir, {
    browser: fakeBrowser().host,
    browsersHome: dir,
    mail: { cleaner: { worker: fileURLToPath(new URL('../../mail/src/clean-worker.ts', import.meta.url)) } },
    knowledge: {
      dir: join(dir, 'knowledge'),
      reader: src('reader/main.ts'),
      indexWorker: src('index-worker.ts'),
      spawnReader: nodeReader,
      execArgv: ['--import', 'tsx'],
      ai: async () => '',
    },
    onRoutes: (at, routes) => void found.push(...routes.map(({ method, path }) => ({ at, method, path }))),
  })
  await t.enable()
  await t.stop()
  return found
}

/** HTTP routes and WebSocket requests that the screen uses. */
export async function screenCalls(): Promise<string[]> {
  const found = new Set<string>()
  for (const { method, path } of await mountedRoutes())
    // ALL marks middleware and * marks static files.
    if (method !== 'ALL' && path.startsWith('/api/v1/') && !path.includes('*')) found.add(`${method} ${path}`)
  for (const o of ClientMessage.options) found.add(`WS ${o.shape.type.value}`)
  return [...found].sort()
}
