import { localIdentity } from '../src/hosts/local-identity.js'
import { openStore } from '../src/storage/store.js'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
export { default as WebSocket } from 'ws'
export type { LocalProvider, ProviderTurn } from '../src/agents/local-provider.js'

// Replace the two hardware adapters only while loading this test process.
// Never fall back to discovering or controlling a developer's actual devices.
export async function mobileServer(simulators: URL) {
  const adapters = new Set(['./local-devices.js', './local-screen.js'])
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith('/src/devices/devices.ts') && adapters.delete(specifier))
        return next(simulators.href, context)
      return next(specifier, context)
    },
  })
  try {
    const server = await import('../src/index.js')
    if (adapters.size) throw Error('Simulator fixtures were not installed.')
    return server.startPitterServer
  } finally {
    hooks.deregister()
  }
}

export function terminalBundle() {
  const daemon = fileURLToPath(new URL('../../daemon/', import.meta.url))
  const file = join(daemon, 'out', 'app', 'daemon.mjs')
  if (!existsSync(file)) execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: daemon })
  return file
}

// Never publish the developer's computer name to a test phone.
export function seedLaptop(dataDir: string) {
  const store = openStore(dataDir)
  try {
    store.setSetting('localHost', { ...localIdentity(store), name: 'Laptop' })
  } finally {
    store.close()
  }
}
