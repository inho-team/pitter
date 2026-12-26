import { DatabaseSync } from 'node:sqlite'
import { DraftLayers, resolveDraft, starter, type DraftEdit, type DraftTarget } from '@pitter/protocol'
import { Hono } from 'hono'
import { test, expect, onTestFinished } from 'vitest'
import { settings } from '../src/storage/settings.js'
import { draftRoute, draftKeys, draftSettings } from '../src/hosts/templates.js'

function setup() {
  const db = new DatabaseSync(':memory:')
  onTestFinished(() => db.close())
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)')
  const store = settings(db)
  const hosts = {
    worktrees: async () => ({
      repos: [{ id: 'a', groupId: 'g' }, { id: 'b', groupId: 'g' }, { id: 'c' }],
      worktrees: [{ id: 'w', repoId: 'a' }],
    }),
  }
  const api = {
    templates: async (target: DraftTarget, edit?: DraftEdit) =>
      draftSettings(store, await draftKeys(hosts, target), edit),
  }
  const app = new Hono()
  app.on(['POST', 'PATCH'], '/templates', draftRoute(api))
  app.on(['POST', 'PATCH'], '/phone', draftRoute(api, true))
  return (input: unknown, method = 'PATCH', path = '/templates') =>
    app.request(path, { method, body: JSON.stringify(input) })
}
const target = { host: 'h', project: 'a' }
const edit = {
  target,
  name: 'pr_body',
  scope: 'project',
  previous: null,
  draft: starter('pr_body', 'ko'),
  approved: true,
}
test('settings isolate projects, groups and hosts while allowing a blank override and reset', async () => {
  const request = setup()
  const body = async (q: DraftTarget) =>
    resolveDraft(DraftLayers.parse(await (await request(q, 'POST')).json()), 'pr_body').draft.body
  for (const scope of ['personal', 'workspace', 'project']) {
    expect(
      (await request({ ...edit, scope, draft: { ...edit.draft, body: scope === 'project' ? '' : scope } })).status,
    ).toBe(200)
  }
  expect(await body({ host: 'h', worktree: 'w' })).toBe('')
  expect(await body({ ...target, project: 'b' })).toBe('workspace')
  expect(await body({ ...target, project: 'c' })).toBe('personal')
  expect(await body({ ...target, host: 'other' })).toBe('personal')
  expect((await request({ ...edit, previous: { ...edit.draft, body: '' }, draft: null })).status).toBe(200)
  expect(await body(target)).toBe('workspace')
})
test('rejects stale, unapproved, unknown and mobile writes', async () => {
  const request = setup()
  expect((await request({ ...edit, approved: false })).status).toBe(400)
  expect((await request({ ...edit, target: { personal: true } })).status).toBe(400)
  expect((await request({ ...edit, target: { host: 'h', project: 'missing' } })).status).toBe(400)
  expect((await request(edit, 'PATCH', '/phone')).status).toBe(403)
  expect((await request(edit)).status).toBe(200)
  expect((await request({ ...edit, draft: null })).status).toBe(400)
  expect(await (await request(target, 'POST', '/phone')).json()).toEqual({ project: { pr_body: edit.draft } })
})
