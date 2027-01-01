import { test, expect, vi } from 'vitest'
import { notificationDecision } from '../src/connection/approvals'

const c = { origin: 'https://test.invalid', token: 'paired', deviceName: 'Test' }
const id = '0d03c1ed-6e85-41c3-8d80-679a00243e11'
test.each([
  ['irreversible', true, 'pending', 2],
  ['external', true, 'pending', 1],
  ['irreversible', false, 'pending', 1],
  ['irreversible', true, 'expired', 1],
] as const)('notification approval respects %s, quick=%s and state=%s', async (risk, quick, state, count) => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ id, token: 'single', digest: 'hash', state, risk, quick }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  expect(await notificationDecision(send, c, id, 'approve', () => true)).toBe(count === 2)
  expect(send).toHaveBeenCalledTimes(count)
  if (count === 2)
    expect(send).toHaveBeenLastCalledWith(
      c.origin + '/api/v1/approvals/' + id + '/decision',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ decision: 'approve', token: 'single', digest: 'hash' }),
        headers: expect.objectContaining({ authorization: 'Bearer paired' }),
      }),
    )
})

test('connection loss causes no replay', async () => {
  const send = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))
  await expect(notificationDecision(send, c, id, 'approve', () => true)).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(1)
})

test.each(['approve', 'deny'] as const)('a lock or disconnect during preview cancels %s', async (decision) => {
  let active = true
  const send = vi.fn<typeof fetch>().mockImplementation(async () => {
    active = false
    return Response.json({ id, token: 'single', digest: 'hash', state: 'pending', risk: 'irreversible', quick: true })
  })
  await notificationDecision(send, c, id, decision, () => active)
  expect(send).toHaveBeenCalledTimes(1)
})

test('unlock does not replay a failed notification and an explicit retry reads a fresh preview', async () => {
  const preview = (token: string) =>
    Response.json({ id, token, digest: 'hash', state: 'pending', risk: 'irreversible', quick: true })
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(preview('old'))
    .mockResolvedValueOnce(Response.json({ code: 'locked' }, { status: 403 }))
    .mockResolvedValueOnce(preview('new'))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  const { unlock } = await import('../src/state/admin')
  try {
    await expect(notificationDecision(send, c, id, 'approve', () => true)).rejects.toThrow()
    unlock.put({ token: 'fixture', expiresAt: Date.now() + 600000 })
    expect(send).toHaveBeenCalledTimes(2)
    expect(await notificationDecision(send, c, id, 'approve', () => true)).toBe(true)
    expect(send.mock.calls[3]?.[1]?.body).toContain('"token":"new"')
  } finally {
    unlock.clear()
  }
})
