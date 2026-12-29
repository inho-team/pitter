import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { blocked, makeEntry, rulesFor, type Profile } from '../src/extensions/model.js'

test('request rules honor host permissions, domain boundaries and browser resource types', () => {
  const dir = mkdtempSync(join(tmpdir(), 'extension-rules-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const entry = makeEntry(
    'filter',
    dir,
    {
      manifest_version: 3,
      name: 'Filter',
      version: '1',
      permissions: ['declarativeNetRequest'],
      host_permissions: ['https://*.example.test/*'],
      declarative_net_request: { rule_resources: [{ enabled: true, path: 'rules.json' }] },
    },
    'unpacked',
  )
  const file = join(dir, 'rules.json')
  const rule = (condition: object) => ({ action: { type: 'block' }, condition })
  writeFileSync(
    file,
    JSON.stringify([
      rule({ urlFilter: '||ads.example.test^', excludedResourceTypes: ['main_frame'] }),
      rule({ urlFilter: '/beacon', requestDomains: ['news.example.test'], resourceTypes: ['xmlhttprequest'] }),
    ]),
  )
  entry.rules = rulesFor(entry, dir)
  entry.info.enabled = true
  const profile = { entries: new Map([[entry.info.id, entry]]) } as Profile
  const check = (url: string, resourceType: string) =>
    blocked(profile, { url, resourceType } as Electron.OnBeforeRequestListenerDetails)
  expect(check('https://cdn.ads.example.test/', 'image')).toBe(true)
  expect(check('https://ads.example.test/', 'mainFrame')).toBe(false)
  expect(check('https://notads.example.test/', 'image')).toBe(false)
  expect(check('http://ads.example.test/', 'image')).toBe(false)
  expect(check('https://news.example.test/BEACON', 'xhr')).toBe(true)
  expect(check('https://news.example.test/beacon', 'script')).toBe(false)
  expect(check('https://other.example.test/beacon', 'xhr')).toBe(false)
  entry.info.enabled = false
  expect(check('https://ads.example.test/', 'image')).toBe(false)
  writeFileSync(file, JSON.stringify([rule({ urlFilter: 'ads', initiatorDomains: ['news.example.test'] })]))
  expect(() => rulesFor(entry, dir)).toThrow()
})
