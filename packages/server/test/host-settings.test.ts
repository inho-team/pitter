import { expect, test, vi } from 'vitest'
import type { TeamsSnapshot } from '@pitter/protocol'
import { localHost as rig, terminalHost } from './local-host-fixture.js'
import { resolveProjectDefaults } from '../src/projects/resolve-project-defaults.js'
import { projectServices } from '../src/hosts/local-project-github.js'
import * as previews from '../src/knowledge/link-preview.js'

test('each field uses project, team, bot then device without carrying models across engines', () => {
  const team = { leadId: 'lead', model: 'team' }
  const bot = { engine: 'claude' as const, model: 'bot', effort: 'high', instructions: 'Check.' }
  const device = { model: 'device', language: 'en' as const }
  expect(resolveProjectDefaults({ model: 'project', instructions: '' }, team, bot, device)).toEqual({
    engine: 'claude',
    model: 'project',
    leadId: 'lead',
    effort: 'high',
    language: 'en',
    instructions: '',
  })
  expect(resolveProjectDefaults({}, team, bot, device).model).toBe('team')
  expect(resolveProjectDefaults({}, {}, bot, device).model).toBe('bot')
  expect(resolveProjectDefaults({}, {}, {}, device).model).toBe('device')
  const changed = resolveProjectDefaults({ engine: 'codex' }, {}, bot, {})
  expect(changed.model).toBeUndefined()
  expect(changed.effort).toBeUndefined()
  expect(resolveProjectDefaults({ access: 'auto' }, {}, { engine: 'antigravity' }, {}).access).toBe('ask')
})

test('project settings separate saved overrides from inheritance and reject invalid replacements', async () => {
  const { req, hostId, repoId } = await rig(true)
  const path = '/api/v1/hosts/' + hostId + '/project-hub/' + repoId
  const save = (input: unknown) => req(path, { method: 'PUT', body: JSON.stringify(input) })
  const initial = await req(path)
  expect(initial.status).toBe(200)
  expect(initial.headers.get('cache-control')).toBe('no-store')
  expect(await initial.json()).toMatchObject({ defaults: {}, effective: { access: 'ask' } })
  const values = { language: 'ko', model: 'small', limit: 3 }
  expect((await save(values)).status).toBe(200)
  for (const input of [{ limit: 0 }, { hostId }, { leadId: 'missing' }, { worktreeId: 'other' }])
    expect((await save(input)).status).toBe(400)
  expect(await (await req(path)).json()).toMatchObject({ defaults: values, effective: { ...values, access: 'ask' } })
  expect((await save({})).ok).toBe(true)
  expect(await (await req(path)).json()).toMatchObject({ defaults: {} })
  expect((await req(path + '-missing')).ok).toBe(false)
})

test('a team-only project follows its current lead until the project overrides a field', async () => {
  const { req, hostId, repoId } = await rig(true)
  const post = async (path: string, body: object) => {
    const response = await req('/api/v1/' + path, { method: 'POST', body: JSON.stringify(body) })
    expect(response.ok).toBe(true)
    return (await response.json()) as TeamsSnapshot
  }
  const members = await post('members', { name: 'Editor', engine: 'claude', instructions: 'Check style.' })
  const leadId = members.members.find((m) => m.name === 'Editor')!.id
  const teams = await post('teams', { name: 'Docs', color: 'purple', memberIds: [leadId], leadId })
  const teamId = teams.teams[0]!.id
  const path = '/api/v1/hosts/' + hostId + '/project-hub/' + repoId
  for (const overrides of [{}, { instructions: 'Check links.' }]) {
    const defaults = { teamId, ...overrides }
    expect((await req(path, { method: 'PUT', body: JSON.stringify(defaults) })).ok).toBe(true)
    expect(await (await req(path)).json()).toEqual({
      defaults,
      effective: { teamId, leadId, engine: 'claude', access: 'ask', instructions: 'Check style.', ...overrides },
    })
  }
})

