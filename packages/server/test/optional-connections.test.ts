import { createRequire } from 'node:module'
import { test, expect } from 'vitest'

test('server startup and Drive leave SSH unloaded until requested', async () => {
  const require = createRequire(import.meta.url)
  const ssh = createRequire(require.resolve('@pitter/connections')).resolve('ssh2')
  await import('../src/index.js')
  await import('@pitter/connections')
  await import('@pitter/connections/drive')
  expect(require.cache[ssh]).toBeUndefined()
  await import('@pitter/connections/ssh')
  expect(require.cache[ssh]).toBeDefined()
})
