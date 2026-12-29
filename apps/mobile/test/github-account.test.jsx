// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { click, content, render } from './native'
import { renderGitHub } from '../src/ui/github-account'
import { UNLOCK_HEADER } from '@pitter/protocol'
import { unlock } from '../src/state/admin'
const call = vi.hoisted(() => vi.fn())
vi.mock('../src/connection/api', () => ({ call }))
vi.mock('../src/connection/provider', () => ({
  useConnection: () => ({
    session: { kind: 'paired', credentials: { origin: 'https://example.invalid', token: 'test' } },
  }),
}))
vi.mock('../src/ui/knowledge-parts', () => ({
  PinForm: ({ onOpen }) => (
    <button
      onClick={() => {
        unlock.put({ token: 'opened', expiresAt: Date.now() + 60000 })
        onOpen()
      }}
    >
      unlock
    </button>
  ),
}))
test('a paired phone opens the admin lock before disconnecting the displayed profile', async () => {
  const plain = {
    available: true,
    canManage: false,
    connected: false,
    temporary: true,
    needsReauth: false,
    canReport: true,
  }
  call
    .mockResolvedValueOnce({
      ...plain,
      connected: true,
      login: 'example',
      avatarUrl: 'https://avatars.githubusercontent.com/u/45',
    })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(plain)
  await render(renderGitHub())
  expect(content()).toContain('@example')
  await click('github.disconnect')
  expect(call).toHaveBeenCalledOnce()
  await click('unlock')
  expect(call.mock.calls[1][3]).toMatchObject({ method: 'DELETE', headers: { [UNLOCK_HEADER]: 'opened' } })
  expect(content()).not.toContain('@example')
  unlock.clear()
})