test('local chat stays in ask mode and refused agent settings keep secrets private', async () => {
  const { req, logs, hostId } = await rig(true)
  const path = '/api/v1/hosts/' + hostId + '/launch-preferences/details'
  const permissions = path.replace('/details', '/chat-permissions')
  expect(await (await req(permissions)).json()).toEqual({ kind: 'legacy', mode: 'ask' })
  const select = (confirmed: boolean) =>
    req(permissions, { method: 'PATCH', body: JSON.stringify({ before: 'ask', mode: 'auto', confirmed }) })
  expect((await select(false)).status).toBe(400)
  expect((await select(true)).status).toBe(400)
  expect(await (await req(permissions)).json()).toEqual({ kind: 'legacy', mode: 'ask' })
  const r = await req(path + '/codex')
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  const { revision } = (await r.json()) as { revision: string }
  const input = { kind: 'setVariable', agent: 'codex', revision, name: 'TOKEN', value: 'private-token' }
  const patch = (v: unknown) => req(path, { method: 'PATCH', body: JSON.stringify(v) })
  expect((await patch(input)).status).toBe(400)
  expect((await patch({ ...input, confirmed: true, name: '__proto__' })).status).toBe(400)
  const failure = await patch({ ...input, confirmed: true })
  expect(failure.ok).toBe(false)
  expect(await failure.text()).not.toContain('private-token')
  expect(logs.join('')).not.toContain('private-token')
})

test('checks project Git action requests and does not cache the commands', async () => {
  const { req, hostId, repoId: id } = await rig(true)
  const path = '/api/v1/hosts/' + hostId + '/project-preferences/action'
  const r = await req(path + '?id=' + id + '&action=commitMessage')
  expect(r.status).toBe(200)
  expect(r.headers.get('Cache-Control')).toBe('no-store')
  const { revision } = (await r.json()) as { revision: string }
  const q = { id, agent: 'codex', action: 'commitMessage', revision }
  const lookup = (input: unknown) => req(path + '/models', { method: 'POST', body: JSON.stringify(input) })
  const catalog = await lookup(q)
  expect(catalog.status).toBe(200)
  expect(catalog.headers.get('Cache-Control')).toBe('no-store')
  expect(await catalog.json()).toMatchObject({ agent: 'codex', origin: 'probe' })
  for (const extra of [
    { action: 'fixChecks' },
    { revision: '' },
    { agentCmdOverrides: { codex: 'invalid' } },
    { worktree: 'other' },
  ])
    expect((await lookup({ ...q, ...extra })).status).toBe(400)
  const input = {
    id,
    action: 'commitMessage',
    revision,
    fields: { commandInputTemplate: '{basePrompt}' },
    confirmed: true,
  }
  const patch = (v: unknown) => req(path, { method: 'PATCH', body: JSON.stringify(v) })
  for (const bad of [
    { confirmed: false },
    { fields: { launchPreferences: { permissionMode: 'full-access' } } },
    { fields: { agentArgs: '\0' } },
    { action: 'conversationName' },
    { fields: { surface: 'chat' } },
    { fields: { commandInputTemplate: '  ' } },
  ]) {
    expect((await patch({ ...input, ...bad })).status).toBe(400)
  }
  const saved = await patch(input)
  expect(saved.headers.get('Cache-Control')).toBe('no-store')
  expect(await saved.json()).toMatchObject({ fields: input.fields })
  expect((await patch(input)).status).toBe(400)
})

test('the per-device shell API allows only known shell names on Windows', async () => {
  const { req, hostId } = await terminalHost()
  const url = '/api/v1/hosts/' + hostId + '/terminal-shell'
  const patch = (shell: unknown) => req(url, { method: 'PATCH', body: JSON.stringify({ shell }) })
  expect((await patch('cmd.exe')).status).toBe(400)
  expect((await patch('cmd.exe /c echo')).status).toBe(400)
  expect((await patch('git-bash')).status).toBe(400)
  expect((await patch('wsl.exe')).status).toBe(200)
  expect(await (await req(url)).json()).toMatchObject({ shell: 'wsl.exe', provider: 'daemon' })
  expect(await (await patch(null)).json()).toMatchObject({ shell: null })
})

test('checks the time range of the browser memory saver and keeps the setting after it is turned off', async () => {
  const { req } = await rig()
  const patch = (hours: number) =>
    req('/api/v1/settings', {
      method: 'PATCH',
      body: JSON.stringify({ browserGuestWorktreeRetentionBudget: false, browserMemorySaverHours: hours }),
    })
  for (const n of [1, 168, 8]) expect((await patch(n)).status).toBe(200)
  for (const n of [0, 2.5, 169]) expect((await patch(n)).status).toBe(400)
  expect(await (await req('/api/v1/settings')).json()).toMatchObject({
    browserGuestWorktreeRetentionBudget: false,
    browserMemorySaverHours: 8,
  })
})

