import { QuarantinedDatabase } from '../src/storage/recovery.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { expect, onTestFinished, test } from 'vitest'
import { ownProfile, retireAccess } from '../src/storage/upgrade-owner.js'
import { openStore } from '../src/storage/store.js'

function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-owner-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('a second owner cannot start during the snapshot or while serving', async () => {
  const dir = directory()
  const release = await ownProfile(dir, true)
  try {
    await expect(ownProfile(dir, false)).rejects.toThrow('Quit Pitter')
  } finally {
    release()
  }
  ;(await ownProfile(dir, true))()
})
test('wait for the previous server to close without sending a token or stopping it', async () => {
  const dir = directory()
  let bytes = 0
  const owner = createServer((socket) => socket.on('data', (chunk) => (bytes += chunk.length)))
  owner.listen(0, '127.0.0.1')
  await once(owner, 'listening')
  try {
    const address = owner.address()
    if (!address || typeof address === 'string') throw Error()
    writeFileSync(join(dir, 'cli.json'), JSON.stringify({ url: 'http://127.0.0.1:' + address.port, token: 'fixture' }))
    await expect(ownProfile(dir, true)).rejects.toThrow('Quit Pitter')
    expect(owner.listening).toBe(true)
  } finally {
    owner.close()
    await once(owner, 'close')
  }
  expect(bytes).toBe(0)
  ;(await ownProfile(dir, true))()
})
test('retire previously granted execution only once without dropping host records', () => {
  const store = openStore(directory())
  try {
    const phone = { id: 'phone', tokenHash: 'test', name: 'Phone', createdAt: 1 }
    store.saveDevice(phone)
    const tables = [store.cliDevices, store.computerLinks, store.daemons]
    for (const t of tables) t.save('h', { hostId: 'h' }, 1)
    store.setSetting('execution.grants.v1', ['previous'])
    retireAccess(store)
    expect(store.listDevices()).toEqual([])
    for (const t of tables) expect(t.list()).toEqual([])
    expect(store.getSetting('execution.grants.v1', null)).toEqual([])
    store.saveDevice(phone)
    store.setSetting('execution.grants.v1', ['new'])
    retireAccess(store)
    expect(store.listDevices()).toHaveLength(1)
    expect(store.getSetting('execution.grants.v1', null)).toEqual(['new'])
  } finally {
    store.close()
  }
})

test('a malformed legacy grant rolls back the whole retirement before opening any services', () => {
  const store = openStore(directory())
  try {
    store.saveDevice({ id: 'p', tokenHash: 'fixture', name: 'Phone', createdAt: 1 })
    store.daemons.save('bad', {}, 1)
    expect(() => retireAccess(store)).toThrow()
    expect(store.listDevices()).toHaveLength(1)
    expect(store.daemons.list()).toHaveLength(1)
  } finally {
    store.close()
  }
})

test('only an explicit start-empty decision can replace a quarantined active database', async () => {
  const dir = directory()
  openStore(dir).close()
  ;(await ownProfile(dir, true))()
  writeFileSync(join(dir, 'pitter.db'), 'damaged')
  expect(() => openStore(dir)).toThrow(QuarantinedDatabase)
  const error = await ownProfile(dir, true).catch((e: unknown) => e)
  if (!(error instanceof QuarantinedDatabase)) throw Error('Expected to offer recovery again')
  error.startEmpty()
  const release = await ownProfile(dir, true)
  try {
    openStore(dir).close()
  } finally {
    release()
  }
})
