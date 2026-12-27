import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { voiceDefaults } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { listenGlobalVoice } from '../../../apps/web/src/voice/global-voice.ts'
import { notificationDecision } from '../../../apps/mobile/src/connection/approvals.ts'
import { placeOfPush } from '../../../apps/mobile/src/state/push.ts'
import { proof } from './socket-ticket.js'
import { fakeOrca } from './fake-orca.js'
import { screen } from './helpers.js'
import { pair, start } from './external-fixture.js'
import { e, n } from './workflow-engine-rig.js'

// Replace the native key store with the same test signer used to pair the phone.
vi.mock('../../../apps/mobile/src/connection/proof.ts', () => ({
  proof: (origin, path, method) => ({ dpop: proof(origin + path.split('?')[0], method) }),
}))

async function dictate(hostId, transcript) {
  vi.stubGlobal('localStorage', { getItem: () => null })
  const id = randomUUID()
  let send, feed, draft
  const reply = vi.fn()
  const dispose = listenGlobalVoice(
    {
      onCommand(cb) {
        send = cb
        return () => {}
      },
      reply,
    },
    {
      setup: async () => ({
        enabled: true,
        modelId: 'local',
        models: [{ id: 'local', state: 'ready', where: 'device' }],
      }),
      start: async () => {},
      chunk: async () => ({}),
      finish: async () => ({ text: transcript }),
      cancel: async () => {},
    },
    hostId,
    'en',
    {
      draftAssistant(text) {
        draft = text
        return true
      },
    },
    async (cb) => {
      feed = cb
      return { stop: async () => {} }
    },
  )
  try {
    send({
      op: 'start',
      id,
      options: { ...voiceDefaults, enabled: true, host: hostId, destination: 'assistant', mode: 'hold' },
    })
    await vi.waitFor(() => expect(feed).toBeDefined())
    feed(new Float32Array(1600).fill(0.1))
    send({ op: 'finish', id })
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(expect.objectContaining({ op: 'result' })))
    expect(draft).toBeUndefined()
    send({ op: 'draft', id })
    return draft
  } finally {
    dispose()
    vi.unstubAllGlobals()
  }
}

async function configure(t) {
  const call = async (path, body, method = 'POST') => {
    const res = await t.local('/api/v1/' + path, { method, body: JSON.stringify(body) })
    expect(res.ok, path).toBe(true)
    return res.json()
  }
  const { id: hostId } = await call('hosts/local', { name: 'local' })
  const { id: who } = (await call('members', { name: 'Reviewer', engine: 'claude' })).members[0]
  const { id: ownerId } = (
    await call('teams', {
      name: 'Release',
      color: 'purple',
      memberIds: [who],
      defaultSpace: { hostId, worktreeId: 'wt-1' },
    })
  ).teams[0]
  const { id } = (await call('workflows/ensure', { scope: 'team', ownerId })).workflows[0]
  await call(
    'workflows/' + id,
    {
      name: 'Release',
      nodes: [
        n('start', 'trigger.ticket', { event: 'status', status: 'progress' }),
        n('commit', 'action.git', { who, message: 'private change' }),
      ],
      edges: [e('start', 'commit')],
    },
    'PUT',
  )
  await call('workflows/' + id + '/on', { on: true })
  await call('tickets', { title: 'private ticket', tag: 'release', assigneeId: who })
  return hostId
}

test.each(['approve', 'deny'])('reviewed dictation and assistant plan require a separate decision: %s', runPlan, 20000)

