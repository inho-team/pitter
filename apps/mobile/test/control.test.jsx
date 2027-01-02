// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { appState, button, click, content, findButton, pending, render, route, router } from './native'
import { RequestFailed } from '../src/connection/api'
import { controlsOf, findControl } from '../src/state/control'
import { applyMessage, BadMessage, EMPTY } from '../src/state/lists'
import { needsOf } from '../src/state/spaces'

const answer = vi.fn()
const permit = vi.fn()
let connection
let tapped
vi.mock('../src/connection/provider', () => ({ useConnection: () => connection }))
vi.mock('../src/connection/api', async (original) => ({
  ...(await original()),
  appControl: () => ({ answer, permit }),
}))
vi.mock('../src/ui/app-lock', () => ({
  LockedDoor: ({ approval, children }) => (approval ? children : 'unprotected'),
}))
vi.mock('../src/state/press', () => ({ gate: { changed: () => {}, tap: () => tapped() } }))

const session = { hostId: 'h1', sessionId: 's1' }
const where = { hostId: 'h2', host: 'studio', app: { id: 'com.example.Sheets', name: 'Sheets' }, session }
const ask = { ...where, id: 'a1', kind: 'use', reason: 'Fill in the table', running: true, browser: false }
const snapshot = (asks, uses = []) => applyMessage(EMPTY, { v: 1, type: 'computer.changed', asks, uses })

beforeEach(() => {
  answer.mockReset().mockResolvedValue(undefined)
  permit.mockReset().mockResolvedValue(undefined)
  tapped = () => true
  appState.currentState = 'active'
  route.params = { id: 'a1' }
  connection = {
    lists: snapshot([ask]),
    phase: { kind: 'connected' },
    session: { kind: 'paired', credentials: { token: 't' } },
  }
})

async function open() {
  const { default: Control } = await import('../app/control/[id]')
  await render(<Control />)
}

test('requests and refusals belong to their chat and a waiting request counts as needing an answer', () => {
  const denied = { ...where, id: 'u1', state: 'denied' }
  const l = snapshot(
    [ask, { ...ask, id: 'a2', session: { hostId: 'h1', sessionId: 'other' } }],
    [denied, { ...where, id: 'u2', state: 'allowed' }],
  )
  expect(controlsOf(l, session).map((c) => c.kind)).toEqual(['ask', 'denied'])
  expect(needsOf(l)).toBe(2)
  expect(findControl(l, 'u1')).toEqual({ kind: 'denied', use: denied })
  expect(findControl(l, 'u2')).toBeUndefined()
  expect(() => applyMessage(EMPTY, { v: 1, type: 'computer.changed', asks: [] })).toThrow(BadMessage)
})

test('shows what is asked and sends one answer even when pressed twice', async () => {
  const reply = pending()
  answer.mockReturnValue(reply.promise)
  await open()
  expect(content()).toContain('Fill in the table')
  // Both presses land before the screen draws the button as disabled.
  await act(async () => {
    const allow = button('computer.ask.allow')
    allow.click()
    allow.click()
  })
  expect(answer).toHaveBeenCalledExactlyOnceWith('a1', true)
  await act(async () => reply.resolve())
  expect(content()).toContain('computer.allowed')
  expect(findButton('computer.ask.allow')).toBeUndefined()
})

test('deny sends a refusal for this request', async () => {
  await open()
  await click('computer.ask.deny')
  expect(answer).toHaveBeenCalledExactlyOnceWith('a1', false)
  expect(content()).toContain('computer.refused')
})

test('a request that ended is never replaced by a newer one', async () => {
  connection.lists = snapshot([{ ...ask, id: 'a2' }])
  await open()
  expect(content()).toContain('computer.ended')
  expect(findButton('computer.ask.allow')).toBeUndefined()
})

test('a locked phone goes to unlock, and nothing is sent until the next press', async () => {
  answer.mockRejectedValueOnce(new RequestFailed('refused', undefined, 'locked', 403))
  await open()
  await click('computer.ask.allow')
  expect(router.push).toHaveBeenCalledWith('/admin')
  await open()
  expect(answer).toHaveBeenCalledTimes(1)
  expect(content()).toContain('ask.locked')
  await click('computer.ask.allow')
  expect(answer).toHaveBeenCalledTimes(2)
})

test('a refusal shows the reason the computer gave', async () => {
  answer.mockRejectedValueOnce(new RequestFailed('cloudflare', 'This chat already uses another app.'))
  await open()
  await click('computer.ask.allow')
  expect(content()).toContain('This chat already uses another app.')
  expect(content()).not.toContain('computer.failed')
})

test('a lost reply asks the person to check, and is not sent again by itself', async () => {
  answer.mockRejectedValueOnce(new RequestFailed('unreachable'))
  await open()
  await click('computer.ask.allow')
  expect(content()).toContain('computer.failed')
  expect(router.push).not.toHaveBeenCalled()
  await open()
  expect(answer).toHaveBeenCalledTimes(1)
})

test.each([
  ['in the background', () => (appState.currentState = 'background')],
  ['right after the screen changed', () => (tapped = () => false)],
  ['offline', () => (connection.phase = { kind: 'offline' })],
])('does not send a press made %s', async (_, arrange) => {
  arrange()
  await open()
  await click('computer.ask.allow')
  expect(answer).not.toHaveBeenCalled()
})

test('a refusal can be changed to allowed', async () => {
  route.params = { id: 'u1' }
  connection.lists = snapshot([], [{ ...where, id: 'u1', state: 'denied' }])
  await open()
  await click('computer.permit')
  expect(permit).toHaveBeenCalledExactlyOnceWith('u1')
  expect(answer).not.toHaveBeenCalled()
})
