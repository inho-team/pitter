// @vitest-environment jsdom
import React from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { content, render } from './native'

const current = 'https://primary.invalid'
const first = 'https://studio.invalid:47843'
const second = 'https://desk.invalid'
const host = { id: 'host', name: 'Primary', isLocal: true, state: 'connected' }
let connection
vi.mock('../src/connection/provider', () => ({ useConnection: () => connection }))

const shown = (address) => document.querySelectorAll(`[aria-label="${address}"]`).length
const show = async (change = {}) => {
  connection = { ...connection, ...change }
  const { default: Computers } = await import('../app/computers')
  await render(<Computers />)
}
beforeEach(() => {
  connection = {
    session: { kind: 'paired', credentials: { origin: current } },
    lists: { hosts: [host], sessions: {} },
    alternates: [first, second],
  }
})

test('lists every registered computer, apart from the connected one', async () => {
  await show()
  expect(content()).toMatch(/computers\.current.*Primary.*computers\.others.*studio\.invalid:47843.*desk\.invalid/)
})

test('follows registrations as they are added and removed', async () => {
  await show({ alternates: [] })
  expect(content()).toContain('Primary')
  expect(content()).not.toContain('computers.')
  await show({ alternates: [first] })
  expect(shown('studio.invalid:47843')).toBe(1)
  await show({ alternates: [] })
  expect(shown('studio.invalid:47843')).toBe(0)
})

test('shows an address once and never repeats the connected computer', async () => {
  await show({ alternates: [current, first, first] })
  expect(shown('studio.invalid:47843')).toBe(1)
  expect(shown('primary.invalid')).toBe(0)
})

test('keeps the other computers on screen while the current one is out of reach', async () => {
  await show({ lists: { sessions: {} } })
  expect(content()).toContain('waiting')
  expect(shown('desk.invalid')).toBe(1)
})