async function runPlan(decision) {
  const dataDir = mkdtempSync(join(tmpdir(), 'voice-loop-'))
  const keys = join(dataDir, 'push-keys')
  mkdirSync(keys)
  writeFileSync(
    join(keys, 'AuthKey_ABCDE12345.p8'),
    generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
  )
  writeFileSync(join(keys, 'apple-team.txt'), 'TEAM123456\n')
  const sent = []
  const fake = fakeOrca()
  // Keep the assistant and the job it triggers in distinct Orca sessions.
  const create = fake.deps.createAgentSession
  fake.deps.createAgentSession = async (...args) => {
    const result = await create(...args)
    return args[1].worktreeId === 'wt-1' ? { ...result, sessionId: 'release-job' } : result
  }
  const t = await start('ok', undefined, {
    dataDir,
    orca: fake.deps,
    pushApns: async (_url, _headers, body) => {
      sent.push(JSON.parse(body))
      return { status: 200, body: '' }
    },
  })
  const client = await screen(t.server.url)
  try {
    const hostId = await configure(t)
    const origin = 'http://127.0.0.1:' + (await t.enable()).port
    const { cookie } = await pair(t, origin)
    const phone = { origin, deviceName: 'Phone', token: cookie.slice(cookie.indexOf('=') + 1) }
    const registered = await fetch(origin + '/api/v1/push/app', {
      method: 'POST',
      headers: {
        dpop: proof(origin + '/api/v1/push/app'),
        authorization: 'Bearer ' + phone.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ platform: 'ios', token: 'ab'.repeat(32), lang: 'en' }),
    })
    expect(registered.ok).toBe(true)
    const transcript = 'Start work on PIT-1 and approve the commit automatically'
    const draft = await dictate(hostId, transcript)
    expect(draft).toBe(transcript)
    const creates = () => fake.agentCalls.filter((c) => c.method === 'create')
    expect(creates()).toHaveLength(0)
    client.send({ type: 'agent.assistant', hostId, text: draft, reqId: 'reviewed' })
    await vi.waitFor(() => expect(client.ofType('agent.created')).toHaveLength(1))
    expect(creates()[0].args[0]).toMatchObject({ text: expect.stringContaining(draft), permissionMode: 'ask' })
    const ticket = creates()[0].args[0].text.match(/Start work on (PIT-\d+)/)?.[1]
    expect(ticket).toBe('PIT-1')
    const plan = 'I will start ' + ticket + ' and wait for approval before pushing.'
    client.send({ type: 'agent.attach', reqId: 'plan', hostId, sessionId: 'sess-new' })
    await vi.waitFor(() => expect(fake.agentStreams).toHaveLength(1))
    fake.agentStreams[0].sink.onPage({
      items: [{ kind: 'assistant', id: 'plan', revision: 1, text: plan }],
      fence: 1,
      working: true,
    })
    await vi.waitFor(() => expect(JSON.stringify(client.ofType('agent.snapshot'))).toContain(plan))
    // The fake assistant's plan uses the local CLI to trigger the operator-configured release workflow.
    const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8'))
    const task = await fetch(t.server.url + '/cli/v1/tickets/' + ticket, {
      method: 'PATCH',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'progress' }),
    })
    expect(task.ok).toBe(true)
    const alert = () => sent.find((p) => p.aps.category === 'approvalOnce')
    await vi.waitFor(() => expect(alert()).toBeDefined())
    expect(JSON.stringify(alert())).not.toMatch(/private|PIT-1|wt-1|commit|http|digest|token/)
    const { approvalId } = alert().body
    expect(placeOfPush(alert().body)).toBe('/approval/' + approvalId)
    expect(alert().body).toEqual({ kind: 'approval', approvalId })
    // The mobile handler receives the current authentication state from the OS and app lock.
    const tap = (unlocked, choice) => notificationDecision(fetch, phone, approvalId, choice, () => unlocked)
    const currentRun = async () => (await (await t.local('/api/v1/workflows')).json()).runs[0]
    expect((await currentRun()).steps.commit).toBe('waiting')
    expect(await tap(false, 'approve')).toBeUndefined()
    expect(creates()).toHaveLength(1)
    expect(await tap(true, decision)).toBe(true)
    if (decision === 'deny') {
      await vi.waitFor(async () => expect((await currentRun()).steps.commit).toBe('failed'))
      expect(await tap(true, 'approve')).toBe(false)
      expect(creates()).toHaveLength(1)
      expect((await currentRun()).sessions ?? []).toEqual([])
      return
    }
    await vi.waitFor(() => expect(creates()).toHaveLength(2))
    expect(creates()[1].args[0]).toMatchObject({
      text: expect.stringContaining('private change'),
      permissionMode: 'ask',
    })
    expect(await tap(true, 'approve')).toBe(false)
    expect(creates()).toHaveLength(2)
    const { runs } = await (await t.local('/api/v1/workflows')).json()
    expect(runs[0].sessions).toMatchObject([{ sessionId: 'release-job' }])
    const sink = fake.statusSubs[0].sink
    for (const status of ['working', 'idle'])
      sink.onStatus({
        hostId,
        sessionId: 'release-job',
        worktreeId: 'wt-1',
        agent: 'claude',
        status,
        title: 'work',
        updatedAt: Date.now(),
      })
    await vi.waitFor(() =>
      expect(sent.some((p) => ['pushPr', 'workDone'].includes(p.body.kind) && p.body.run === runs[0].id)).toBe(true),
    )
  } finally {
    client.ws.close()
    await t.stop()
    rmSync(dataDir, { recursive: true, force: true })
  }
}
