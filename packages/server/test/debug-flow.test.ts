import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, onTestFinished } from 'vitest'
import type { DebugReply, ApprovalPreview } from '@pitter/protocol'
import { screen, startTestServer } from './helpers.js'
import { Approvals } from '../src/shared/approvals.js'

test('local approvals stay off phone previews, subscribers and notifications', async () => {
  const service = new Approvals(
    () => {
      throw Error('unexpected notification')
    },
    async () => null,
  )
  let id = ''
  service.watch((requests) => expect(requests).toEqual([]))
  service.watch((requests) => {
    id = requests[0]?.id ?? ''
  }, true)
  const controller = new AbortController()
  const result = service.wait({
    summary: 'Review',
    impact: 'Local change',
    target: 'test',
    operation: 'file.edit',
    signal: controller.signal,
    localOnly: true,
  })
  await expect.poll(() => id).not.toBe('')
  expect(service.preview(id, 'device')).toBeUndefined()
  expect(service.preview(id, 'local')?.token).toBeTruthy()
  controller.abort()
  expect(await result).toBe('stale')
  expect(service.preview(id, 'device')).toBeUndefined()
})

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'debug-app-'))
  const folder = mkdtempSync(join(tmpdir(), 'debug-project-'))
  const { server, auth } = await startTestServer({}, { dataDir, orcaEnabled: false, cliPort: 0, externalPort: 0 })
  const desktop = await screen(server.url)
  onTestFinished(async () => {
    desktop.ws.close()
    await server.close()
    for (const dir of [dataDir, folder]) rmSync(dir, { recursive: true, force: true })
  })
  await server.openLocalProject!(folder)
  const get = async (url: string) => fetch(server.url + url, { headers: auth }).then((r) => r.json())
  const [host] = (await get('/api/v1/hosts')) as [{ id: string }]
  const [repo] = (await get('/api/v1/hosts/' + host.id + '/tree')) as [{ worktrees: [{ id: string }] }]
  const project = repo.worktrees[0].id
  const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }
  const post = (path: string, body: object, authorization = auth.authorization) =>
    fetch(server.url + path, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const request = (body: object, cli = false) =>
    post(cli ? '/cli/v1/debug' : '/api/v1/debug', { project, ...body }, cli ? 'Bearer ' + token : auth.authorization)
  const read = async (body: object, cli = false) => {
    const response = await request(body, cli)
    expect(response.status).toBe(200)
    return (await response.json()) as DebugReply
  }
  const reviewed = new Set<string>()
  async function approve(decision = 'approve', before?: () => void) {
    const pending = () =>
      desktop
        .ofType('approvals.changed')
        .flatMap((m) => m.requests)
        .find((r) => r.state === 'pending' && !reviewed.has(r.id))
    await expect.poll(pending, { timeout: 4000 }).toBeDefined()
    const { id } = pending()!
    reviewed.add(id)
    before?.()
    const path = '/api/v1/approvals/' + id
    const { token, digest, impact } = (await get(path)) as ApprovalPreview
    expect((await post(path + '/decision', { decision, token, digest })).ok).toBe(true)
    return impact
  }
  return { folder, read, request, post, approve }
}

test('the desktop and local CLI share a real breakpoint, approve a patch and retry without losing failed output', async () => {
  const { folder, read, request, post, approve } = await setup()
  const file = 'login.cjs'
  const path = join(folder, file)
  const original = [
    'function login(name) {',
    '  const label = name.trim()',
    "  return label || 'Guest'",
    '}',
    'console.log(login(null))',
  ].join('\n')
  writeFileSync(path, original)
  expect((await post('/cli/v1/debug', { op: 'list', project: 'other' })).status).toBe(401)
  expect((await request({ op: 'list', project: 'other' })).status).toBe(409)
  const list = async () => (await read({ op: 'list' }, true)).profiles![0]!
  async function start(parent?: string) {
    const { id: profile, digest } = await list()
    const pending = read({ op: 'start', profile, digest, breakpoint: { file, line: 2 }, parent }, true)
    expect(await approve()).toContain(file)
    const id = (await pending).run!.id
    const state = () => read({ op: 'read', id })
    await expect.poll(async () => (await state()).run?.phase, { timeout: 5000 }).toBe('paused')
    const paused = (await state()).run!
    expect(paused.frames[0]).toMatchObject({ file, line: 2, locals: { name: 'null' } })
    const action = { op: 'control', action: 'continue', id, generation: paused.generation }
    await read(action, true)
    expect((await request(action)).status).toBe(409)
    await expect.poll(async () => (await state()).run?.phase, { timeout: 5000 }).toBe('ended')
    return state()
  }
  const first = await start()
  const id = first.run!.id
  expect(first.run?.code).not.toBe(0)
  expect(first.lines?.some((l) => l.text.includes('TypeError'))).toBe(true)
  expect((await request({ op: 'source', id, file: '../outside.js', line: 1 })).status).toBe(409)
  const src = read({ op: 'source', id, file, line: 2 }, true)
  await approve()
  const digest = (await src).source!.digest
  const patch = { op: 'patch', id, file, digest, oldText: 'name.trim()', newText: "(name ?? '').trim()" }
  const denied = request(patch, true)
  await approve('deny')
  expect((await denied).status).toBe(403)
  expect(readFileSync(path, 'utf8')).toBe(original)
  const accepted = read(patch, true)
  expect(await approve()).toContain('+ ' + patch.newText)
  await accepted
  expect((await request(patch, true)).status).toBe(409)
  const second = await start(id)
  expect(second.run).toMatchObject({ parent: id, code: 0 })
  expect(second.lines?.some((l) => l.text.includes('Guest'))).toBe(true)
  expect((await read({ op: 'read', id })).lines).toEqual(first.lines)
}, 30000)

test('approval cannot launch a replaced program', async () => {
  const { folder, read, request, approve } = await setup()
  const path = join(folder, 'index.js')
  writeFileSync(path, 'console.log(1)')
  const { id: profile, digest } = (await read({ op: 'list' })).profiles![0]!
  const pending = request({ op: 'start', profile, digest })
  await approve('approve', () => writeFileSync(path, 'console.log(2)'))
  expect((await pending).status).toBe(409)
  expect((await read({ op: 'list' })).runs).toEqual([])
})
