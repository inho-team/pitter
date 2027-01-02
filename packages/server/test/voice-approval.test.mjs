import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { voiceDefaults } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { listenGlobalVoice } from '../../../apps/web/src/voice/global-voice.ts'
import { admin } from '../../../apps/mobile/src/connection/api.ts'
import { unlock } from '../../../apps/mobile/src/state/admin.ts'
import { notificationDecision } from '../../../apps/mobile/src/connection/approvals.ts'
import { placeOfPush } from '../../../apps/mobile/src/state/push.ts'
import { proof } from './socket-ticket.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { localProfile, ports, providers, register, reply } from './local-workflow-fixture.js'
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

async function configure(t, hostId, worktreeId) {
  const call = async (path, body, method = 'POST') => {
    const res = await t.local('/api/v1/' + path, { method, body: JSON.stringify(body) })
    expect(res.ok, path).toBe(true)
    return res.json()
  }
  const { id: who } = (await call('members', { name: 'Reviewer', engine: 'claude' })).members[0]
  const { id: ownerId } = (
    await call('teams', {
      name: 'Release',
      color: 'purple',
      memberIds: [who],
      defaultSpace: { hostId, worktreeId },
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
}

test.each(['approve', 'deny'])('reviewed dictation and assistant plan require a separate decision: %s', runPlan, 20000)

async function runPlan(decision) {
  const dataDir = localProfile()
  const project = join(dataDir, 'release')
  execFileSync('git', ['init', '-q', '-b', 'main', project], {
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  })
  const { hostId, roots } = await register(dataDir, [project])
  const worktreeId = roots[0].worktree
  const keys = join(dataDir, 'push-keys')
  mkdirSync(keys)
  writeFileSync(
    join(keys, 'AuthKey_ABCDE12345.p8'),
    generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
  )
  writeFileSync(join(keys, 'apple-team.txt'), 'TEAM123456\n')
  const sent = []
  const turns = []
  const finish = Promise.withResolvers()
  const localProviders = providers(async (turn) => {
    turns.push(turn)
    if (turns.length === 1) {
      const ticket = turn.text.match(/Start work on (PIT-\d+)/)?.[1]
      reply(turn, 'I will start ' + ticket + ' and wait for approval before pushing.')
    } else {
      await finish.promise
      reply(turn)
    }
  })
  const t = await start('ok', undefined, {
    ...ports,
    dataDir,
    botsDir: join(dataDir, 'bots'),
    localProviders,
    pushApns: async (_url, _headers, body) => {
      sent.push(JSON.parse(body))
      return { status: 200, body: '' }
    },
  })
  const client = await screen(t.server.url)
  const create = vi.spyOn(LocalSessions.prototype, 'create')
  const ensure = vi.spyOn(LocalSessions.prototype, 'ensureAutomation')
  try {
    await configure(t, hostId, worktreeId)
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
    expect(turns).toHaveLength(0)
    expect(create).not.toHaveBeenCalled()
    client.send({ type: 'agent.assistant', hostId, text: draft, reqId: 'reviewed' })
    await vi.waitFor(() => expect(client.ofType('agent.created')).toHaveLength(1))
    const { sessionId } = client.ofType('agent.created')[0]
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0]).toMatchObject({ permissionMode: 'ask', text: draft })
    await vi.waitFor(() => expect(turns).toHaveLength(1))
    expect(turns[0]).toMatchObject({ sessionId, text: expect.stringContaining(draft) })
    const ticket = turns[0].text.match(/Start work on (PIT-\d+)/)?.[1]
    expect(ticket).toBe('PIT-1')
    const plan = 'I will start ' + ticket + ' and wait for approval before pushing.'
    client.send({ type: 'agent.attach', reqId: 'plan', hostId, sessionId })
    await vi.waitFor(() =>
      expect(client.ofType('agent.snapshot')).toContainEqual(
        expect.objectContaining({
          sessionId,
          items: expect.arrayContaining([expect.objectContaining({ kind: 'assistant', text: plan })]),
        }),
      ),
    )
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
    expect(JSON.stringify(alert())).not.toMatch(/private|PIT-1|commit|http|digest|token/)
    expect(JSON.stringify(alert())).not.toContain(worktreeId)
    const { approvalId } = alert().body
    expect(placeOfPush(alert().body)).toBe('/approval/' + approvalId)
    expect(alert().body).toEqual({ kind: 'approval', approvalId })
    // The mobile handler receives the current authentication state from the OS and app lock.
    const tap = (unlocked, choice) => notificationDecision(fetch, phone, approvalId, choice, () => unlocked)
    const currentRun = async () => (await (await t.local('/api/v1/workflows')).json()).runs[0]
    expect((await currentRun()).steps.commit).toBe('waiting')
    expect(await tap(false, 'approve')).toBeUndefined()
    expect(turns).toHaveLength(1)
    expect(ensure).not.toHaveBeenCalled()
    if (decision === 'approve') {
      await expect(tap(true, decision)).rejects.toMatchObject({ code: 'locked' })
      const pin = '482913'
      const setup = await t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin }) })
      expect(setup.ok).toBe(true)
      unlock.put(await admin(fetch, phone).unlock(pin))
      expect((await currentRun()).steps.commit).toBe('waiting')
      expect(ensure).not.toHaveBeenCalled()
    }
    expect(await tap(true, decision)).toBe(true)
    if (decision === 'deny') {
      await vi.waitFor(async () => expect((await currentRun()).steps.commit).toBe('failed'))
      expect(await tap(true, 'approve')).toBe(false)
      expect(turns).toHaveLength(1)
      expect(ensure).not.toHaveBeenCalled()
      expect((await currentRun()).sessions ?? []).toEqual([])
      return
    }
    await vi.waitFor(() => expect(turns).toHaveLength(2))
    const job = turns[1]
    expect(job.sessionId).not.toBe(sessionId)
    expect(job.text).toContain('private change')
    expect(ensure).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: job.sessionId, worktreeId, permissionMode: 'ask' }),
    )
    expect(await tap(true, 'approve')).toBe(false)
    expect(turns).toHaveLength(2)
    expect(ensure).toHaveBeenCalledTimes(1)
    const { runs } = await (await t.local('/api/v1/workflows')).json()
    expect(runs[0].sessions).toMatchObject([{ sessionId: job.sessionId, worktreeId }])
    finish.resolve()
    await vi.waitFor(() =>
      expect(sent.some((p) => ['pushPr', 'workDone'].includes(p.body.kind) && p.body.run === runs[0].id)).toBe(true),
    )
  } finally {
    unlock.clear()
    finish.resolve()
    create.mockRestore()
    ensure.mockRestore()
    client.ws.close()
    await t.stop()
  }
}
