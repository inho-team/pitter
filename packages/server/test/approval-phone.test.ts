import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/storage/store.js'
import { phoneFetch, proof } from './socket-ticket.js'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApprovalPreview } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { pair, start } from './external-fixture.js'
import { screen } from './helpers.js'

const scenarios = ['approve', 'move', 'unreadable scenes']
test.each(scenarios)('assistant plan, private push, paired decision and completion: %s', async (scenario) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-approval-'))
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
  const t = await start('ok', undefined, {
    dataDir,
    pushApns: async (_url, _headers, body) => {
      sent.push(body)
      return { status: 200, body: '' }
    },
  })
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  const phone = (path: string, body?: object) =>
    phoneFetch(ext + '/api/v1/' + path, {
      headers: { cookie, 'content-type': 'application/json' },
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
    const { id: hostId } = (await (
      await t.local('/api/v1/hosts/local', { method: 'POST', body: JSON.stringify({ name: 'local' }) })
    ).json()) as { id: string }
    const draft = 'Prepare a merge plan for my review'
    expect(t.fake.agentCalls.filter((a) => a.method === 'create')).toHaveLength(0)
    client.send({ type: 'agent.assistant', hostId, text: draft, reqId: 'reviewed' })
    await vi.waitFor(() => expect(client.ofType('agent.created')).toHaveLength(1))
    const sessionId = 'sess-new'
    const s = { hostId, sessionId, worktreeId: 'private', agent: 'codex', title: 'private title', updatedAt: 1 }
    const status = t.fake.statusSubs[0]!.sink
    status.onSnapshot([{ ...s, status: 'working' }])
    status.onSnapshot([{ ...s, status: 'attention' }])
    await vi.waitFor(() => expect(t.fake.agentStreams).toHaveLength(1))
    const sink = t.fake.agentStreams[0]!.sink
    const options = [
      { id: 'all', intent: 'allow_always', label: 'Always' },
      { id: 'yes', intent: 'allow_once', label: 'Allow' },
      { id: 'no', intent: 'reject_once', label: 'Deny' },
    ]
    sink.onPage({
      items: [
        { id: 'plan', kind: 'assistant', revision: 1, text: 'I will merge after review.' },
        {
          id: 'merge',
          revision: 1,
          kind: 'approval',
          approval: {
            title: 'secret question',
            detail: 'git merge secret-branch',
            requiredPath: '/secret-file',
            options,
            state: 'pending',
          },
        },
      ],
      working: true,
      fence: 42,
    })
    const push = () => sent.find((b) => b.includes('"category":"approval"'))
    await vi.waitFor(() => expect(push()).toBeDefined())
    expect(sent).toHaveLength(1)
    expect(push()).not.toMatch(/secret|git merge|private|token|digest/)
    const { approvalId } = JSON.parse(push()!).body
    const path = 'approvals/' + approvalId
    expect((await phoneFetch(ext + '/api/v1/' + path)).status).toBe(401)
    client.send({
      type: 'agent.approve',
      reqId: 'bypass',
      hostId,
      sessionId,
      itemId: 'merge',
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
        itemId: 'merge',
        revision: 1,
        optionId: 'yes',
      }),
    })
    expect(bypass.status).toBe(409)
    const calls = () => t.fake.agentCalls.filter((a) => a.method === 'approve')
    expect(calls()).toEqual([])
    const { token, digest, impact } = (await (await phone(path)).json()) as ApprovalPreview
    expect(impact).toContain('git merge')
    const decision = { token, digest, decision: 'approve' }
    if (scenario === 'move') {
      status.onSnapshot([{ ...s, status: 'attention', worktreeId: 'different' }])
      expect((await phone(path + '/decision', decision)).status).toBe(409)
      expect(await (await phone(path)).json()).toMatchObject({ state: 'stale' })
      await vi.waitFor(() => expect(client.ofType('approvals.changed').at(-1)?.requests[0]?.state).toBe('stale'))
      expect(calls()).toEqual([])
      return
    }
    expect((await phone(path + '/decision', decision)).ok).toBe(true)
    expect((await phone(path + '/decision', decision)).status).toBe(409)
    expect(calls()).toHaveLength(1)
    expect(calls()[0]?.args).toEqual([sessionId, 42, { itemId: 'merge', revision: 1, optionId: 'yes' }])
    status.onSnapshot([{ ...s, status: 'working' }])
    status.onSnapshot([{ ...s, status: 'idle' }])
    await vi.waitFor(() => expect(sent.some((b) => b.includes('workDone'))).toBe(true))
    expect(client.ofType('approvals.changed').at(-1)?.requests[0]?.state).toBe('approved')
  } finally {
    client.ws.close()
  }
})