test('hook commands are read only when asked for explicitly, and saving checks the confirmation and the format', async () => {
  const { req, hostId, repoId: id } = await rig(true)
  const path = '/api/v1/hosts/' + hostId + '/project-preferences/hooks'
  const send = (body: unknown, method = 'POST') => req(path, { method, body: JSON.stringify(body) })
  expect((await send({ id })).status).toBe(400)
  const got = await send({ id, readScripts: true })
  expect(got.status).toBe(200)
  expect(got.headers.get('Cache-Control')).toBe('no-store')
  const input = {
    id,
    revision: ((await got.json()) as { revision: string }).revision,
    fields: { setupRunPolicy: 'ask', commandSourcePolicy: 'local-only', setup: 'private', archive: '' },
  }
  for (const bad of [
    input,
    { ...input, confirmed: true, fields: { ...input.fields, other: 'abc' } },
    { ...input, confirmed: true, fields: { ...input.fields, setup: 'private\0' } },
  ]) {
    const r = await send(bad, 'PATCH')
    expect(r.status).toBe(400)
    expect(await r.text()).not.toContain('private')
  }
  const saved = await send({ ...input, confirmed: true }, 'PATCH')
  expect(saved.status).toBe(200)
  expect(saved.headers.get('Cache-Control')).toBe('no-store')
})

test('project connections and fork sync need confirmation and a separate request, and are not cached', async ({
  onTestFinished,
}) => {
  const accounts = vi.spyOn(projectServices, 'accounts').mockRejectedValue(new Error('offline'))
  const jira = vi.spyOn(projectServices, 'jira').mockResolvedValue({ connected: false, items: [] })
  onTestFinished(() => {
    accounts.mockRestore()
    jira.mockRestore()
  })
  const { req, hostId, repoId: id } = await rig(true)
  const send = (route: string, method: string, input: unknown) =>
    req('/api/v1/hosts/' + hostId + '/project-preferences/' + route, { method, body: JSON.stringify(input) })
  const get = await send('integrations', 'POST', { id })
  expect(get.status).toBe(200)
  expect(get.headers.get('Cache-Control')).toBe('no-store')
  const edit = { id, key: 'ghAccount', previous: null, value: { host: 'github.com', user: 'test' } }
  for (const bad of [
    edit,
    { ...edit, confirmed: true, value: { ...edit.value, token: 'private' } },
    { ...edit, confirmed: true, key: 'upstream' },
  ]) {
    const r = await send('integrations', 'PATCH', bad)
    expect(r.status).toBe(400)
    expect(await r.text()).not.toContain('private')
  }
  expect((await send('integrations', 'PATCH', { ...edit, confirmed: true })).status).toBe(400)
  expect((await send('integrations', 'PATCH', { ...edit, value: null, confirmed: true })).status).toBe(200)
  const sync = { id, upstream: { owner: 'test', repo: 'test' } }
  expect((await send('fork-sync', 'POST', sync)).status).toBe(400)
  expect((await send('fork-sync', 'POST', { ...sync, confirmed: true, worktree: 'other' })).status).toBe(400)
  expect(await (await send('fork-sync', 'POST', { ...sync, confirmed: true })).json()).toMatchObject({
    status: 'blocked',
    reason: 'missing-origin',
  })
})
test('does not cache the display rules, and refuses keys that are not allowed and relative paths', async () => {
  const { req, hostId } = await rig()
  const path = '/api/v1/hosts/' + hostId + '/project-preferences/visibility'
  const post = await req(path, { method: 'POST', body: '{}' })
  expect(post.headers.get('Cache-Control')).toBe('no-store')
  for (const fields of [
    { sources: [], builtIn: { other: 'show' }, custom: {} },
    { sources: [{ id: 'a', rootPath: '../dev' }], builtIn: {}, custom: {} },
  ]) {
    expect(
      (await req(path, { method: 'PATCH', body: JSON.stringify({ revision: 'a'.repeat(64), fields }) })).status,
    ).toBe(400)
  }
})

