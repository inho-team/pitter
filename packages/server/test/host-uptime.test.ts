import { terminalHost } from './local-host-fixture.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { HostUptime } from '../src/hosts/uptime.js'
import { openStore } from '../src/storage/store.js'

test('one observation per two minutes, inclusive 80% boundary, restart and 14-day expiry', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 0, 1))
  const dir = mkdtempSync(join(tmpdir(), 'pitter-uptime-'))
  const store = openStore(dir)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
    vi.useRealTimers()
  })
  const id = 'local'
  let history = new HostUptime(store, id)
  history.observe(true)
  const sample = (connected: boolean) => {
    vi.setSystemTime(Date.now() + 120000)
    history.observe(connected)
  }
  for (let i = 1; i < 576; i++) sample(true)
  const lastConnectedAt = Date.now()
  for (let i = 0; i < 143; i++) {
    sample(false)
    history.observe(false)
  }
  expect(history.alwaysOn).toBeUndefined()
  sample(false)
  expect(history.summary(false)).toMatchObject({ alwaysOn: true, lastConnectedAt })
  sample(false)
  expect(history.alwaysOn).toBe(false)
  history = new HostUptime(store, id)
  expect(history.alwaysOn).toBe(false)
  vi.setSystemTime(Date.UTC(2026, 0, 15))
  history = new HostUptime(store, id)
  expect(history.alwaysOn).toBeUndefined()
  history.clear()
  expect(store.getSetting('hostUptime.' + id, null)).toBeNull()
})

test('a daemon disconnect preserves the last successful observation in the device list', async () => {
  const { daemon, hostId, client } = await terminalHost()
  daemon.drop()
  await vi.waitFor(() =>
    expect(client.ofType('hosts.changed').flatMap((m) => m.hosts)).toContainEqual(
      expect.objectContaining({ id: hostId, state: 'disconnected', lastConnectedAt: expect.any(Number) }),
    ),
  )
})
