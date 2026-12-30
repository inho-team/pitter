import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { test, expect, onTestFinished } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { restoreUpgradeSnapshot } from '../src/storage/upgrade-snapshot.js'
import { startPitterServer } from '../src/index.js'

test.each([true, false])(
  'upgrade rehearsal keeps offline records and isolates old authority (paired=%s)',
  async (paired) => {
    const dir = mkdtempSync(join(tmpdir(), 'upgrade-'))
    const dataDir = join(dir, 'active')
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const profile = openStore(dataDir)
    const id = randomUUID()
    const host = {
      id,
      name: 'Prior computer',
      connection: { fixture: true },
      isLocal: true,
      pairedAt: new Date().toISOString(),
    }
    if (paired) profile.saveHost(host)
    profile.setSetting('previous.label', 'before')
    profile.close()
    mkdirSync(join(dataDir, 'attachments'))
    writeFileSync(join(dataDir, 'attachments', 'note'), 'retained')
    const sessionToken = randomUUID()
    const server = await startPitterServer({
      dataDir,
      orcaEnabled: false,
      sessionToken,
      localProviders: [],
      tailscale: null,
      externalPort: 0,
      cliPort: 0,
      cloudflarePort: 0,
      port: 0,
      log: () => {},
    })
    try {
      const read = async (path: string) =>
        (await fetch(server.url + '/api/v1/' + path, { headers: { authorization: 'Bearer ' + sessionToken } })).json()
      const machines = (await read('hosts')) as { id: string; isLocal: boolean }[]
      expect(machines.filter((h) => h.isLocal)).toHaveLength(1)
      expect(machines.find((h) => h.isLocal)?.id).not.toBe(id)
      expect(await read('execution/available')).toEqual({ grants: [] })
      expect(JSON.stringify(machines)).not.toContain('fixture')
    } finally {
      await server.close()
    }
    const active = openStore(dataDir)
    active.setSetting('previous.label', 'after')
    active.close()
    const target = join(dir, 'rollback')
    await restoreUpgradeSnapshot(dataDir, target)
    const restored = openStore(target)
    try {
      expect(restored.listHosts()).toEqual(paired ? [host] : [])
      expect(restored.getSetting('previous.label', '')).toBe('before')
      expect(readFileSync(join(target, 'attachments', 'note'), 'utf8')).toBe('retained')
    } finally {
      restored.close()
    }
    const check = openStore(dataDir)
    try {
      expect(check.getSetting('previous.label', '')).toBe('after')
    } finally {
      check.close()
    }
  },
)
