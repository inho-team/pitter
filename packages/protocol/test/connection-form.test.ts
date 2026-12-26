import { describe, expect, it } from 'vitest'
import {
  type Connection,
  ConnectionCreate,
  ConnectionUpdate,
  connectionDraftOf,
  canSaveConnection,
  connectionCreateOf,
  connectionUpdateOf,
} from '../src/index.js'

const saved: Connection = {
  id: 'remote',
  host: 'example.org',
  user: 'alice',
  port: 2222,
  name: 'Test',
  kind: 'ssh',
  auth: 'key',
  production: true,
  via: 'relay',
  group: 'work',
  saved: { privateKey: true, password: false, passphrase: true },
  createdAt: 0,
}
const draft = connectionDraftOf(saved)
describe('connection-form.ts', () => {
  it('starts new connections independently with the SSH default port', () => {
    const fresh = connectionDraftOf()
    fresh.host = 'example.org'
    expect(connectionDraftOf()).toMatchObject({ host: '', port: '22', name: '', user: '', auth: 'password' })
    expect(canSaveConnection(fresh)).toBe(false)
  })
  it('retains only public fields when opening an existing connection', () => {
    expect(draft).toMatchObject({
      name: 'Test',
      host: 'example.org',
      port: '2222',
      user: 'alice',
      auth: 'key',
      group: 'work',
      production: true,
      via: 'relay',
      keyFrom: 'text',
      keyPath: '',
      privateKey: '',
      password: '',
      passphrase: '',
      forget: false,
    })
    expect(canSaveConnection(draft)).toBe(false)
    expect(canSaveConnection(draft, saved)).toBe(true)
    expect(connectionUpdateOf(draft, saved)).not.toHaveProperty('secrets')
  })
  it.each(['1', '65535', ' 22 '])('accepts port %s', (port) => {
    expect(canSaveConnection({ ...draft, port }, saved)).toBe(true)
  })
  it.each(['', '0', '65536', '22.5', '2e2', '-22'])('rejects port %s', (port) => {
    expect(canSaveConnection({ ...draft, port }, saved)).toBe(false)
  })
  it.each([
    { name: ' ' },
    { host: '' },
    { host: 'a b' },
    { user: 'a b' },
    { user: '' },
    { keyFrom: 'file' as const, keyPath: ' ' },
  ])('rejects incomplete fields %j', (patch) => {
    expect(canSaveConnection({ ...draft, ...patch }, saved)).toBe(false)
  })
  it('uses only secrets from the active authentication method', () => {
    const input = { ...draft, privateKey: ' key text  ', password: 'pw', passphrase: 'phrase' }
    const create = connectionCreateOf(input)
    expect(create.secrets).toEqual({ privateKey: 'key text\n', passphrase: 'phrase' })
    expect(ConnectionCreate.safeParse(create).success).toBe(true)
    expect(connectionCreateOf({ ...input, auth: 'password' }).secrets).toEqual({ password: 'pw' })
    for (const auth of ['agent', 'keyboard'] as const) {
      expect(canSaveConnection({ ...draft, auth })).toBe(true)
      expect(connectionCreateOf({ ...input, auth })).not.toHaveProperty('secrets')
    }
  })
  it('clears the relay and saved secrets on an authentication switch', () => {
    const update = connectionUpdateOf({ ...draft, auth: 'password', via: '', group: '', password: 'new' }, saved)
    expect(update).toEqual({
      name: 'Test',
      host: 'example.org',
      user: 'alice',
      port: 2222,
      auth: 'password',
      production: true,
      via: null,
      group: null,
      color: null,
      keyPath: null,
      secrets: { privateKey: null, passphrase: null, password: 'new' },
    })
    expect(ConnectionUpdate.safeParse(update).success).toBe(true)
  })
  it('switches to a key file and forgets the passphrase only on request', () => {
    const file = { ...draft, keyFrom: 'file' as const, keyPath: ' /tmp/test.key ' }
    expect(canSaveConnection(file)).toBe(true)
    expect(connectionUpdateOf(file, saved)).toMatchObject({ keyPath: '/tmp/test.key', secrets: { privateKey: null } })
    expect(connectionUpdateOf({ ...file, forget: true }, saved).secrets).toEqual({ privateKey: null, passphrase: null })
    expect(connectionUpdateOf({ ...draft, forget: true, passphrase: 'new' }, saved).secrets).toEqual({
      passphrase: 'new',
    })
  })
})
