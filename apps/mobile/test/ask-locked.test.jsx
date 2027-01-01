// @vitest-environment jsdom
import React from 'react'
import { expect, test } from 'vitest'
import { advance, click, content, findButton, focusScreen, input, render, router, type } from './native'
import { live, session } from './chat-native'
import { unlock } from '../src/state/admin'
import { SETTLE_MS } from '../src/state/press'

const question = {
  id: 'choose',
  revision: 1,
  kind: 'question',
  ask: {
    state: 'pending',
    questions: [
      { id: 'q', text: 'Which task?', multi: false, options: [{ id: 'a', label: 'Alpha' }], free: { multiline: true } },
    ],
  },
}

test('an answer the admin lock stopped leads to the unlock screen and can be sent after unlocking', async () => {
  const { AskCard } = await import('../src/ui/ask')
  live.answer.mockResolvedValueOnce('locked').mockResolvedValueOnce('sent')
  await advance(SETTLE_MS)
  await render(<AskCard session={session} item={question} />)
  await type('ask.other', 'keep this')
  await click('ask.send')
  expect(content()).toContain('ask.locked')
  await click('admin.unlock')
  expect(router.push).toHaveBeenCalledWith('/admin')
  await focusScreen()
  expect(findButton('admin.unlock')).toBeDefined()
  try {
    unlock.put({ token: 'open', expiresAt: Date.now() + 600_000 })
    await focusScreen()
    expect(content()).not.toContain('ask.locked')
    expect(input('ask.other').value).toBe('keep this')
    await advance(SETTLE_MS)
    await click('ask.send')
    expect(live.answer).toHaveBeenCalledTimes(2)
    expect(content()).toContain('ask.sent')
  } finally {
    unlock.clear()
  }
})
