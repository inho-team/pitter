import { appAlertText, approvalRisk, type Alert } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { Approvals } from '../src/shared/approvals.js'
import { alertData } from '../src/remote/native-push.js'
import { pushPayload } from '../src/remote/push.js'
import { flush } from './workflow-engine-rig.js'

afterEach(() => {
  vi.useRealTimers()
})

async function request() {
  const controller = new AbortController()
  let id = ''
  let target = 'a'
  const approvals = new Approvals(
    (key) => {
      id = key
    },
    async () => target,
  )
  const states: string[] = []
  approvals.watch((list) => {
    for (const r of list) states.push(r.state)
  })
  const result = approvals.wait({
    operation: 'git.merge',
    target: 'main',
    summary: 'Merge',
    impact: 'Merge a into main',
    workspace: { hostId: 'host', worktreeId: 'wt' },
    signal: controller.signal,
  })
  await flush()
  const input = (device: string) => {
    const { token, digest } = approvals.preview(id, device)!
    return { token: token!, digest, decision: 'approve' as const }
  }
  return {
    approvals,
    id,
    input,
    states,
    result,
    controller,
    change: () => {
      target = 'b'
    },
  }
}

test('single-use decisions are device scoped, atomic across screens and never replayed', async () => {
  const { approvals, id, input, result, states } = await request()
  const first = input('a'),
    second = input('b')
  expect(await approvals.decide(id, 'b', first)).toBe(false)
  expect(await approvals.decide(id, 'a', { ...first, digest: '0'.repeat(64) })).toBe(false)
  const responses = await Promise.all([approvals.decide(id, 'a', first), approvals.decide(id, 'b', second)])
  expect(responses.sort()).toEqual([false, true])
  expect(await result).toBe('approved')
  expect(await approvals.decide(id, 'a', first)).toBe(false)
  expect(approvals.preview(id, 'a')).not.toHaveProperty('token')
  expect(states).toEqual(['pending', 'approved'])
})

test.each(['change', 'abort', 'expire'])(
  '%s invalidates the pending grant and broadcasts its state',
  async (reason) => {
    vi.useFakeTimers()
    const { approvals, id, input, result, states, change, controller } = await request()
    const d = input('a')
    if (reason === 'change') change()
    if (reason === 'abort') controller.abort()
    if (reason === 'expire') vi.advanceTimersByTime(600000)
    expect(await approvals.decide(id, 'a', d)).toBe(false)
    const state = reason === 'expire' ? 'expired' : 'stale'
    expect(await result).toBe(state)
    expect(states).toEqual(['pending', state])
    expect(approvals.preview(id, 'a')).toMatchObject({ state })
  },
)

test('only an exact allowlist can lower risk and push transports omit all private fields', () => {
  for (const op of [
    'git.merge',
    'git.push',
    'file.delete',
    'branch.delete',
    'deploy',
    'action.shell',
    'unknown',
    'toString',
  ])
    expect(approvalRisk(op)).toBe('irreversible')
  for (const op of ['browser.submit', 'computer.use', 'action.pr', 'action.http', 'channel.send', 'email.send'])
    expect(approvalRisk(op)).toBe('external')
  expect(approvalRisk('session.read')).toBe('read')
  expect(approvalRisk('draft')).toBe('reversible')
  const secret = 'git push? diff --git private.txt https://private.invalid'
  const a: Alert = {
    kind: 'approval',
    approvalId: 'opaque',
    tag: secret,
    bot: secret,
    name: secret,
    detail: secret,
    space: secret,
    session: { hostId: secret, sessionId: secret },
    run: secret,
  }
  expect(alertData(a)).toEqual({ kind: 'approval', approvalId: 'opaque' })
  for (const lang of ['ko', 'en'] as const) {
    expect(JSON.stringify(appAlertText(lang, a))).not.toContain(secret)
    expect(pushPayload(a, lang)).not.toMatch(/git|private|diff|https/)
  }
})

test('revocation during the asynchronous recheck prevents execution', async () => {
  const { approvals, id, input, controller, result } = await request()
  const deciding = approvals.decide(id, 'phone', input('phone'), () => false)
  expect(await deciding).toBe(false)
  controller.abort()
  expect(await result).toBe('stale')
})
