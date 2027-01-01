import { expect, test, vi } from 'vitest'
import { QuestionGone } from '@pitter/core-runtime/errors'
import { open, screen } from './agent-socket.js'

test('one pending approval reaches two screens and accepts exactly one decision', async () => {
  const decision = vi.fn()
  const { agents, created, sessions, viewer } = open(async (turn) =>
    decision(
      await turn.approve({
        kind: 'approval',
        id: 'write',
        revision: 1,
        approval: {
          state: 'pending',
          title: 'Write?',
          options: [
            { id: 'allow', label: 'Deny', intent: 'allow_once' },
            { id: 'deny', label: 'Deny', intent: 'reject_once' },
          ],
        },
      }),
    ),
  )
  const sessionId = await created()
  const phone = screen()
  const item = await vi.waitFor(() => {
    const approval = sessions.snapshot('h', sessionId).items.find((i) => i.approval)
    if (!approval) throw Error('Not ready')
    return approval
  })
  const reply = {
    v: 1,
    type: 'agent.approve',
    hostId: 'h',
    sessionId,
    itemId: item.id,
    revision: item.revision,
    optionId: 'deny',
    reqId: 'answer',
  } as const
  await expect(agents.respond(reply, true)).rejects.toThrow(QuestionGone)
  await agents.attach(viewer, 'h', sessionId)
  await agents.attach(phone, 'h', sessionId)
  await expect(agents.respond({ ...reply, revision: 99 }, true)).rejects.toThrow(QuestionGone)
  await expect(agents.respond({ ...reply, optionId: 'invalid' }, true)).rejects.toThrow(QuestionGone)
  await expect(agents.respond({ ...reply, optionId: 'allow' }, true, () => false)).rejects.toThrow(
    'Unlock admin access',
  )
  expect(decision).not.toHaveBeenCalled()
  const accepted = agents.respond(reply, true, () => false)
  await expect(agents.respond(reply)).rejects.toThrow(QuestionGone)
  await accepted
  await vi.waitFor(() => expect(decision).toHaveBeenCalledWith('deny'))
  expect(decision).toHaveBeenCalledTimes(1)
  for (const v of [viewer, phone]) {
    expect(v.got.some((m) => m.type === 'agent.items' && m.items.some((i) => i.approval?.state === 'resolved'))).toBe(
      true,
    )
    agents.detachAll(v)
  }
  expect(agents.local.attached('h', sessionId)).toBe(false)
})