test('with previews off or a local address, passes nothing to the device and does not record the URL', async ({
  onTestFinished,
}) => {
  const { req, logs, hostId } = await rig()
  const fetchPreview = vi.spyOn(previews, 'previewLink').mockResolvedValue(null)
  onTestFinished(() => {
    fetchPreview.mockRestore()
  })
  const preview = (url: string) =>
    req('/api/v1/hosts/' + hostId + '/link-preview', { method: 'POST', body: JSON.stringify({ url }) })
  const url = 'https://example.org/?q=private-query'
  await preview('http://127.0.0.1')
  const result = await preview(url + '#part')
  expect(result.headers.get('cache-control')).toBe('no-store')
  await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ nativeChatLinkPreviews: false }) })
  expect(await (await preview(url)).json()).toBeNull()
  expect(fetchPreview.mock.calls.map(([url]) => url)).toEqual([url])
  expect(logs.join('')).not.toContain('private-query')
})

test('SSH settings refuse passwords and device-only fields and do not expose addresses in errors', async () => {
  const { req, hostId } = await rig()
  const send = (over: object) =>
    req('/api/v1/hosts/' + hostId + '/device-tools', {
      method: 'PATCH',
      body: JSON.stringify({
        kind: 'sshAdd',
        target: {
          label: 'test',
          host: 'private.example.test',
          username: '',
          port: 22,
          allowRemoteCliControl: false,
          ...over,
        },
      }),
    })
  for (const over of [
    { password: 'secret' },
    { identityFile: '-----BEGIN OPENSSH PRIVATE KEY-----' },
    { generation: 2 },
    { port: 0 },
    { port: 65536 },
    { relayGracePeriodSeconds: 59 },
    { relayGracePeriodSeconds: 604801 },
    { remoteRuntime: 'custom' },
    { host: '-invalid' },
    { proxyCommand: 'a\nb' },
  ]) {
    expect((await send(over)).status).toBe(400)
  }
  const r = await send({ relayGracePeriodSeconds: 0 })
  expect(r.status).toBe(400)
  expect(r.ok).toBe(false)
  expect(r.headers.get('Cache-Control')).toBe('no-store')
  expect(await r.text()).not.toContain('private.example.test')
})

test('legacy automation registration is rejected without disclosing the instructions', async () => {
  const { req, hostId } = await rig()
  const submit = (override: object) =>
    req('/api/v1/hosts/' + hostId + '/device-tools', {
      method: 'PATCH',
      body: JSON.stringify({
        kind: 'scheduleCreate',
        creationKey: '510c965d-73ef-41e6-9fcc-5b9e7c85968a',
        draft: {
          name: 'test',
          agentId: 'codex',
          repoId: 'demo',
          enabled: false,
          dtstart: 10,
          timezone: 'Asia/Seoul',
          rrule: 'FREQ=DAILY',
          missedRunGraceMinutes: 720,
          prompt: 'sensitive request',
          workspace: { mode: 'existing', id: 'main', reuseSession: false },
          ...override,
        },
      }),
    })
  for (const over of [
    { prompt: '  ' },
    { agentArgs: 'flags' },
    { precheck: { command: 'test' } },
    { workspace: { mode: 'new_per_run', setupDecision: 'run' } },
    { timezone: 'Unknown/place' },
    { missedRunGraceMinutes: 0 },
    { destination: { selector: { kind: 'self' } } },
  ]) {
    expect((await submit(over)).status).toBe(400)
  }
  const response = await submit({})
  expect(response.ok).toBe(false)
  expect(response.status).toBe(400)
  expect(await response.text()).not.toContain('sensitive request')
})

test('dictation settings refuse unknown values and wrong keys', async () => {
  const { req, hostId } = await rig()
  const send = (edit: object) =>
    req('/api/v1/hosts/' + hostId + '/speech/settings', { method: 'PATCH', body: JSON.stringify(edit) })
  for (const edit of [
    { op: 'enabled', enabled: true, apiKey: 'test-only' },
    { op: 'mode', mode: 'bad' },
    { op: 'keySet', apiKey: ' ', configured: true },
  ]) {
    const r = await send(edit)
    expect(r.status).toBe(400)
    expect(await r.text()).not.toContain('test-only')
  }
  const response = await send({ op: 'mode', mode: 'auto' })
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
})
