import { EventEmitter } from 'node:events'
import { test, expect } from 'vitest'
import { Forwards } from '../src/browser/forward.js'
import { localCli } from '../src/app/cli-git.js'
import type { CliServices } from '../src/cli/cli-access.js'
import type { ReviewDeps } from '../src/git/review-routes.js'
import type { WorktreeService } from '../src/git/worktree-service.js'

function fixture(approved = true) {
  const calls: string[] = []
  const head = 'a'.repeat(40)
  const status = async () => ({
    head,
    branch: 'fix',
    changes: [],
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    operation: 'unknown',
  })
  const hosts = Object.assign(new EventEmitter(), {
    gitFor: () => ({
      git: {
        status,
        act: async () => {
          calls.push('git.act')
        },
      },
      reviews: {
        pushAllowed: async () => true,
        checks: async () => [],
        create: async () => {
          calls.push('review.create')
          return { state: 'created' }
        },
      },
    }),
  })
  const cli = {
    approvals: { wait: async () => (approved ? 'approved' : 'denied') },
    lookup: { local: () => ({ local: true }), hosts: () => [] },
  } as unknown as CliServices
  const forwards = new Forwards({
    remote: () => false,
    blocked: () => true,
    open: async () => {
      throw new Error('unreachable')
    },
  })
  const app = localCli(cli, 'local', { hosts } as unknown as ReviewDeps, {} as WorktreeService, forwards)
  const post = (path: string, body: unknown, token = 'local') =>
    app.request('/git/' + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const input = {
    worktree: 'w',
    branch: 'fix',
    repo: { owner: 'me', repo: 'app' },
    base: 'main',
    title: 'Fix',
    body: 'test',
    push: true,
    draft: false,
  }
  return { app, post, head, input, hosts, calls }
}
test('only the local CLI token can reach Git actions and normal CLI requests still work', async () => {
  const f = fixture()
  expect(
    (await f.app.request('/agent-usage', { method: 'POST', headers: { authorization: 'Bearer remote' } })).status,
  ).toBe(401)
  expect(
    (await f.app.request('/settings', { method: 'POST', headers: { authorization: 'Bearer remote' } })).status,
  ).toBe(401)
  expect(
    (await f.app.request('/templates', { method: 'PATCH', headers: { authorization: 'Bearer local' }, body: '{}' }))
      .status,
  ).toBe(403)
  for (const path of ['review', 'checks', 'status', 'sweep'])
    expect((await f.post(path, {}, 'remote')).status).toBe(401)
  expect((await f.app.request('/hosts', { headers: { authorization: 'Bearer local' } })).status).toBe(200)
  expect((await f.app.request('/hosts')).status).toBe(401)
  for (const method of ['POST', 'PATCH'])
    expect((await f.app.request('/templates', { method, headers: { authorization: 'Bearer remote' } })).status).toBe(
      401,
    )
  expect(f.calls).toEqual([])
})
test('a CLI token alone cannot publish a PR', async () => {
  const f = fixture(false)
  expect((await f.post('review', { host: 'h', input: f.input, head: f.head })).status).toBe(403)
  expect(f.calls).toEqual([])
})
test('the verified head is checked before a push or creation', async () => {
  const f = fixture()
  const request = { host: 'h', input: f.input, head: f.head }
  expect(await (await f.post('review', { ...request, head: 'other' })).json()).toMatchObject({
    state: 'failed',
    reason: 'changed',
  })
  expect(f.calls).toEqual([])
  expect(await (await f.post('review', request)).json()).toMatchObject({ state: 'created' })
  expect(f.calls).toEqual(['git.act', 'review.create'])
})
test('check waits wake on host changes and detach listeners', async () => {
  const f = fixture()
  const waiting = f.post('checks', { host: 'h', input: { worktree: 'w', number: 1, head: f.head }, wait: true })
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(f.hosts.listenerCount('tree')).toBe(1)
  f.hosts.emit('tree', 'other')
  expect(f.calls).toEqual([])
  f.hosts.emit('tree', 'h')
  expect(await (await waiting).json()).toEqual({ checks: [] })
  expect(f.hosts.listenerCount('tree')).toBe(0)
})

test('forward metadata and creation require the local CLI bearer token', async () => {
  const { app } = fixture()
  for (const method of ['GET', 'POST']) {
    for (const headers of [undefined, { authorization: 'Bearer remote' }])
      expect((await app.request('/forwards', { method, headers })).status).toBe(401)
  }
  expect(await (await app.request('/forwards', { headers: { authorization: 'Bearer local' } })).json()).toEqual({
    forwards: [],
  })
})

test('exports are restricted to the local CLI', async () => {
  const { app } = fixture()
  expect((await app.request('/export', { headers: { authorization: 'Bearer remote' } })).status).toBe(401)
})
