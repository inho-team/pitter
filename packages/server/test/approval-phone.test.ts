import { providers, ports } from './local-workflow-fixture.js'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/storage/store.js'
import { phoneFetch, proof } from './socket-ticket.js'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UNLOCK_HEADER, type Unlocked, type ApprovalPreview } from '@pitter/protocol'
import { expect, test, vi, onTestFinished } from 'vitest'
import { pair, start } from './external-fixture.js'
import { screen } from './helpers.js'

const scenarios = ['approve', 'move', 'edit', 'cancel', 'unreadable scenes', 'deny']
test.each(scenarios)('assistant plan, private push, paired decision and completion: %s', async (scenario) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-approval-'))
  onTestFinished(() => rmSync(dataDir, { force: true, recursive: true }))
  const keyDir = join(dataDir, 'push-keys')
  mkdirSync(keyDir)
  writeFileSync(
    join(keyDir, 'AuthKey_ABCDE12345.p8'),
    generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
  )
  writeFileSync(join(keyDir, 'apple-team.txt'), 'TEAM123456\n')
  // A malformed optional catalog must not stop chat, enrollment, or approval.
  if (scenario === 'unreadable scenes') {
    openStore(dataDir).close()
    const db = new DatabaseSync(join(dataDir, 'pitter.db'))
    try {
      db.exec("INSERT INTO scenes VALUES ('broken','null',1)")
    } finally {
      db.close()
    }
  }
  const sent: string[] = []
  const responses: string[] = []
  let folder = ''
  const localProviders = providers(async (turn) => {
    folder = turn.cwd
    turn.item({ id: 'plan', kind: 'assistant', revision: 1, text: 'I will merge after review.' })
    const choice = await turn.approve({
      id: 'merge',
      revision: 1,
      kind: 'approval',
      approval: {
        title: 'secret question',
        reason: undefined,
        detail: 'git merge secret-branch',
        requiredPath: '/secret-file',
        state: 'pending',
        options: [
          { id: 'all', intent: 'allow_always', label: 'Always' },
          { id: 'yes', intent: 'allow_once', label: 'Allow' },
          { id: 'no', intent: 'reject_once', label: 'Deny' },
        ],
      },
    })
    responses.push(choice)
    turn.item({ id: 'result', kind: 'assistant', revision: 1, text: 'Finished' })
  })
  const t = await start('ok', undefined, {
    ...ports,
    botsDir: join(dataDir, 'bots'),
    localProviders,
    dataDir,
    pushApns: async (_url, _headers, body) => {
      sent.push(body)
      return { status: 200, body: '' }
    },
  })
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  let grant: string | undefined
  const phone = (path: string, body?: object) =>
    phoneFetch(ext + '/api/v1/' + path, {
      headers: { cookie, ...(grant ? { [UNLOCK_HEADER]: grant } : {}), 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
  expect((await phone('push/app', { platform: 'ios', token: 'ab'.repeat(32), lang: 'en' })).ok).toBe(true)
  const client = await screen(t.server.url)
  try {
    if (scenario === 'unreadable scenes') {
      expect((await t.local('/api/v1/scenes')).status).toBe(500)
      expect(client.ofType('scenes.changed')).toEqual([])
    } else {
      await vi.waitFor(() => expect(client.ofType('scenes.changed')).toHaveLength(1))
    }
    const [{ id: hostId }] = (await (await t.local('/api/v1/hosts')).json()) as [{ id: string }]
    expect(folder).toBe('')
    client.send({ type: 'agent.assistant', hostId, text: 'Prepare a merge plan for my review', reqId: 'reviewed' })
    await vi.waitFor(() => expect(client.ofType('agent.created')).toHaveLength(1))
    const sessionId = client.ofType('agent.created')[0]!.sessionId
    const push = () => sent.find((b) => b.includes('"category":"approval"'))
    await vi.waitFor(() => expect(push()).toBeDefined())
    expect(sent).toHaveLength(1)
    expect(push()).not.toMatch(/secret|git merge|private|token|digest/)
    const { approvalId } = JSON.parse(push()!).body
    const path = 'approvals/' + approvalId
    expect((await phoneFetch(ext + '/api/v1/' + path)).status).toBe(401)
    const preview = (await (await phone(path)).json()) as ApprovalPreview
    const itemId = preview.session!.itemId
    expect(preview.session).toMatchObject({ hostId, sessionId, revision: 1 })
    client.send({
      type: 'agent.approve',
      reqId: 'bypass',
      hostId,
      sessionId,
      itemId,
      revision: 1,
      optionId: 'all',
    })
    await vi.waitFor(() => expect(client.ofType('error').some((e) => e.reqId === 'bypass')).toBe(true))
    const bypass = await phoneFetch(ext + '/api/v1/push/app/reply', {
      method: 'POST',
      headers: {
        dpop: proof(ext + '/api/v1/push/app/reply'),
        authorization: 'Bearer ' + cookie.slice(cookie.indexOf('=') + 1),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        v: 1,
        type: 'agent.approve',
        hostId,
        sessionId,
        itemId,
        revision: 1,
        optionId: 'yes',
      }),
    })
    expect(bypass.status).toBe(409)
    expect(responses).toEqual([])
    const { token, digest, impact } = (await (await phone(path)).json()) as ApprovalPreview
    expect(impact).toContain('git merge')
    const decision = { token, digest, decision: 'approve' }
    expect((await phone(path + '/decision', decision)).status).toBe(403)
    expect(responses).toEqual([])
    if (scenario === 'deny') {
      expect((await phone(path + '/decision', { ...decision, decision: 'deny' })).ok).toBe(true)
      await vi.waitFor(() => expect(responses).toEqual(['no']))
      return
    }
    await t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: '482913' }) })
    grant = ((await (await phone('unlock/pin', { pin: '482913' })).json()) as Unlocked).token
    expect(await (await phone(path)).json()).toMatchObject({ state: 'pending', digest })
    if (scenario === 'cancel') {
      client.send({ type: 'agent.attach', hostId, sessionId, reqId: 'open' })
      await vi.waitFor(() => expect(client.ofType('agent.snapshot').at(-1)?.sessionId).toBe(sessionId))
      client.send({ type: 'agent.stop', hostId, sessionId, reqId: 'stop' })
      await vi.waitFor(async () => expect(await (await phone(path)).json()).toMatchObject({ state: 'stale' }))
      expect((await phone(path + '/decision', decision)).status).toBe(409)
      expect(responses).toEqual([])
      return
    }
    if (scenario === 'move' || scenario === 'edit') {
      if (scenario === 'move') {
        renameSync(folder, folder + '.old')
        mkdirSync(folder)
      } else writeFileSync(join(folder, 'MEMORY.md'), 'Changed after preview')
      expect((await phone(path + '/decision', decision)).status).toBe(409)
      expect(await (await phone(path)).json()).toMatchObject({ state: 'stale' })
      await vi.waitFor(() => expect(client.ofType('approvals.changed').at(-1)?.requests[0]?.state).toBe('stale'))
      await vi.waitFor(() => expect(responses).toEqual(['no']))
      return
    }
    expect((await phone(path + '/decision', decision)).ok).toBe(true)
    expect((await phone(path + '/decision', decision)).status).toBe(409)
    await vi.waitFor(() => expect(responses).toEqual(['yes']))
    await vi.waitFor(() => expect(sent.some((b) => b.includes('workDone'))).toBe(true))
    expect(client.ofType('approvals.changed').at(-1)?.requests[0]?.state).toBe('approved')
  } finally {
    client.ws.close()
  }
})
