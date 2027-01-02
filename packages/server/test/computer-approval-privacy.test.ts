import type { ApprovalRequest } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { Approvals, mountApprovals } from '../src/shared/approvals.js'
import { control } from './computer-fixture.js'

function inbox() {
  const approvals = new Approvals(
    () => {},
    async () => null,
  )
  const screen = new Hono()
  mountApprovals(screen, approvals, () => 'phone')
  const updates: ApprovalRequest[] = []
  approvals.watch((requests) => updates.push(...structuredClone(requests)))
  return { approvals, screen, updates }
}

test.each(['set', 'type', 'paste'] as const)('only pending %s reviews expose input to the reviewer', async (kind) => {
  const { approvals, screen, updates } = inbox()
  const { c, me, on, signal, allowed, world } = await control({ approvals })
  await allowed()
  const app = on('Numbers')
  await c.read({ ...app, shot: false }, me)
  const text = 'CANARY'
  const action = kind === 'set' ? { kind, text, element: 2 } : { kind, text }
  const sent = c.act({ ...app, action }, me, signal)
  const pending = await vi.waitFor(() => {
    const id = updates.at(-1)?.id
    if (!id) throw Error('No pending review')
    return approvals.preview(id, 'phone')!
  })
  expect(JSON.parse(pending.impact)).toEqual(action)
  expect(world.sent).toHaveLength(0)
  const { id, token, digest } = pending
  expect(await approvals.decide(id, 'phone', { token: token!, digest, decision: 'approve' })).toBe(true)
  await sent
  expect(world.sent.length).toBeGreaterThan(0)
  const response = await screen.request('/api/v1/approvals/' + id)
  expect(response.status).toBe(200)
  const settled = await response.json()
  expect(settled).toMatchObject({ id, state: 'approved', summary: kind })
  expect(settled).not.toHaveProperty('token')
  expect(updates.at(-1)).toMatchObject({ id, state: 'approved' })
  expect(JSON.stringify([settled, updates.at(-1)])).not.toMatch(/CANARY|secret text/)
})

test.each(['denied', 'expired', 'stale'] as const)('discards the computer preview when %s', async (state) => {
  const { approvals, updates } = inbox()
  const controller = new AbortController()
  vi.useFakeTimers()
  try {
    const result = approvals.wait({
      operation: 'computer.use',
      summary: 'paste',
      target: 'CANARY label',
      impact: 'CANARY input',
      signal: controller.signal,
    })
    await vi.advanceTimersByTimeAsync(0)
    const { id } = updates.at(-1)!
    const { token, digest } = approvals.preview(id, 'phone')!
    if (state === 'denied') await approvals.decide(id, 'phone', { token: token!, digest, decision: 'deny' })
    if (state === 'expired') vi.advanceTimersByTime(600000)
    if (state === 'stale') controller.abort()
    expect(await result).toBe(state)
    const history = approvals.preview(id, 'phone')
    expect(history).toMatchObject({ id, state })
    expect(updates.at(-1)).toMatchObject({ id, state })
    expect(JSON.stringify([history, updates.at(-1)])).not.toContain('CANARY')
  } finally {
    vi.useRealTimers()
  }
})

test('a handover ends the pending action review before the viewer returns control', async () => {
  const { approvals, updates } = inbox()
  const { c, me, on, signal, allowed, world, mac } = await control({ approvals })
  await allowed()
  const app = on('Numbers')
  await c.read({ ...app, shot: false }, me)
  const sent = c.act({ ...app, action: { kind: 'paste', text: 'CANARY' } }, me, signal)
  const rejected = expect(sent).rejects.toMatchObject({ status: 403 })
  const pending = await vi.waitFor(() => {
    const id = updates.at(-1)?.id
    if (!id) throw Error('No pending review')
    return approvals.preview(id, 'phone')!
  })
  expect(pending.impact).toContain('CANARY')
  await c.handover({ ...app, reason: 'Confirm on screen' }, me)
  const owner = Symbol()
  expect(c.control.take(mac, owner)).toBe(true)
  expect(c.control.give(mac, owner)).toBe(true)
  const { id, token, digest } = pending
  const state = approvals.preview(id, 'phone')?.state
  const accepted = await approvals.decide(id, 'phone', { token: token!, digest, decision: 'approve' })
  await rejected
  expect(world.sent).toEqual([])
  expect({ state, accepted }).toEqual({ state: 'stale', accepted: false })
  expect(JSON.stringify([approvals.preview(id, 'phone'), updates.at(-1)])).not.toContain('CANARY')
})
