import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { hostRunning } from '../src/host/generations.js'
import { hostAddress } from '../src/host/process.js'

test('a host counts as running only while it listens, including one of an earlier version', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const older = join(dir, 'h-0123456789ab')
  expect(await hostRunning(join(dir, 'none'))).toBe(false)
  mkdirSync(older)
  expect(await hostRunning(dir)).toBe(false)
  const server = createServer((socket) => socket.on('error', () => {}))
  await new Promise<void>((done) => server.listen(hostAddress(older).endpoint, done))
  expect(await hostRunning(dir)).toBe(true)
  await new Promise((done) => server.close(done))
  expect(await hostRunning(dir)).toBe(false)
})
