import { expect, test } from 'vitest'
import { rig } from './settings-rig.js'

const missing = '/api/v1/hosts/removed/'
const project = missing + 'project-preferences/'

test('settings for a removed computer never fall back to another computer', async () => {
  const { req } = await rig()
  for (const path of [
    'preferences',
    'device-tools/mcp',
    'quick-commands',
    'cleanup-rules',
    'cleanup-rules/report',
    'launch-preferences',
    'launch-preferences/chat-permissions',
    'launch-preferences/details/codex',
    'project-preferences',
    'project-preferences/git-defaults',
    'project-preferences/action?id=one&action=commitMessage',
  ]) {
    const response = await req(missing + path)
    expect(response.status, path).toBe(404)
    expect(await response.json(), path).toMatchObject({ code: 'host_not_found' })
  }
  const change = await req(missing + 'project-preferences', {
    method: 'PATCH',
    body: JSON.stringify({ id: 'one', updates: { displayName: 'Wrong computer' } }),
  })
  expect(change.status).toBe(404)
  expect(await change.json()).toMatchObject({ code: 'host_not_found' })
})

test('project settings on a removed computer do not cache or echo private requests', async () => {
  const { req } = await rig()
  const id = 'private-project'
  const revision = 'a'.repeat(64)
  for (const [method, path, input] of [
    ['POST', 'visibility', { id }],
    ['POST', 'integrations', { id }],
    ['PATCH', 'integrations', { id, key: 'ghAccount', previous: null, value: null, confirmed: true }],
    ['POST', 'fork-sync', { id, upstream: { owner: 'test', repo: 'test' }, confirmed: true }],
    ['POST', 'setup-preview', { id, baseBranch: 'main' }],
    ['POST', 'hooks', { id, readScripts: true }],
    [
      'PATCH',
      'hooks',
      {
        id,
        revision,
        confirmed: true,
        fields: { setupRunPolicy: 'ask', commandSourcePolicy: 'auto', setup: 'private-command', archive: '' },
      },
    ],
  ] as const) {
    const response = await req(project + path, { method, body: JSON.stringify(input) })
    expect(response.status, path).toBe(400)
    expect(response.headers.get('cache-control'), path).toBe('no-store')
    const body = await response.json()
    expect(body, path).toMatchObject({ code: 'bad_request' })
    expect(JSON.stringify(body), path).not.toContain('private-')
  }
})
