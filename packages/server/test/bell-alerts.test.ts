import { DEFAULT_SETTINGS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { setup } from './alert-fixture.js'

test('the terminal bell alerts only when turned on, and once per 5 seconds even if several screens report it', async () => {
  const terminal = { hostId: 'h1', terminalId: 't' }
  const off = setup()
  const find = async () => ({ worktree: 'feat/x', title: 'zsh' })
  await off.a.onBell(terminal, find)
  expect(off.sent).toEqual([])
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, bell: true } })
  await Promise.all([t.a.onBell(terminal, find), t.a.onBell(terminal, find)])
  expect(t.desktop[0]).toMatchObject({
    title: '[feat/x] 🔔 Terminal bell',
    body: 'zsh',
    target: { terminal },
  })
  expect(t.sent).toEqual([{ kind: 'bell', terminal, tag: 'bell-h1-t', context: { title: 'feat/x', terminal: 'zsh' } }])
  t.advance(4000)
  await t.a.onBell(terminal, find)
  expect(t.sent).toHaveLength(1)
  t.advance(1000)
  await t.a.onBell(terminal, async () => Promise.reject(new Error('disconnected')))
  expect(t.sent[1]).toEqual({ kind: 'bell', terminal, tag: 'bell-h1-t' })
})

test('legacy bell identifiers stay opaque without guessing terminal coordinates', async () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, bell: true } })
  await t.a.onBell('old-host-term', async () => ({}))
  expect(t.sent).toEqual([{ kind: 'bell', tag: 'bell-old-host-term' }])
})
