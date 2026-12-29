import { randomUUID } from 'node:crypto'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ExecutionGrants, type ExecutionScope } from '../src/remote/execution-grants.js'
import { Peers } from '../src/remote/peers.js'
import { tempStore } from './temp-store.js'

const address = 'https://host.example.ts.net'
const scope: ExecutionScope = {
  hostId: 'local',
  worktreeId: 'example/main',
  project: 'Example',
  capabilities: ['terminal'],
}
const box = {
  seal: async (text: string) => Buffer.from(text.split('').reverse().join('')),
  open: async (data: Buffer) => data.toString().split('').reverse().join(''),
}
function setup() {
  const a = tempStore()
  const b = tempStore()
  const host = new ExecutionGrants(a)
  const client = new ExecutionGrants(b, box)
  const { invite, expiresAt } = host.invite(address, scope)
  const { body } = client.prepare(invite)
  return { a, b, host, client, invite, expiresAt, body }
}

test('only the intended computer can accept a compatible claim once', () => {
  const { host, body } = setup()
  expect(() => host.accept({ ...body, target: randomUUID() })).toThrow()
  expect(() => host.accept({ ...body, version: 2 })).toThrow()
  expect(() => host.accept({ ...body, scope })).toThrow()
  expect(host.list()).toEqual([])
  const reply = host.accept(body)
  expect(reply.scope).toEqual(scope)
  expect(() => host.accept(body)).toThrow()
  expect(host.list()).toHaveLength(1)
})

test('invitations expire at five minutes and do not survive restart', () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { a, host, body, expiresAt } = setup()
  expect(() => new ExecutionGrants(a).accept(body)).toThrow()
  vi.setSystemTime(expiresAt)
  expect(() => host.accept(body)).toThrow()
})

test('each project has an independent credential and revocation survives restart', async () => {
  const { a, b, host, client, invite, body } = setup()
  const reply = host.accept(body)
  const { id, token } = reply
  const saved = await client.save(invite, reply)
  const second = host.invite(address, { ...scope, project: 'Other', worktreeId: 'other/main', capabilities: ['chat'] })
  const other = host.accept(client.prepare(second.invite).body)
  const listener = new ExecutionGrants(a)
  const caller = new ExecutionGrants(b, box)
  expect(a.replica.identity()).toBeFalsy()
  expect(b.replica.identity()).toBeFalsy()
  expect(await caller.caller(id)).toEqual({ ...saved, address, token })
  expect(listener.authorize(id, token, 1, 'terminal')).toEqual({ ...scope, id, name: body.name, role: 'listener' })
  expect(() => listener.authorize(id, token, 2)).toThrow()
  expect(() => listener.authorize(id, token, 1, 'chat')).toThrow()
  expect(() => listener.authorize(other.id, token, 1)).toThrow()
  expect(() => caller.authorize(id, token, 1)).toThrow()
  expect(caller.list()).toEqual([{ ...scope, id, name: reply.name, role: 'caller' }])
  expect(listener.revoke(id)).toBe(true)
  expect(() => host.authorize(id, token, 1)).toThrow()
  expect(new ExecutionGrants(a).get(id)).toBeUndefined()
  expect(listener.authorize(other.id, other.token, 1, 'chat').project).toBe('Other')
  expect(caller.revoke(id)).toBe(true)
  await expect(client.caller(id)).rejects.toThrow()
})

test('record sync credentials cannot run commands or redeem execution codes', () => {
  const { a, host, body } = setup()
  const peers = new Peers(a, undefined)
  const { invite } = peers.invite(address)
  const sync = peers.accept({ target: invite.id, name: 'Caller', id: body.id, code: invite.code })
  expect(() => host.accept({ ...body, code: invite.code, target: invite.id })).toThrow()
  const before = a.replica.page(0)
  const { id } = host.accept(body)
  expect(a.replica.page(0)).toEqual(before)
  expect(() => host.authorize(id, sync.token, 1)).toThrow()
  expect(() => host.authorize(body.id, sync.token, 1)).toThrow()
})

test('joining requires a trusted address, key storage and matching version and target', async () => {
  const { b, host, client, invite, body } = setup()
  const reply = host.accept(body)
  expect(() => new ExecutionGrants(b).prepare(invite)).toThrow()
  expect(() => new ExecutionGrants(b, box).prepare({ ...invite, id: body.id })).toThrow()
  expect(() => client.prepare({ ...invite, address: 'https://example.com' })).toThrow()
  await expect(client.save(invite, { ...reply, target: randomUUID() })).rejects.toThrow()
  await expect(client.save(invite, { ...reply, version: 2 })).rejects.toThrow()
  await expect(client.save(invite, { ...reply, scope: { ...scope, capabilities: ['shell'] } })).rejects.toThrow()
  expect(client.list()).toEqual([])
})

test('revocation during keychain access prevents the pending request from using the token', async () => {
  const { host, client, body, invite } = setup()
  const reply = host.accept(body)
  await client.save(invite, reply)
  const pending = client.caller(reply.id)
  client.revoke(reply.id)
  await expect(pending).rejects.toThrow()
})

test('a fresh invitation replaces the old code and snapshots its own scope', () => {
  const { host, client, body } = setup()
  const selection: ExecutionScope = { ...scope, capabilities: ['chat'] }
  const { invite } = host.invite(address, selection)
  selection.capabilities.push('terminal')
  expect(() => host.accept(body)).toThrow()
  const reply = host.accept(client.prepare(invite).body)
  expect(reply.scope.capabilities).toEqual(['chat'])
})
