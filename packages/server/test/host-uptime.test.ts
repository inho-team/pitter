import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { fakeOrca } from './fake-orca.js'

test('one observation per two minutes, inclusive 80% boundary, restart and 14-day expiry', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 0, 1))
  const fake = fakeOrca()
  const store = openStore(mkdtempSync(join(tmpdir(), 'pitter-uptime-')))
  const hosts = new HostsService(store, fake.deps, () => undefined)
  onTestFinished(() => {
    hosts.stop()
    store.close()
    vi.useRealTimers()
  })
  const { id } = await hosts.addFromCode('test', 'code')
  const conn = fake.conns[0]!
  const up = conn.state
  const sample = (connected: boolean) => {
    vi.setSystemTime(Date.now() + 120000)
    conn.state = connected ? up : { kind: 'disconnected', reason: 'away', retryAt: Date.now() + 30000 }
    conn.emit('state', conn.state)
  }
  for (let i = 1; i < 576; i++) sample(true)
  const lastConnectedAt = Date.now()
  for (let i = 0; i < 143; i++) {
    sample(false)
    fake.disconnect('same slot')
  }
  expect(hosts.summaries()[0]?.alwaysOn).toBeUndefined()
  sample(false)
  expect(hosts.summaries()[0]).toMatchObject({ alwaysOn: true, lastConnectedAt })
  sample(false)
  expect(hosts.summaries()[0]?.alwaysOn).toBe(false)
  hosts.stop()
  hosts.start()
  expect(hosts.summaries()[0]?.alwaysOn).toBe(false)
  hosts.stop()
  vi.setSystemTime(Date.UTC(2026, 0, 15))
  hosts.start()
  expect(hosts.summaries()[0]?.alwaysOn).toBeUndefined()
  hosts.remove(id)
  expect(store.getSetting('hostUptime.' + id, null)).toBeNull()
})
