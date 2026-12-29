import { Hono } from 'hono'
import { test, expect, vi } from 'vitest'
import { DriveService } from '../src/connections/drive-service.js'
import { driveTarget } from '../src/connections/drive-access.js'
import { mountDrive, GoogleAuthError } from '../src/connections/drive-routes.js'

test('agent access is local, opt-in and checked against fresh parent IDs, including shortcut targets', async () => {
  const policy = {
    enabled: true,
    local: true,
    folders: new Map([
      ['allowed', 'upload'],
      ['restricted', 'read'],
    ] as const),
  }
  const items: Record<string, Awaited<ReturnType<Parameters<typeof driveTarget>[3]>>> = {
    allowed: { kind: 'folder' },
    nested: { kind: 'folder', parent: 'allowed' },
    restricted: { kind: 'folder', parent: 'allowed' },
    inside: { kind: 'file', parent: 'nested' },
    outside: { kind: 'file', parent: 'other' },
    link: { kind: 'shortcut', target: 'inside' },
    escape: { kind: 'shortcut', target: 'outside' },
    loop: { kind: 'shortcut', target: 'loop' },
    cycle: { kind: 'folder', parent: 'cycle' },
  }
  const lookup = vi.fn(async (id: string) => items[id])
  for (const flags of [{ enabled: false }, { local: false }, { folders: new Map() }])
    expect(await driveTarget({ ...policy, ...flags }, 'inside', 'read', lookup)).toBeUndefined()
  expect(lookup).not.toHaveBeenCalled()
  expect(await driveTarget(policy, 'link', 'read', lookup)).toBe('inside')
  expect(await driveTarget(policy, 'nested', 'upload', lookup)).toBe('nested')
  expect(await driveTarget(policy, 'restricted', 'upload', lookup)).toBeUndefined()
  expect(await driveTarget(policy, 'inside', 'upload', lookup)).toBeUndefined()
  for (const id of ['escape', 'outside', 'loop', 'cycle', 'missing'])
    expect(await driveTarget(policy, id, 'read', lookup)).toBeUndefined()
  items.nested = { kind: 'folder', parent: 'other' }
  expect(await driveTarget(policy, 'link', 'read', lookup)).toBeUndefined()
})

function fixture(phone?: () => boolean) {
  const app = new Hono()
  const login = {
    status: vi.fn(() => ({ connected: true, token: 'fixture-access' })),
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
  }
  mountDrive(app, new DriveService(login, { getSetting: vi.fn(), setSetting: vi.fn() }), phone)
  return { login, post: (action: string) => app.request('/api/v1/drive/' + action, { method: 'POST' }) }
}
test('locked phones cannot access any Drive route and unlocked phones cannot manage the account', async () => {
  let unlocked = false
  const { login, post } = fixture(() => unlocked)
  for (const action of ['open', 'connect', 'disconnect']) expect((await post(action)).status).toBe(403)
  expect(login.status).not.toHaveBeenCalled()
  unlocked = true
  for (const action of ['connect', 'disconnect']) expect((await post(action)).status).toBe(403)
  expect(login.connect).not.toHaveBeenCalled()
  expect(login.disconnect).not.toHaveBeenCalled()
  const res = await post('open')
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(await res.json()).toEqual({ connected: true, manage: false })
})
test('desktop account management returns only status and safe failures', async () => {
  const { login, post } = fixture()
  for (const action of ['open', 'connect', 'disconnect'])
    expect(await (await post(action)).json()).toEqual({ connected: true, manage: true })
  expect(login.connect).toHaveBeenCalledOnce()
  expect(login.disconnect).toHaveBeenCalledOnce()
  for (const [reason, status] of [
    ['network', 502],
    ['storage', 503],
    ['signin', 403],
  ] as const) {
    login.connect.mockRejectedValueOnce(new GoogleAuthError(reason))
    expect((await post('connect')).status).toBe(status)
  }
  login.connect.mockRejectedValueOnce(new Error('fixture-access'))
  expect(await (await post('connect')).text()).not.toContain('fixture-access')
})
